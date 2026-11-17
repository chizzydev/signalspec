import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(
  new URL('../apps/runner/src/index.ts', import.meta.url),
  'utf8',
);

describe('B7 independent runner boundary', () => {
  it('does not import Studio', () => {
    expect(source).not.toMatch(/from\s+['"][^'"]*(?:apps\/studio|@signalspec\/studio)[^'"]*['"]/);
  });

  it('does not import the compiler', () => {
    expect(source).not.toMatch(/from\s+['"]@signalspec\/compiler['"]/);
  });

  it('does import the shared production runtime', () => {
    expect(source).toContain('@signalspec/runtime');
  });

  it('independently verifies SHA-256', () => {
    expect(source).toContain("crypto.createHash('sha256')");
    expect(source).toContain('independentlyComputedSha');
  });

  it('writes receipts bound to artifact SHA', () => {
    expect(source).toContain('artifactSha256: decision.artifactSha256');
  });
});
