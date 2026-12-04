import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import importTransactionsHandler from '../../netlify/functions/import-transactions.js';
import { readFrom, appendRows } from '../../netlify/functions/utils/googleSheets.js';
import { resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { LEDGER_SOFT_LIMIT_ROWS } from '../../shared/limits.js';

vi.mock('../../netlify/functions/utils/googleSheets.js', () => ({
  readFrom: vi.fn(),
  appendRows: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  resolveLedger: vi.fn(),
}));

describe('POST /api/import-transactions endpoint', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  const SHEET_ID = 'sheet12345678901234567890';
  const BATCH_ID = 'abcdef012345';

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
    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: 2,
        rows: [{ date: '2026-02-01', deductionPaise: 10000, additionPaise: 0, description: 'Coffee' }],
      }),
    });
    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
  });

  it('2. Missing X-Requested-With CSRF header -> 403 FORBIDDEN_ORIGIN', async () => {
    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: 2,
        rows: [{ date: '2026-02-01', deductionPaise: 10000, additionPaise: 0, description: 'Coffee' }],
      }),
    });
    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('3. Payload > 262144 bytes -> 413 PAYLOAD_TOO_LARGE', async () => {
    const bigBody = JSON.stringify({
      batchId: BATCH_ID,
      startIndex: 0,
      afterRow: 2,
      rows: [{ date: '2026-02-01', deductionPaise: 10000, additionPaise: 0, description: 'x'.repeat(262145) }],
    });
    expect(Buffer.byteLength(bigBody, 'utf8')).toBeGreaterThan(262144);

    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: bigBody,
    });
    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('4. More than 500 rows (501 rows) -> 400 VALIDATION_ERROR', async () => {
    const rows = Array.from({ length: 501 }, () => ({
      date: '2026-02-01',
      deductionPaise: 1000,
      additionPaise: 0,
      description: 'Item',
    }));
    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: 2,
        rows,
      }),
    });
    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(readFrom).not.toHaveBeenCalled();
    expect(appendRows).not.toHaveBeenCalled();
  });

  it('5. Happy chunk -> chains balances across rows and parses lastRow from updatedRange', async () => {
    readFrom.mockResolvedValue([
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        description: 'Opening Balance',
        createdAt: '2026-01-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
    ]);
    appendRows.mockResolvedValue({ updatedRange: 'Transactions!A3:I4' });

    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: 2,
        rows: [
          { date: '2026-02-01', deductionPaise: 20000, additionPaise: 0, description: 'Groceries' },
          { date: '2026-02-02', deductionPaise: 0, additionPaise: 50000, description: 'Refund' },
        ],
      }),
    });

    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({
      success: true,
      applied: 2,
      lastRow: 4,
      currentBalancePaise: 130000,
      duplicate: false,
    });

    expect(appendRows).toHaveBeenCalledTimes(1);
    const [, sheetIdArg, rowsValuesArg, accessTokenArg] = appendRows.mock.calls[0];
    expect(sheetIdArg).toBe(SHEET_ID);
    expect(accessTokenArg).toBe('access-token-123');
    expect(rowsValuesArg).toHaveLength(2);

    // Row 0: 1000 - 200 + 0 = 800 (rupees)
    expect(rowsValuesArg[0][1]).toBe('2026-02-01');
    expect(rowsValuesArg[0][2]).toBe(1000);
    expect(rowsValuesArg[0][3]).toBe(200);
    expect(rowsValuesArg[0][4]).toBe(0);
    expect(rowsValuesArg[0][5]).toBe(800);
    expect(rowsValuesArg[0][6]).toBe('Groceries');
    expect(rowsValuesArg[0][8]).toBe(`imp-${BATCH_ID}-000000`);

    // Row 1: 800 - 0 + 500 = 1300 (rupees)
    expect(rowsValuesArg[1][1]).toBe('2026-02-02');
    expect(rowsValuesArg[1][2]).toBe(800);
    expect(rowsValuesArg[1][3]).toBe(0);
    expect(rowsValuesArg[1][4]).toBe(500);
    expect(rowsValuesArg[1][5]).toBe(1300);
    expect(rowsValuesArg[1][6]).toBe('Refund');
    expect(rowsValuesArg[1][8]).toBe(`imp-${BATCH_ID}-000001`);
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('6. Replay chunk -> returns 200 with duplicate: true and does not call appendRows', async () => {
    readFrom.mockResolvedValue([
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        description: 'Opening Balance',
        createdAt: '2026-01-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
      {
        rowNumber: 3,
        id: 'tx-imp-1',
        date: '2026-02-01',
        previousBalancePaise: 100000,
        deductionPaise: 20000,
        additionPaise: 0,
        newBalancePaise: 80000,
        description: 'Groceries',
        createdAt: '2026-02-01T10:00:00.000Z',
        idempotencyKey: `imp-${BATCH_ID}-000000`,
        isOpening: false,
      },
      {
        rowNumber: 4,
        id: 'tx-imp-2',
        date: '2026-02-02',
        previousBalancePaise: 80000,
        deductionPaise: 0,
        additionPaise: 50000,
        newBalancePaise: 130000,
        description: 'Refund',
        createdAt: '2026-02-02T10:00:00.000Z',
        idempotencyKey: `imp-${BATCH_ID}-000001`,
        isOpening: false,
      },
    ]);

    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: 2,
        rows: [
          { date: '2026-02-01', deductionPaise: 20000, additionPaise: 0, description: 'Groceries' },
          { date: '2026-02-02', deductionPaise: 0, additionPaise: 50000, description: 'Refund' },
        ],
      }),
    });

    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      applied: 0,
      lastRow: 4,
      currentBalancePaise: 130000,
      duplicate: true,
    });
    expect(appendRows).not.toHaveBeenCalled();
  });

  it('7. Concurrent sheet change -> 409 LEDGER_CHANGED and does not call appendRows', async () => {
    readFrom.mockResolvedValue([
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        description: 'Opening Balance',
        createdAt: '2026-01-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
      {
        rowNumber: 3,
        id: 'tx-other',
        date: '2026-02-01',
        previousBalancePaise: 100000,
        deductionPaise: 5000,
        additionPaise: 0,
        newBalancePaise: 95000,
        description: 'Concurrent entry',
        createdAt: '2026-02-01T10:00:00.000Z',
        idempotencyKey: 'other-idempotency-key',
        isOpening: false,
      },
    ]);

    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: 2,
        rows: [
          { date: '2026-02-01', deductionPaise: 20000, additionPaise: 0, description: 'Groceries' },
        ],
      }),
    });

    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe('LEDGER_CHANGED');
    expect(appendRows).not.toHaveBeenCalled();
  });

  it('8. LEDGER_FULL (409) blocks new chunk when afterRow - 2 >= LEDGER_SOFT_LIMIT_ROWS (5000)', async () => {
    const fullAfterRow = LEDGER_SOFT_LIMIT_ROWS + 2;
    readFrom.mockResolvedValueOnce([
      {
        rowNumber: fullAfterRow,
        id: 'tx-5000',
        date: '2026-02-01',
        previousBalancePaise: 100000,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 100000,
        description: 'Row 5000',
        createdAt: '2026-02-01T10:00:00.000Z',
        idempotencyKey: 'existing-key-5000',
        isOpening: false,
      },
    ]);

    const request = new Request('http://localhost:8888/api/import-transactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        batchId: BATCH_ID,
        startIndex: 0,
        afterRow: fullAfterRow,
        rows: [
          { date: '2026-02-01', deductionPaise: 20000, additionPaise: 0, description: 'Groceries' },
        ],
      }),
    });

    const response = await importTransactionsHandler(request, {});
    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe('LEDGER_FULL');
    expect(appendRows).not.toHaveBeenCalled();
  });
});
