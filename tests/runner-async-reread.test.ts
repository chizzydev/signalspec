import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(
  new URL('../apps/runner/src/index.ts', import.meta.url),
  'utf8',
);

describe('B7 async receipt reread boundary', () => {
  it('re-reads callback-owned armed receipt through an accessor', () => {
    expect(source).toContain('function getArmedReceipt(): TrialReceipt | null');
    expect(source).toContain('const armedReceiptAfterTrial = getArmedReceipt()');
  });

  it('does not directly optional-chain callbackState.armed after deliberate reset', () => {
    expect(source).not.toContain('callbackState.armed?.decision');
    expect(source).not.toContain('callbackState.armed?.artifactSha256');
  });

  it('still stores the armed receipt from the real blink callback', () => {
    expect(source).toContain('callbackState.armed = receipt');
  });
});
