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

  it('returns filter: null and matchCount equal to sampleRows.length when no filter params are provided', async () => {
    readLedgerRows.mockResolvedValueOnce(sampleRows);

    const request = new Request('http://localhost:8888/api/ledger', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.filter).toBeNull();
    expect(body.matchCount).toBe(sampleRows.length);
  });

  it('filters transactions by exact date when ?date= is provided', async () => {
    readLedgerRows.mockResolvedValueOnce(sampleRows);

    const request = new Request('http://localhost:8888/api/ledger?date=2026-01-05', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.filter).toEqual({ date: '2026-01-05', q: null });
    expect(body.matchCount).toBe(1);
    expect(body.transactions).toHaveLength(1);
    expect(body.transactions[0].id).toBe('tx-1');
  });

  it('filters transactions by case-insensitive substring ?q= on description', async () => {
    readLedgerRows.mockResolvedValueOnce(sampleRows);

    const request = new Request('http://localhost:8888/api/ledger?q=OCER', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.filter).toEqual({ date: null, q: 'OCER' });
    expect(body.matchCount).toBe(1);
    expect(body.transactions.map((tx) => tx.id)).toEqual(['tx-1']);
  });

  it('applies date and q as an AND filter', async () => {
    const rows = [
      ...sampleRows,
      {
        rowNumber: 5,
        id: 'tx-3',
        date: '2026-01-05',
        previousBalancePaise: 1030000,
        deductionPaise: 5000,
        additionPaise: 0,
        newBalancePaise: 1025000,
        description: 'Coffee',
        createdAt: '2026-01-05T14:00:00.000Z',
        idempotencyKey: 'idemp-3',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValueOnce(rows);

    const request = new Request('http://localhost:8888/api/ledger?date=2026-01-05&q=coffee', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.filter).toEqual({ date: '2026-01-05', q: 'coffee' });
    expect(body.matchCount).toBe(1);
    expect(body.transactions.map((tx) => tx.id)).toEqual(['tx-3']);
  });

  it('paginates filtered results with ?beforeRow= without repeating rows and reports total matchCount', async () => {
    const rows = [
      sampleRows[0],
      {
        rowNumber: 3,
        id: 'tx-c1',
        date: '2026-01-05',
        previousBalancePaise: 1000000,
        deductionPaise: 1000,
        additionPaise: 0,
        newBalancePaise: 999000,
        description: 'Morning Coffee',
        createdAt: '2026-01-05T08:00:00.000Z',
        idempotencyKey: 'idemp-c1',
        isOpening: false,
      },
      {
        rowNumber: 4,
        id: 'tx-other',
        date: '2026-01-06',
        previousBalancePaise: 999000,
        deductionPaise: 2000,
        additionPaise: 0,
        newBalancePaise: 997000,
        description: 'Groceries',
        createdAt: '2026-01-06T09:00:00.000Z',
        idempotencyKey: 'idemp-other',
        isOpening: false,
      },
      {
        rowNumber: 5,
        id: 'tx-c2',
        date: '2026-01-07',
        previousBalancePaise: 997000,
        deductionPaise: 1500,
        additionPaise: 0,
        newBalancePaise: 995500,
        description: 'Iced Coffee',
        createdAt: '2026-01-07T10:00:00.000Z',
        idempotencyKey: 'idemp-c2',
        isOpening: false,
      },
      {
        rowNumber: 6,
        id: 'tx-c3',
        date: '2026-01-08',
        previousBalancePaise: 995500,
        deductionPaise: 2500,
        additionPaise: 0,
        newBalancePaise: 993000,
        description: 'Espresso Coffee',
        createdAt: '2026-01-08T11:00:00.000Z',
        idempotencyKey: 'idemp-c3',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValue(rows);

    const page1Res = await ledgerHandler(
      new Request('http://localhost:8888/api/ledger?q=coffee&limit=2', {
        method: 'GET',
        headers: { Cookie: buildSessionCookie() },
      }),
      { ip: '127.0.0.1' }
    );
    expect(page1Res.status).toBe(200);
    const page1 = await page1Res.json();
    expect(page1.matchCount).toBe(3);
    expect(page1.transactions.map((tx) => tx.rowNumber)).toEqual([6, 5]);
    expect(page1.pageInfo).toEqual({ hasMore: true, nextBeforeRow: 5 });

    const page2Res = await ledgerHandler(
      new Request(
        `http://localhost:8888/api/ledger?q=coffee&beforeRow=${page1.pageInfo.nextBeforeRow}&limit=2`,
        {
          method: 'GET',
          headers: { Cookie: buildSessionCookie() },
        }
      ),
      { ip: '127.0.0.1' }
    );
    expect(page2Res.status).toBe(200);
    const page2 = await page2Res.json();
    expect(page2).toEqual({
      success: true,
      transactions: [
        {
          rowNumber: 3,
          id: 'tx-c1',
          date: '2026-01-05',
          previousBalancePaise: 1000000,
          deductionPaise: 1000,
          additionPaise: 0,
          newBalancePaise: 999000,
          description: 'Morning Coffee',
          createdAt: '2026-01-05T08:00:00.000Z',
          isOpening: false,
        },
      ],
      pageInfo: { hasMore: false, nextBeforeRow: null },
    });

    const seenRows = [...page1.transactions, ...page2.transactions].map((tx) => tx.rowNumber);
    expect(new Set(seenRows).size).toBe(seenRows.length);
  });

  it('returns 400 VALIDATION_ERROR without calling Google APIs for invalid date', async () => {
    const request = new Request('http://localhost:8888/api/ledger?date=2026-02-30', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        fields: [{ field: 'date', message: 'Enter a valid date' }],
      },
    });
    expect(JSON.stringify(body)).not.toContain('2026-02-30');
    expect(readLedgerRows).not.toHaveBeenCalled();
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR without calling Google APIs for invalid q (51 chars or control char)', async () => {
    const longQ = 'a'.repeat(51);
    const resLong = await ledgerHandler(
      new Request(`http://localhost:8888/api/ledger?q=${longQ}`, {
        method: 'GET',
        headers: { Cookie: buildSessionCookie() },
      }),
      { ip: '127.0.0.1' }
    );
    expect(resLong.status).toBe(400);
    const bodyLong = await resLong.json();
    expect(bodyLong).toEqual({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        fields: [{ field: 'q', message: 'Search text must be 1 to 50 characters' }],
      },
    });
    expect(JSON.stringify(bodyLong)).not.toContain(longQ);

    const ctrlQ = 'abc\x00def';
    const resCtrl = await ledgerHandler(
      new Request(`http://localhost:8888/api/ledger?q=${encodeURIComponent(ctrlQ)}`, {
        method: 'GET',
        headers: { Cookie: buildSessionCookie() },
      }),
      { ip: '127.0.0.1' }
    );
    expect(resCtrl.status).toBe(400);
    const bodyCtrl = await resCtrl.json();
    expect(bodyCtrl).toEqual({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Validation failed',
        fields: [{ field: 'q', message: 'Search text must be 1 to 50 characters' }],
      },
    });
    expect(JSON.stringify(bodyCtrl)).not.toContain('abc');

    expect(readLedgerRows).not.toHaveBeenCalled();
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('keeps summary, currentBalancePaise, lastRow, and limits identical with and without filter', async () => {
    readLedgerRows.mockResolvedValue(sampleRows);

    const unfilteredRes = await ledgerHandler(
      new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { Cookie: buildSessionCookie() },
      }),
      { ip: '127.0.0.1' }
    );
    const unfiltered = await unfilteredRes.json();

    const filteredRes = await ledgerHandler(
      new Request('http://localhost:8888/api/ledger?date=2026-01-05&q=groceries', {
        method: 'GET',
        headers: { Cookie: buildSessionCookie() },
      }),
      { ip: '127.0.0.1' }
    );
    const filtered = await filteredRes.json();

    expect(filtered.summary).toEqual(unfiltered.summary);
    expect(filtered.currentBalancePaise).toBe(unfiltered.currentBalancePaise);
    expect(filtered.lastRow).toBe(unfiltered.lastRow);
    expect(filtered.limits).toEqual(unfiltered.limits);
  });

  it('returns 200 with empty transactions and matchCount 0 when no rows match filter', async () => {
    readLedgerRows.mockResolvedValueOnce(sampleRows);

    const request = new Request('http://localhost:8888/api/ledger?q=nonexistent-item', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await ledgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.transactions).toEqual([]);
    expect(body.matchCount).toBe(0);
    expect(body.filter).toEqual({ date: null, q: 'nonexistent-item' });
    expect(body.pageInfo).toEqual({ hasMore: false, nextBeforeRow: null });
  });
});
