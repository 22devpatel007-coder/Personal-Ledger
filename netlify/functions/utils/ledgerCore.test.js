import { describe, it, expect } from 'vitest';
import {
  HEADERS,
  OPENING_ID,
  parseRows,
  getCurrentBalance,
  getLastRow,
  getRowCount,
  buildTailValues,
  computeSummary,
  checkIntegrity,
  findByIdempotencyKey,
  buildRowValues,
  toTransactionDTO,
  paginate,
} from './ledgerCore.js';
import { HttpError } from './http.js';

describe('ledgerCore', () => {
  describe('constants', () => {
    it('exports HEADERS with the 9 expected column names', () => {
      expect(HEADERS).toEqual([
        'Transaction ID',
        'Date',
        'Previous Balance',
        'Deduction',
        'Addition',
        'New Balance',
        'Description',
        'Created At',
        'Idempotency Key',
      ]);
    });

    it('exports OPENING_ID as OPENING', () => {
      expect(OPENING_ID).toBe('OPENING');
    });
  });

  describe('parseRows', () => {
    it('keeps accurate rowNumber with blank row in middle', () => {
      const values = [
        ['OPENING', '2026-02-01', 0, 0, 0, 19929, 'Opening Balance', '2026-02-01T00:00:00.000Z', ''],
        ['', '', '', '', '', '', '', '', ''], // blank row at sheet row 3
        ['tx-1', '2026-02-02', 19929, 500, 4000, 23429, 'Salary & Bills', '2026-02-02T10:00:00.000Z', 'idem-1'], // sheet row 4
      ];

      const rows = parseRows(values);
      expect(rows).toHaveLength(2);

      expect(rows[0]).toEqual({
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 1992900,
        description: 'Opening Balance',
        createdAt: '2026-02-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      });

      expect(rows[1]).toEqual({
        rowNumber: 4,
        id: 'tx-1',
        date: '2026-02-02',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Salary & Bills',
        createdAt: '2026-02-02T10:00:00.000Z',
        idempotencyKey: 'idem-1',
        isOpening: false,
      });
    });

    it('handles empty / undefined / null inputs gracefully', () => {
      expect(parseRows([])).toEqual([]);
      expect(parseRows(null)).toEqual([]);
      expect(parseRows(undefined)).toEqual([]);
    });

    it('defaults missing or blank amount cells to 0', () => {
      const values = [
        ['tx-1', '2026-02-01', '', null, undefined, '0'],
      ];
      const rows = parseRows(values);
      expect(rows[0].previousBalancePaise).toBe(0);
      expect(rows[0].deductionPaise).toBe(0);
      expect(rows[0].additionPaise).toBe(0);
      expect(rows[0].newBalancePaise).toBe(0);
    });

    it('throws HttpError 500 CONFIG_ERROR on invalid amount cells', () => {
      const values = [
        ['OPENING', '2026-02-01', 0, 'invalid-num', 0, 100],
      ];
      expect(() => parseRows(values)).toThrowError(HttpError);
      try {
        parseRows(values);
      } catch (err) {
        expect(err.status).toBe(500);
        expect(err.code).toBe('CONFIG_ERROR');
        expect(err.message).toBe('Invalid number in sheet row 2');
      }
    });

    it('supports optional startRowNumber parameter', () => {
      const values = [
        ['tx-10', '2026-02-10', 1000, 100, 0, 900, 'Row 10', '2026-02-10T10:00:00.000Z', ''],
        ['tx-11', '2026-02-11', 900, 0, 200, 1100, 'Row 11', '2026-02-11T10:00:00.000Z', ''],
      ];
      const rows = parseRows(values, 10);
      expect(rows).toHaveLength(2);
      expect(rows[0].rowNumber).toBe(10);
      expect(rows[1].rowNumber).toBe(11);
    });
  });

  describe('getCurrentBalance', () => {
    it('returns newBalancePaise of the last row', () => {
      const rows = [
        { rowNumber: 2, isOpening: true, newBalancePaise: 100000 },
        { rowNumber: 3, isOpening: false, newBalancePaise: 150000 },
      ];
      expect(getCurrentBalance(rows)).toBe(150000);
    });

    it('throws HttpError 500 CONFIG_ERROR if rows is empty', () => {
      expect(() => getCurrentBalance([])).toThrowError(HttpError);
      try {
        getCurrentBalance([]);
      } catch (err) {
        expect(err.status).toBe(500);
        expect(err.code).toBe('CONFIG_ERROR');
        expect(err.message).toBe('Ledger is empty');
      }
    });
  });

  describe('computeSummary', () => {
    it('summary excludes opening row', () => {
      const rows = [
        {
          rowNumber: 2,
          isOpening: true,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 100000,
        },
        {
          rowNumber: 3,
          isOpening: false,
          deductionPaise: 30000,
          additionPaise: 400000,
          newBalancePaise: 470000,
        },
        {
          rowNumber: 4,
          isOpening: false,
          deductionPaise: 50000,
          additionPaise: 0,
          newBalancePaise: 420000,
        },
      ];

      const summary = computeSummary(rows);
      expect(summary).toEqual({
        totalAdditionsPaise: 400000,
        totalDeductionsPaise: 80000,
        totalTransactions: 2,
      });
    });

    it('returns zeros when only opening row exists', () => {
      const rows = [
        {
          rowNumber: 2,
          isOpening: true,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 100000,
        },
      ];
      expect(computeSummary(rows)).toEqual({
        totalAdditionsPaise: 0,
        totalDeductionsPaise: 0,
        totalTransactions: 0,
      });
    });
  });

  describe('checkIntegrity', () => {
    it('returns ok: true for an integrity ok chain', () => {
      // Chain matching PRD test case:
      // (1222900, 0, 400000 -> 1622900)
      // (1622900, 30000, 400000 -> 1992900)
      // (1992900, 50000, 400000 -> 2342900)
      const rows = [
        {
          rowNumber: 2,
          id: OPENING_ID,
          previousBalancePaise: 0,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 1222900,
          isOpening: true,
        },
        {
          rowNumber: 3,
          id: 'tx-1',
          previousBalancePaise: 1222900,
          deductionPaise: 0,
          additionPaise: 400000,
          newBalancePaise: 1622900,
          isOpening: false,
        },
        {
          rowNumber: 4,
          id: 'tx-2',
          previousBalancePaise: 1622900,
          deductionPaise: 30000,
          additionPaise: 400000,
          newBalancePaise: 1992900,
          isOpening: false,
        },
        {
          rowNumber: 5,
          id: 'tx-3',
          previousBalancePaise: 1992900,
          deductionPaise: 50000,
          additionPaise: 400000,
          newBalancePaise: 2342900,
          isOpening: false,
        },
      ];

      expect(checkIntegrity(rows)).toEqual({
        ok: true,
        firstBadRow: null,
      });
    });

    it('returns firstBadRow: 2 when empty or first row is not OPENING', () => {
      expect(checkIntegrity([])).toEqual({ ok: false, firstBadRow: 2 });
      expect(checkIntegrity(null)).toEqual({ ok: false, firstBadRow: 2 });

      const notOpening = [
        {
          rowNumber: 2,
          id: 'NOT_OPENING',
          previousBalancePaise: 0,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 100000,
          isOpening: false,
        },
      ];
      expect(checkIntegrity(notOpening)).toEqual({ ok: false, firstBadRow: 2 });
    });

    it('detects bad integrity (wrong previous balance) and returns that row number', () => {
      const rows = [
        {
          rowNumber: 2,
          id: OPENING_ID,
          previousBalancePaise: 0,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 100000,
        },
        {
          rowNumber: 3,
          id: 'tx-1',
          previousBalancePaise: 99999, // Should be 100000
          deductionPaise: 10000,
          additionPaise: 0,
          newBalancePaise: 89999,
        },
      ];

      expect(checkIntegrity(rows)).toEqual({
        ok: false,
        firstBadRow: 3,
      });
    });

    it('detects bad integrity (wrong new balance) and returns that row number', () => {
      const rows = [
        {
          rowNumber: 2,
          id: OPENING_ID,
          previousBalancePaise: 0,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 100000,
        },
        {
          rowNumber: 3,
          id: 'tx-1',
          previousBalancePaise: 100000,
          deductionPaise: 10000,
          additionPaise: 0,
          newBalancePaise: 95000, // Should be 90000
        },
      ];

      expect(checkIntegrity(rows)).toEqual({
        ok: false,
        firstBadRow: 3,
      });
    });
  });

  describe('findByIdempotencyKey', () => {
    const rows = [
      { id: '1', idempotencyKey: 'key-abc-123' },
      { id: '2', idempotencyKey: 'key-xyz-789' },
      { id: '3', idempotencyKey: '' },
    ];

    it('finds row on key hit', () => {
      const found = findByIdempotencyKey(rows, 'key-xyz-789');
      expect(found).toBe(rows[1]);
    });

    it('returns undefined on key miss', () => {
      expect(findByIdempotencyKey(rows, 'key-non-existent')).toBeUndefined();
    });

    it('returns undefined on empty / missing / non-string key', () => {
      expect(findByIdempotencyKey(rows, '')).toBeUndefined();
      expect(findByIdempotencyKey(rows, '   ')).toBeUndefined();
      expect(findByIdempotencyKey(rows, null)).toBeUndefined();
      expect(findByIdempotencyKey(rows, undefined)).toBeUndefined();
    });
  });

  describe('buildRowValues', () => {
    it('returns 9-item array with correct order and rupee conversion', () => {
      const tx = {
        id: 'uuid-1234',
        date: '2026-02-01',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Monthly test',
        createdAt: '2026-02-01T12:00:00.000Z',
        idempotencyKey: 'idem-key-12345678',
      };

      const values = buildRowValues(tx);

      expect(values).toEqual([
        'uuid-1234',
        '2026-02-01',
        19929,
        500,
        4000,
        23429,
        'Monthly test',
        '2026-02-01T12:00:00.000Z',
        'idem-key-12345678',
      ]);
    });

    it('handles empty optional string fields with defaults', () => {
      const tx = {
        id: 'uuid-5678',
        date: '2026-02-02',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 0,
        description: null,
        createdAt: null,
        idempotencyKey: null,
      };

      const values = buildRowValues(tx);
      expect(values[6]).toBe('');
      expect(values[7]).toBe('');
      expect(values[8]).toBe('');
    });
  });

  describe('toTransactionDTO', () => {
    it('returns transaction DTO shape matching spec', () => {
      const row = {
        rowNumber: 5,
        id: 'uuid-1234',
        date: '2026-02-01',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Grocery & Salary',
        createdAt: '2026-02-01T12:00:00.000Z',
        idempotencyKey: 'some-key',
        isOpening: false,
      };

      const dto = toTransactionDTO(row);

      expect(dto).toEqual({
        rowNumber: 5,
        id: 'uuid-1234',
        date: '2026-02-01',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Grocery & Salary',
        createdAt: '2026-02-01T12:00:00.000Z',
        isOpening: false,
      });

      // Verify idempotencyKey is excluded
      expect(dto).not.toHaveProperty('idempotencyKey');
    });
  });

  describe('getLastRow', () => {
    it('returns the rowNumber of the last row', () => {
      expect(getLastRow([{ rowNumber: 2, isOpening: true }])).toBe(2);
      expect(
        getLastRow([
          { rowNumber: 2, isOpening: true },
          { rowNumber: 3, isOpening: false },
          { rowNumber: 5, isOpening: false },
        ])
      ).toBe(5);
    });

    it('returns 1 when rows is empty or not an array', () => {
      expect(getLastRow([])).toBe(1);
      expect(getLastRow(null)).toBe(1);
      expect(getLastRow(undefined)).toBe(1);
    });
  });

  describe('paginate', () => {
    const sampleRows = [2, 3, 4, 5, 6].map(rowNumber => ({
      rowNumber,
      id: rowNumber === 2 ? OPENING_ID : `tx-${rowNumber}`,
      date: `2026-02-0${rowNumber}`,
      previousBalancePaise: (rowNumber - 2) * 10000,
      deductionPaise: 0,
      additionPaise: 10000,
      newBalancePaise: (rowNumber - 1) * 10000,
      description: `Entry ${rowNumber}`,
      createdAt: `2026-02-0${rowNumber}T10:00:00.000Z`,
      idempotencyKey: `key-${rowNumber}`,
      isOpening: rowNumber === 2,
    }));

    it('returns newest-first first page with hasMore true and nextBeforeRow', () => {
      const page = paginate(sampleRows, { limit: 2 });
      expect(page.transactions.map(tx => tx.rowNumber)).toEqual([6, 5]);
      expect(page.pageInfo).toEqual({
        hasMore: true,
        nextBeforeRow: 5,
      });
      expect(page.transactions[0]).not.toHaveProperty('idempotencyKey');
    });

    it('returns subsequent page using beforeRow and hasMore false at the end', () => {
      const page2 = paginate(sampleRows, { limit: 2, beforeRow: 5 });
      expect(page2.transactions.map(tx => tx.rowNumber)).toEqual([4, 3]);
      expect(page2.pageInfo).toEqual({
        hasMore: true,
        nextBeforeRow: 3,
      });

      const page3 = paginate(sampleRows, { limit: 2, beforeRow: 3 });
      expect(page3.transactions.map(tx => tx.rowNumber)).toEqual([2]);
      expect(page3.pageInfo).toEqual({
        hasMore: false,
        nextBeforeRow: null,
      });
    });

    it('returns all rows newest-first with hasMore false when limit >= rows.length', () => {
      const page = paginate(sampleRows);
      expect(page.transactions.map(tx => tx.rowNumber)).toEqual([6, 5, 4, 3, 2]);
      expect(page.pageInfo).toEqual({
        hasMore: false,
        nextBeforeRow: null,
      });
    });

    it('clamps limit between 1 and 200 and defaults invalid values to 50', () => {
      const low = paginate(sampleRows, { limit: 0 });
      expect(low.transactions.map(tx => tx.rowNumber)).toEqual([6]);
      expect(low.pageInfo).toEqual({ hasMore: true, nextBeforeRow: 6 });

      const negative = paginate(sampleRows, { limit: -10 });
      expect(negative.transactions).toHaveLength(1);

      const manyRows = Array.from({ length: 210 }, (_, idx) => ({
        rowNumber: idx + 2,
        id: `tx-${idx + 2}`,
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 0,
        description: '',
        createdAt: '',
        idempotencyKey: '',
        isOpening: idx === 0,
      }));
      const high = paginate(manyRows, { limit: 500 });
      expect(high.transactions).toHaveLength(200);
      expect(high.pageInfo).toEqual({
        hasMore: true,
        nextBeforeRow: 12,
      });

      const invalid = paginate(manyRows, { limit: 'not-a-number' });
      expect(invalid.transactions).toHaveLength(50);
    });

    it('handles empty rows and non-positive beforeRow gracefully', () => {
      expect(paginate([])).toEqual({
        transactions: [],
        pageInfo: { hasMore: false, nextBeforeRow: null },
      });

      const ignoredBeforeRow = paginate(sampleRows, { limit: 2, beforeRow: 0 });
      expect(ignoredBeforeRow.transactions.map(tx => tx.rowNumber)).toEqual([6, 5]);
    });
  });

  describe('getRowCount', () => {
    it('returns 0 for empty array or non-array inputs', () => {
      expect(getRowCount([])).toBe(0);
      expect(getRowCount(null)).toBe(0);
      expect(getRowCount(undefined)).toBe(0);
    });

    it('returns 0 for opening-only array', () => {
      expect(getRowCount([{ rowNumber: 2, id: OPENING_ID, isOpening: true }])).toBe(0);
      expect(getRowCount([{ rowNumber: 2, id: OPENING_ID, isOpening: false }])).toBe(0);
    });

    it('returns count of transaction rows excluding opening', () => {
      const rows = [
        { rowNumber: 2, id: OPENING_ID, isOpening: true },
        { rowNumber: 3, id: 'tx-1', isOpening: false },
        { rowNumber: 4, id: 'tx-2', isOpening: false },
        { rowNumber: 5, id: 'tx-3', isOpening: false },
      ];
      expect(getRowCount(rows)).toBe(3);
    });
  });

  describe('buildTailValues', () => {
    const rows = [
      {
        rowNumber: 2,
        id: OPENING_ID,
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        description: 'Opening',
        createdAt: '2026-02-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
      {
        rowNumber: 3,
        id: 'tx-1',
        date: '2026-02-02',
        previousBalancePaise: 100000,
        deductionPaise: 20000,
        additionPaise: 0,
        newBalancePaise: 80000,
        description: 'First',
        createdAt: '2026-02-02T10:00:00.000Z',
        idempotencyKey: 'idem-1',
        isOpening: false,
      },
      {
        rowNumber: 4,
        id: 'tx-2',
        date: '2026-02-03',
        previousBalancePaise: 80000,
        deductionPaise: 0,
        additionPaise: 50000,
        newBalancePaise: 130000,
        description: 'Second',
        createdAt: '2026-02-03T10:00:00.000Z',
        idempotencyKey: 'idem-2',
        isOpening: false,
      },
    ];

    it('converts rows from firstChangedRow onward into buildRowValues-formatted arrays', () => {
      expect(buildTailValues(rows, 3)).toEqual([
        buildRowValues(rows[1]),
        buildRowValues(rows[2]),
      ]);
      expect(buildTailValues(rows, 4)).toEqual([buildRowValues(rows[2])]);
    });

    it('returns [] when firstChangedRow is past the last row', () => {
      expect(buildTailValues(rows, 5)).toEqual([]);
      expect(buildTailValues([], 2)).toEqual([]);
    });
  });
});
