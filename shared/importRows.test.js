import { describe, it, expect } from 'vitest';
import { mapAndValidateCsv, validateImportChunk } from './importRows.js';

const TODAY = '2026-06-01';

describe('mapAndValidateCsv', () => {
  it('supports header aliases, rupee/comma formatting, and DD/MM/YYYY & DD-MM-YYYY dates', () => {
    const csv = [
      ' Date , Debit , Credit , About , New Balance , Extra ',
      '15/01/2026,"₹1,200.50",,Groceries,8799.50,ignored',
      '16-01-2026,,₹ 500,Refund,"₹9,299.50",ignored',
    ].join('\n');

    const res = mapAndValidateCsv(csv, { todayISO: TODAY });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.rows).toEqual([
      {
        line: 2,
        date: '2026-01-15',
        deductionPaise: 120050,
        additionPaise: 0,
        description: 'Groceries',
        balancePaise: 879950,
      },
      {
        line: 3,
        date: '2026-01-16',
        deductionPaise: 0,
        additionPaise: 50000,
        description: 'Refund',
        balancePaise: 929950,
      },
    ]);
    expect(res.stats).toEqual({
      count: 2,
      totalAdditionsPaise: 50000,
      totalDeductionsPaise: 120050,
    });
  });

  it('supports note alias and single addition/deduction column', () => {
    const csv = [
      'date,addition,note',
      '2026-01-10,250,Salary',
    ].join('\n');

    const res = mapAndValidateCsv(csv, { todayISO: TODAY });
    expect(res.ok).toBe(true);
    expect(res.rows).toEqual([
      {
        line: 2,
        date: '2026-01-10',
        deductionPaise: 0,
        additionPaise: 25000,
        description: 'Salary',
      },
    ]);
  });

  it('rejects bad date, both-zero row, and 201-char description', () => {
    const longDesc = 'a'.repeat(201);
    const csv = [
      'date,deduction,addition,description',
      '31/02/2026,100,0,Bad calendar date',
      '2026-01-10,0,0,Both zero',
      `2026-01-11,50,0,${longDesc}`,
    ].join('\n');

    const res = mapAndValidateCsv(csv, { todayISO: TODAY });
    expect(res.ok).toBe(false);
    expect(res.rows).toEqual([]);
    expect(res.errors).toEqual([
      { line: 2, field: 'date', message: 'Enter a valid date' },
      { line: 3, field: 'addition', message: 'Enter a deduction or an addition' },
      {
        line: 4,
        field: 'description',
        message: 'Description must be 200 characters or fewer',
      },
    ]);
  });

  it('emits balance mismatch warning without blocking ok: true', () => {
    const csv = [
      'date,deduction,addition,description,balance',
      '2026-01-01,0,1000,Opening,1000',
      '2026-01-02,200,0,Spend,900',
    ].join('\n');

    const res = mapAndValidateCsv(csv, { todayISO: TODAY });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toHaveLength(1);
    expect(res.warnings[0]).toMatchObject({
      line: 3,
      field: 'balance',
      expectedPaise: 80000,
      actualPaise: 90000,
    });
  });

  it('emits descending dates warning without blocking ok: true', () => {
    const csv = [
      'date,deduction,addition,description',
      '2026-01-10,100,0,First',
      '2026-01-05,50,0,Out of order',
    ].join('\n');

    const res = mapAndValidateCsv(csv, { todayISO: TODAY });
    expect(res.ok).toBe(true);
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([
      {
        line: 3,
        field: 'date',
        message: 'Dates are not in ascending order',
      },
    ]);
  });

  it('returns error when CSV has no data rows or missing required headers', () => {
    const emptyRes = mapAndValidateCsv('date,deduction,addition\n', { todayISO: TODAY });
    expect(emptyRes.ok).toBe(false);
    expect(emptyRes.errors).toEqual([
      { line: 1, field: 'file', message: 'CSV has no data rows' },
    ]);

    const missingCols = mapAndValidateCsv('foo,bar\n1,2', { todayISO: TODAY });
    expect(missingCols.ok).toBe(false);
    expect(missingCols.errors).toHaveLength(2);
  });

  it('returns CsvError as file error and caps row errors at 50', () => {
    const malformed = mapAndValidateCsv('date,deduction\n"unclosed', { todayISO: TODAY });
    expect(malformed.ok).toBe(false);
    expect(malformed.errors[0].field).toBe('file');

    const manyBadRows = ['date,deduction'];
    for (let i = 0; i < 60; i++) {
      manyBadRows.push('bad-date,10');
    }
    const capped = mapAndValidateCsv(manyBadRows.join('\n'), { todayISO: TODAY });
    expect(capped.ok).toBe(false);
    expect(capped.errors).toHaveLength(50);
  });
});

describe('validateImportChunk', () => {
  const validPayload = {
    batchId: 'a1b2c3d4e5f6',
    startIndex: 0,
    afterRow: 2,
    rows: [
      {
        date: '2026-01-15',
        deductionPaise: 120050,
        additionPaise: 0,
        description: 'Groceries',
      },
      {
        date: '2026-01-16',
        deductionPaise: 0,
        additionPaise: 50000,
        description: 'Refund',
      },
    ],
  };

  it('accepts a valid chunk and generates deterministic idempotency keys', () => {
    const res = validateImportChunk(validPayload, { todayISO: TODAY });
    expect(res.ok).toBe(true);
    expect(res.value).toEqual({
      batchId: 'a1b2c3d4e5f6',
      startIndex: 0,
      afterRow: 2,
      rows: [
        {
          date: '2026-01-15',
          deductionPaise: 120050,
          additionPaise: 0,
          description: 'Groceries',
          idempotencyKey: 'imp-a1b2c3d4e5f6-000000',
        },
        {
          date: '2026-01-16',
          deductionPaise: 0,
          additionPaise: 50000,
          description: 'Refund',
          idempotencyKey: 'imp-a1b2c3d4e5f6-000001',
        },
      ],
    });
  });

  it('rejects chunk with 501 rows', () => {
    const rows = Array.from({ length: 501 }, () => ({
      date: '2026-01-15',
      deductionPaise: 100,
      additionPaise: 0,
      description: 'Item',
    }));
    const res = validateImportChunk({ ...validPayload, rows }, { todayISO: TODAY });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => e.field === 'rows')).toBe(true);
  });

  it('rejects string paise and float paise', () => {
    const res = validateImportChunk(
      {
        ...validPayload,
        rows: [
          {
            date: '2026-01-15',
            deductionPaise: '100',
            additionPaise: 0,
            description: 'String paise',
          },
          {
            date: '2026-01-15',
            deductionPaise: 0,
            additionPaise: 12.5,
            description: 'Float paise',
          },
        ],
      },
      { todayISO: TODAY }
    );
    expect(res.ok).toBe(false);
    expect(res.errors).toEqual([
      { index: 0, field: 'deduction', message: 'Enter a valid amount' },
      { index: 1, field: 'addition', message: 'Enter a valid amount' },
    ]);
  });

  it('rejects bad batchId', () => {
    const res = validateImportChunk(
      { ...validPayload, batchId: 'NOT-HEX-1234' },
      { todayISO: TODAY }
    );
    expect(res.ok).toBe(false);
    expect(res.errors).toEqual([{ field: 'batchId', message: 'Invalid batchId' }]);
  });

  it('rejects afterRow < 2', () => {
    const res = validateImportChunk({ ...validPayload, afterRow: 1 }, { todayISO: TODAY });
    expect(res.ok).toBe(false);
    expect(res.errors).toEqual([{ field: 'afterRow', message: 'Invalid afterRow' }]);
  });
});
