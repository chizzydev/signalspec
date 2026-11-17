import { describe, expect, it } from 'vitest';

import {
  compileRule,
  serializeCompiledRule,
  verifyCompiledRule,
} from '../packages/compiler/src/index';

const hero = {
  id: 'pulse-gated-blink',
  description: 'Advance only after the pulse contract is armed.',
  event: {
    source: 'face.blinking',
    operator: 'rising-edge',
  },
  when: [
    {
      signal: 'cardio.pulseRate',
    },
  ],
  action: {
    type: 'advance-card',
    target: 'demoDeck',
  },
} as const;

describe('B3 contract compiler', () => {
  it('injects mandatory state and validation guards', () => {
    const artifact = compileRule(hero);

    expect(artifact.executionPlan.guards).toEqual([
      {
        type: 'signal-state',
        signal: 'cardio.pulseRate',
        required: 'ARMED',
        injected: true,
      },
      {
        type: 'validation-policy',
        signal: 'cardio.pulseRate',
        policy: 'cardio-capture',
        injected: true,
      },
    ]);
  });

  it('is deterministic for the same source rule', () => {
    const first = compileRule(hero);
    const second = compileRule(hero);

    expect(second).toEqual(first);
    expect(second.digest.value).toBe(first.digest.value);
  });

  it('binds the artifact to a verifiable SHA-256 digest', () => {
    const artifact = compileRule(hero);
    expect(artifact.digest.algorithm).toBe('sha256');
    expect(artifact.digest.value).toMatch(/^[a-f0-9]{64}$/);
    expect(verifyCompiledRule(artifact)).toBe(true);

    const tampered = structuredClone(artifact);
    tampered.executionPlan.action.type = 'tampered-action';
    expect(verifyCompiledRule(tampered)).toBe(false);
  });

  it('carries SmartSpectra provenance and resolved contract metadata', () => {
    const artifact = compileRule(hero);

    expect(artifact.provenance.provider).toBe('SmartSpectra');
    expect(artifact.provenance.requiredLiveSources).toEqual([
      'face.blinking',
      'cardio.pulseRate',
    ]);
    expect(artifact.resolvedContracts.map((c) => c.id)).toEqual([
      'face.blinking',
      'cardio.pulseRate',
    ]);
  });

  it('rejects source attempts to own mandatory guards', () => {
    expect(() =>
      compileRule({
        ...hero,
        guards: [],
      }),
    ).toThrow(/Mandatory contract guards are compiler-owned/);
  });

  it('serializes only after digest verification', () => {
    const artifact = compileRule(hero);
    const serialized = serializeCompiledRule(artifact);
    expect(serialized).toContain('"signalspec.compiled-rule.v1"');

    const tampered = structuredClone(artifact);
    tampered.sourceRule.id = 'tampered';
    expect(() => serializeCompiledRule(tampered)).toThrow(
      /digest verification failed/,
    );
  });
});
