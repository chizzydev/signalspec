import { describe, expect, it } from 'vitest';

import {
  confidenceAllows,
  getSignalContract,
  signalContracts,
  validationAllows,
} from '../packages/contracts/src/index';

describe('B2 signal contract registry', () => {
  it('contains only the four empirically exercised championship signals', () => {
    expect(Object.keys(signalContracts).sort()).toEqual([
      'breathing.rate',
      'cardio.hrv',
      'cardio.pulseRate',
      'face.blinking',
    ]);
  });

  it('keeps documented windows explanatory rather than timer-based readiness', () => {
    expect(getSignalContract('cardio.pulseRate').documentedWindowMs).toBe(12_000);
    expect(getSignalContract('breathing.rate').documentedWindowMs).toBe(30_000);
    expect(getSignalContract('cardio.hrv').documentedWindowMs).toBe(60_000);
  });

  it('makes HRV confidence-zero ineligible while preserving sample presence semantics', () => {
    const hrv = getSignalContract('cardio.hrv');
    expect(hrv.supportsPresentUnready).toBe(true);
    expect(confidenceAllows(hrv, 0)).toBe(false);
    expect(confidenceAllows(hrv, 0.01)).toBe(true);
  });

  it('does not exact-frame censor the native blink event', () => {
    expect(getSignalContract('face.blinking').validationPolicy).toBe('event-native');
    expect(validationAllows('event-native', 'kExcessiveMotion')).toBe(true);
    expect(validationAllows('event-native', 'kChestNotVisible')).toBe(true);
  });

  it('requires clean instantaneous capture for rolling cardio/breathing eligibility', () => {
    expect(validationAllows('cardio-capture', 'kOk')).toBe(true);
    expect(validationAllows('cardio-capture', 'kChestNotVisible')).toBe(false);
    expect(validationAllows('breathing-capture', 'kOk')).toBe(true);
    expect(validationAllows('breathing-capture', 'kFaceNotCentered')).toBe(false);
  });
});
