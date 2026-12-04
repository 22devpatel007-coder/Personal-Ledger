import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import selectLedgerHandler from '../../netlify/functions/select-ledger.js';
import { listLedgers } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession, decryptSession } from '../../netlify/functions/utils/session.js';

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  listLedgers: vi.fn(),
}));

describe('POST /api/select-ledger endpoint', () => {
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
      sid: 'sheet-oldest-1111111111',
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

  it('returns 401 UNAUTHORIZED without session cookie', async () => {
    const request = new Request('http://localhost:8888/api/select-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
      },
      body: JSON.stringify({ id: 'sheet-second-2222222222' }),
    });
    const response = await selectLedgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body.error.code).toBe('UNAUTHORIZED');
    expect(listLedgers).not.toHaveBeenCalled();
  });

  it('returns 403 FORBIDDEN_ORIGIN without X-Requested-With CSRF header', async () => {
    const request = new Request('http://localhost:8888/api/select-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ id: 'sheet-second-2222222222' }),
    });
    const response = await selectLedgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body.error.code).toBe('FORBIDDEN_ORIGIN');
    expect(listLedgers).not.toHaveBeenCalled();
  });

  it('returns 400 VALIDATION_ERROR for invalid id format', async () => {
    for (const invalidId of ['', 'short', 'bad/id!@#', 12345, null]) {
      const request = new Request('http://localhost:8888/api/select-ledger', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'ledger-app',
          Cookie: makeSessionCookie(),
        },
        body: JSON.stringify({ id: invalidId }),
      });
      const response = await selectLedgerHandler(request, { ip: '127.0.0.1' });

      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.code).toBe('VALIDATION_ERROR');
      expect(body.error.fields).toEqual(
        expect.arrayContaining([expect.objectContaining({ field: 'id' })])
      );
    }
    expect(listLedgers).not.toHaveBeenCalled();
  });

  it('returns 404 LEDGER_NOT_FOUND and does not set Set-Cookie for foreign id not in Drive list', async () => {
    listLedgers.mockResolvedValueOnce([
      { id: 'sheet-oldest-1111111111', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
    ]);

    const request = new Request('http://localhost:8888/api/select-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ id: 'sheet-foreign-9999999999' }),
    });
    const response = await selectLedgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(404);
    expect(response.headers.get('set-cookie')).toBeNull();
    const body = await response.json();
    expect(body.error.code).toBe('LEDGER_NOT_FOUND');
  });

  it('returns 200 and sets Set-Cookie with new sid for valid id in Drive list', async () => {
    const newId = 'sheet-second-2222222222';
    const ledgers = [
      { id: 'sheet-oldest-1111111111', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
      { id: newId, name: 'Business Ledger', createdTime: '2026-02-01T00:00:00.000Z' },
    ];
    listLedgers.mockResolvedValueOnce(ledgers);

    const request = new Request('http://localhost:8888/api/select-ledger', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'ledger-app',
        Cookie: makeSessionCookie(),
      },
      body: JSON.stringify({ id: newId }),
    });
    const response = await selectLedgerHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      activeId: newId,
      ledgers,
    });

    const setCookie = response.headers.get('set-cookie');
    expect(setCookie).toBeTruthy();
    const match = /ledger_session=([^;]+)/.exec(setCookie);
    expect(match).toBeTruthy();
    const decoded = decryptSession(match[1], SESSION_SECRET);
    expect(decoded.sid).toBe(newId);
  });
});
