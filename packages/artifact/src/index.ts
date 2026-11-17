import { CONTRACT_REGISTRY_VERSION, getSignalContract, signalContracts, type SignalContractDescriptor } from '@signalspec/contracts';
import type { SignalId, SourceRule, SourceRuleAction } from '@signalspec/schema';
export const COMPILED_RULE_FORMAT = 'signalspec.compiled-rule.v1' as const;
export const COMPILER_VERSION = '0.1.0' as const;
export interface CompiledSignalStateGuard {
  type: 'signal-state';
  signal: SignalId;
  required: 'ARMED';
  injected: true;
}

export interface CompiledValidationGuard {
  type: 'validation-policy';
  signal: SignalId;
  policy: SignalContractDescriptor['validationPolicy'];
  injected: true;
}

export type CompiledGuard = CompiledSignalStateGuard | CompiledValidationGuard;

export interface CompiledRuleCore {
  format: typeof COMPILED_RULE_FORMAT;
  compilerVersion: typeof COMPILER_VERSION;
  contractRegistryVersion: typeof CONTRACT_REGISTRY_VERSION;
  sourceRule: SourceRule;
  executionPlan: {
    event: { source: SignalId; sourcePath: string; operator: 'rising-edge' };
    guards: CompiledGuard[];
    action: SourceRuleAction;
  };
  resolvedContracts: SignalContractDescriptor[];
  provenance: { provider: 'SmartSpectra'; requiredLiveSources: SignalId[] };
}

export interface CompiledRule extends CompiledRuleCore {
  digest: { algorithm: 'sha256'; value: string };
}

function object(value: unknown, label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    throw new Error(`${label} must be a plain object.`);
  }
}
function keys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  for (const key of Object.keys(value)) if (!allowed.includes(key)) {
    throw new Error(`Unsupported ${label} field "${key}". Mandatory contract guards are compiler-owned.`);
  }
}
function signal(value: unknown, label: string): SignalId {
  if (typeof value !== 'string' || !Object.hasOwn(signalContracts, value)) {
    throw new Error(`Unknown signal in ${label}: ${String(value)}.`);
  }
  return value as SignalId;
}
export function validateSourceRule(input: unknown): SourceRule {
  object(input, 'Source rule');
  keys(input, ['id', 'description', 'event', 'when', 'action'], 'source-rule');
  if (typeof input.id !== 'string' || !input.id.trim()) throw new Error('Source rule id is required.');
  if (Object.hasOwn(input, 'description') && typeof input.description !== 'string') throw new Error('Description must be a string.');
  object(input.event, 'Event'); keys(input.event, ['source', 'operator'], 'event');
  if (input.event.operator !== 'rising-edge') throw new Error('Only rising-edge events are supported.');
  const eventId = signal(input.event.source, 'event');
  if (getSignalContract(eventId).kind !== 'event') throw new Error(`Event source ${eventId} is not an event contract.`);
  if (!Array.isArray(input.when)) throw new Error('Source rule when must be an array.');
  const seen = new Set<SignalId>();
  const when = input.when.map((entry, index) => {
    object(entry, `Dependency ${index}`); keys(entry, ['signal'], 'dependency');
    const id = signal(entry.signal, `dependency ${index}`);
    if (getSignalContract(id).kind !== 'rolling-signal') throw new Error(`Dependency ${id} must be a rolling signal.`);
    if (seen.has(id)) throw new Error(`Duplicate dependency ${id}.`);
    seen.add(id); return { signal: id };
  });
  object(input.action, 'Action'); keys(input.action, ['type', 'target'], 'action');
  if (typeof input.action.type !== 'string' || !input.action.type.trim()) throw new Error('Action type is required.');
  if (Object.hasOwn(input.action, 'target') && typeof input.action.target !== 'string') throw new Error('Action target must be a string.');
  return { id: input.id, ...(typeof input.description === 'string' ? { description: input.description } : {}),
    event: { source: eventId, operator: 'rising-edge' }, when,
    action: { type: input.action.type, ...(typeof input.action.target === 'string' ? { target: input.action.target } : {}) } };
}

// Canonical JSON only: undefined, non-finite numbers, sparse arrays, custom
// prototypes and cycles are rejected rather than hashed ambiguously.
export function canonicalize(value: unknown): string {
  const visiting = new Set<object>();
  function visit(v: unknown): string {
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return JSON.stringify(v);
    if (typeof v === 'number' && Number.isFinite(v)) return JSON.stringify(v);
    if (typeof v !== 'object' || v === null) throw new Error('Artifact must contain only JSON values.');
    if (visiting.has(v)) throw new Error('Cyclic artifact.');
    visiting.add(v);
    let result: string;
    if (Array.isArray(v)) {
      if (Object.keys(v).length !== v.length) throw new Error('Artifact arrays must be dense JSON arrays.');
      result = `[${v.map(visit).join(',')}]`;
    } else {
      object(v, 'Artifact value');
      result = `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${visit(v[k])}`).join(',')}}`;
    }
    visiting.delete(v); return result;
  }
  return visit(value);
}
function rotateRight(value: number, amount: number): number {
  return (value >>> amount) | (value << (32 - amount));
}

export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLength = bytes.length * 8;
  const withOne = bytes.length + 1;
  const zeroPad = (64 - ((withOne + 8) % 64)) % 64;
  const totalLength = withOne + zeroPad + 8;

  const message = new Uint8Array(totalLength);
  message.set(bytes);
  message[bytes.length] = 0x80;

  const view = new DataView(message.buffer);
  view.setUint32(totalLength - 8, Math.floor(bitLength / 0x1_0000_0000), false);
  view.setUint32(totalLength - 4, bitLength >>> 0, false);

  const k = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
  ]);

  let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a;
  let h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
  const w = new Uint32Array(64);

  for (let offset = 0; offset < message.length; offset += 64) {
    for (let i=0;i<16;i++) w[i]=view.getUint32(offset+i*4,false);
    for (let i=16;i<64;i++) {
      const s0 = rotateRight(w[i-15]!,7)^rotateRight(w[i-15]!,18)^(w[i-15]!>>>3);
      const s1 = rotateRight(w[i-2]!,17)^rotateRight(w[i-2]!,19)^(w[i-2]!>>>10);
      w[i]=(w[i-16]!+s0+w[i-7]!+s1)>>>0;
    }
    let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
    for (let i=0;i<64;i++) {
      const s1=rotateRight(e,6)^rotateRight(e,11)^rotateRight(e,25);
      const ch=(e&f)^(~e&g);
      const t1=(h+s1+ch+k[i]!+w[i]!)>>>0;
      const s0=rotateRight(a,2)^rotateRight(a,13)^rotateRight(a,22);
      const maj=(a&b)^(a&c)^(b&c);
      const t2=(s0+maj)>>>0;
      h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
    h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
  }

  return [h0,h1,h2,h3,h4,h5,h6,h7]
    .map((v)=>v.toString(16).padStart(8,'0')).join('');
}

function sha256(value: unknown): string {
  return sha256Hex(canonicalize(value));
}


declare const validated: unique symbol;
export type ValidatedCompiledRule = CompiledRule & { readonly [validated]: true };
const accepted = new WeakSet<object>();
function freezeDeep(value: any): void {
  if (value && typeof value === 'object') { for (const child of Object.values(value)) freezeDeep(child); Object.freeze(value); }
}

// This is a format/registry verifier, not a compiler invocation or a claim of
// authorship. Digest integrity and exact semantic coverage are both mandatory.
export function loadCompiledRule(raw: unknown): ValidatedCompiledRule {
  if (raw && typeof raw === 'object' && accepted.has(raw)) return raw as ValidatedCompiledRule;
  // Own a stable JSON snapshot before validation: caller references/accessors
  // cannot change the bytes between semantic checking and immutable acceptance.
  const input: unknown = JSON.parse(canonicalize(raw));
  object(input, 'Compiled artifact');
  keys(input, ['format', 'compilerVersion', 'contractRegistryVersion', 'sourceRule', 'executionPlan', 'resolvedContracts', 'provenance', 'digest'], 'artifact');
  if (input.format !== COMPILED_RULE_FORMAT || input.compilerVersion !== COMPILER_VERSION || input.contractRegistryVersion !== CONTRACT_REGISTRY_VERSION) {
    throw new Error('Unsupported artifact/compiler/registry version.');
  }
  const sourceRule = validateSourceRule(input.sourceRule);
  const event = getSignalContract(sourceRule.event.source);
  const contracts = [event, ...sourceRule.when.map(d => getSignalContract(d.signal))];
  const expectedGuards: CompiledGuard[] = [];
  for (const contract of contracts.slice(1)) {
    expectedGuards.push({ type: 'signal-state', signal: contract.id, required: 'ARMED', injected: true });
    if (contract.validationPolicy !== 'event-native') expectedGuards.push({ type: 'validation-policy', signal: contract.id, policy: contract.validationPolicy, injected: true });
  }
  const expectedCore: CompiledRuleCore = {
    format: COMPILED_RULE_FORMAT, compilerVersion: COMPILER_VERSION, contractRegistryVersion: CONTRACT_REGISTRY_VERSION,
    sourceRule,
    executionPlan: { event: { source: event.id, sourcePath: event.sourcePath, operator: 'rising-edge' }, guards: expectedGuards, action: sourceRule.action },
    resolvedContracts: contracts,
    provenance: { provider: 'SmartSpectra', requiredLiveSources: contracts.map(c => c.id) },
  };
  const { digest, ...core } = input;
  object(digest, 'Digest'); keys(digest, ['algorithm', 'value'], 'digest');
  if (digest.algorithm !== 'sha256' || typeof digest.value !== 'string' || !/^[a-f0-9]{64}$/.test(digest.value) || digest.value !== sha256(core)) {
    throw new Error('Compiled artifact digest verification failed.');
  }
  if (canonicalize(core) !== canonicalize(expectedCore)) throw new Error('Compiled artifact semantics do not match source rule and registry.');
  const artifact = structuredClone(input) as unknown as ValidatedCompiledRule;
  freezeDeep(artifact); accepted.add(artifact); return artifact;
}
