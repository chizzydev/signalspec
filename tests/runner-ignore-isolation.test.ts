import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(
  new URL('../apps/runner/src/index.ts', import.meta.url),
  'utf8',
);

describe('B7 ignored-blink isolation', () => {
  it('returns before evaluation when no deliberate trial is active', () => {
    const guard = "if (phase !== 'EARLY' && phase !== 'ARMED')";
    const guardIndex = source.indexOf(guard);
    const evaluateIndex = source.indexOf('runtime.evaluate(artifact,');

    expect(guardIndex).toBeGreaterThan(-1);
    expect(evaluateIndex).toBeGreaterThan(guardIndex);
  });

  it('does not retain the old ignored-receipt execution path', () => {
    expect(source).not.toContain('TRIAL_RECEIPT=IGNORED');
  });

  it('requires exactly one deliberate action execution', () => {
    expect(source).toContain('actionCardIndex === 1');
    expect(source).not.toContain('actionCardIndex >= 1');
  });

  it('prints only active trial blink receipts', () => {
    expect(source).toContain('TRIAL_BLINK=${phase}');
  });
});
