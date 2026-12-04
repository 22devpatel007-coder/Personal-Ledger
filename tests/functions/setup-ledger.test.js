import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import setupLedgerHandler from '../../netlify/functions/setup-ledger.js';
import { resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { readLedgerRows } from '../../netlify/functions/utils/googleSheets.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { HttpError } from '../../netlify/functions/utils/http.js';

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  resolveLedger: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleSheets.js', () => ({
  readLedgerRows: vi.fn(),
}));

describe('POST /api/setup-ledger endpoint', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  const validEnv = {
    GOOGLE_CLIENT_ID: 'client-id-123.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'client-secret-xyz',
    SESSION_SECRET,
    APP_ORIGIN: 'http://localhost:8888',
    GOOGLE_SHEET_NAME: 'Transactions',
  };

  function makeSessionCookie(overrides = {}) {
    const payload = {
      v: 1,
      sub: 'user-123',
      email: 'alice@example.com',
      name: 'Alice',
      at: 'access-token-123',
      atExp: Date.now() + 3600_000,
      rt: 'refresh-token-123',
      exp: Date.now() + 86400_000,
      ...overrides,
    };
    return `ledger_session=${encryptSession(payload, SESSION_SECRET)}`;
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

  it('1. Missing or invalid session cookie -> 401 UNAUTHORIZED', async () => {
    const missingCookieReq = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
      },
      body: JSON.stringify({ openingPaise: 100000 }),
    });
    const missingCookieRes = await setupLedgerHandler(missingCookieReq, {});
    expect(missingCookieRes.status).toBe(401);
    const missingCookieBody = await missingCookieRes.json();
    expect(missingCookieBody.error.code).toBe('UNAUTHORIZED');

    const badCookieReq = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: 'ledger_session=invalid-token',
      },
      body: JSON.stringify({ openingPaise: 100000 }),
    });
    const badCookieRes = await setupLedgerHandler(badCookieReq, {});
    expect(badCookieRes.status).toBe(401);
    const badCookieBody = await badCookieRes.json();
    expect(badCookieBody.error.code).toBe('UNAUTHORIZED');
  });

  it('2. Missing X-Requested-With CSRF header -> 403 FORBIDDEN_ORIGIN', async () => {
    const request = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ openingPaise: 100000 }),
    });
    const response = await setupLedgerHandler(request, {});
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('3. Invalid openingPaise (-1, float, string) -> 400 VALIDATION_ERROR', async () => {
    for (const openingPaise of [-1, 12.5, '100']) {
      const request = new Request('http://localhost:8888/api/setup-ledger', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ledger-app',
          Cookie: makeSessionCookie(),
        },
        body: JSON.stringify({ openingPaise }),
      });
      const response = await setupLedgerHandler(request, {});
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.fields).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ field: 'openingPaise' }),
        ])
      );
    }
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('4. Happy path -> returns 200 ledger body and sets Set-Cookie when sidChanged is true', async () => {
    const spreadsheetId = 'sheet-created-1234567890';
    resolveLedger.mockResolvedValue({
      spreadsheetId,
      sidChanged: true,
    });
    readLedgerRows.mockResolvedValue([
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 500000,
        description: 'Opening Balance',
        createdAt: '2026-02-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
    ]);

    const request = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ openingPaise: 500000 }),
    });

    const response = await setupLedgerHandler(request, {});
    expect(response.status).toBe(200);

    const setCookie = response.headers.get('set-cookie');
    expect(setCookie).toBeTruthy();
    expect(setCookie).toContain('ledger_session=');
    expect(setCookie).toContain('HttpOnly');

    const body = await response.json();
    expect(body).toEqual({
      success: true,
      user: {
        name: 'Alice',
        email: 'alice@example.com',
      },
      currentBalancePaise: 500000,
      summary: {
        totalAdditionsPaise: 0,
        totalDeductionsPaise: 0,
        totalTransactions: 0,
      },
      transactions: [
        {
          id: 'OPENING',
          date: '2026-02-01',
          previousBalancePaise: 0,
          deductionPaise: 0,
          additionPaise: 0,
          newBalancePaise: 500000,
          description: 'Opening Balance',
          createdAt: '2026-02-01T00:00:00.000Z',
          isOpening: true,
          rowNumber: 2,
        },
      ],
      lastRow: 2,
      pageInfo: {
        hasMore: false,
        nextBeforeRow: null,
      },
      integrity: { ok: true, firstBadRow: null },
      limits: {
        rowCount: 0,
        softLimit: 5000,
        warn: false,
        full: false,
      },
      sheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
      fetchedAt: expect.any(String),
    });

    expect(resolveLedger).toHaveBeenCalledWith(
      expect.objectContaining({ sheetName: 'Transactions' }),
      expect.objectContaining({ email: 'alice@example.com' }),
      'access-token-123',
      { create: true, openingPaise: 500000, name: 'Personal Ledger' }
    );
    expect(readLedgerRows).toHaveBeenCalledWith(
      expect.objectContaining({ sheetName: 'Transactions' }),
      spreadsheetId,
      'access-token-123'
    );
  });

  it('5. Optional name: validates bad/control-char name -> 400 and trims valid name', async () => {
    for (const badName of ['', '   ', 'x'.repeat(51), 'Bad\x00Name', 'Bad\nName', 123]) {
      const request = new Request('http://localhost:8888/api/setup-ledger', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ledger-app',
          Cookie: makeSessionCookie(),
        },
        body: JSON.stringify({ openingPaise: 100000, name: badName }),
      });
      const response = await setupLedgerHandler(request, {});
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.fields).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'name' })])
      );
    }
    expect(resolveLedger).not.toHaveBeenCalled();

    const spreadsheetId = 'sheet-named-1234567890';
    resolveLedger.mockResolvedValueOnce({ spreadsheetId, sidChanged: true });
    readLedgerRows.mockResolvedValueOnce([
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        description: 'Opening Balance',
        createdAt: '2026-02-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
    ]);

    const validReq = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ openingPaise: 100000, name: '  Business Ledger  ' }),
    });
    const validRes = await setupLedgerHandler(validReq, {});
    expect(validRes.status).toBe(200);
    expect(resolveLedger).toHaveBeenCalledWith(
      expect.objectContaining({ sheetName: 'Transactions' }),
      expect.objectContaining({ email: 'alice@example.com' }),
      'access-token-123',
      { create: true, openingPaise: 100000, name: 'Business Ledger' }
    );
  });

  it('6. Same name resolves existing ledger without creating a second file', async () => {
    const existingId = 'sheet-existing-1234567890';
    resolveLedger.mockResolvedValueOnce({
      spreadsheetId: existingId,
      sidChanged: false,
    });
    readLedgerRows.mockResolvedValueOnce([
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 250000,
        description: 'Opening Balance',
        createdAt: '2026-02-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
    ]);

    const request = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie({ sid: existingId }),
      },
      body: JSON.stringify({ openingPaise: 250000, name: 'Business Ledger' }),
    });
    const response = await setupLedgerHandler(request, {});

    expect(response.status).toBe(200);
    expect(response.headers.get('set-cookie')).toBeNull();
    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.sheetUrl).toBe(`https://docs.google.com/spreadsheets/d/${existingId}/edit`);
    expect(resolveLedger).toHaveBeenCalledTimes(1);
    expect(resolveLedger).toHaveBeenCalledWith(
      expect.objectContaining({ sheetName: 'Transactions' }),
      expect.objectContaining({ email: 'alice@example.com' }),
      'access-token-123',
      { create: true, openingPaise: 250000, name: 'Business Ledger' }
    );
  });

  it('7. LEDGER_LIMIT at 20 -> 409 LEDGER_LIMIT', async () => {
    resolveLedger.mockRejectedValueOnce(
      new HttpError(409, 'LEDGER_LIMIT', 'Maximum number of ledgers reached')
    );

    const request = new Request('http://localhost:8888/api/setup-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ openingPaise: 100000, name: 'Ledger 21' }),
    });
    const response = await setupLedgerHandler(request, {});

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'LEDGER_LIMIT',
        message: 'Maximum number of ledgers reached',
      },
    });
  });
});
