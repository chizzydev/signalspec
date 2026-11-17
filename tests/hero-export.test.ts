import { describe, expect, it } from 'vitest';

import {
  HERO_ARTIFACT,
  HERO_EXPORT_FILENAME,
  heroArtifactText,
} from '../apps/studio/src/hero';
import { verifyCompiledRule } from '../packages/compiler/src/index';

describe('B7 Studio artifact export', () => {
  it('exports the ordinary compiled hero artifact', () => {
    const parsed = JSON.parse(heroArtifactText());

    expect(parsed).toEqual(HERO_ARTIFACT);
    expect(verifyCompiledRule(parsed)).toBe(true);
  });

  it('uses an explicit portable JSON filename', () => {
    expect(HERO_EXPORT_FILENAME).toBe(
      'signalspec-pulse-gated-blink.compiled.json',
    );
  });
});
