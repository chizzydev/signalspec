import { describe, expect, it, vi } from 'vitest';
import { TrialWindow, earlyTrialPass, type TrialReceipt } from '../apps/runner/src/trial';
const valid: TrialReceipt = { trial: 'EARLY', processingEpoch: 1, trialOpenedAt: 100, eventAt: 101, pulseState: 'WARMING_UP', validation: 'kOk', decision: 'BLOCK', reason: 'BLOCK_SIGNAL_NOT_ARMED:cardio.pulseRate:WARMING_UP', action: null, actionExecuted: false, artifactSha256: 'test-sha' };
describe('deliberate after-GO trial boundary', () => {
  it('ignores countdown blinks, pre-GO timestamps and other epochs; consumes exactly one event', () => {
    const window = new TrialWindow(() => 100); const evaluate = vi.fn(); const execute = vi.fn();
    const blink = (epoch: number, at: number) => { if (!window.accept(epoch, at)) return; evaluate(); execute(); };
    for (const at of [97, 98, 99]) blink(1, at);
    expect(evaluate).not.toHaveBeenCalled(); expect(execute).not.toHaveBeenCalled();
    window.open('EARLY', { epoch: 1, pulseState: 'WARMING_UP', validation: 'kOk' });
    blink(1, 99); blink(0, 101); expect(evaluate).not.toHaveBeenCalled();
    blink(1, 101); blink(1, 102); expect(evaluate).toHaveBeenCalledOnce(); expect(execute).toHaveBeenCalledOnce();
  });
  it.each(['ARMED', 'SUSPENDED', 'PRESENT_UNREADY', 'DISCONNECTED'] as const)('requires restart if early opens in %s', pulseState => {
    expect(() => new TrialWindow().open('EARLY', { epoch: 1, pulseState, validation: 'kOk' })).toThrow(/RESTART_REQUIRED/);
  });
  it('rejects invalid capture at early trial opening', () => {
    expect(() => new TrialWindow().open('EARLY', { epoch: 1, pulseState: 'WARMING_UP', validation: 'kFaceNotCentered' })).toThrow(/RESTART_REQUIRED/);
  });
  it('accepts only the specified warm-up BLOCK semantics', () => {
    expect(earlyTrialPass(valid, 'test-sha')).toBe(true);
    for (const patch of [ { pulseState: 'SUSPENDED' }, { validation: 'kFaceNotCentered' }, { eventAt: 99 }, { reason: 'BLOCK_EVENT_MISMATCH' }, { decision: 'ALLOW' as const }, { actionExecuted: true }, { action: { type: 'advance-card' } }, { artifactSha256: 'wrong' }, { trial: 'ARMED' as const } ]) {
      expect(earlyTrialPass({ ...valid, ...patch }, 'test-sha')).toBe(false);
    }
  });
});
