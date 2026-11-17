import type { SignalId, SignalKind, ValidationPolicyId } from '@signalspec/schema';

export const CONTRACT_REGISTRY_VERSION = '1.0.0' as const;

export interface ConfidencePolicy {
  kind: 'none' | 'greater-than';
  threshold: number | null;
}

export interface ValidationPolicyDescriptor {
  id: ValidationPolicyId;
  mode: 'event-native' | 'instantaneous';
  eligibleCodes: readonly string[];
}

export interface SignalContractDescriptor {
  id: SignalId;
  label: string;
  kind: SignalKind;
  sourcePath: string;
  provenance: {
    provider: 'SmartSpectra';
    registryVersion: typeof CONTRACT_REGISTRY_VERSION;
  };
  documentedWindowMs: number | null;
  confidence: ConfidencePolicy;
  validationPolicy: ValidationPolicyId;
  supportsPresentUnready: boolean;
  notes: readonly string[];
}

const validationPolicies = {
  'event-native': Object.freeze({
    id: 'event-native',
    mode: 'event-native',
    eligibleCodes: Object.freeze([]),
  }),
  'cardio-capture': Object.freeze({
    id: 'cardio-capture',
    mode: 'instantaneous',
    eligibleCodes: Object.freeze(['kOk']),
  }),
  'breathing-capture': Object.freeze({
    id: 'breathing-capture',
    mode: 'instantaneous',
    eligibleCodes: Object.freeze(['kOk']),
  }),
} satisfies Record<ValidationPolicyId, ValidationPolicyDescriptor>;

const registry = {
  'face.blinking': Object.freeze({
    id: 'face.blinking',
    label: 'Blink',
    kind: 'event',
    sourcePath: 'metrics.face.blinking',
    provenance: Object.freeze({
      provider: 'SmartSpectra' as const,
      registryVersion: CONTRACT_REGISTRY_VERSION,
    }),
    documentedWindowMs: null,
    confidence: Object.freeze({ kind: 'none' as const, threshold: null }),
    validationPolicy: 'event-native',
    supportsPresentUnready: false,
    notes: Object.freeze([
      'Treat the SDK blink as an event primitive.',
      'Do not synthesize double-blink or long-eye-hold semantics.',
      'Do not hard-censor the event on an exact-frame global validation flip.',
    ]),
  }),
  'cardio.pulseRate': Object.freeze({
    id: 'cardio.pulseRate',
    label: 'Pulse',
    kind: 'rolling-signal',
    sourcePath: 'metrics.cardio.pulseRate',
    provenance: Object.freeze({
      provider: 'SmartSpectra' as const,
      registryVersion: CONTRACT_REGISTRY_VERSION,
    }),
    documentedWindowMs: 12_000,
    confidence: Object.freeze({ kind: 'greater-than' as const, threshold: 0 }),
    validationPolicy: 'cardio-capture',
    supportsPresentUnready: true,
    notes: Object.freeze([
      'Documented window is explanatory, not a readiness timer.',
      'Eligibility comes from a real sample, positive confidence, and valid capture.',
    ]),
  }),
  'breathing.rate': Object.freeze({
    id: 'breathing.rate',
    label: 'Breathing rate',
    kind: 'rolling-signal',
    sourcePath: 'metrics.breathing.rate',
    provenance: Object.freeze({
      provider: 'SmartSpectra' as const,
      registryVersion: CONTRACT_REGISTRY_VERSION,
    }),
    documentedWindowMs: 30_000,
    confidence: Object.freeze({ kind: 'greater-than' as const, threshold: 0 }),
    validationPolicy: 'breathing-capture',
    supportsPresentUnready: true,
    notes: Object.freeze([
      'Documented window is explanatory, not a readiness timer.',
      'Face and upper-chest capture quality are part of the runtime contract.',
    ]),
  }),
  'cardio.hrv': Object.freeze({
    id: 'cardio.hrv',
    label: 'HRV',
    kind: 'rolling-signal',
    sourcePath: 'metrics.cardio.hrv',
    provenance: Object.freeze({
      provider: 'SmartSpectra' as const,
      registryVersion: CONTRACT_REGISTRY_VERSION,
    }),
    documentedWindowMs: 60_000,
    confidence: Object.freeze({ kind: 'greater-than' as const, threshold: 0 }),
    validationPolicy: 'cardio-capture',
    supportsPresentUnready: true,
    notes: Object.freeze([
      'A live HRV object may exist while confidence is still zero.',
      'PRESENT_UNREADY is therefore a first-class state.',
      'Documented window is explanatory, not a readiness timer.',
    ]),
  }),
} satisfies Record<SignalId, SignalContractDescriptor>;

export const signalContracts: Readonly<Record<SignalId, SignalContractDescriptor>> =
  Object.freeze(registry);

export function getSignalContract(id: SignalId): SignalContractDescriptor {
  return signalContracts[id];
}

export function getValidationPolicy(id: ValidationPolicyId): ValidationPolicyDescriptor {
  return validationPolicies[id];
}

export function validationAllows(policyId: ValidationPolicyId, code: string): boolean {
  const policy = getValidationPolicy(policyId);
  if (policy.mode === 'event-native') return true;
  return policy.eligibleCodes.includes(code);
}

export function confidenceAllows(
  contract: SignalContractDescriptor,
  confidence: number | null | undefined,
): boolean {
  if (contract.confidence.kind === 'none') return true;
  const value = Number(confidence);
  return Number.isFinite(value) && value > Number(contract.confidence.threshold ?? 0);
}
