import { beforeEach, describe, expect, it, vi } from 'vitest';

const mock = vi.hoisted(() => ({
  instances: [] as any[],
  stopFailure: null as Error | null,
  destroyFailure: null as Error | null,
}));

vi.mock('electron', () => ({
  BrowserWindow: class {},
  ipcMain: {
    removeHandler: vi.fn(),
    handle: vi.fn(),
  },
}));

vi.mock('@smartspectra/node-sdk/messages', () => ({
  decodeMetrics: (value: unknown) => value,
}));

vi.mock('@smartspectra/node-sdk', () => ({
  CameraSelection: { default: 'default' },
  MetricType: { BLINKING: 'BLINKING' },
  ProcessingStatus: {
    kIdle: 0,
    kRunning: 1,
    kStarting: 2,
    kStopping: 3,
    kError: 4,
  },
  ValidationCode: {
    kOk: 0,
    kFaceNotCentered: 1,
  },
  breathingMetrics: [],
  cardioMetrics: [],
  SmartSpectraSDK: class {
    handlers = new Map<string, Function>();
    stopCalls = 0;
    destroyCalls = 0;

    constructor() {
      mock.instances.push(this);
    }

    on(name: string, callback: Function) {
      this.handlers.set(name, callback);
    }

    emit(name: string, ...args: unknown[]) {
      this.handlers.get(name)?.(...args);
    }

    useCamera() {}
    start() {}

    async stopAsync() {
      this.stopCalls += 1;
      if (mock.stopFailure) throw mock.stopFailure;
    }

    async destroy() {
      this.destroyCalls += 1;
      if (mock.destroyFailure) throw mock.destroyFailure;
    }
  },
}));

import { NativeSmartSpectraSession } from '../apps/studio/electron/nativeSmartSpectra';
import { SignalRuntimeEngine } from '../packages/runtime/src/index';
import { snapshotToRuntimeObservation } from '../apps/studio/src/runtimeBridge';
import { HERO_ARTIFACT } from '../apps/studio/src/hero';

function windowDouble() {
  const sent: Array<{ channel: string; payload: any }> = [];
  const webContents = {
    isDestroyed: () => false,
    send: (channel: string, payload: any) => {
      sent.push({ channel, payload: structuredClone(payload) });
    },
  };

  return {
    sent,
    win: {
      isDestroyed: () => false,
      webContents,
    } as any,
  };
}

function lastPayload(
  sent: Array<{ channel: string; payload: any }>,
  channel: string,
) {
  return sent.filter((entry) => entry.channel === channel).at(-1)?.payload;
}

async function flush() {
  for (let i = 0; i < 16; i += 1) await Promise.resolve();
}

beforeEach(() => {
  mock.instances.length = 0;
  mock.stopFailure = null;
  mock.destroyFailure = null;
});

describe('native main terminal-error freshness boundary', () => {
  it('kError clears cached observations, emits terminal error, tears down, and ignores stale kRunning', async () => {
    const { sent, win } = windowDouble();
    const session = new NativeSmartSpectraSession(win);
    const runtime = new SignalRuntimeEngine();

    await session.start('audit-placeholder');
    const sdk = mock.instances[0];

    sdk.emit('processingStatus', 1);
    sdk.emit('validationStatus', 0, 0, 'Hold still and record.');
    sdk.emit('metrics', {
      cardio: {
        pulseRate: [
          { value: 72, confidence: 40, stable: true, timestamp: '1' },
        ],
        hrv: [
          {
            rmssd: 30,
            meanNn: 800,
            sdnn: 40,
            baevsky: 100,
            confidence: 20,
            stable: true,
            timestamp: '1',
          },
        ],
      },
      breathing: {
        rate: [
          { value: 12, confidence: 35, stable: true, timestamp: '1' },
        ],
      },
      face: {
        blinking: [{ detected: false }],
      },
    });

    let snapshot = lastPayload(sent, 'signalspec:native:snapshot');
    runtime.update(snapshotToRuntimeObservation(snapshot));

    expect(runtime.getState('cardio.pulseRate')).toBe('ARMED');
    expect(runtime.getState('breathing.rate')).toBe('ARMED');
    expect(runtime.getState('cardio.hrv')).toBe('ARMED');

    sdk.emit('processingStatus', 4);
    await flush();

    snapshot = lastPayload(sent, 'signalspec:native:snapshot');

    expect(snapshot.processingStatus).toBe('ERROR');
    expect(snapshot.validation.code).toBe('UNKNOWN');
    expect(snapshot.pulse.sample).toBeNull();
    expect(snapshot.breathing.sample).toBeNull();
    expect(snapshot.hrv.sample).toBeNull();

    runtime.update(snapshotToRuntimeObservation(snapshot));
    expect(runtime.getState('cardio.pulseRate')).toBe('ERROR');

    const errorEvents = sent.filter(
      (entry) => entry.channel === 'signalspec:native:error',
    );
    expect(errorEvents).toHaveLength(1);

    expect(sdk.stopCalls).toBe(1);
    expect(sdk.destroyCalls).toBe(1);

    const snapshotsAfterError = sent.filter(
      (entry) => entry.channel === 'signalspec:native:snapshot',
    ).length;

    // Old SDK callbacks after terminal invalidation are inert.
    sdk.emit('processingStatus', 1);
    sdk.emit('validationStatus', 0, 0, 'stale');
    sdk.emit('metrics', {
      cardio: {
        pulseRate: [{ value: 99, confidence: 99 }],
      },
    });

    expect(
      sent.filter((entry) => entry.channel === 'signalspec:native:snapshot')
        .length,
    ).toBe(snapshotsAfterError);

    const decision = runtime.evaluate(HERO_ARTIFACT, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(decision.decision).toBe('BLOCK');
    expect(decision.reason).toBe('BLOCK_SESSION_NOT_RUNNING');
  });

  it('duplicate SDK error after kError cannot notify or tear down twice', async () => {
    const { sent, win } = windowDouble();
    const session = new NativeSmartSpectraSession(win);

    await session.start('audit-placeholder');
    const sdk = mock.instances[0];

    sdk.emit('processingStatus', 1);
    sdk.emit('processingStatus', 4);
    sdk.emit('error', 14, 'duplicate terminal error', true);

    await flush();

    expect(
      sent.filter((entry) => entry.channel === 'signalspec:native:error'),
    ).toHaveLength(1);
    expect(sdk.stopCalls).toBe(1);
    expect(sdk.destroyCalls).toBe(1);
  });

  it('a renderer Stop joins the exact automatic terminal teardown result', async () => {
    const { win } = windowDouble();
    const session = new NativeSmartSpectraSession(win);

    await session.start('audit-placeholder');
    const sdk = mock.instances[0];

    sdk.emit('processingStatus', 1);
    sdk.emit('processingStatus', 4);

    await session.stop();

    expect(sdk.stopCalls).toBe(1);
    expect(sdk.destroyCalls).toBe(1);
  });

  it('clean terminal teardown permits a fresh explicit retry', async () => {
    const { win } = windowDouble();
    const session = new NativeSmartSpectraSession(win);

    await session.start('audit-placeholder');
    const first = mock.instances[0];

    first.emit('processingStatus', 1);
    first.emit('processingStatus', 4);
    await session.stop();

    await session.start('audit-placeholder-2');

    expect(mock.instances).toHaveLength(2);
  });

  it('failed terminal teardown is preserved and blocks unsafe retry', async () => {
    const { win } = windowDouble();
    const session = new NativeSmartSpectraSession(win);

    mock.stopFailure = new Error('stop failed');

    await session.start('audit-placeholder');
    const sdk = mock.instances[0];

    sdk.emit('processingStatus', 1);
    sdk.emit('processingStatus', 4);

    await expect(session.stop()).rejects.toThrow('stop failed');
    expect(sdk.destroyCalls).toBe(1);

    await expect(
      session.start('audit-placeholder-2'),
    ).rejects.toThrow(/teardown failed/i);
  });
});
