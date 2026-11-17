import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

const app = fs.readFileSync(
  new URL('../apps/studio/src/App.tsx', import.meta.url),
  'utf8',
);

describe('B10 judge compression', () => {
  it('shows current contract state separately from last-event state', () => {
    expect(app).toContain('CURRENT PULSE CONTRACT');
    expect(app).toContain('LAST BLINK DECISION');
    expect(app).toContain('at event');
  });

  it('shows consequence and artifact provenance above the main workspace', () => {
    expect(app).toContain('PRODUCT CONSEQUENCE');
    expect(app).toContain('COMPILED ARTIFACT');
    expect(app).toContain('SHA-256 bound');
  });

  it('labels the banner as a historical event decision', () => {
    expect(app).toContain('LAST EVENT DECISION');
    expect(app).not.toContain('<span>RUNTIME DECISION</span>');
  });
});
