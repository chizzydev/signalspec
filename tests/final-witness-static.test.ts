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

describe('B1 final production witness wiring', () => {
  it('shows reported and observed frame truth', () => {
    expect(app).toContain('FRAME TRUTH');
    expect(app).toContain('getVideoPlaybackQuality');
    expect(app).toContain('getSettings()');
  });

  it('uses runtime HRV state rather than an elapsed timer to confirm eligibility', () => {
    expect(app).toContain("runtimeState: runtimeSnapshot['cardio.hrv']");
    expect(app).toContain('advanceHrvWitness(current');
  });

  it('checks host-owned track release after Stop', () => {
    expect(app).toContain("track.readyState === 'ended'");
    expect(adapter).toContain('track.stop()');
  });

  it('preserves the proven 640x480 camera request', () => {
    expect(adapter).toContain('ideal: 640');
    expect(adapter).toContain('ideal: 480');
    expect(adapter).toContain('ideal: 30');
  });
});
