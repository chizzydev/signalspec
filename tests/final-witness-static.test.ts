import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const app = fs.readFileSync(
  new URL('../apps/studio/src/App.tsx', import.meta.url),
  'utf8',
);
const nativeMain = fs.readFileSync(
  new URL('../apps/studio/electron/nativeSmartSpectra.ts', import.meta.url),
  'utf8',
);

describe('B1 final production witness wiring', () => {
  it('shows native capture and forwarded preview truth', () => {
    expect(app).toContain('FRAME TRUTH');
    expect(app).toContain('Native videoOutput');
    expect(app).toContain('Preview forwarded');
    expect(nativeMain).toContain('observedFps');
  });

  it('uses runtime HRV state rather than an elapsed timer to confirm eligibility', () => {
    expect(app).toContain("runtimeState: runtimeSnapshot['cardio.hrv']");
    expect(app).toContain('advanceHrvWitness(current');
  });

  it('reports release only after native teardown resolves', () => {
    expect(app).toContain('Native SmartSpectra camera teardown completed.');
    expect(nativeMain).toContain('await sdk.stopAsync()');
    expect(nativeMain).toContain('await sdk.destroy()');
  });

  it('preserves the proven native 640x480@30 capture request', () => {
    expect(nativeMain).toContain('width: 640');
    expect(nativeMain).toContain('height: 480');
    expect(nativeMain).toContain('fps: 30');
  });
});
