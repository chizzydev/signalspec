import { loadCompiledRule, type CompiledGuard, type CompiledRule } from '@signalspec/artifact';
import {
  confidenceAllows,
  getSignalContract,
  validationAllows,
} from '@signalspec/contracts';
import type {
  ObservedSignalState,
  SignalId,
} from '@signalspec/schema';

export interface RuntimeSignalObservation {
  present: boolean;
  confidence: number | null;
}

export interface RuntimeObservation {
  session: 'DISCONNECTED' | 'RUNNING' | 'ERROR';
  validationCode: string;
  signals: Partial<Record<SignalId, RuntimeSignalObservation>>;
}

export interface RuntimeEvent {
  source: SignalId;
  operator: 'rising-edge';
}

export interface GuardEvaluation {
  guard: CompiledGuard;
  pass: boolean;
  observed: string;
}

export interface RuleDecision {
  decision: 'ALLOW' | 'BLOCK';
  reason: string;
  artifactSha256: string;
  ruleId: string;
  event: RuntimeEvent;
  guards: GuardEvaluation[];
  action: CompiledRule['executionPlan']['action'] | null;
}

export type RuntimeStateMap = Readonly<Record<SignalId, ObservedSignalState>>;

const SIGNAL_IDS: readonly SignalId[] = [
  'face.blinking',
  'cardio.pulseRate',
  'breathing.rate',
  'cardio.hrv',
];

function initialStates(): Record<SignalId, ObservedSignalState> {
  return {
    'face.blinking': 'DISCONNECTED',
    'cardio.pulseRate': 'DISCONNECTED',
    'breathing.rate': 'DISCONNECTED',
    'cardio.hrv': 'DISCONNECTED',
  };
}

export class SignalRuntimeEngine {
  private states = initialStates();
  private everArmed = new Set<SignalId>();
  private observation: RuntimeObservation = {
    session: 'DISCONNECTED',
    validationCode: 'UNKNOWN',
    signals: {},
  };

  get snapshot(): RuntimeStateMap {
    return Object.freeze({ ...this.states });
  }

  get currentObservation(): RuntimeObservation {
    return structuredClone(this.observation);
  }

  getState(id: SignalId): ObservedSignalState {
    return this.states[id];
  }

  update(observation: RuntimeObservation): RuntimeStateMap {
    this.observation = structuredClone(observation);

    if (observation.session === 'DISCONNECTED') {
      this.states = initialStates();
      this.everArmed.clear();
      return this.snapshot;
    }

    if (observation.session === 'ERROR') {
      for (const id of SIGNAL_IDS) this.states[id] = 'ERROR';
      return this.snapshot;
    }

    for (const id of SIGNAL_IDS) {
      const contract = getSignalContract(id);

      if (contract.kind === 'event') {
        // Blink is a native event primitive; do not hard-censor it on an
        // exact-frame global validation flip.
        this.states[id] = 'ARMED';
        this.everArmed.add(id);
        continue;
      }

      const signal = observation.signals[id];
      const present = Boolean(signal?.present);
      const validationPass = validationAllows(
        contract.validationPolicy,
        observation.validationCode,
      );

      if (!validationPass) {
        if (
          this.everArmed.has(id) ||
          this.states[id] === 'ARMED' ||
          this.states[id] === 'SUSPENDED'
        ) {
          this.states[id] = 'SUSPENDED';
        } else if (present) {
          this.states[id] = 'PRESENT_UNREADY';
        } else {
          this.states[id] = 'WARMING_UP';
        }
        continue;
      }

      if (!present) {
        this.states[id] = 'WARMING_UP';
        continue;
      }

      if (!confidenceAllows(contract, signal?.confidence)) {
        this.states[id] = 'PRESENT_UNREADY';
        continue;
      }

      this.states[id] = 'ARMED';
      this.everArmed.add(id);
    }

    return this.snapshot;
  }

  evaluate(input: unknown, event: RuntimeEvent): RuleDecision {
    const artifact = loadCompiledRule(input);
    const expected = artifact.executionPlan.event;

    if (this.observation.session !== 'RUNNING') {
      return { decision: 'BLOCK', reason: 'BLOCK_SESSION_NOT_RUNNING', artifactSha256: artifact.digest.value, ruleId: artifact.sourceRule.id, event, guards: [], action: null };
    }

    if (
      event.source !== expected.source ||
      event.operator !== expected.operator
    ) {
      return {
        decision: 'BLOCK',
        reason: 'BLOCK_EVENT_MISMATCH',
        artifactSha256: artifact.digest.value,
        ruleId: artifact.sourceRule.id,
        event,
        guards: [],
        action: null,
      };
    }

    const evaluations: GuardEvaluation[] =
      artifact.executionPlan.guards.map((guard) =>
        this.evaluateGuard(guard),
      );

    const failed = evaluations.find((item) => !item.pass);
    if (failed) {
      const reason =
        failed.guard.type === 'signal-state'
          ? `BLOCK_SIGNAL_NOT_ARMED:${failed.guard.signal}:${failed.observed}`
          : `BLOCK_VALIDATION:${failed.guard.signal}:${failed.observed}`;

      return {
        decision: 'BLOCK',
        reason,
        artifactSha256: artifact.digest.value,
        ruleId: artifact.sourceRule.id,
        event,
        guards: evaluations,
        action: null,
      };
    }

    return {
      decision: 'ALLOW',
      reason: 'ALLOWED',
      artifactSha256: artifact.digest.value,
      ruleId: artifact.sourceRule.id,
      event,
      guards: evaluations,
      action: artifact.executionPlan.action,
    };
  }

  private evaluateGuard(guard: CompiledGuard): GuardEvaluation {
    if (guard.type === 'signal-state') {
      const observed = this.states[guard.signal];
      return {
        guard,
        pass: observed === guard.required,
        observed,
      };
    }

    const pass = validationAllows(
      guard.policy,
      this.observation.validationCode,
    );

    return {
      guard,
      pass,
      observed: this.observation.validationCode,
    };
  }
}
