import { expect, test } from 'vitest';

import { compileRule } from '../packages/compiler/src/index';
import { SignalRuntimeEngine } from '../packages/runtime/src/index';

test('B2-B4 zero-credit executable witness', () => {
  const artifact = compileRule({
    id: 'pulse-gated-blink',
    description: 'Same blink; different permission when pulse contract changes state.',
    event: {
      source: 'face.blinking',
      operator: 'rising-edge',
    },
    when: [{ signal: 'cardio.pulseRate' }],
    action: {
      type: 'advance-card',
      target: 'demoDeck',
    },
  });

  const runtime = new SignalRuntimeEngine();

  runtime.update({
    session: 'RUNNING',
    validationCode: 'kOk',
    signals: {},
  });

  const early = runtime.evaluate(artifact, {
    source: 'face.blinking',
    operator: 'rising-edge',
  });

  runtime.update({
    session: 'RUNNING',
    validationCode: 'kOk',
    signals: {
      'cardio.pulseRate': {
        present: true,
        confidence: 50,
      },
    },
  });

  const armed = runtime.evaluate(artifact, {
    source: 'face.blinking',
    operator: 'rising-edge',
  });

  runtime.update({
    session: 'RUNNING',
    validationCode: 'kFrameRateTooLow',
    signals: {
      'cardio.pulseRate': {
        present: true,
        confidence: 50,
      },
    },
  });

  const suspended = runtime.evaluate(artifact, {
    source: 'face.blinking',
    operator: 'rising-edge',
  });

  runtime.update({
    session: 'RUNNING',
    validationCode: 'kOk',
    signals: {
      'cardio.pulseRate': {
        present: true,
        confidence: 50,
      },
    },
  });

  const recovered = runtime.evaluate(artifact, {
    source: 'face.blinking',
    operator: 'rising-edge',
  });

  console.log(`ARTIFACT_SHA256=${artifact.digest.value}`);
  console.log(`EARLY=${early.decision} ${early.reason}`);
  console.log(`ARMED=${armed.decision} ${armed.reason}`);
  console.log(`SUSPENDED=${suspended.decision} ${suspended.reason}`);
  console.log(`RECOVERED=${recovered.decision} ${recovered.reason}`);
  console.log('B2_B4_WITNESS=PASS');

  expect(early.decision).toBe('BLOCK');
  expect(armed.decision).toBe('ALLOW');
  expect(suspended.decision).toBe('BLOCK');
  expect(recovered.decision).toBe('ALLOW');
});
