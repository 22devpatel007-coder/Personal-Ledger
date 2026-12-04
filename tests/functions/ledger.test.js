import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ledgerHandler from '../../netlify/functions/ledger.js';
import { readLedgerRows } from '../../netlify/functions/utils/googleSheets.js';
import { resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { HttpError } from '../../netlify/functions/utils/http.js';

vi.mock('../../netlify/functions/utils/googleSheets.js', () => ({
  readLedgerRows: vi.fn(),
  appendRow: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  resolveLedger: vi.fn(),
}));

describe('GET /api/ledger endpoint', () => {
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

  const sampleRows = [
    {
      rowNumber: 2,
      id: 'OPENING',
      date: '2026-01-01',
      previousBalancePaise: 0,
      deductionPaise: 0,
      additionPaise: 0,
      newBalancePaise: 1000000,
      description: 'Opening Balance',
      createdAt: '2026-01-01T00:00:00.000Z',
      idempotencyKey: '',
      isOpening: true,
    },
    {
      rowNumber: 3,
      id: 'tx-1',
      date: '2026-01-05',
      previousBalancePaise: 1000000,
      deductionPaise: 20000,
      additionPaise: 0,
      newBalancePaise: 980000,
      description: 'Groceries',
      createdAt: '2026-01-05T10:00:00.000Z',
      idempotencyKey: 'idemp-1',
      isOpening: false,
    },
    {
      rowNumber: 4,
      id: 'tx-2',
      date: '2026-01-10',
      previousBalancePaise: 980000,
      deductionPaise: 0,
      additionPaise: 50000,
      newBalancePaise: 1030000,
      description: 'Freelance',
      createdAt: '2026-01-10T12:00:00.000Z',
      idempotencyKey: 'idemp-2',
      isOpening: false,
    },
  ];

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

  it('returns 401 UNAUTHORIZED without session cookie', async () => {
    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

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

  it('returns 405 METHOD_NOT_ALLOWED on disallowed method', async () => {
    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'POST',
      headers: {
        Cookie: buildSessionCookie(),
        'X-Requested-With': 'ledger-app',
      },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(405);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'METHOD_NOT_ALLOWED',
        message: expect.any(String),
      },
    });
  });

  it('returns 403 FORBIDDEN_ORIGIN on disallowed Origin', async () => {
    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: {
        Cookie: buildSessionCookie(),
        origin: 'http://evil.com',
      },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'FORBIDDEN_ORIGIN',
        message: expect.any(String),
      },
    });
  });

  it('returns 200 on first page with lastRow, pageInfo, summary, and user { name, email }', async () => {
    readLedgerRows.mockResolvedValueOnce(sampleRows);

    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.user).toEqual({ name: 'Alice', email: 'a@example.com' });
    expect(body.currentBalancePaise).toBe(1030000);
    expect(body.summary).toEqual({
      totalTransactions: 2,
      totalDeductionsPaise: 20000,
      totalAdditionsPaise: 50000,
    });
    expect(body.lastRow).toBe(4);
    expect(body.pageInfo).toEqual({ hasMore: false, nextBeforeRow: null });
    expect(body.transactions).toHaveLength(3);
    expect(body.transactions[0]).toEqual({
      rowNumber: 4,
      id: 'tx-2',
      date: '2026-01-10',
      previousBalancePaise: 980000,
      deductionPaise: 0,
      additionPaise: 50000,
      newBalancePaise: 1030000,
      description: 'Freelance',
      createdAt: '2026-01-10T12:00:00.000Z',
      isOpening: false,
    });
    expect(body.transactions[1]).toEqual({
      rowNumber: 3,
      id: 'tx-1',
      date: '2026-01-05',
      previousBalancePaise: 1000000,
      deductionPaise: 20000,
      additionPaise: 0,
      newBalancePaise: 980000,
      description: 'Groceries',
      createdAt: '2026-01-05T10:00:00.000Z',
      isOpening: false,
    });
    expect(body.transactions[2]).toEqual({
      rowNumber: 2,
      id: 'OPENING',
      date: '2026-01-01',
      previousBalancePaise: 0,
      deductionPaise: 0,
      additionPaise: 0,
      newBalancePaise: 1000000,
      description: 'Opening Balance',
      createdAt: '2026-01-01T00:00:00.000Z',
      isOpening: true,
    });
    expect(body.integrity).toEqual({ ok: true, firstBadRow: null });
    expect(body.limits).toEqual({
      rowCount: 2,
      softLimit: 5000,
      warn: false,
      full: false,
    });
    expect(body.sheetUrl).toBe(`https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`);
    expect(typeof body.fetchedAt).toBe('string');
    expect(Number.isNaN(Date.parse(body.fetchedAt))).toBe(false);

    expect(readLedgerRows).toHaveBeenCalledTimes(1);
    expect(readLedgerRows).toHaveBeenCalledWith(expect.anything(), SHEET_ID, 'at-1');
  });

  it('returns { success, transactions, pageInfo } for ?beforeRow= page', async () => {
    readLedgerRows.mockResolvedValueOnce(sampleRows);

    const request = new Request('http://localhost:8888/api/ledger?beforeRow=4&limit=1', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      transactions: [
        {
          rowNumber: 3,
          id: 'tx-1',
          date: '2026-01-05',
          previousBalancePaise: 1000000,
          deductionPaise: 20000,
          additionPaise: 0,
          newBalancePaise: 980000,
          description: 'Groceries',
          createdAt: '2026-01-05T10:00:00.000Z',
          isOpening: false,
        },
      ],
      pageInfo: {
        hasMore: true,
        nextBeforeRow: 3,
      },
    });
  });

  it('returns 200 with integrity.ok === false when balance chain is broken', async () => {
    const brokenRows = [
      sampleRows[0],
      sampleRows[1],
      {
        rowNumber: 4,
        id: 'tx-2',
        date: '2026-01-10',
        previousBalancePaise: 900000,
        deductionPaise: 0,
        additionPaise: 50000,
        newBalancePaise: 950000,
        description: 'Freelance',
        createdAt: '2026-01-10T12:00:00.000Z',
        idempotencyKey: 'idemp-2',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValueOnce(brokenRows);

    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.integrity).toEqual({ ok: false, firstBadRow: 4 });
  });

  it('returns 404 LEDGER_NOT_FOUND when resolveLedger cannot find a ledger', async () => {
    resolveLedger.mockRejectedValueOnce(
      new HttpError(404, 'LEDGER_NOT_FOUND', 'Ledger spreadsheet not found')
    );

    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie({ sid: undefined }) },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(404);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'LEDGER_NOT_FOUND',
        message: 'Ledger spreadsheet not found',
      },
    });
  });

  it('returns 409 LEDGER_INVALID with error.sheetUrl when sheet structure is invalid', async () => {
    readLedgerRows.mockRejectedValueOnce(
      new HttpError(409, 'LEDGER_INVALID', 'Invalid ledger headers')
    );

    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'LEDGER_INVALID',
        message: 'Invalid ledger headers',
        sheetUrl: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
      },
    });
  });

  it('returns limits.warn === true on first page at 80% (4000 data rows)', async () => {
    const rows = [
      sampleRows[0],
      ...Array.from({ length: 4000 }, (_, i) => ({
        rowNumber: i + 3,
        id: `tx-${i + 1}`,
        date: '2026-01-05',
        previousBalancePaise: 1000000,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 1000000,
        description: `Item ${i + 1}`,
        createdAt: '2026-01-05T10:00:00.000Z',
        idempotencyKey: `idemp-${i + 1}`,
        isOpening: false,
      })),
    ];
    readLedgerRows.mockResolvedValueOnce(rows);

    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.limits).toEqual({
      rowCount: 4000,
      softLimit: 5000,
      warn: true,
      full: false,
    });
  });
});
