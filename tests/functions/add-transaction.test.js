import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import addTransactionHandler from '../../netlify/functions/add-transaction.js';
import { readLedgerRows, appendRow } from '../../netlify/functions/utils/googleSheets.js';
import { resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { HttpError } from '../../netlify/functions/utils/http.js';
import { LEDGER_SOFT_LIMIT_ROWS } from '../../shared/limits.js';

vi.mock('../../netlify/functions/utils/googleSheets.js', () => ({
  readLedgerRows: vi.fn(),
  appendRow: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  resolveLedger: vi.fn(),
}));

describe('POST /api/add-transaction endpoint', () => {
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

  const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

  it('1. Disallowed method GET -> 405 METHOD_NOT_ALLOWED', async () => {
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'GET',
      headers: { Cookie: makeSessionCookie() },
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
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

  it('2. Missing or invalid session cookie -> 401 UNAUTHORIZED', async () => {
    const missingCookieReq = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
      },
      body: JSON.stringify({
        date: '2026-02-01',
        deductionPaise: 50000,
        additionPaise: 0,
        description: 'Test',
        idempotencyKey: 'idemp-key-12345678',
      }),
    });
    const missingCookieRes = await addTransactionHandler(missingCookieReq, { ip: '127.0.0.1' });
    expect(missingCookieRes.status).toBe(401);
    const missingCookieBody = await missingCookieRes.json();
    expect(missingCookieBody.error.code).toBe('UNAUTHORIZED');

    const invalidCookieReq = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: 'ledger_session=invalid-cookie-value',
      },
      body: JSON.stringify({
        date: '2026-02-01',
        deductionPaise: 50000,
        additionPaise: 0,
        description: 'Test',
        idempotencyKey: 'idemp-key-12345678',
      }),
    });
    const invalidCookieRes = await addTransactionHandler(invalidCookieReq, { ip: '127.0.0.1' });
    expect(invalidCookieRes.status).toBe(401);
    const invalidCookieBody = await invalidCookieRes.json();
    expect(invalidCookieBody.error.code).toBe('UNAUTHORIZED');
  });

  it('3. Missing X-Requested-With CSRF header or origin mismatch -> 403 FORBIDDEN_ORIGIN', async () => {
    const noCsrfReq = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({
        date: '2026-02-01',
        deductionPaise: 50000,
        additionPaise: 0,
        description: 'Test',
        idempotencyKey: 'idemp-key-12345678',
      }),
    });
    const noCsrfRes = await addTransactionHandler(noCsrfReq, { ip: '127.0.0.1' });
    expect(noCsrfRes.status).toBe(403);
    const noCsrfBody = await noCsrfRes.json();
    expect(noCsrfBody.error.code).toBe('FORBIDDEN_ORIGIN');

    const badOriginReq = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
        origin: 'http://evil.com',
      },
      body: JSON.stringify({
        date: '2026-02-01',
        deductionPaise: 50000,
        additionPaise: 0,
        description: 'Test',
        idempotencyKey: 'idemp-key-12345678',
      }),
    });
    const badOriginRes = await addTransactionHandler(badOriginReq, { ip: '127.0.0.1' });
    expect(badOriginRes.status).toBe(403);
    const badOriginBody = await badOriginRes.json();
    expect(badOriginBody.error.code).toBe('FORBIDDEN_ORIGIN');
  });

  it('4. Invalid JSON (malformed string or JSON array) -> 400 INVALID_JSON', async () => {
    const malformedReq = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: '{"date": "2026-02-01", unclosed',
    });
    const malformedRes = await addTransactionHandler(malformedReq, { ip: '127.0.0.1' });
    expect(malformedRes.status).toBe(400);
    const malformedBody = await malformedRes.json();
    expect(malformedBody.error.code).toBe('INVALID_JSON');

    const arrayReq = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify([{ date: '2026-02-01' }]),
    });
    const arrayRes = await addTransactionHandler(arrayReq, { ip: '127.0.0.1' });
    expect(arrayRes.status).toBe(400);
    const arrayBody = await arrayRes.json();
    expect(arrayBody.error.code).toBe('INVALID_JSON');
  });

  it('5. Payload > 2048 bytes -> 413 PAYLOAD_TOO_LARGE', async () => {
    const bigPayload = JSON.stringify({
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 0,
      description: 'x'.repeat(2100),
      idempotencyKey: 'idemp-key-12345678',
    });
    expect(Buffer.byteLength(bigPayload, 'utf8')).toBeGreaterThan(2048);

    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: bigPayload,
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('6. Both deduction and addition zero -> 400 VALIDATION_ERROR with fields', async () => {
    const payload = {
      date: '2026-02-01',
      deductionPaise: 0,
      additionPaise: 0,
      description: 'Zero transaction',
      idempotencyKey: 'idemp-key-12345678',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(Array.isArray(body.error.fields)).toBe(true);
    expect(body.error.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          field: 'addition',
          message: 'Enter a deduction or an addition',
        }),
      ])
    );
  });

  it('7. Negative amount -> 400 VALIDATION_ERROR', async () => {
    const payload = {
      date: '2026-02-01',
      deductionPaise: -50000,
      additionPaise: 0,
      description: 'Negative deduction',
      idempotencyKey: 'idemp-key-12345678',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });

  it('8. Happy path -> computes balance, appends row with rupee values, returns 201', async () => {
    const openingRow = {
      rowNumber: 2,
      id: 'OPENING',
      date: '2026-01-01',
      previousBalancePaise: 0,
      deductionPaise: 0,
      additionPaise: 0,
      newBalancePaise: 1992900,
      description: 'Opening Balance',
      createdAt: '2026-01-01T00:00:00.000Z',
      idempotencyKey: '',
      isOpening: true,
    };
    readLedgerRows.mockResolvedValue([openingRow]);
    appendRow.mockResolvedValue({ updatedRange: 'Transactions!A3:I3' });

    const payload = {
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 400000,
      description: 'Salary',
      idempotencyKey: 'idemp-key-12345678',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.duplicate).toBe(false);
    expect(body.currentBalancePaise).toBe(2342900); // 1992900 - 50000 + 400000
    expect(body.transaction).toEqual({
      id: expect.stringMatching(UUID_REGEX),
      date: '2026-02-01',
      previousBalancePaise: 1992900,
      deductionPaise: 50000,
      additionPaise: 400000,
      newBalancePaise: 2342900,
      description: 'Salary',
      createdAt: expect.any(String),
      isOpening: false,
    });
    expect(Number.isNaN(Date.parse(body.transaction.createdAt))).toBe(false);

    expect(appendRow).toHaveBeenCalledTimes(1);
    const [, sheetIdArg, rowValuesArg, accessTokenArg] = appendRow.mock.calls[0];
    expect(sheetIdArg).toBe(SHEET_ID);
    expect(accessTokenArg).toBe('access-token-123');
    expect(rowValuesArg).toHaveLength(9);
    expect(rowValuesArg[0]).toMatch(UUID_REGEX);
    expect(rowValuesArg[1]).toBe('2026-02-01');
    expect(rowValuesArg[2]).toBe(19929); // 1992900 paise -> 19929 rupees
    expect(rowValuesArg[3]).toBe(500);   // 50000 paise -> 500 rupees
    expect(rowValuesArg[4]).toBe(4000);  // 400000 paise -> 4000 rupees
    expect(rowValuesArg[5]).toBe(23429); // 2342900 paise -> 23429 rupees
    expect(rowValuesArg[6]).toBe('Salary');
    expect(typeof rowValuesArg[7]).toBe('string');
    expect(Number.isNaN(Date.parse(rowValuesArg[7]))).toBe(false);
    expect(rowValuesArg[8]).toBe('idemp-key-12345678');
    expect(resolveLedger).not.toHaveBeenCalled();
  });

  it('9. Duplicate replay -> returns 200 with duplicate: true and does not append row', async () => {
    const existingRows = [
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 1992900,
        description: 'Opening Balance',
        createdAt: '2026-01-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
      {
        rowNumber: 3,
        id: 'tx-existing-1',
        date: '2026-02-01',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Salary',
        createdAt: '2026-02-01T10:00:00.000Z',
        idempotencyKey: 'idemp-key-12345678',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValue(existingRows);

    const payload = {
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 400000,
      description: 'Salary',
      idempotencyKey: 'idemp-key-12345678',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(200);

    const body = await response.json();
    expect(body).toEqual({
      success: true,
      duplicate: true,
      currentBalancePaise: 2342900,
      transaction: {
        id: 'tx-existing-1',
        date: '2026-02-01',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Salary',
        createdAt: '2026-02-01T10:00:00.000Z',
        isOpening: false,
        rowNumber: 3,
      },
    });

    expect(appendRow).not.toHaveBeenCalled();
  });

  it('10. Same key different payload -> 409 IDEMPOTENCY_CONFLICT, appendRow not called', async () => {
    const existingRows = [
      {
        rowNumber: 2,
        id: 'OPENING',
        date: '2026-01-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 1992900,
        description: 'Opening Balance',
        createdAt: '2026-01-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      },
      {
        rowNumber: 3,
        id: 'tx-existing-1',
        date: '2026-02-01',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Original Description',
        createdAt: '2026-02-01T10:00:00.000Z',
        idempotencyKey: 'idemp-key-12345678',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValue(existingRows);

    const payload = {
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 400000,
      description: 'Modified Description',
      idempotencyKey: 'idemp-key-12345678',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(409);

    const body = await response.json();
    expect(body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(appendRow).not.toHaveBeenCalled();
  });

  it('11. Empty amounts -> omitted deductionPaise treated as 0 and succeeds', async () => {
    const openingRow = {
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
    };
    readLedgerRows.mockResolvedValue([openingRow]);
    appendRow.mockResolvedValue({ updatedRange: 'Transactions!A3:I3' });

    const payload = {
      date: '2026-02-01',
      additionPaise: 50000,
      description: 'Freelance bonus',
      idempotencyKey: 'idemp-key-bonus-123',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(201);

    const body = await response.json();
    expect(body.success).toBe(true);
    expect(body.transaction.deductionPaise).toBe(0);
    expect(body.transaction.additionPaise).toBe(50000);
    expect(body.currentBalancePaise).toBe(1050000);

    expect(appendRow).toHaveBeenCalledTimes(1);
    const rowValues = appendRow.mock.calls[0][2];
    expect(rowValues[3]).toBe(0);     // deduction in rupees
    expect(rowValues[4]).toBe(500);   // addition in rupees
    expect(rowValues[5]).toBe(10500); // new balance in rupees
  });

  it('12. Integrity failure on existing sheet -> 409 LEDGER_INCONSISTENT, appendRow not called', async () => {
    const corruptedRows = [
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
        previousBalancePaise: 900000,
        deductionPaise: 20000,
        additionPaise: 0,
        newBalancePaise: 880000,
        description: 'Groceries',
        createdAt: '2026-01-05T10:00:00.000Z',
        idempotencyKey: 'idemp-1',
        isOpening: false,
      },
    ];
    readLedgerRows.mockResolvedValue(corruptedRows);

    const payload = {
      date: '2026-02-01',
      deductionPaise: 10000,
      additionPaise: 0,
      description: 'Coffee',
      idempotencyKey: 'idemp-key-coffee-123',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(409);

    const body = await response.json();
    expect(body.error.code).toBe('LEDGER_INCONSISTENT');
    expect(appendRow).not.toHaveBeenCalled();
  });

  it('13. Sheets API error on append -> returns 502 SHEETS_ERROR and does not leak secrets', async () => {
    const openingRow = {
      rowNumber: 2,
      id: 'OPENING',
      date: '2026-01-01',
      previousBalancePaise: 0,
      deductionPaise: 0,
      additionPaise: 0,
      newBalancePaise: 1992900,
      description: 'Opening Balance',
      createdAt: '2026-01-01T00:00:00.000Z',
      idempotencyKey: '',
      isOpening: true,
    };
    readLedgerRows.mockResolvedValue([openingRow]);
    appendRow.mockRejectedValue(new HttpError(502, 'SHEETS_ERROR', 'Could not reach Google Sheets'));

    const payload = {
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 0,
      description: 'Test Error',
      idempotencyKey: 'idemp-key-12345678',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });
    expect(response.status).toBe(502);

    const body = await response.json();
    expect(body.error.code).toBe('SHEETS_ERROR');
    expect(body.error.message).toBe('Could not reach Google Sheets');

    const bodyStr = JSON.stringify(body);
    expect(bodyStr).not.toContain(SHEET_ID);
    expect(bodyStr).not.toContain('client-secret-xyz');
    expect(bodyStr).not.toContain(SESSION_SECRET);
    expect(bodyStr.toLowerCase()).not.toContain('token');
  });

  it('14. LEDGER_FULL (409) blocks new transaction when at LEDGER_SOFT_LIMIT_ROWS (5000 data rows)', async () => {
    const openingRow = {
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
    };
    const dataRows = Array.from({ length: LEDGER_SOFT_LIMIT_ROWS }, (_, i) => ({
      rowNumber: i + 3,
      id: `tx-${i + 1}`,
      date: '2026-01-05',
      previousBalancePaise: 1000000,
      deductionPaise: 0,
      additionPaise: 0,
      newBalancePaise: 1000000,
      description: `Item ${i + 1}`,
      createdAt: '2026-01-05T10:00:00.000Z',
      idempotencyKey: `idemp-existing-${i + 1}`,
      isOpening: false,
    }));
    readLedgerRows.mockResolvedValueOnce([openingRow, ...dataRows]);

    const payload = {
      date: '2026-02-01',
      deductionPaise: 5000,
      additionPaise: 0,
      description: 'Blocked entry',
      idempotencyKey: 'idemp-key-blocked-123',
    };
    const request = new Request('http://localhost:8888/api/add-transaction', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify(payload),
    });
    const response = await addTransactionHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error.code).toBe('LEDGER_FULL');
    expect(appendRow).not.toHaveBeenCalled();
  });
});
