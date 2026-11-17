import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { compileRule } from '../packages/compiler/src/index';
import { canonicalize, loadCompiledRule } from '../packages/artifact/src/index';
import { SignalRuntimeEngine } from '../packages/runtime/src/index';
const source = { id: 'test-rule', event: { source: 'face.blinking', operator: 'rising-edge' }, when: [{ signal: 'cardio.pulseRate' }], action: { type: 'advance-card', target: 'demoDeck' } };
function rehash(artifact: any) { const { digest, ...core } = artifact; artifact.digest.value = crypto.createHash('sha256').update(canonicalize(core)).digest('hex'); return artifact; }
const cases: [string, (a: any) => void][] = [
  ['missing mandatory guards', a => { a.executionPlan.guards = []; }],
  ['unknown guard', a => { a.executionPlan.guards[0].type = 'custom'; }],
  ['duplicate guard', a => { a.executionPlan.guards.push(a.executionPlan.guards[0]); }],
  ['unknown signal', a => { a.sourceRule.when[0].signal = 'unknown'; }],
  ['unknown policy', a => { a.executionPlan.guards[1].policy = 'unknown'; }],
  ['action mismatch', a => { a.executionPlan.action = { ...a.executionPlan.action, target: 'different' }; }],
  ['event mismatch', a => { a.executionPlan.event.source = 'cardio.hrv'; }],
  ['unsupported format/schema', a => { a.format = 'signalspec.compiled-rule.v2'; }],
  ['unsupported compiler', a => { a.compilerVersion = '99'; }],
  ['unsupported registry', a => { a.contractRegistryVersion = '99'; }],
  ['contract metadata mismatch', a => { a.resolvedContracts[1].confidence.threshold = -1; }],
  ['provenance mismatch', a => { a.provenance.requiredLiveSources = ['face.blinking']; }],
  ['extra guard coverage', a => { a.executionPlan.guards[0].signal = 'cardio.hrv'; }],
  ['wrong required state', a => { a.executionPlan.guards[0].required = 'DISCONNECTED'; }],
  ['extra root field', a => { a.sessionBiometrics = {}; }],
];
describe('compiler-independent artifact acceptance', () => {
  it.each(cases)('rejects rehashed %s before runtime evaluation', (_label, change) => {
    const artifact = structuredClone(compileRule(source)); change(artifact); rehash(artifact);
    expect(() => loadCompiledRule(artifact)).toThrow();
    expect(() => new SignalRuntimeEngine().evaluate(artifact, { source: 'face.blinking', operator: 'rising-edge' })).toThrow();
  });
  it.each(['bytes', 'guards'])('rejects changed %s with original SHA', kind => {
    const artifact = structuredClone(compileRule(source));
    if (kind === 'bytes') artifact.sourceRule.id = 'changed'; else artifact.executionPlan.guards = [];
    expect(() => loadCompiledRule(artifact)).toThrow(/digest/);
  });
  it.each([null, [], {}, { format: 'signalspec.compiled-rule.v1' }])('rejects malformed artifact %j', artifact => {
    expect(() => loadCompiledRule(artifact)).toThrow();
  });
  it('accepts a normal JSON-exported compiler artifact and owns an immutable copy', () => {
    const raw = JSON.parse(JSON.stringify(compileRule(source))); const artifact = loadCompiledRule(raw);
    expect(Object.isFrozen(artifact)).toBe(true); expect(Object.isFrozen(artifact.executionPlan.guards[0])).toBe(true);
    raw.executionPlan.guards = []; expect(artifact.executionPlan.guards).toHaveLength(2);
    expect(() => { artifact.executionPlan.guards.length = 0; }).toThrow();
    expect(loadCompiledRule(artifact)).toBe(artifact);
    const runtime = new SignalRuntimeEngine(); runtime.update({ session: 'RUNNING', validationCode: 'kOk', signals: { 'cardio.pulseRate': { present: true, confidence: 1 } } });
    expect(runtime.evaluate(artifact, { source: 'face.blinking', operator: 'rising-edge' }).decision).toBe('ALLOW');
  });
  it('blocks disconnected event-only rules too', () => {
    const artifact = compileRule({ ...source, when: [] });
    expect(new SignalRuntimeEngine().evaluate(artifact, { source: 'face.blinking', operator: 'rising-edge' }).decision).toBe('BLOCK');
  });
  it('rejects non-JSON canonicalization rather than ambiguous hashes', () => {
    for (const value of [undefined, NaN, Infinity, new Date(), [undefined], Array(2)]) expect(() => canonicalize(value)).toThrow();
  });
});
describe('strict source objects', () => {
  it.each([
    { ...source, typo: true },
    { ...source, event: { ...source.event, guards: [] } },
    { ...source, event: { ...source.event, operatr: 'rising-edge' } },
    { ...source, action: { ...source.action, targte: 'demoDeck' } },
    { ...source, when: [{ signal: 'cardio.pulseRate', optional: true }] },
    { ...source, event: { ...source.event, source: 'unknown' } },
    { ...source, when: [{ signal: '__proto__' }] },
    { ...source, description: 3 },
    { ...source, action: { type: 'advance-card', target: 3 } },
    { ...source, when: [{ signal: 'cardio.pulseRate' }, { signal: 'cardio.pulseRate' }] },
  ])('rejects unsupported or malformed source %j', rule => { expect(() => compileRule(rule)).toThrow(); });
});
