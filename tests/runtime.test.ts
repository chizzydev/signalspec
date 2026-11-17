import { describe, expect, it } from 'vitest';

import { compileRule } from '../packages/compiler/src/index';
import { SignalRuntimeEngine } from '../packages/runtime/src/index';

const hero = compileRule({
  id: 'pulse-gated-blink',
  event: {
    source: 'face.blinking',
    operator: 'rising-edge',
  },
  when: [{ signal: 'cardio.pulseRate' }],
  action: {
    type: 'advance-card',
    target: 'demoDeck',
  },
});

function running(
  validationCode: string,
  pulse?: { present: boolean; confidence: number | null },
  hrv?: { present: boolean; confidence: number | null },
) {
  return {
    session: 'RUNNING' as const,
    validationCode,
    signals: {
      ...(pulse ? { 'cardio.pulseRate': pulse } : {}),
      ...(hrv ? { 'cardio.hrv': hrv } : {}),
    },
  };
}

describe('B4 runtime state machine', () => {
  it('starts disconnected', () => {
    const runtime = new SignalRuntimeEngine();
    expect(runtime.getState('cardio.pulseRate')).toBe('DISCONNECTED');
  });

  it('transitions to WARMING_UP when running without a sample', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update(running('kOk'));

    expect(runtime.getState('cardio.pulseRate')).toBe('WARMING_UP');
  });

  it('uses PRESENT_UNREADY when a sample exists with confidence zero', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update(
      running('kOk', undefined, { present: true, confidence: 0 }),
    );

    expect(runtime.getState('cardio.hrv')).toBe('PRESENT_UNREADY');
  });

  it('arms from actual positive confidence, not elapsed time', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update(
      running('kOk', { present: true, confidence: 37.4 }),
    );

    expect(runtime.getState('cardio.pulseRate')).toBe('ARMED');
  });

  it('suspends an already-armed rolling signal when capture becomes invalid', () => {
    const runtime = new SignalRuntimeEngine();

    runtime.update(
      running('kOk', { present: true, confidence: 37.4 }),
    );
    expect(runtime.getState('cardio.pulseRate')).toBe('ARMED');

    runtime.update(
      running('kFrameRateTooLow', { present: true, confidence: 40 }),
    );
    expect(runtime.getState('cardio.pulseRate')).toBe('SUSPENDED');
  });

  it('re-arms after validation recovery', () => {
    const runtime = new SignalRuntimeEngine();

    runtime.update(
      running('kOk', { present: true, confidence: 37.4 }),
    );
    runtime.update(
      running('kFaceNotCentered', { present: true, confidence: 40 }),
    );
    expect(runtime.getState('cardio.pulseRate')).toBe('SUSPENDED');

    runtime.update(
      running('kOk', { present: true, confidence: 42 }),
    );
    expect(runtime.getState('cardio.pulseRate')).toBe('ARMED');
  });

  it('does not claim SUSPENDED before the signal has ever armed', () => {
    const runtime = new SignalRuntimeEngine();

    runtime.update(
      running('kChestNotVisible', { present: true, confidence: 50 }),
    );

    expect(runtime.getState('cardio.pulseRate')).toBe('PRESENT_UNREADY');
  });

  it('preserves native blink availability while slow-signal guards block the action', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update(running('kOk'));

    expect(runtime.getState('face.blinking')).toBe('ARMED');

    const decision = runtime.evaluate(hero, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(decision.decision).toBe('BLOCK');
    expect(decision.reason).toBe(
      'BLOCK_SIGNAL_NOT_ARMED:cardio.pulseRate:WARMING_UP',
    );
    expect(decision.action).toBeNull();
  });

  it('allows the exact same event after pulse becomes armed', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update(
      running('kOk', { present: true, confidence: 76.6 }),
    );

    const decision = runtime.evaluate(hero, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(decision.decision).toBe('ALLOW');
    expect(decision.reason).toBe('ALLOWED');
    expect(decision.action).toEqual({
      type: 'advance-card',
      target: 'demoDeck',
    });
    expect(decision.artifactSha256).toBe(hero.digest.value);
  });

  it('blocks an armed signal when its validation contract is suspended', () => {
    const runtime = new SignalRuntimeEngine();

    runtime.update(
      running('kOk', { present: true, confidence: 60 }),
    );
    runtime.update(
      running('kFrameRateTooLow', { present: true, confidence: 60 }),
    );

    const decision = runtime.evaluate(hero, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(runtime.getState('cardio.pulseRate')).toBe('SUSPENDED');
    expect(decision.decision).toBe('BLOCK');
    expect(decision.reason).toContain('SUSPENDED');
  });

  it('resets lifecycle memory on disconnect', () => {
    const runtime = new SignalRuntimeEngine();

    runtime.update(
      running('kOk', { present: true, confidence: 60 }),
    );
    runtime.update({
      session: 'DISCONNECTED',
      validationCode: 'UNKNOWN',
      signals: {},
    });

    expect(runtime.getState('cardio.pulseRate')).toBe('DISCONNECTED');

    runtime.update(
      running('kFrameRateTooLow', { present: true, confidence: 60 }),
    );
    expect(runtime.getState('cardio.pulseRate')).toBe('PRESENT_UNREADY');
  });
});
