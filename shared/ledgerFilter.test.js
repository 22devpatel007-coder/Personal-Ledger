import { describe, it, expect } from 'vitest';
import { parseHistoryFilter, filterRows } from './ledgerFilter.js';

describe('parseHistoryFilter', () => {
  it('returns { date: null, q: null } when no params are provided', () => {
    expect(parseHistoryFilter(new URLSearchParams())).toEqual({
      ok: true,
      value: { date: null, q: null },
    });
    expect(parseHistoryFilter({})).toEqual({
      ok: true,
      value: { date: null, q: null },
    });
    expect(parseHistoryFilter(null)).toEqual({
      ok: true,
      value: { date: null, q: null },
    });
    expect(parseHistoryFilter(undefined)).toEqual({
      ok: true,
      value: { date: null, q: null },
    });
  });

  it('accepts a valid ISO date', () => {
    const res = parseHistoryFilter(new URLSearchParams({ date: ' 2026-02-01 ' }));
    expect(res).toEqual({
      ok: true,
      value: { date: '2026-02-01', q: null },
    });
  });

  it.each(['2026-02-30', '26-02-01', 'garbage'])(
    'rejects invalid date %s with a fixed message that does not echo input',
    (badDate) => {
      const res = parseHistoryFilter(new URLSearchParams({ date: badDate }));
      expect(res.ok).toBe(false);
      expect(res.errors).toEqual([{ field: 'date', message: 'Enter a valid date' }]);
      expect(res.errors[0].message).not.toContain(badDate);
    }
  );

  it('trims q and accepts 1 to 50 characters', () => {
    const res = parseHistoryFilter(new URLSearchParams({ q: '  coffee shop  ' }));
    expect(res).toEqual({
      ok: true,
      value: { date: null, q: 'coffee shop' },
    });

    const max50 = 'a'.repeat(50);
    const res50 = parseHistoryFilter({ q: max50 });
    expect(res50).toEqual({
      ok: true,
      value: { date: null, q: max50 },
    });
  });

  it('rejects q longer than 50 characters with a fixed message', () => {
    const tooLong = 'x'.repeat(51);
    const res = parseHistoryFilter(new URLSearchParams({ q: tooLong }));
    expect(res.ok).toBe(false);
    expect(res.errors).toEqual([
      { field: 'q', message: 'Search text must be 1 to 50 characters' },
    ]);
    expect(res.errors[0].message).not.toContain(tooLong);
  });

  it('rejects q containing control characters', () => {
    for (const bad of ['abc\x00def', 'hello\nworld', 'test\x1f', 'del\x7f']) {
      const res = parseHistoryFilter({ q: bad });
      expect(res.ok).toBe(false);
      expect(res.errors).toEqual([
        { field: 'q', message: 'Search text must be 1 to 50 characters' },
      ]);
      expect(res.errors[0].message).not.toContain(bad);
    }
  });

  it('ignores empty or whitespace-only values for date and q', () => {
    const res = parseHistoryFilter(new URLSearchParams({ date: '', q: '   ' }));
    expect(res).toEqual({
      ok: true,
      value: { date: null, q: null },
    });
  });
});

describe('filterRows', () => {
  const sampleRows = [
    { id: 1, date: '2026-02-01', description: 'Opening Balance' },
    { id: 2, date: '2026-02-01', description: 'Morning Coffee' },
    { id: 3, date: '2026-02-02', description: 'Grocery Store' },
    { id: 4, date: '2026-02-02', description: 'Regex .* (test) [items]' },
    { id: 5, date: '2026-02-03', description: 'Evening coffee & snacks' },
  ];

  it('filters by exact date', () => {
    const result = filterRows(sampleRows, { date: '2026-02-02' });
    expect(result.map((r) => r.id)).toEqual([3, 4]);
  });

  it('filters by text case-insensitively', () => {
    const result = filterRows(sampleRows, { q: 'COFFEE' });
    expect(result.map((r) => r.id)).toEqual([2, 5]);
  });

  it('treats regex characters (.*, (, [) literally', () => {
    expect(filterRows(sampleRows, { q: '.*' }).map((r) => r.id)).toEqual([4]);
    expect(filterRows(sampleRows, { q: '(test)' }).map((r) => r.id)).toEqual([4]);
    expect(filterRows(sampleRows, { q: '[items]' }).map((r) => r.id)).toEqual([4]);
  });

  it('combines date and text with AND semantics', () => {
    const result = filterRows(sampleRows, { date: '2026-02-01', q: 'coffee' });
    expect(result.map((r) => r.id)).toEqual([2]);
  });

  it('matches opening row when searching for "opening"', () => {
    const result = filterRows(sampleRows, { q: 'opening' });
    expect(result.map((r) => r.id)).toEqual([1]);
  });

  it('does not mutate input array and preserves order', () => {
    const original = sampleRows.map((r) => ({ ...r }));
    const snapshot = JSON.stringify(original);

    const result = filterRows(original, { q: 'coffee' });

    expect(result).not.toBe(original);
    expect(result.map((r) => r.id)).toEqual([2, 5]);
    expect(JSON.stringify(original)).toBe(snapshot);
  });

  it('filters a 10,000-row array without error', () => {
    const bigRows = Array.from({ length: 10000 }, (_, i) => ({
      id: i,
      date: i % 2 === 0 ? '2026-02-01' : '2026-02-02',
      description: i % 100 === 0 ? `Special entry #${i}` : `Regular entry #${i}`,
    }));

    const result = filterRows(bigRows, { date: '2026-02-01', q: 'special' });
    expect(result).toHaveLength(100);
    expect(result[0].id).toBe(0);
    expect(result[99].id).toBe(9900);
  });
});
