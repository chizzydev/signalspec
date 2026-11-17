import type { ObservedSignalState } from '@signalspec/schema';
import type { RuleDecision } from '@signalspec/runtime';
export type TrialKind = 'EARLY' | 'ARMED';
export interface TrialObservation { epoch: number; pulseState: ObservedSignalState; validation: string; }
export interface TrialToken { kind: TrialKind; epoch: number; openedAt: number; }
export class TrialWindow {
  private token: TrialToken | null = null;
  constructor(private readonly now: () => number = () => performance.now()) {}
  ignore(): void { this.token = null; }
  open(kind: TrialKind, observation: TrialObservation): void {
    this.ignore();
    const expected = kind === 'EARLY' ? 'WARMING_UP' : 'ARMED';
    if (observation.pulseState !== expected || observation.validation !== 'kOk') {
      throw new Error(`TRIAL_INVALID_RESTART_REQUIRED:${kind}:${observation.pulseState}:${observation.validation}`);
    }
    this.token = { kind, epoch: observation.epoch, openedAt: this.now() };
  }
  accept(epoch: number, occurredAt: number): TrialToken | null {
    if (!this.token || this.token.epoch !== epoch || occurredAt < this.token.openedAt) return null;
    const token = this.token; this.ignore(); return token;
  }
}
export interface TrialReceipt {
  trial: TrialKind; processingEpoch: number; trialOpenedAt: number; eventAt: number;
  pulseState: string; validation: string; decision: RuleDecision['decision']; reason: string;
  action: RuleDecision['action']; actionExecuted: boolean; artifactSha256: string;
}
export function earlyTrialPass(receipt: TrialReceipt | null, sha: string): boolean {
  return Boolean(receipt && receipt.trial === 'EARLY' && receipt.eventAt >= receipt.trialOpenedAt &&
    receipt.pulseState === 'WARMING_UP' && receipt.validation === 'kOk' && receipt.decision === 'BLOCK' &&
    receipt.reason === 'BLOCK_SIGNAL_NOT_ARMED:cardio.pulseRate:WARMING_UP' &&
    receipt.action === null && !receipt.actionExecuted && receipt.artifactSha256 === sha);
}
