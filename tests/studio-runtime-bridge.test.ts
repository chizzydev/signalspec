import { describe, expect, it } from 'vitest';

import { snapshotToRuntimeObservation } from '../apps/studio/src/runtimeBridge';
import type { SmartSpectraSnapshot } from '../packages/schema/src/index';

function snapshot(
  overrides: Partial<SmartSpectraSnapshot> = {},
): SmartSpectraSnapshot {
  return {
    processingStatus: 'kRunning',
    validation: { code: 'kOk', hint: null },
    pulse: {
      state: 'ARMED',
      sample: {
        value: 77,
        confidence: 50,
        stable: true,
        timestamp: '1',
      },
    },
    breathing: {
      state: 'WARMING_UP',
      sample: null,
    },
    hrv: {
      state: 'WARMING_UP',
      sample: null,
    },
    blinkCount: 2,
    telemetryEnabled: false,
    updatedAt: new Date(0).toISOString(),
    ...overrides,
  };
}

describe('B5 live snapshot bridge', () => {
  it('maps the real Studio snapshot into B4 runtime observation', () => {
    expect(snapshotToRuntimeObservation(snapshot())).toEqual({
      session: 'RUNNING',
      validationCode: 'kOk',
      signals: {
        'cardio.pulseRate': { present: true, confidence: 50 },
        'breathing.rate': { present: false, confidence: null },
        'cardio.hrv': { present: false, confidence: null },
      },
    });
  });

  it('maps SDK error state to runtime ERROR', () => {
    expect(
      snapshotToRuntimeObservation(
        snapshot({ processingStatus: 'ERROR' }),
      ).session,
    ).toBe('ERROR');
  });
});
