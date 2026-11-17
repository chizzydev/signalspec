import type { SmartSpectraSnapshot } from '@signalspec/schema';
import type { RuntimeObservation } from '@signalspec/runtime';

export function snapshotToRuntimeObservation(
  snapshot: SmartSpectraSnapshot,
): RuntimeObservation {
  const status = snapshot.processingStatus;

  const session: RuntimeObservation['session'] =
    status === 'kRunning'
      ? 'RUNNING'
      : status === 'ERROR' || status === 'kError'
        ? 'ERROR'
        : 'DISCONNECTED';

  return {
    session,
    validationCode: snapshot.validation.code,
    signals: {
      'cardio.pulseRate': {
        present: snapshot.pulse.sample !== null,
        confidence: snapshot.pulse.sample?.confidence ?? null,
      },
      'breathing.rate': {
        present: snapshot.breathing.sample !== null,
        confidence: snapshot.breathing.sample?.confidence ?? null,
      },
      'cardio.hrv': {
        present: snapshot.hrv.sample !== null,
        confidence: snapshot.hrv.sample?.confidence ?? null,
      },
    },
  };
}
