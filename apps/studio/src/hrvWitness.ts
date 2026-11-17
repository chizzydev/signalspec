export type WitnessRuntimeState =
  | 'DISCONNECTED'
  | 'WARMING_UP'
  | 'PRESENT_UNREADY'
  | 'ARMED'
  | 'SUSPENDED'
  | 'ERROR';

export interface HrvWitnessState {
  firstPresentMs: number | null;
  firstPresentUnreadyMs: number | null;
  firstArmedMs: number | null;
  currentRuntimeState: WitnessRuntimeState;
  currentValidation: string;
  currentConfidence: number | null;
  pass: boolean;
}

export interface HrvWitnessObservation {
  elapsedMs: number;
  runtimeState: WitnessRuntimeState;
  validationCode: string;
  samplePresent: boolean;
  confidence: number | null;
}

export const initialHrvWitnessState: HrvWitnessState = {
  firstPresentMs: null,
  firstPresentUnreadyMs: null,
  firstArmedMs: null,
  currentRuntimeState: 'DISCONNECTED',
  currentValidation: 'UNKNOWN',
  currentConfidence: null,
  pass: false,
};

export function advanceHrvWitness(
  current: HrvWitnessState,
  observation: HrvWitnessObservation,
): HrvWitnessState {
  const confidence =
    observation.confidence != null && Number.isFinite(observation.confidence)
      ? observation.confidence
      : null;

  const firstPresentMs =
    current.firstPresentMs ??
    (observation.samplePresent ? observation.elapsedMs : null);

  const firstPresentUnreadyMs =
    current.firstPresentUnreadyMs ??
    (observation.runtimeState === 'PRESENT_UNREADY'
      ? observation.elapsedMs
      : null);

  const newlyConfirmed =
    observation.samplePresent === true &&
    observation.runtimeState === 'ARMED' &&
    observation.validationCode === 'kOk' &&
    confidence != null &&
    confidence > 0;

  const firstArmedMs =
    current.firstArmedMs ??
    (newlyConfirmed ? observation.elapsedMs : null);

  return {
    firstPresentMs,
    firstPresentUnreadyMs,
    firstArmedMs,
    currentRuntimeState: observation.runtimeState,
    currentValidation: observation.validationCode,
    currentConfidence: confidence,
    pass: current.pass || newlyConfirmed,
  };
}

export function formatWitnessMs(value: number | null): string {
  return value == null ? '—' : `${(value / 1000).toFixed(1)} s`;
}
