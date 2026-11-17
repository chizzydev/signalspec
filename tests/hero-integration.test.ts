import { describe, expect, it } from 'vitest';

import { SignalRuntimeEngine } from '../packages/runtime/src/index';
import {
  applyHeroDecision,
  HERO_ARTIFACT,
} from '../apps/studio/src/hero';

describe('B5 hero integration', () => {
  it('blocks the real hero action while pulse is warming', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update({
      session: 'RUNNING',
      validationCode: 'kOk',
      signals: {},
    });

    const decision = runtime.evaluate(HERO_ARTIFACT, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(decision.decision).toBe('BLOCK');
    expect(applyHeroDecision(decision, 0)).toBe(0);
  });

  it('advances only from an ALLOW receipt after pulse becomes armed', () => {
    const runtime = new SignalRuntimeEngine();
    runtime.update({
      session: 'RUNNING',
      validationCode: 'kOk',
      signals: {
        'cardio.pulseRate': {
          present: true,
          confidence: 76.6,
        },
      },
    });

    const decision = runtime.evaluate(HERO_ARTIFACT, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(decision.decision).toBe('ALLOW');
    expect(applyHeroDecision(decision, 0)).toBe(1);
  });

  it('cannot advance from a blocked receipt during suspension', () => {
    const runtime = new SignalRuntimeEngine();

    runtime.update({
      session: 'RUNNING',
      validationCode: 'kOk',
      signals: {
        'cardio.pulseRate': { present: true, confidence: 50 },
      },
    });

    runtime.update({
      session: 'RUNNING',
      validationCode: 'kFrameRateTooLow',
      signals: {
        'cardio.pulseRate': { present: true, confidence: 50 },
      },
    });

    const decision = runtime.evaluate(HERO_ARTIFACT, {
      source: 'face.blinking',
      operator: 'rising-edge',
    });

    expect(decision.decision).toBe('BLOCK');
    expect(applyHeroDecision(decision, 0)).toBe(0);
  });
});
