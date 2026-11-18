import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const adapter = fs.readFileSync(
  new URL('../packages/smartspectra-adapter/src/index.ts', import.meta.url),
  'utf8',
);
const main = fs.readFileSync(
  new URL('../apps/studio/electron/nativeSmartSpectra.ts', import.meta.url),
  'utf8',
);
const electronMain = fs.readFileSync(
  new URL('../apps/studio/electron/main.ts', import.meta.url),
  'utf8',
);

describe('Studio native SmartSpectra camera path', () => {
  it('measures from the native 640x480@30 camera path', () => {
    expect(main).toContain('CameraSelection.default');
    expect(main).toContain('width: 640');
    expect(main).toContain('height: 480');
    expect(main).toContain('fps: 30');
    expect(main).toContain('sdk.start()');
  });

  it('keeps renderer frames out of the measurement path', () => {
    expect(adapter).not.toContain('@smartspectra/node-sdk/renderer');
    expect(adapter).not.toContain('getUserMedia');
    expect(adapter).not.toContain('useMediaStream');
    expect(electronMain).not.toContain('bindSmartSpectraIpc');
  });

  it('uses native videoOutput only for a throttled preview', () => {
    expect(main).toContain("sdk.on(");
    expect(main).toContain("'videoOutput'");
    expect(main).toContain('now - this.lastPreviewAt < 200');
    expect(main).toContain('Preview is intentionally throttled to 5 fps');
  });

  it('preserves telemetry-off and native teardown', () => {
    expect(main).toContain('enableTelemetry: false');
    expect(main).toContain('await sdk.stopAsync()');
    expect(main).toContain('await sdk.destroy()');
  });
  it('routes native terminal status and SDK errors through one invalidating path', () => {
    expect(main).toContain('private terminalError(');
    expect(main).toContain("if (name === 'kError')");
    expect(main).toContain('this.clearEpoch()');
    expect(main).toContain('this.send(EVENT_CHANNELS.error, error)');
    expect(main).toContain('void this.stop().catch(() => undefined)');
  });

});
