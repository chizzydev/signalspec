import { beforeEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ instances: [] as any[], startGate: null as Promise<void> | null, stopGate: null as Promise<void> | null }));
vi.mock('@smartspectra/node-sdk/renderer', () => ({
  SmartSpectraSDK: class {
    handlers = new Map<string, Function>(); destroyed = false;
    constructor() { mock.instances.push(this); }
    on(name: string, fn: Function) { this.handlers.set(name, fn); }
    emit(name: string, ...args: unknown[]) { this.handlers.get(name)?.(...args); }
    useMediaStream() {}
    async start() { if (mock.startGate) await mock.startGate; this.emit('processingStatus', 1); }
    async stop() { if (mock.stopGate) await mock.stopGate; }
    destroy() { this.destroyed = true; }
  },
  MetricType: { BLINKING: 1 }, ProcessingStatus: { kRunning: 1, kStopped: 2, kError: 3 }, ValidationCode: { kOk: 0, kFaceNotCentered: 1 }, breathingMetrics: [], cardioMetrics: [],
}));
vi.mock('@smartspectra/node-sdk/messages', () => ({ decodeMetrics: (value: unknown) => value }));
import { SmartSpectraRendererAdapter } from '../packages/smartspectra-adapter/src/index';
import { StudioSessionController } from '../apps/studio/src/session';
import { SignalRuntimeEngine } from '../packages/runtime/src/index';
import { snapshotToRuntimeObservation } from '../apps/studio/src/runtimeBridge';
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(r => { resolve = r; }); return { promise, resolve }; }
function camera() {
  const track = { readyState: 'live', stop: vi.fn(function(this: any) { this.readyState = 'ended'; }), getSettings: () => ({ width: 640, height: 480, frameRate: 30 }) };
  return { track, stream: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream };
}
async function flush() { for (let i = 0; i < 12; i++) await Promise.resolve(); }
beforeEach(() => { mock.instances.length = 0; mock.startGate = null; mock.stopGate = null; });
describe('adapter cancellation and processing epochs', () => {
  it('releases a camera acquired after destroy, with no surviving session', async () => {
    const acquisition = deferred<MediaStream>(); const cam = camera(); const onStream = vi.fn(); const onSnapshot = vi.fn();
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => acquisition.promise } });
    const adapter = new SmartSpectraRendererAdapter('test-placeholder', { onStream, onSnapshot });
    const pending = adapter.start(); const rejected = expect(pending).rejects.toThrow(/cancelled/);
    await adapter.destroy(); const snapshotsAfterCancel = onSnapshot.mock.calls.length;
    acquisition.resolve(cam.stream); await rejected;
    expect(cam.track.stop).toHaveBeenCalledOnce(); expect(mock.instances[0].destroyed).toBe(true);
    expect(onStream).not.toHaveBeenCalled();
    mock.instances[0].emit('processingStatus', 1); expect(onSnapshot).toHaveBeenCalledTimes(snapshotsAfterCancel + 1);
    await adapter.destroy(); expect(cam.track.stop).toHaveBeenCalledOnce();
    await expect(adapter.start()).rejects.toThrow(/destroyed/);
  });
  it('rejects a cancelled SDK-start continuation and ignores old callbacks', async () => {
    const cam = camera(); const gate = deferred<void>(); mock.startGate = gate.promise;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => cam.stream } });
    const onBlinkEdge = vi.fn(); const adapter = new SmartSpectraRendererAdapter('test-placeholder', { onBlinkEdge });
    const pending = adapter.start(); const rejected = expect(pending).rejects.toThrow(/cancelled/); await flush();
    await adapter.destroy(); gate.resolve(); await rejected;
    mock.instances[0].emit('metrics', { face: { blinking: [{ detected: true }] } });
    expect(cam.track.readyState).toBe('ended'); expect(onBlinkEdge).not.toHaveBeenCalled();
  });
  it('clears all rolling observations, validation, and blink memory across a processing epoch', async () => {
    const cam = camera(); vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => cam.stream } });
    const runtime = new SignalRuntimeEngine(); const onBlinkEdge = vi.fn();
    const adapter = new SmartSpectraRendererAdapter('test-placeholder', { onSnapshot: s => runtime.update(snapshotToRuntimeObservation(s)), onBlinkEdge });
    await adapter.start(); const sdk = mock.instances[0]; sdk.emit('validationStatus', 0);
    const packet = { cardio: { pulseRate: [{ value: 70, confidence: 20 }], hrv: [{ rmssd: 30, confidence: 10 }] }, breathing: { rate: [{ value: 12, confidence: 40 }] }, face: { blinking: [{ detected: true }] } };
    sdk.emit('metrics', packet);
    for (const id of ['cardio.pulseRate', 'breathing.rate', 'cardio.hrv'] as const) expect(runtime.getState(id)).toBe('ARMED');
    sdk.emit('processingStatus', 2); expect(runtime.getState('cardio.pulseRate')).toBe('DISCONNECTED');
    sdk.emit('metrics', packet); sdk.emit('validationStatus', 0); // ignored while stopped
    sdk.emit('processingStatus', 1);
    for (const id of ['cardio.pulseRate', 'breathing.rate', 'cardio.hrv'] as const) expect(runtime.getState(id)).toBe('WARMING_UP');
    expect(adapter.currentSnapshot.validation.code).toBe('UNKNOWN');
    sdk.emit('validationStatus', 0); expect(runtime.getState('cardio.pulseRate')).toBe('WARMING_UP');
    sdk.emit('metrics', packet);
    for (const id of ['cardio.pulseRate', 'breathing.rate', 'cardio.hrv'] as const) expect(runtime.getState(id)).toBe('ARMED');
    expect(onBlinkEdge).toHaveBeenCalledTimes(2); await adapter.destroy();
  });
});
describe('Studio terminal cleanup and retry barrier', () => {
  it.each(['error', 'kError'])('ends tracks, clears ref/stream, resets consent, blocks overlapping retry, and isolates old callbacks after %s', async failure => {
    const first = camera(); const second = camera(); let next = first;
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: async () => next.stream } });
    const controller = new StudioSessionController(); const gate = deferred<void>();
    let consent = true; let stream: MediaStream | null = null; const phases: string[] = []; const snapshots = vi.fn(); const blinks = vi.fn();
    const handlers = { onConsentRequired: () => { consent = false; }, onPhase: (phase: string) => { phases.push(phase); }, onStream: (value: MediaStream | null) => { stream = value; }, onSnapshot: snapshots, onBlinkEdge: blinks };
    await controller.start('test-placeholder', handlers); expect(stream).toBe(first.stream);
    const old = mock.instances[0]; mock.stopGate = gate.promise;
    if (failure === 'error') old.emit('error', 'TEST_ERROR', 'test error', false); else old.emit('processingStatus', 3);
    await flush(); expect(first.track.readyState).toBe('ended'); expect(consent).toBe(false);
    expect(phases.at(-1)).toBe('STOPPING'); expect(controller.activeAdapter).not.toBeNull();
    await expect(controller.start('test-placeholder', handlers)).rejects.toThrow(/still stopping/);
    gate.resolve(); await controller.stop(); expect(controller.activeAdapter).toBeNull(); expect(stream).toBeNull(); expect(phases.at(-1)).toBe('OFFLINE');
    mock.stopGate = null; next = second; consent = true; await controller.start('test-placeholder', handlers);
    const count = snapshots.mock.calls.length; old.emit('processingStatus', 1); old.emit('metrics', { face: { blinking: [{ detected: true }] } }); old.emit('error', 1, 'obsolete', false);
    expect(snapshots).toHaveBeenCalledTimes(count); expect(blinks).not.toHaveBeenCalled(); expect(stream).toBe(second.stream); expect(consent).toBe(true);
    await controller.stop(); expect(second.track.readyState).toBe('ended');
  });
});
