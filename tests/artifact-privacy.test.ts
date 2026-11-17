import { describe, expect, it } from 'vitest';

import {
  HERO_ARTIFACT,
  heroArtifactText,
} from '../apps/studio/src/hero';

describe('B9 exported artifact privacy', () => {
  it('contains rule/contract metadata but no session biometric values', () => {
    const exported = heroArtifactText();

    expect(exported).toContain(HERO_ARTIFACT.digest.value);
    expect(exported).toContain('pulse-gated-blink');

    expect(exported).not.toMatch(/"bpm"\s*:/i);
    expect(exported).not.toMatch(/"pulseValue"\s*:/i);
    expect(exported).not.toMatch(/"heartRate"\s*:/i);
    expect(exported).not.toMatch(/"apiKey"\s*:/i);
    expect(exported).not.toMatch(/"rawVideo"\s*:/i);
  });
});
