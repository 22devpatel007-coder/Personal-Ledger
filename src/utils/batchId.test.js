import { describe, it, expect, afterEach, vi } from 'vitest';
import { computeBatchId } from './batchId.js';

const HEX_12_REGEX = /^[a-f0-9]{12}$/;

describe('computeBatchId', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns a deterministic 12-char lowercase hex id for identical input', async () => {
    const input = 'Date,Deduction,Addition\n2026-01-01,0,1000\n';
    const first = await computeBatchId(input);
    const second = await computeBatchId(input);

    expect(first).toMatch(HEX_12_REGEX);
    expect(second).toBe(first);
  });

  it('returns different ids for different inputs', async () => {
    const idA = await computeBatchId('Date,Deduction,Addition\n2026-01-01,0,1000\n');
    const idB = await computeBatchId('Date,Deduction,Addition\n2026-01-02,0,1000\n');

    expect(idA).toMatch(HEX_12_REGEX);
    expect(idB).toMatch(HEX_12_REGEX);
    expect(idA).not.toBe(idB);
  });

  it('falls back to random id persisted in localStorage when crypto.subtle is undefined', async () => {
    const store = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, v);
      },
    });
    vi.stubGlobal('crypto', {
      getRandomValues: (arr) => {
        for (let i = 0; i < arr.length; i++) {
          arr[i] = (i * 37 + 11) & 0xff;
        }
        return arr;
      },
    });

    const input = 'Date,Deduction,Addition\n2026-01-01,50,0\n';
    const first = await computeBatchId(input);

    expect(first).toMatch(HEX_12_REGEX);
    expect(store.size).toBe(1);

    // Change getRandomValues output to prove the second call reuses localStorage
    vi.stubGlobal('crypto', {
      getRandomValues: (arr) => {
        arr.fill(0xff);
        return arr;
      },
    });

    const second = await computeBatchId(input);
    expect(second).toBe(first);
  });

  it('works when crypto is completely unavailable (Math.random fallback)', async () => {
    vi.stubGlobal('crypto', undefined);
    vi.stubGlobal('localStorage', undefined);

    const id = await computeBatchId('Date,Addition\n2026-01-01,500\n');
    expect(id).toMatch(HEX_12_REGEX);
  });
});
