import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const source = fs.readFileSync(
  new URL('../apps/runner/src/index.ts', import.meta.url),
  'utf8',
);

describe('B7 Node runner camera source', () => {
  it('configures a real native camera before start()', () => {
    const useCameraIndex = source.indexOf('sdk.useCamera(CameraSelection.default');
    const startIndex = source.indexOf('await sdk.start()');

    expect(useCameraIndex).toBeGreaterThan(-1);
    expect(startIndex).toBeGreaterThan(useCameraIndex);
  });

  it('uses the proven 640x480@30 capture profile', () => {
    expect(source).toContain('width: 640');
    expect(source).toContain('height: 480');
    expect(source).toContain('fps: 30');
  });
});
