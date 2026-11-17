import { describe, expect, it } from 'vitest';

import {
  advanceHrvWitness,
  initialHrvWitnessState,
} from '../apps/studio/src/hrvWitness';

describe('B1 final HRV witness state', () => {
  it('does not arm from elapsed time alone', () => {
    const state = advanceHrvWitness(initialHrvWitnessState, {
      elapsedMs: 120_000,
      runtimeState: 'WARMING_UP',
      validationCode: 'kOk',
      samplePresent: false,
      confidence: null,
    });

    expect(state.pass).toBe(false);
    expect(state.firstArmedMs).toBeNull();
  });

  it('records a present-but-unready HRV object without calling it armed', () => {
    const state = advanceHrvWitness(initialHrvWitnessState, {
      elapsedMs: 38_000,
      runtimeState: 'PRESENT_UNREADY',
      validationCode: 'kOk',
      samplePresent: true,
      confidence: 0,
    });

    expect(state.firstPresentMs).toBe(38_000);
    expect(state.firstPresentUnreadyMs).toBe(38_000);
    expect(state.pass).toBe(false);
  });

  it('confirms HRV only from ARMED + kOk + positive confidence', () => {
    const state = advanceHrvWitness(initialHrvWitnessState, {
      elapsedMs: 67_000,
      runtimeState: 'ARMED',
      validationCode: 'kOk',
      samplePresent: true,
      confidence: 26.5,
    });

    expect(state.firstArmedMs).toBe(67_000);
    expect(state.pass).toBe(true);
  });

  it('does not confirm an ARMED-looking observation under invalid capture', () => {
    const state = advanceHrvWitness(initialHrvWitnessState, {
      elapsedMs: 67_000,
      runtimeState: 'ARMED',
      validationCode: 'kFrameRateTooLow',
      samplePresent: true,
      confidence: 26.5,
    });

    expect(state.pass).toBe(false);
  });

  it('rejects absent sample even with ARMED/kOk/positive confidence', () => {
    expect(advanceHrvWitness(initialHrvWitnessState, { elapsedMs: 67_000, runtimeState: 'ARMED', validationCode: 'kOk', samplePresent: false, confidence: 10 }).pass).toBe(false);
  });

  it('latches proof after later suspension', () => {
    const armed = advanceHrvWitness(initialHrvWitnessState, {
      elapsedMs: 67_000,
      runtimeState: 'ARMED',
      validationCode: 'kOk',
      samplePresent: true,
      confidence: 26.5,
    });

    const suspended = advanceHrvWitness(armed, {
      elapsedMs: 75_000,
      runtimeState: 'SUSPENDED',
      validationCode: 'kFaceNotCentered',
      samplePresent: true,
      confidence: 26.5,
    });

    expect(suspended.pass).toBe(true);
    expect(suspended.firstArmedMs).toBe(67_000);
  });
});
