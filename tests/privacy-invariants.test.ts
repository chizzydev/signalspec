import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const app = fs.readFileSync(
  new URL('../apps/studio/src/App.tsx', import.meta.url),
  'utf8',
);
const adapter = fs.readFileSync(
  new URL('../packages/smartspectra-adapter/src/index.ts', import.meta.url),
  'utf8',
);
const nativeMain = fs.readFileSync(
  new URL('../apps/studio/electron/nativeSmartSpectra.ts', import.meta.url),
  'utf8',
);
const runner = fs.readFileSync(
  new URL('../apps/runner/src/index.ts', import.meta.url),
  'utf8',
);

describe('B9 privacy and data-minimization invariants', () => {
  it('keeps SmartSpectra telemetry disabled', () => {
    expect(nativeMain).toContain('enableTelemetry: false');
    expect(runner).toContain('enableTelemetry: false');
  });

  it('does not persist API keys in browser storage', () => {
    const rendererSurface = `${app}\n${adapter}`;

    expect(rendererSurface).not.toMatch(/\blocalStorage\b/);
    expect(rendererSurface).not.toMatch(/\bsessionStorage\b/);
    expect(rendererSurface).not.toMatch(/\bindexedDB\b/);
  });

  it('clears the API key from React state before the async live session', () => {
    const clearIndex = app.indexOf("setApiKey('');");
    const adapterIndex = app.indexOf(
      'controllerRef.current.start(suppliedApiKey',
    );

    expect(clearIndex).toBeGreaterThan(-1);
    expect(adapterIndex).toBeGreaterThan(clearIndex);
  });

  it('requires consent again after each stopped session', () => {
    expect(app).toContain("setConsent(false);");
  });

  it('does not contain raw-video recording or frame-export APIs', () => {
    const surface = `${app}\n${adapter}\n${nativeMain}`;

    expect(surface).not.toMatch(/\bMediaRecorder\b/);
    expect(surface).not.toContain('.toDataURL(');
    expect(surface).not.toContain('.toBlob(');
    expect(surface).not.toMatch(/\bwriteFile(?:Sync)?\b/);
  });

  it('releases the native camera through SmartSpectra teardown', () => {
    expect(nativeMain).toContain('await sdk.stopAsync()');
    expect(nativeMain).toContain('await sdk.destroy()');
    expect(app).toContain('Native SmartSpectra camera teardown completed.');
  });

  it('does not persist numeric pulse samples in B7 receipts', () => {
    const receiptStart = runner.indexOf('const receipt = {');
    const receiptEnd = runner.indexOf('};', receiptStart);
    const receiptBlock = runner.slice(receiptStart, receiptEnd + 2);

    expect(receiptStart).toBeGreaterThan(-1);
    expect(receiptBlock).not.toContain('pulse: callbackState.pulse');
    expect(receiptBlock).toContain('pulseState:');
    expect(receiptBlock).toContain('artifactSha256:');
  });

  it('does not print native camera hardware IDs', () => {
    expect(runner).not.toContain("id=${camera.id");
    expect(nativeMain).not.toContain('.id');
  });
});
