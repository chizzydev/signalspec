import type { ObservedSignalState } from '@signalspec/schema';

export function observedState(
  hasSample: boolean,
  confidence: number | null | undefined,
): ObservedSignalState {
  if (!hasSample) return 'WARMING_UP';
  if (!Number.isFinite(Number(confidence)) || Number(confidence) <= 0) {
    return 'PRESENT_UNREADY';
  }
  return 'ARMED';
}
