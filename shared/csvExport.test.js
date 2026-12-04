import { describe, it, expect } from 'vitest';
import { buildCsv } from './csvExport.js';
import { mapAndValidateCsv } from './importRows.js';

describe('buildCsv', () => {
  it('includes UTF-8 BOM, header, and CRLF line endings', () => {
    const csv = buildCsv([
      {
        id: 'tx-1',
        date: '2026-12-01',
        deductionPaise: 50000,
        additionPaise: 0,
        description: 'Groceries',
        balancePaise: 150000,
      },
    ]);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toBe(
      '\uFEFFdate,deduction,addition,description,balance\r\n2026-12-01,500.00,0.00,Groceries,1500.00\r\n'
    );
  });

  it('quotes fields containing commas, double quotes, CR, or LF per RFC-4180', () => {
    const csv = buildCsv([
      {
        id: 'tx-1',
        date: '2026-12-01',
        deductionPaise: 1000,
        additionPaise: 0,
        description: 'Milk, "organic"\nand bread',
        balancePaise: 9000,
      },
      {
        id: 'tx-2',
        date: '2026-12-02',
        deductionPaise: 0,
        additionPaise: 2000,
        description: 'Line1\r\nLine2',
        balancePaise: 11000,
      },
    ]);

    const withoutBom = csv.slice(1);
    expect(withoutBom).toBe(
      'date,deduction,addition,description,balance\r\n' +
        '2026-12-01,10.00,0.00,"Milk, ""organic""\nand bread",90.00\r\n' +
        '2026-12-02,0.00,20.00,"Line1\r\nLine2",110.00\r\n'
    );
  });

  it('guards descriptions starting with formula triggers (=, +, -, @, \\t, \\r)', () => {
    const triggers = [
      ['=cmd', "'=cmd"],
      ['+1+1', "'+1+1"],
      ['-100', "'-100"],
      ['@SUM(A1)', "'@SUM(A1)"],
      ['\tindented', "'\tindented"],
      ['\rcarriage', '"\'\rcarriage"'],
      ['=SUM(A1,B1)', '"\'=SUM(A1,B1)"'],
    ];

    const rows = triggers.map(([description], idx) => ({
      id: `tx-${idx}`,
      date: `2026-12-0${idx + 1}`,
      deductionPaise: 100,
      additionPaise: 0,
      description,
      balancePaise: 1000,
    }));

    const lines = buildCsv(rows).slice(1).split('\r\n');
    // Note: the \r inside '\rcarriage' is quoted, so split by '\r\n' won't split inside it,
    // except let's verify the full output directly for exactness.
    expect(lines[0]).toBe('date,deduction,addition,description,balance');
    expect(lines[1]).toBe("2026-12-01,1.00,0.00,'=cmd,10.00");
    expect(lines[2]).toBe("2026-12-02,1.00,0.00,'+1+1,10.00");
    expect(lines[3]).toBe("2026-12-03,1.00,0.00,'-100,10.00");
    expect(lines[4]).toBe("2026-12-04,1.00,0.00,'@SUM(A1),10.00");
    expect(lines[5]).toBe("2026-12-05,1.00,0.00,'\tindented,10.00");
    expect(lines[6]).toBe('2026-12-06,1.00,0.00,"\'\rcarriage",10.00');
    expect(lines[7]).toBe('2026-12-07,1.00,0.00,"\'=SUM(A1,B1)",10.00');
  });

  it('formats positive, zero, and negative amounts with 2 decimals', () => {
    const csv = buildCsv([
      {
        id: 'tx-1',
        date: '2026-12-01',
        deductionPaise: 120000,
        additionPaise: 0,
        description: 'Rent',
        balancePaise: -50000,
      },
      {
        id: 'tx-2',
        date: '2026-12-02',
        deductionPaise: 5,
        additionPaise: 12345,
        description: 'Refund',
        balancePaise: -37660,
      },
    ]);

    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toBe('2026-12-01,1200.00,0.00,Rent,-500.00');
    expect(lines[2]).toBe('2026-12-02,0.05,123.45,Refund,-376.60');
  });

  it('excludes opening rows identified by isOpening or id === OPENING', () => {
    const csv = buildCsv([
      {
        id: 'OPENING',
        date: '2026-01-01',
        deductionPaise: 0,
        additionPaise: 0,
        description: 'Opening Balance',
        balancePaise: 100000,
      },
      {
        id: 'custom-open',
        isOpening: true,
        date: '2026-01-01',
        deductionPaise: 0,
        additionPaise: 0,
        description: 'Opening Flagged',
        balancePaise: 100000,
      },
      {
        id: 'tx-1',
        date: '2026-01-02',
        deductionPaise: 0,
        additionPaise: 25000,
        description: 'Deposit',
        balancePaise: 125000,
      },
    ]);

    expect(csv).toBe(
      '\uFEFFdate,deduction,addition,description,balance\r\n2026-01-02,0.00,250.00,Deposit,1250.00\r\n'
    );
  });

  it('orders data rows oldest first while preserving same-date order', () => {
    const csv = buildCsv([
      {
        id: 'tx-3',
        date: '2026-12-03',
        deductionPaise: 1000,
        additionPaise: 0,
        description: 'Third',
        balancePaise: 9000,
      },
      {
        id: 'tx-1a',
        date: '2026-12-01',
        deductionPaise: 0,
        additionPaise: 5000,
        description: 'First-A',
        balancePaise: 5000,
      },
      {
        id: 'tx-1b',
        date: '2026-12-01',
        deductionPaise: 0,
        additionPaise: 5000,
        description: 'First-B',
        balancePaise: 10000,
      },
    ]);

    const lines = csv.slice(1).split('\r\n');
    expect(lines[1]).toContain('First-A');
    expect(lines[2]).toContain('First-B');
    expect(lines[3]).toContain('Third');
  });

  it('returns BOM + header + CRLF for an empty ledger or opening-only ledger', () => {
    const expected = '\uFEFFdate,deduction,addition,description,balance\r\n';
    expect(buildCsv([])).toBe(expected);
    expect(
      buildCsv([
        {
          id: 'OPENING',
          isOpening: true,
          date: '2026-01-01',
          deductionPaise: 0,
          additionPaise: 0,
          description: 'Opening',
          balancePaise: 0,
        },
      ])
    ).toBe(expected);
  });

  it('round-trips cleanly through mapAndValidateCsv with matching paise values', () => {
    const sourceRows = [
      {
        id: 'OPENING',
        isOpening: true,
        date: '2026-11-30',
        deductionPaise: 0,
        additionPaise: 0,
        description: 'Opening',
        balancePaise: 100000,
      },
      {
        id: 'tx-1',
        date: '2026-12-01',
        deductionPaise: 0,
        additionPaise: 40000,
        description: 'Client payment, "Acme"',
        balancePaise: 140000,
      },
      {
        id: 'tx-2',
        date: '2026-12-02',
        deductionPaise: 15025,
        additionPaise: 0,
        description: 'Office supplies',
        balancePaise: 124975,
      },
    ];

    const csv = buildCsv(sourceRows);
    const result = mapAndValidateCsv(csv, { todayISO: '2026-12-05' });

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.warnings).toEqual([]);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      date: '2026-12-01',
      deductionPaise: 0,
      additionPaise: 40000,
      description: 'Client payment, "Acme"',
      balancePaise: 140000,
    });
    expect(result.rows[1]).toMatchObject({
      date: '2026-12-02',
      deductionPaise: 15025,
      additionPaise: 0,
      description: 'Office supplies',
      balancePaise: 124975,
    });
  });
});
