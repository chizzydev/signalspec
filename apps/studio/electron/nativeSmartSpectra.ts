import {
  CameraSelection,
  MetricType,
  ProcessingStatus,
  SmartSpectraSDK,
  ValidationCode,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';
import { BrowserWindow, ipcMain } from 'electron';

import type {
  AdapterError,
  HrvSignalSample,
  NumericSignalSample,
  SmartSpectraSnapshot,
} from '@signalspec/schema';

const START_CHANNEL = 'signalspec:native:start';
const STOP_CHANNEL = 'signalspec:native:stop';

const EVENT_CHANNELS = {
  snapshot: 'signalspec:native:snapshot',
  blinkEdge: 'signalspec:native:blink-edge',
  error: 'signalspec:native:error',
  frame: 'signalspec:native:frame',
  captureTruth: 'signalspec:native:capture-truth',
} as const;

function enumName(table: Record<string, unknown>, value: unknown): string {
  for (const [key, candidate] of Object.entries(table)) {
    if (candidate === value && Number.isNaN(Number(key))) return key;
  }
  return String(value);
}

function numberOrNull(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function numericSample(sample: any): NumericSignalSample {
  return {
    value: numberOrNull(sample?.value),
    confidence: numberOrNull(sample?.confidence),
    stable: sample?.stable == null ? null : Boolean(sample.stable),
    timestamp: sample?.timestamp == null ? null : String(sample.timestamp),
  };
}

function hrvSample(sample: any): HrvSignalSample {
  return {
    rmssd: numberOrNull(sample?.rmssd),
    meanNn: numberOrNull(sample?.meanNn),
    sdnn: numberOrNull(sample?.sdnn),
    baevsky: numberOrNull(sample?.baevsky),
    confidence: numberOrNull(sample?.confidence),
    stable: sample?.stable == null ? null : Boolean(sample.stable),
    timestamp: sample?.timestamp == null ? null : String(sample.timestamp),
  };
}

function last<T>(values: T[] | readonly T[] | null | undefined): T | undefined {
  return values && values.length ? values[values.length - 1] : undefined;
}

export class NativeSmartSpectraSession {
  private sdk: SmartSpectraSDK | null = null;

  // The teardown promise remains cached after settlement so a renderer Stop
  // racing with an automatically-started terminal teardown joins the exact same
  // success/failure result. A successful settled teardown is cleared by the next
  // explicit start. A failed teardown blocks retry because camera ownership is
  // not known to be clean.
  private stopping: Promise<void> | null = null;
  private stoppingSettled = false;
  private stoppingFailure: unknown = null;

  private generation = 0;
  private lastBlinkDetected = false;
  private blinkCount = 0;

  private lastPreviewAt = 0;
  private truthStartedAt = 0;
  private truthFrames = 0;
  private truthWidth: number | null = null;
  private truthHeight: number | null = null;

  private snapshot: SmartSpectraSnapshot = {
    processingStatus: 'DISCONNECTED',
    validation: { code: 'UNKNOWN', hint: null },
    pulse: { state: 'DISCONNECTED', sample: null },
    breathing: { state: 'DISCONNECTED', sample: null },
    hrv: { state: 'DISCONNECTED', sample: null },
    blinkCount: 0,
    telemetryEnabled: false,
    updatedAt: new Date().toISOString(),
  };

  constructor(private readonly win: BrowserWindow) {}

  private send(channel: string, payload: unknown): void {
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send(channel, payload);
    }
  }

  private emitSnapshot(): SmartSpectraSnapshot {
    this.snapshot = {
      ...this.snapshot,
      blinkCount: this.blinkCount,
      updatedAt: new Date().toISOString(),
    };
    const value = structuredClone(this.snapshot);
    this.send(EVENT_CHANNELS.snapshot, value);
    return value;
  }

  private clearEpoch(): void {
    this.lastBlinkDetected = false;
    this.snapshot = {
      ...this.snapshot,
      validation: { code: 'UNKNOWN', hint: null },
      pulse: { state: 'DISCONNECTED', sample: null },
      breathing: { state: 'DISCONNECTED', sample: null },
      hrv: { state: 'DISCONNECTED', sample: null },
    };
  }

  private terminalError(
    error: AdapterError,
    sdk: SmartSpectraSDK,
    generation: number,
  ): void {
    // First terminal signal wins. Invalidate the generation synchronously so
    // any later callbacks from this SDK instance are ignored immediately.
    if (this.sdk !== sdk || this.generation !== generation) return;
    ++this.generation;

    // No stale validation/sample may survive a terminal processing boundary.
    this.clearEpoch();
    this.snapshot = {
      ...this.snapshot,
      processingStatus: 'ERROR',
      pulse: { state: 'ERROR', sample: null },
      breathing: { state: 'ERROR', sample: null },
      hrv: { state: 'ERROR', sample: null },
    };
    this.emitSnapshot();

    // Notify the renderer/controller so consent and visible session lifecycle
    // enter STOPPING/OFFLINE through the same terminal path.
    this.send(EVENT_CHANNELS.error, error);

    // Start native teardown immediately. Renderer Stop races join this same
    // cached promise via stop(), preserving the real teardown result.
    void this.stop().catch(() => undefined);
  }

  async start(apiKey: string): Promise<void> {
    if (!apiKey.trim()) throw new Error('SmartSpectra API key is required.');
    if (this.sdk) {
      throw new Error('Native SmartSpectra session is already active.');
    }

    if (this.stopping) {
      if (!this.stoppingSettled) {
        throw new Error('Native SmartSpectra session is still stopping.');
      }
      if (this.stoppingFailure != null) {
        throw new Error(
          'Previous native SmartSpectra teardown failed. Restart SignalSpec before retrying.',
        );
      }

      // A completed successful teardown can be retired only at the next
      // explicit user start. This lets any delayed Stop join the prior result.
      this.stopping = null;
      this.stoppingSettled = false;
      this.stoppingFailure = null;
    }

    const generation = ++this.generation;
    const sdk = new SmartSpectraSDK({
      apiKey: apiKey.trim(),
      requestedMetrics: [
        ...breathingMetrics,
        ...cardioMetrics,
        MetricType.BLINKING,
      ],
      enableTelemetry: false,
    });

    this.sdk = sdk;
    this.lastBlinkDetected = false;
    this.blinkCount = 0;
    this.lastPreviewAt = 0;
    this.truthStartedAt = 0;
    this.truthFrames = 0;
    this.truthWidth = null;
    this.truthHeight = null;

    const active = () =>
      this.generation === generation &&
      this.sdk === sdk &&
      !this.win.isDestroyed();

    this.snapshot = {
      processingStatus: 'STARTING',
      validation: { code: 'UNKNOWN', hint: null },
      pulse: { state: 'WARMING_UP', sample: null },
      breathing: { state: 'WARMING_UP', sample: null },
      hrv: { state: 'WARMING_UP', sample: null },
      blinkCount: 0,
      telemetryEnabled: false,
      updatedAt: new Date().toISOString(),
    };
    this.emitSnapshot();

    sdk.on('processingStatus', (status) => {
      if (!active()) return;
      const name = enumName(
        ProcessingStatus as unknown as Record<string, unknown>,
        status,
      );

      if (name === 'kError') {
        this.terminalError(
          {
            code: 'kError',
            message: 'SmartSpectra processing entered kError.',
            retryable: null,
          },
          sdk,
          generation,
        );
        return;
      }

      if (name !== 'kRunning') this.clearEpoch();
      this.snapshot = { ...this.snapshot, processingStatus: name };
      this.emitSnapshot();
    });

    sdk.on('validationStatus', (code, _timestampUs, hint) => {
      if (!active() || this.snapshot.processingStatus !== 'kRunning') return;
      const name = enumName(
        ValidationCode as unknown as Record<string, unknown>,
        code,
      );
      this.snapshot = {
        ...this.snapshot,
        validation: { code: name, hint: hint ?? null },
      };
      this.emitSnapshot();
    });

    sdk.on('metrics', (buffer) => {
      if (!active() || this.snapshot.processingStatus !== 'kRunning') return;

      const decoded: any = decodeMetrics(buffer);
      const rawPulse = last(decoded?.cardio?.pulseRate);
      const rawBreathing = last(decoded?.breathing?.rate);
      const rawHrv = last(decoded?.cardio?.hrv);
      const rawBlink = last<any>(
        decoded?.face?.blinking as any[] | undefined,
      );

      const pulse = rawPulse
        ? numericSample(rawPulse)
        : this.snapshot.pulse.sample;
      const breathing = rawBreathing
        ? numericSample(rawBreathing)
        : this.snapshot.breathing.sample;
      const hrv = rawHrv
        ? hrvSample(rawHrv)
        : this.snapshot.hrv.sample;

      let blinkRisingEdge = false;
      if (rawBlink) {
        const detected = Boolean(rawBlink.detected);
        if (detected && !this.lastBlinkDetected) {
          this.blinkCount += 1;
          blinkRisingEdge = true;
        }
        this.lastBlinkDetected = detected;
      }

      this.snapshot = {
        ...this.snapshot,
        pulse: {
          state:
            pulse == null
              ? 'WARMING_UP'
              : (pulse.confidence ?? 0) > 0
                ? 'ARMED'
                : 'PRESENT_UNREADY',
          sample: pulse,
        },
        breathing: {
          state:
            breathing == null
              ? 'WARMING_UP'
              : (breathing.confidence ?? 0) > 0
                ? 'ARMED'
                : 'PRESENT_UNREADY',
          sample: breathing,
        },
        hrv: {
          state:
            hrv == null
              ? 'WARMING_UP'
              : (hrv.confidence ?? 0) > 0
                ? 'ARMED'
                : 'PRESENT_UNREADY',
          sample: hrv,
        },
      };

      const emitted = this.emitSnapshot();
      if (blinkRisingEdge && active()) {
        this.send(EVENT_CHANNELS.blinkEdge, emitted);
      }
    });

    sdk.on(
      'videoOutput',
      (buf, width, height, stride, pixelFormat, timestampUs) => {
        if (!active()) return;

        const now = performance.now();
        if (this.truthStartedAt === 0) this.truthStartedAt = now;
        this.truthFrames += 1;
        this.truthWidth = width;
        this.truthHeight = height;

        const truthElapsed = now - this.truthStartedAt;
        if (truthElapsed >= 1000) {
          const observedFps = (this.truthFrames * 1000) / truthElapsed;
          this.send(EVENT_CHANNELS.captureTruth, {
            width: this.truthWidth,
            height: this.truthHeight,
            observedFps,
          });
          this.truthStartedAt = now;
          this.truthFrames = 0;
        }

        // Preview is intentionally throttled to 5 fps. The native SDK still
        // processes the full camera cadence internally; preview IPC can never
        // become the measurement clock.
        if (now - this.lastPreviewAt < 200) return;
        this.lastPreviewAt = now;

        this.send(EVENT_CHANNELS.frame, {
          data: Uint8Array.from(buf),
          width,
          height,
          stride,
          pixelFormat,
          timestampUs: String(timestampUs),
        });
      },
    );

    sdk.on('error', (code, message, retryable) => {
      if (!active()) return;
      this.terminalError(
        {
          code,
          message,
          retryable: retryable ?? null,
        },
        sdk,
        generation,
      );
    });

    sdk.useCamera(CameraSelection.default, {
      width: 640,
      height: 480,
      fps: 30,
    });

    try {
      sdk.start();
    } catch (error) {
      await this.stop().catch(() => undefined);
      throw error;
    }
  }

  stop(): Promise<void> {
    if (this.stopping) return this.stopping;

    ++this.generation;
    const sdk = this.sdk;
    this.sdk = null;
    this.clearEpoch();

    const teardown = (async () => {
      try {
        if (sdk) await sdk.stopAsync();
      } finally {
        if (sdk) await sdk.destroy();
      }

      this.snapshot = {
        ...this.snapshot,
        processingStatus: 'DISCONNECTED',
      };
    })();

    this.stopping = teardown;
    this.stoppingSettled = false;
    this.stoppingFailure = null;

    teardown.then(
      () => {
        this.stoppingSettled = true;
        this.stoppingFailure = null;
      },
      (error) => {
        this.stoppingSettled = true;
        this.stoppingFailure = error;
      },
    );

    return teardown;
  }
}

export function bindSignalSpecNative(win: BrowserWindow): () => void {
  const session = new NativeSmartSpectraSession(win);

  ipcMain.removeHandler(START_CHANNEL);
  ipcMain.removeHandler(STOP_CHANNEL);

  ipcMain.handle(START_CHANNEL, async (event, apiKey: unknown) => {
    if (event.sender !== win.webContents) {
      throw new Error('Rejected untrusted SignalSpec native start request.');
    }
    await session.start(String(apiKey ?? ''));
    return { ok: true };
  });

  ipcMain.handle(STOP_CHANNEL, async (event) => {
    if (event.sender !== win.webContents) {
      throw new Error('Rejected untrusted SignalSpec native stop request.');
    }
    await session.stop();
    return { released: true };
  });

  const dispose = () => {
    ipcMain.removeHandler(START_CHANNEL);
    ipcMain.removeHandler(STOP_CHANNEL);
    void session.stop().catch(() => undefined);
  };

  win.once('closed', dispose);
  return dispose;
}
