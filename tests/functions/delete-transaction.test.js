import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import deleteTransactionHandler from '../../netlify/functions/delete-transaction.js';
import { readLedgerRows, getSheetId, writeTail } from '../../netlify/functions/utils/googleSheets.js';
import { resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { REWRITE_LIMIT_ROWS } from '../../shared/limits.js';

vi.mock('../../netlify/functions/utils/googleSheets.js', () => ({
  readLedgerRows: vi.fn(),
  getSheetId: vi.fn(),
  writeTail: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  resolveLedger: vi.fn(),
}));

describe('POST /api/delete-transaction endpoint', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  const SHEET_ID = 'sheet12345678901234567890';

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
      sid: SHEET_ID,
      exp: Date.now() + 86400_000,
      ...overrides,
    };
    return `ledger_session=${encryptSession(payload, SESSION_SECRET)}`;
  }

  function makeSampleRows() {
    return [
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
        deductionPaise: 10000,
        additionPaise: 0,
        newBalancePaise: 990000,
        description: 'Coffee',
        createdAt: '2026-01-05T10:00:00.000Z',
        idempotencyKey: 'idemp-1',
        isOpening: false,
      },
      {
        rowNumber: 4,
        id: 'tx-2',
        date: '2026-01-06',
        previousBalancePaise: 990000,
        deductionPaise: 20000,
        additionPaise: 0,
        newBalancePaise: 970000,
        description: 'Groceries',
        createdAt: '2026-01-06T12:00:00.000Z',
        idempotencyKey: 'idemp-2',
        isOpening: false,
      },
    ];
  }

  function makePostRequest(body, headers = {}) {
    return new Request('http://localhost:8888/api/delete-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
        ...headers,
      },
      body: JSON.stringify(body),
    });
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

  it('1. Missing session cookie -> 401 UNAUTHORIZED', async () => {
    const req = new Request('http://localhost:8888/api/delete-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
      },
      body: JSON.stringify({ rowNumber: 3, expectedLastRow: 4, id: 'tx-1' }),
    });
    const res = await deleteTransactionHandler(req, { ip: '127.0.0.1' });
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    expect(writeTail).not.toHaveBeenCalled();
  });

  it('2. Missing X-Requested-With CSRF header -> 403 FORBIDDEN_ORIGIN', async () => {
    const req = new Request('http://localhost:8888/api/delete-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ rowNumber: 3, expectedLastRow: 4, id: 'tx-1' }),
    });
    const res = await deleteTransactionHandler(req, { ip: '127.0.0.1' });
    expect(res.status).toBe(403);
    expect((await res.json()).error.code).toBe('FORBIDDEN_ORIGIN');
    expect(writeTail).not.toHaveBeenCalled();
  });

  it('3. Delete middle row happy path -> single writeTail call with deleteRow and recomputed tail', async () => {
    readLedgerRows.mockResolvedValue(makeSampleRows());
    getSheetId.mockResolvedValue(77);
    writeTail.mockResolvedValue({});

    const req = makePostRequest({ rowNumber: 3, expectedLastRow: 4, id: 'tx-1' });
    const res = await deleteTransactionHandler(req, { ip: '127.0.0.1' });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body).toEqual({
      success: true,
      currentBalancePaise: 980000, // 1000000 - 20000
      lastRow: 3,
      rewrittenRows: 1,
    });

    expect(getSheetId).toHaveBeenCalledTimes(1);
    expect(writeTail).toHaveBeenCalledTimes(1);
    expect(writeTail).toHaveBeenCalledWith('access-token-123', SHEET_ID, {
      sheetId: 77,
      firstRow: 3,
      deleteRow: 3,
      values: [
        [
          'tx-2',
          '2026-01-06',
          10000,
          200,
          0,
          9800,
          'Groceries',
          '2026-01-06T12:00:00.000Z',
          'idemp-2',
        ],
      ],
    });
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('4. Delete last row happy path -> single writeTail call with deleteRow and empty values', async () => {
    readLedgerRows.mockResolvedValue(makeSampleRows());
    getSheetId.mockResolvedValue(77);
    writeTail.mockResolvedValue({});

    const req = makePostRequest({ rowNumber: 4, expectedLastRow: 4, id: 'tx-2' });
    const res = await deleteTransactionHandler(req, { ip: '127.0.0.1' });
    expect(res.status).toBe(200);

    const body = await res.json();
    expect(body).toEqual({
      success: true,
      currentBalancePaise: 990000,
      lastRow: 3,
      rewrittenRows: 0,
    });

    expect(writeTail).toHaveBeenCalledTimes(1);
    expect(writeTail).toHaveBeenCalledWith('access-token-123', SHEET_ID, {
      sheetId: 77,
      firstRow: 4,
      deleteRow: 4,
      values: [],
    });
  });

  it('5. Opening row (rowNumber: 2) refused -> 400 VALIDATION_ERROR, no write', async () => {
    const req = makePostRequest({ rowNumber: 2, expectedLastRow: 4, id: 'OPENING' });
    const res = await deleteTransactionHandler(req, { ip: '127.0.0.1' });
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    expect(readLedgerRows).not.toHaveBeenCalled();
    expect(writeTail).not.toHaveBeenCalled();
  });

  it('6. Wrong id or wrong expectedLastRow -> 409 LEDGER_CHANGED, no write', async () => {
    readLedgerRows.mockResolvedValue(makeSampleRows());

    const wrongIdRes = await deleteTransactionHandler(
      makePostRequest({ rowNumber: 3, expectedLastRow: 4, id: 'wrong-id' }),
      { ip: '127.0.0.1' }
    );
    expect(wrongIdRes.status).toBe(409);
    expect((await wrongIdRes.json()).error.code).toBe('LEDGER_CHANGED');

    const wrongLastRowRes = await deleteTransactionHandler(
      makePostRequest({ rowNumber: 3, expectedLastRow: 3, id: 'tx-1' }),
      { ip: '127.0.0.1' }
    );
    expect(wrongLastRowRes.status).toBe(409);
    expect((await wrongLastRowRes.json()).error.code).toBe('LEDGER_CHANGED');
    expect(writeTail).not.toHaveBeenCalled();
  });

  it('7. Integrity bad -> 409 LEDGER_INCONSISTENT, no write', async () => {
    const corrupted = makeSampleRows();
    corrupted[2].previousBalancePaise = 500000;
    readLedgerRows.mockResolvedValue(corrupted);

    const res = await deleteTransactionHandler(
      makePostRequest({ rowNumber: 3, expectedLastRow: 4, id: 'tx-1' }),
      { ip: '127.0.0.1' }
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('LEDGER_INCONSISTENT');
    expect(writeTail).not.toHaveBeenCalled();
  });

  it('8. Tail > REWRITE_LIMIT_ROWS -> 409 EDIT_TOO_LARGE, no write', async () => {
    const rows = [
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 10000000,
        description: 'Opening Balance',
        createdAt: '2026-01-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
    ];
    let bal = 10000000;
    for (let i = 0; i < REWRITE_LIMIT_ROWS + 2; i++) {
      const prev = bal;
      bal -= 100;
      rows.push({
        rowNumber: 3 + i,
        id: `tx-${i + 1}`,
        date: '2026-01-05',
        previousBalancePaise: prev,
        deductionPaise: 100,
        additionPaise: 0,
        newBalancePaise: bal,
        description: `Item ${i + 1}`,
        createdAt: '2026-01-05T10:00:00.000Z',
        idempotencyKey: `idemp-${i + 1}`,
        isOpening: false,
      });
    }
    readLedgerRows.mockResolvedValue(rows);

    const res = await deleteTransactionHandler(
      makePostRequest({
        rowNumber: 3,
        expectedLastRow: 2 + REWRITE_LIMIT_ROWS + 2,
        id: 'tx-1',
      }),
      { ip: '127.0.0.1' }
    );
    expect(res.status).toBe(409);
    expect((await res.json()).error.code).toBe('EDIT_TOO_LARGE');
    expect(writeTail).not.toHaveBeenCalled();
  });
});
