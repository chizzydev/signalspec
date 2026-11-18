import { beforeEach, describe, expect, it, vi } from 'vitest';

import { SmartSpectraRendererAdapter } from '../packages/smartspectra-adapter/src/index';
import { StudioSessionController } from '../apps/studio/src/session';
import { SignalRuntimeEngine } from '../packages/runtime/src/index';
import { snapshotToRuntimeObservation } from '../apps/studio/src/runtimeBridge';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

function initialSnapshot() {
  return {
    processingStatus: 'kRunning',
    validation: { code: 'kOk', hint: null },
    pulse: { state: 'WARMING_UP', sample: null },
    breathing: { state: 'WARMING_UP', sample: null },
    hrv: { state: 'WARMING_UP', sample: null },
    blinkCount: 0,
    telemetryEnabled: false as const,
    updatedAt: new Date(0).toISOString(),
  };
}

class FakeBridge {
  nextId = 1;
  listeners = new Map<number, { event: string; callback: (payload: any) => void }>();
  startGate: Promise<void> | null = null;
  stopGate: Promise<void> | null = null;
  starts = 0;
  stops = 0;

  async start(_key: string) {
    this.starts += 1;
    if (this.startGate) await this.startGate;
    return { ok: true as const };
  }

  async stop() {
    this.stops += 1;
    if (this.stopGate) await this.stopGate;
    return { released: true };
  }

  subscribe(event: string, callback: (payload: any) => void) {
    const id = this.nextId++;
    this.listeners.set(id, { event, callback });
    return id;
  }

  unsubscribe(id: number) {
    this.listeners.delete(id);
  }

  emit(event: string, payload: any) {
    for (const listener of this.listeners.values()) {
      if (listener.event === event) listener.callback(payload);
    }
  }
}

let bridge: FakeBridge;

beforeEach(() => {
  bridge = new FakeBridge();
  vi.stubGlobal('window', { signalspecNative: bridge });
});

describe('native adapter lifecycle', () => {
  it('cancels a pending native start and ignores stale callbacks', async () => {
    const gate = deferred<void>();
    bridge.startGate = gate.promise;

    const onSnapshot = vi.fn();
    const adapter = new SmartSpectraRendererAdapter('test-placeholder', {
      onSnapshot,
    });

    const pending = adapter.start();
    const rejected = expect(pending).rejects.toThrow(/cancelled/);

    await Promise.resolve();
    await adapter.destroy();

    bridge.emit('snapshot', initialSnapshot());
    gate.resolve();
    await rejected;

    expect(onSnapshot).not.toHaveBeenCalled();
    expect(bridge.stops).toBeGreaterThanOrEqual(1);
    await expect(adapter.start()).rejects.toThrow(/destroyed/);
  });

  it('forwards snapshot, frame and capture truth only while active', async () => {
    const onSnapshot = vi.fn();
    const onFrame = vi.fn();
    const onCaptureTruth = vi.fn();

    const adapter = new SmartSpectraRendererAdapter('test-placeholder', {
      onSnapshot,
      onFrame,
      onCaptureTruth,
    });

    await adapter.start();

    bridge.emit('snapshot', initialSnapshot());
    bridge.emit('frame', {
      data: new Uint8Array([1, 2, 3]),
      width: 1,
      height: 1,
      stride: 3,
      pixelFormat: 0,
      timestampUs: '1',
    });
    bridge.emit('captureTruth', {
      width: 640,
      height: 480,
      observedFps: 30,
    });

    expect(onSnapshot).toHaveBeenCalledOnce();
    expect(onFrame).toHaveBeenCalledOnce();
    expect(onCaptureTruth).toHaveBeenCalledOnce();

    await adapter.destroy();

    bridge.emit('snapshot', initialSnapshot());
    expect(onSnapshot).toHaveBeenCalledOnce();
  });

  it('preserves runtime freshness after a native processing epoch reset', async () => {
    const runtime = new SignalRuntimeEngine();
    const adapter = new SmartSpectraRendererAdapter('test-placeholder', {
      onSnapshot: (snapshot) =>
        runtime.update(snapshotToRuntimeObservation(snapshot)),
    });

    await adapter.start();

    const armed = initialSnapshot();
    armed.pulse = {
      state: 'ARMED',
      sample: {
        value: 70,
        confidence: 20,
        stable: true,
        timestamp: '1',
      },
    };

    bridge.emit('snapshot', armed);
    expect(runtime.getState('cardio.pulseRate')).toBe('ARMED');

    bridge.emit('snapshot', {
      ...initialSnapshot(),
      processingStatus: 'kStarting',
      validation: { code: 'UNKNOWN', hint: null },
    });

    expect(runtime.getState('cardio.pulseRate')).toBe('DISCONNECTED');

    bridge.emit('snapshot', initialSnapshot());
    expect(runtime.getState('cardio.pulseRate')).toBe('WARMING_UP');

    await adapter.destroy();
  });
});

describe('Studio terminal cleanup and retry barrier', () => {
  it('waits for native teardown before release PASS and retry', async () => {
    const stopGate = deferred<void>();

    const factory = (key: string, handlers: any) =>
      new SmartSpectraRendererAdapter(key, handlers);

    const controller = new StudioSessionController(factory);
    const phases: string[] = [];
    const releases: boolean[] = [];

    const handlers = {
      onConsentRequired: vi.fn(),
      onPhase: (phase: string) => phases.push(phase),
      onCameraRelease: (released: boolean) => releases.push(released),
    };

    await controller.start('test-placeholder', handlers);

    bridge.stopGate = stopGate.promise;
    const stopping = controller.stop();

    expect(phases.at(-1)).toBe('STOPPING');
    expect(releases).toEqual([]);

    await expect(
      controller.start('test-placeholder', handlers),
    ).rejects.toThrow(/active|stopping/i);

    stopGate.resolve();
    await stopping;

    expect(releases).toEqual([true]);
    expect(phases.at(-1)).toBe('OFFLINE');
    expect(controller.activeAdapter).toBeNull();
  });

  it('routes a native terminal error through the same cleanup barrier', async () => {
    const controller = new StudioSessionController();
    const phases: string[] = [];
    const releases: boolean[] = [];

    await controller.start('test-placeholder', {
      onConsentRequired: vi.fn(),
      onPhase: (phase) => phases.push(phase),
      onCameraRelease: (released) => releases.push(released),
    });

    bridge.emit('error', {
      code: 14,
      message: 'Sustained low frame rate',
      retryable: true,
    });

    for (let i = 0; i < 8; i++) await Promise.resolve();

    expect(phases).toContain('STOPPING');
    expect(phases.at(-1)).toBe('OFFLINE');
    expect(releases).toEqual([true]);
  });
});
