import { describe, expect, it } from 'vitest';
import { observedState } from '../packages/smartspectra-adapter/src/state';

describe('observedState', () => {
  it('is warming before a sample exists', () => {
    expect(observedState(false, null)).toBe('WARMING_UP');
  });

  it('preserves present-but-unready when confidence is zero', () => {
    expect(observedState(true, 0)).toBe('PRESENT_UNREADY');
  });

  it('preserves present-but-unready when confidence is absent', () => {
    expect(observedState(true, null)).toBe('PRESENT_UNREADY');
  });

  it('arms only after positive confidence', () => {
    expect(observedState(true, 0.01)).toBe('ARMED');
  });
});
