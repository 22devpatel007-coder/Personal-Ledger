import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import ledgersHandler from '../../netlify/functions/ledgers.js';
import { listLedgers } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  listLedgers: vi.fn(),
}));

describe('GET /api/ledgers endpoint', () => {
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
    const request = new Request('http://localhost:8888/api/ledgers', {
      method: 'GET',
    });
    const response = await ledgersHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: expect.any(String),
      },
    });
    expect(listLedgers).not.toHaveBeenCalled();
  });

  it('returns 200 with activeId matching session.sid when present in ledgers', async () => {
    const ledgers = [
      { id: 'sheet-oldest-1111111111', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
      { id: 'sheet-second-2222222222', name: 'Business Ledger', createdTime: '2026-02-01T00:00:00.000Z' },
    ];
    listLedgers.mockResolvedValueOnce(ledgers);

    const request = new Request('http://localhost:8888/api/ledgers', {
      method: 'GET',
      headers: {
        Cookie: makeSessionCookie({ sid: 'sheet-second-2222222222' }),
      },
    });
    const response = await ledgersHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      activeId: 'sheet-second-2222222222',
      ledgers,
    });
    expect(listLedgers).toHaveBeenCalledWith('access-token-123');
  });

  it('falls back to oldest ledger when session.sid is absent or not in Drive list', async () => {
    const ledgers = [
      { id: 'sheet-oldest-1111111111', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
      { id: 'sheet-second-2222222222', name: 'Business Ledger', createdTime: '2026-02-01T00:00:00.000Z' },
    ];
    listLedgers.mockResolvedValueOnce(ledgers);

    const request = new Request('http://localhost:8888/api/ledgers', {
      method: 'GET',
      headers: {
        Cookie: makeSessionCookie({ sid: 'sheet-stale-9999999999' }),
      },
    });
    const response = await ledgersHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      activeId: 'sheet-oldest-1111111111',
      ledgers,
    });
  });

  it('returns activeId: null when user has no ledgers', async () => {
    listLedgers.mockResolvedValueOnce([]);

    const request = new Request('http://localhost:8888/api/ledgers', {
      method: 'GET',
      headers: {
        Cookie: makeSessionCookie({ sid: undefined }),
      },
    });
    const response = await ledgersHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({
      success: true,
      activeId: null,
      ledgers: [],
    });
  });
});
