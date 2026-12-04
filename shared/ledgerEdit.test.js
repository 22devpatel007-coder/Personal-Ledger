import { describe, it, expect } from 'vitest';
import { applyEdit, applyDelete } from './ledgerEdit.js';

function makeRows() {
  return [
    {
      rowNumber: 2,
      id: 'OPENING',
      date: '2026-01-01',
      previousBalancePaise: 0,
      deductionPaise: 0,
      additionPaise: 1992900,
      newBalancePaise: 1992900,
      description: 'Opening balance',
      createdAt: '2026-01-01T00:00:00.000Z',
      idempotencyKey: 'open-1',
      isOpening: true,
    },
    {
      rowNumber: 3,
      id: 'tx-1',
      date: '2026-01-02',
      previousBalancePaise: 1992900,
      deductionPaise: 50000,
      additionPaise: 400000,
      newBalancePaise: 2342900,
      description: 'Groceries and refund',
      createdAt: '2026-01-02T10:00:00.000Z',
      idempotencyKey: 'k-1',
      isOpening: false,
    },
    {
      rowNumber: 4,
      id: 'tx-2',
      date: '2026-01-03',
      previousBalancePaise: 2342900,
      deductionPaise: 100000,
      additionPaise: 0,
      newBalancePaise: 2242900,
      description: 'Rent',
      createdAt: '2026-01-03T10:00:00.000Z',
      idempotencyKey: 'k-2',
      isOpening: false,
    },
    {
      rowNumber: 5,
      id: 'tx-3',
      date: '2026-01-04',
      previousBalancePaise: 2242900,
      deductionPaise: 0,
      additionPaise: 25000,
      newBalancePaise: 2267900,
      description: 'Cashback',
      createdAt: '2026-01-04T10:00:00.000Z',
      idempotencyKey: 'k-3',
      isOpening: false,
    },
  ];
}

function assertChainIntegrity(rows) {
  expect(rows.length).toBeGreaterThan(0);
  expect(rows[0].id).toBe('OPENING');
  for (let i = 1; i < rows.length; i += 1) {
    expect(rows[i].rowNumber).toBe(rows[i - 1].rowNumber + 1);
    expect(rows[i].previousBalancePaise).toBe(rows[i - 1].newBalancePaise);
    expect(rows[i].newBalancePaise).toBe(
      rows[i].previousBalancePaise - rows[i].deductionPaise + rows[i].additionPaise,
    );
  }
}

describe('ledgerEdit', () => {
  it('verifies PRD numbers: 1992900 - 50000 + 400000 = 2342900', () => {
    const rows = makeRows().slice(0, 2);
    const result = applyEdit(rows, 3, {
      date: '2026-01-02',
      deductionPaise: 50000,
      additionPaise: 400000,
      description: 'PRD check',
    });

    expect(result.rows[1].previousBalancePaise).toBe(1992900);
    expect(result.rows[1].newBalancePaise).toBe(2342900);
    expect(result.currentBalancePaise).toBe(2342900);
    assertChainIntegrity(result.rows);
  });

  it('edits middle row and recomputes tail while preserving immutable metadata', () => {
    const rows = makeRows();
    const result = applyEdit(rows, 3, {
      date: '2026-01-02',
      deductionPaise: 100000,
      additionPaise: 0,
      description: 'Updated groceries',
    });

    expect(result.firstChangedRow).toBe(3);
    expect(result.newLastRow).toBe(5);
    expect(result.rows[1]).toMatchObject({
      rowNumber: 3,
      id: 'tx-1',
      date: '2026-01-02',
      previousBalancePaise: 1992900,
      deductionPaise: 100000,
      additionPaise: 0,
      newBalancePaise: 1892900,
      description: 'Updated groceries',
      createdAt: '2026-01-02T10:00:00.000Z',
      idempotencyKey: 'k-1',
      isOpening: false,
    });
    expect(result.rows[2].previousBalancePaise).toBe(1892900);
    expect(result.rows[2].newBalancePaise).toBe(1792900);
    expect(result.rows[3].previousBalancePaise).toBe(1792900);
    expect(result.rows[3].newBalancePaise).toBe(1817900);
    expect(result.currentBalancePaise).toBe(1817900);
    assertChainIntegrity(result.rows);
  });

  it('edits last row', () => {
    const rows = makeRows();
    const result = applyEdit(rows, 5, {
      date: '2026-01-05',
      deductionPaise: 42900,
      additionPaise: 0,
      description: 'Final adjustment',
    });

    expect(result.firstChangedRow).toBe(5);
    expect(result.newLastRow).toBe(5);
    expect(result.rows[3].previousBalancePaise).toBe(2242900);
    expect(result.rows[3].newBalancePaise).toBe(2200000);
    expect(result.currentBalancePaise).toBe(2200000);
    assertChainIntegrity(result.rows);
  });

  it('allows edit that makes balance negative', () => {
    const rows = makeRows();
    const result = applyEdit(rows, 3, {
      date: '2026-01-02',
      deductionPaise: 2500000,
      additionPaise: 0,
      description: 'Large expense',
    });

    expect(result.rows[1].newBalancePaise).toBe(-507100);
    expect(result.rows[2].newBalancePaise).toBe(-607100);
    expect(result.currentBalancePaise).toBe(-582100);
    assertChainIntegrity(result.rows);
  });

  it('deletes middle row, shifts rowNumbers, and recomputes tail', () => {
    const rows = makeRows();
    const result = applyDelete(rows, 4);

    expect(result.firstChangedRow).toBe(4);
    expect(result.newLastRow).toBe(4);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.map((r) => r.id)).toEqual(['OPENING', 'tx-1', 'tx-3']);
    expect(result.rows.map((r) => r.rowNumber)).toEqual([2, 3, 4]);
    expect(result.rows[2].previousBalancePaise).toBe(2342900);
    expect(result.rows[2].newBalancePaise).toBe(2367900);
    expect(result.currentBalancePaise).toBe(2367900);
    assertChainIntegrity(result.rows);
  });

  it('deletes last row', () => {
    const rows = makeRows();
    const result = applyDelete(rows, 5);

    expect(result.firstChangedRow).toBe(5);
    expect(result.newLastRow).toBe(4);
    expect(result.rows).toHaveLength(3);
    expect(result.rows.map((r) => r.id)).toEqual(['OPENING', 'tx-1', 'tx-2']);
    expect(result.currentBalancePaise).toBe(2242900);
    assertChainIntegrity(result.rows);
  });

  it('refuses opening row for both edit and delete', () => {
    const rows = makeRows();
    const patch = {
      date: '2026-01-01',
      deductionPaise: 0,
      additionPaise: 100,
      description: 'Hack',
    };

    expect(() => applyEdit(rows, 2, patch)).toThrow('Opening row cannot be modified');
    expect(() => applyDelete(rows, 2)).toThrow('Opening row cannot be modified');

    // Also guard when index === 0 even if isOpening/id flags are missing
    const noFlagRows = makeRows().map((r) => ({ ...r, isOpening: false, id: 'ROW' }));
    expect(() => applyEdit(noFlagRows, 2, patch)).toThrow('Opening row cannot be modified');
    expect(() => applyDelete(noFlagRows, 2)).toThrow('Opening row cannot be modified');
  });

  it('refuses unknown row and invalid/empty rows for both edit and delete', () => {
    const rows = makeRows();
    const patch = {
      date: '2026-01-02',
      deductionPaise: 0,
      additionPaise: 0,
      description: 'Noop',
    };

    expect(() => applyEdit(rows, 99, patch)).toThrow('Row not found');
    expect(() => applyDelete(rows, 99)).toThrow('Row not found');

    expect(() => applyEdit([], 2, patch)).toThrow('Rows must be a non-empty array');
    expect(() => applyDelete([], 2)).toThrow('Rows must be a non-empty array');
    expect(() => applyEdit(null, 2, patch)).toThrow('Rows must be a non-empty array');
    expect(() => applyDelete(undefined, 2)).toThrow('Rows must be a non-empty array');
  });

  it('does not mutate input rows on edit or delete', () => {
    const rows = makeRows();
    const snapshot = JSON.stringify(rows);

    applyEdit(rows, 3, {
      date: '2026-01-09',
      deductionPaise: 100,
      additionPaise: 200,
      description: 'Changed',
    });
    expect(JSON.stringify(rows)).toBe(snapshot);

    applyDelete(rows, 4);
    expect(JSON.stringify(rows)).toBe(snapshot);
  });
});
