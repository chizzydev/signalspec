import {
  SmartSpectraSDK,
  MetricType,
  ProcessingStatus,
  ValidationCode,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk/renderer';
import { decodeMetrics } from '@smartspectra/node-sdk/messages';

import type {
  AdapterError,
  HrvSignalSample,
  NumericSignalSample,
  SmartSpectraSnapshot,
} from '@signalspec/schema';
import { observedState } from './state';

export interface SmartSpectraAdapterHandlers {
  onStream?: (stream: MediaStream) => void;
  onSnapshot?: (snapshot: SmartSpectraSnapshot) => void;
  onBlinkEdge?: (snapshot: SmartSpectraSnapshot) => void;
  onError?: (error: AdapterError) => void;
}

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

export class SmartSpectraRendererAdapter {
  readonly requestedMetrics = [
    ...breathingMetrics,
    ...cardioMetrics,
    MetricType.BLINKING,
  ];

  private sdk: SmartSpectraSDK | null = null;
  private ownedStream: MediaStream | null = null;
  private handlers: SmartSpectraAdapterHandlers;
  private destroyed = false;
  private generation = 0;
  private cleanup: Promise<void> | null = null;
  private lastBlinkDetected = false;
  private blinkCount = 0;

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

  constructor(
    private apiKey: string,
    handlers: SmartSpectraAdapterHandlers = {},
  ) {
    this.handlers = handlers;
  }

  get currentSnapshot(): SmartSpectraSnapshot {
    return structuredClone(this.snapshot);
  }

  private emitSnapshot(): SmartSpectraSnapshot {
    this.snapshot = {
      ...this.snapshot,
      blinkCount: this.blinkCount,
      updatedAt: new Date().toISOString(),
    };
    const clone = this.currentSnapshot;
    this.handlers.onSnapshot?.(clone);
    return clone;
  }

  async start(): Promise<void> {
    if (this.destroyed) throw new Error('Adapter has already been destroyed.');
    if (this.sdk || this.cleanup) throw new Error('Adapter session is already active or stopping.');
    const generation = ++this.generation;

    const sdk = new SmartSpectraSDK({
      apiKey: this.apiKey,
      requestedMetrics: this.requestedMetrics,
      enableTelemetry: false,
    });
    this.sdk = sdk;

    const active = () => !this.destroyed && this.generation === generation && this.sdk === sdk;
    try {
      // Host-owned capture must be released even if acquisition finishes after Cancel.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, min: 25 },
        },
      });
      if (!active()) {
        for (const track of stream.getTracks()) track.stop();
        throw new Error('Adapter start cancelled.');
      }
      this.ownedStream = stream;
      this.handlers.onStream?.(stream);
      if (!active()) throw new Error('Adapter start cancelled.');
      sdk.useMediaStream(stream);

      this.snapshot = {
        ...this.snapshot,
        processingStatus: 'STARTING',
        pulse: { state: 'WARMING_UP', sample: null },
        breathing: { state: 'WARMING_UP', sample: null },
        hrv: { state: 'WARMING_UP', sample: null },
      };
      this.emitSnapshot();

      sdk.on('streamAvailable', (sdkStream) => {
        if (!active()) return;
        if (!this.ownedStream) this.handlers.onStream?.(sdkStream);
      });

      sdk.on('processingStatus', (status) => {
        if (!active()) return;
        const name = enumName(
          ProcessingStatus as unknown as Record<string, unknown>,
          status,
        );
        if (name === 'kError') {
          this.terminalError({ code: 'kError', message: 'SmartSpectra processing entered kError.', retryable: null });
          return;
        }
        // Any non-running processing boundary ends the observation epoch.
        // Recovery needs fresh validation and rolling samples, never a timer.
        if (name !== 'kRunning') this.clearEpoch();
        this.snapshot = {
          ...this.snapshot,
          processingStatus: name,
        };
        this.emitSnapshot();
      });

      sdk.on('validationStatus', (code, _timestampUs, hint) => {
        if (!active()) return;
        if (this.snapshot.processingStatus !== 'kRunning') return;
        const name = enumName(
          ValidationCode as unknown as Record<string, unknown>,
          code,
        );
        this.snapshot = {
          ...this.snapshot,
          validation: {
            code: name,
            hint: hint ?? null,
          },
        };
        this.emitSnapshot();
      });

      sdk.on('metrics', (buffer) => {
        if (!active()) return;
        if (this.snapshot.processingStatus !== 'kRunning') return;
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
            state: observedState(Boolean(pulse), pulse?.confidence),
            sample: pulse,
          },
          breathing: {
            state: observedState(Boolean(breathing), breathing?.confidence),
            sample: breathing,
          },
          hrv: {
            state: observedState(Boolean(hrv), hrv?.confidence),
            sample: hrv,
          },
        };

        // Snapshot reaches the runtime first; then the event is evaluated against
        // the freshest pulse/validation observation from the same metrics turn.
        const emitted = this.emitSnapshot();
        if (blinkRisingEdge && active()) this.handlers.onBlinkEdge?.(emitted);
      });

      sdk.on('error', (code, message, retryable) => {
        if (!active()) return;
        this.terminalError({ code, message, retryable: retryable ?? null });
      });

      if (!active()) throw new Error('Adapter start cancelled.');
      await sdk.start();
      if (!active()) throw new Error('Adapter start cancelled.');
    } catch (error) {
      await this.destroy().catch(() => undefined);
      throw error;
    }
  }

  private terminalError(error: AdapterError): void {
    this.snapshot = { ...this.snapshot, processingStatus: 'ERROR',
      pulse: { ...this.snapshot.pulse, state: 'ERROR' },
      breathing: { ...this.snapshot.breathing, state: 'ERROR' },
      hrv: { ...this.snapshot.hrv, state: 'ERROR' } };
    this.emitSnapshot();
    // Terminal errors join exactly the same invalidation/teardown as Cancel.
    void this.destroy().catch(() => undefined);
    this.handlers.onError?.(error);
  }

  private clearEpoch(): void {
    this.lastBlinkDetected = false;
    this.snapshot = { ...this.snapshot,
      validation: { code: 'UNKNOWN', hint: null },
      pulse: { state: 'DISCONNECTED', sample: null },
      breathing: { state: 'DISCONNECTED', sample: null },
      hrv: { state: 'DISCONNECTED', sample: null },
    };
  }

  stop(): Promise<void> {
    // Invalidate before any await, including when camera permission is pending.
    ++this.generation;
    for (const track of this.ownedStream?.getTracks() ?? []) track.stop();
    this.ownedStream = null;
    if (this.cleanup) return this.cleanup;
    const sdk = this.sdk;
    this.sdk = null;
    this.clearEpoch();
    this.snapshot.processingStatus = 'DISCONNECTED';
    this.emitSnapshot();
    this.cleanup = (async () => {
      try { if (sdk) await sdk.stop(); }
      finally { sdk?.destroy(); }
    })().finally(() => { this.cleanup = null; });
    return this.cleanup;
  }

  destroy(): Promise<void> {
    this.destroyed = true;
    this.apiKey = '';
    return this.stop();
  }

}

export { observedState } from './state';
export type {
  AdapterError,
  HrvSignalSample,
  NumericSignalSample,
  SmartSpectraSnapshot,
} from '@signalspec/schema';
