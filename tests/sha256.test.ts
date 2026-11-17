import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../packages/compiler/src/index';

describe('browser-safe SHA-256', () => {
  it('matches SHA-256("abc")', () => {
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('matches SHA-256("")', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
  });
});
