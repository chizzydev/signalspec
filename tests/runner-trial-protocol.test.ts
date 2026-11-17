import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(
  new URL('../apps/runner/src/index.ts', import.meta.url),
  'utf8',
);

describe('B7 deliberate operator trial protocol', () => {
  it('uses explicit readiness prompts and countdowns for both trials', () => {
    expect(source).toContain('=== EARLY_BLOCK_TRIAL ===');
    expect(source).toContain('=== ARMED_ACTION_TRIAL ===');
    expect(source).toContain("operator.question('Press ENTER when ready");
    expect(source).toContain("await countdownGo('EARLY')");
  });

  it('silently ignores incidental blinks outside active trial phases', () => {
    const guard = "if (phase !== 'EARLY' && phase !== 'ARMED')";
    const guardIndex = source.indexOf(guard);
    const evaluateIndex = source.indexOf('runtime.evaluate(artifact,');

    expect(source).toContain("phase = 'IGNORE'");
    expect(guardIndex).toBeGreaterThan(-1);
    expect(evaluateIndex).toBeGreaterThan(guardIndex);
    expect(source).not.toContain('TRIAL_RECEIPT=IGNORED');
  });

  it('logs validation only on state changes', () => {
    expect(source).toContain('currentValidation !== lastLoggedValidation');
  });

  it('fails explicitly if the armed blink is not captured after GO', () => {
    expect(source).toContain(
      'B7_FAIL no armed blink receipt captured after GO',
    );
  });
});
