import { CONTRACT_REGISTRY_VERSION, getSignalContract, type SignalContractDescriptor } from '@signalspec/contracts';
import type { SignalId } from '@signalspec/schema';
import { COMPILED_RULE_FORMAT, COMPILER_VERSION, canonicalize, sha256Hex, validateSourceRule, loadCompiledRule, type CompiledGuard, type CompiledRuleCore, type CompiledRule } from '@signalspec/artifact';
export { COMPILED_RULE_FORMAT, COMPILER_VERSION, sha256Hex, validateSourceRule } from '@signalspec/artifact';
export type { CompiledGuard, CompiledRule, CompiledRuleCore, CompiledSignalStateGuard, CompiledValidationGuard } from '@signalspec/artifact';
function cloneContract(contract: SignalContractDescriptor): SignalContractDescriptor { return structuredClone(contract); }
export function compileRule(input: unknown): CompiledRule {
  const sourceRule = validateSourceRule(input);
  const eventContract = getSignalContract(sourceRule.event.source);
  if (eventContract.kind !== 'event') {
    throw new Error(`Event source ${sourceRule.event.source} is not an event contract.`);
  }

  const guards: CompiledGuard[] = [];
  const resolvedContracts: SignalContractDescriptor[] = [cloneContract(eventContract)];
  const requiredLiveSources: SignalId[] = [eventContract.id];

  for (const dependency of sourceRule.when) {
    const contract = getSignalContract(dependency.signal);
    if (contract.kind !== 'rolling-signal') {
      throw new Error(`Dependency ${dependency.signal} must be a rolling signal.`);
    }

    if (!requiredLiveSources.includes(contract.id)) {
      requiredLiveSources.push(contract.id);
      resolvedContracts.push(cloneContract(contract));
    }

    guards.push({
      type: 'signal-state',
      signal: contract.id,
      required: 'ARMED',
      injected: true,
    });

    if (contract.validationPolicy !== 'event-native') {
      guards.push({
        type: 'validation-policy',
        signal: contract.id,
        policy: contract.validationPolicy,
        injected: true,
      });
    }
  }

  const core: CompiledRuleCore = {
    format: COMPILED_RULE_FORMAT,
    compilerVersion: COMPILER_VERSION,
    contractRegistryVersion: CONTRACT_REGISTRY_VERSION,
    sourceRule,
    executionPlan: {
      event: {
        source: eventContract.id,
        sourcePath: eventContract.sourcePath,
        operator: sourceRule.event.operator,
      },
      guards,
      action: sourceRule.action,
    },
    resolvedContracts,
    provenance: {
      provider: 'SmartSpectra',
      requiredLiveSources,
    },
  };

  return loadCompiledRule({
    ...core,
    digest: { algorithm: 'sha256', value: sha256Hex(canonicalize(core)) },
  });
}

export function verifyCompiledRule(artifact: unknown): boolean {
  try { loadCompiledRule(artifact); return true; } catch { return false; }
}
export function serializeCompiledRule(artifact: CompiledRule): string {
  if (!verifyCompiledRule(artifact)) throw new Error('Compiled artifact digest verification failed.');
  return `${JSON.stringify(artifact, null, 2)}\n`;
}
