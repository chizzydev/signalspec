import {
  compileRule,
  serializeCompiledRule,
  type CompiledRule,
} from '@signalspec/compiler';
import type { RuleDecision } from '@signalspec/runtime';

export const HERO_SOURCE_RULE = Object.freeze({
  id: 'pulse-gated-blink',
  description:
    'The same real blink is blocked until the live pulse contract is armed.',
  event: {
    source: 'face.blinking',
    operator: 'rising-edge',
  },
  when: [{ signal: 'cardio.pulseRate' }],
  action: {
    type: 'advance-card',
    target: 'demoDeck',
  },
} as const);

export const HERO_ARTIFACT: CompiledRule = compileRule(HERO_SOURCE_RULE);
export const HERO_EXPORT_FILENAME = 'signalspec-pulse-gated-blink.compiled.json';

export const DEMO_CARDS = Object.freeze([
  {
    kicker: 'CARD 01',
    title: 'Contract loaded',
    body: 'Blink is live, but the pulse dependency still owns permission.',
  },
  {
    kicker: 'CARD 02',
    title: 'Live action executed',
    body: 'The same blink now advanced this card because pulse became ARMED.',
  },
  {
    kicker: 'CARD 03',
    title: 'Portable by design',
    body: 'This behavior comes from the compiled rule, not from a demo-only branch.',
  },
]);

export function heroArtifactText(): string {
  return serializeCompiledRule(HERO_ARTIFACT);
}

export function downloadHeroArtifact(): void {
  const blob = new Blob([heroArtifactText()], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = HERO_EXPORT_FILENAME;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function applyHeroDecision(
  decision: RuleDecision,
  currentCardIndex: number,
): number {
  if (
    decision.decision === 'ALLOW' &&
    decision.action?.type === 'advance-card' &&
    decision.action?.target === 'demoDeck'
  ) {
    return Math.min(currentCardIndex + 1, DEMO_CARDS.length - 1);
  }

  return currentCardIndex;
}
