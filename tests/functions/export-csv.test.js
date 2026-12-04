import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import exportCsvHandler from '../../netlify/functions/export-csv.js';
import { readLedgerRows } from '../../netlify/functions/utils/googleSheets.js';
import { listLedgers, resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { LEDGER_SOFT_LIMIT_ROWS } from '../../shared/limits.js';

vi.mock('../../netlify/functions/utils/googleSheets.js', () => ({
  readLedgerRows: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  listLedgers: vi.fn(),
  resolveLedger: vi.fn(),
}));

describe('GET /api/export-csv endpoint', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  const SHEET_ID = 'sheet123456789012345';

  const validEnv = {
    GOOGLE_CLIENT_ID: 'client-id-123',
    GOOGLE_CLIENT_SECRET: 'client-secret-456',
    SESSION_SECRET,
    APP_ORIGIN: 'http://localhost:8888',
    GOOGLE_SHEET_NAME: 'Transactions',
  };

  function buildSessionCookie(overrides = {}) {
    const payload = {
      v: 1,
      sub: 'u1',
      email: 'a@example.com',
      name: 'Alice',
      rt: 'rt-1',
      at: 'at-1',
      atExp: Date.now() + 3600_000,
      sid: SHEET_ID,
      exp: Date.now() + 86400_000,
      ...overrides,
    };
    const encrypted = encryptSession(payload, SESSION_SECRET);
    return `ledger_session=${encrypted}`;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetConfigForTests();
    process.env = { ...originalEnv, ...validEnv };
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    resetConfigForTests();
    process.env = originalEnv;
    consoleErrorSpy.mockRestore();
  });

  it('1. Returns 401 without session cookie', async () => {
    const request = new Request('http://localhost:8888/api/export-csv', {
      method: 'GET',
    });
    const response = await exportCsvHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: expect.any(String),
      },
    });
  });

  it('2. Returns 200 CSV with BOM, CRLF, header, formula guard, opening excluded, and security headers', async () => {
    const rows = [
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        balancePaise: 100000,
        description: 'Opening Balance',
        isOpening: true,
      },
      {
        rowNumber: 3,
        id: 'tx-1',
        date: '2026-01-05',
        previousBalancePaise: 100000,
        deductionPaise: 25050,
        additionPaise: 0,
        newBalancePaise: 74950,
        balancePaise: 74950,
        description: '=CMD("calc")',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValueOnce(rows);
    listLedgers.mockResolvedValueOnce([{ id: SHEET_ID, name: 'Household / 2026!' }]);

    const request = new Request('http://localhost:8888/api/export-csv', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await exportCsvHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');

    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());
    expect(response.headers.get('Content-Disposition')).toBe(
      `attachment; filename="Household-2026-${todayIST}.csv"`
    );

    const rawBytes = Buffer.from(await response.arrayBuffer());
    expect(rawBytes[0]).toBe(0xef);
    expect(rawBytes[1]).toBe(0xbb);
    expect(rawBytes[2]).toBe(0xbf);

    const text = rawBytes.toString('utf8');
    expect(text.startsWith('\uFEFF')).toBe(true);
    expect(text).toContain('\r\n');
    expect(text).toBe(
      '\uFEFFdate,deduction,addition,description,balance\r\n' +
        '2026-01-05,250.50,0.00,"\'=CMD(""calc"")",749.50\r\n'
    );
    expect(text).not.toContain('Opening Balance');
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('3. Works even when ledger integrity is bad or ledger is full', async () => {
    const rows = [
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        balancePaise: 100000,
        description: 'Opening Balance',
        isOpening: true,
      },
    ];
    for (let i = 0; i < LEDGER_SOFT_LIMIT_ROWS; i++) {
      rows.push({
        rowNumber: 3 + i,
        id: `tx-${i + 1}`,
        date: '2026-01-05',
        previousBalancePaise: 999999, // intentionally broken chain
        deductionPaise: 100,
        additionPaise: 0,
        newBalancePaise: 50000,
        balancePaise: 50000,
        description: `Row ${i + 1}`,
        isOpening: false,
      });
    }
    readLedgerRows.mockResolvedValueOnce(rows);
    listLedgers.mockResolvedValueOnce([{ id: SHEET_ID, name: 'Full-Ledger' }]);

    const request = new Request('http://localhost:8888/api/export-csv', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await exportCsvHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const text = Buffer.from(await response.arrayBuffer()).toString('utf8');
    expect(text.startsWith('\uFEFFdate,deduction,addition,description,balance\r\n')).toBe(true);
    expect(text).toContain('Row 1');
  });

  it('4. CSV > 5.5 MB -> 413 EXPORT_TOO_LARGE', async () => {
    const bigDesc = 'A'.repeat(1000);
    const rows = [];
    for (let i = 0; i < 6000; i++) {
      rows.push({
        rowNumber: 3 + i,
        id: `tx-${i + 1}`,
        date: '2026-01-05',
        deductionPaise: 100,
        additionPaise: 0,
        balancePaise: 50000,
        description: bigDesc,
        isOpening: false,
      });
    }
    readLedgerRows.mockResolvedValueOnce(rows);
    listLedgers.mockResolvedValueOnce([{ id: SHEET_ID, name: 'Huge-Ledger' }]);

    const request = new Request('http://localhost:8888/api/export-csv', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await exportCsvHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error.code).toBe('EXPORT_TOO_LARGE');
  });
});
