import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { newIdempotencyKey } from './idempotency.js';

describe('newIdempotencyKey', () => {
  it('returns a string matching /^[A-Za-z0-9-]{16,64}$/', () => {
    const key = newIdempotencyKey();
    expect(key).toMatch(/^[A-Za-z0-9-]{16,64}$/);
  });

  it('two calls return different keys', () => {
    const a = newIdempotencyKey();
    const b = newIdempotencyKey();
    expect(a).not.toBe(b);
  });

  it('fallback path works when crypto.randomUUID is deleted', () => {
    const original = crypto.randomUUID;
    try {
      crypto.randomUUID = undefined;
      const key = newIdempotencyKey();
      expect(key).toMatch(/^[a-f0-9]{32}$/);
      expect(key.length).toBe(32);
    } finally {
      crypto.randomUUID = original;
    }
  });
});
