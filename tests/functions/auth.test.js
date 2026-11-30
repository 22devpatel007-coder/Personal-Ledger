import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import loginHandler from '../../netlify/functions/auth-login.js';
import callbackHandler from '../../netlify/functions/auth-callback.js';
import logoutHandler from '../../netlify/functions/auth-logout.js';
import {
  createAuthRequest,
  exchangeCode,
  readIdToken,
  revokeToken,
} from '../../netlify/functions/utils/googleOAuth.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { resetThrottleForTests } from '../../netlify/functions/utils/throttle.js';
import {
  decryptOAuthTx,
  decryptSession,
  encryptOAuthTx,
  encryptSession,
} from '../../netlify/functions/utils/session.js';

vi.mock('../../netlify/functions/utils/googleOAuth.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    createAuthRequest: vi.fn(actual.createAuthRequest),
    exchangeCode: vi.fn(),
    readIdToken: vi.fn(),
    revokeToken: vi.fn().mockResolvedValue(undefined),
  };
});

describe('Auth endpoints', () => {
  const originalEnv = process.env;
  const sessionSecret = '0123456789abcdef0123456789abcdef';
  const appOrigin = 'http://localhost:8888';

  const baseEnv = {
    GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'test-client-secret',
    SESSION_SECRET: sessionSecret,
    APP_ORIGIN: appOrigin,
    GOOGLE_SHEET_NAME: 'Transactions',
    ALLOWED_EMAILS: '',
  };

  let consoleErrorSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    resetConfigForTests();
    resetThrottleForTests();
    process.env = { ...originalEnv, ...baseEnv };
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    resetConfigForTests();
    resetThrottleForTests();
    process.env = originalEnv;
    consoleErrorSpy.mockRestore();
  });

  describe('GET /api/auth/login', () => {
    it('returns 302 to Google OAuth with PKCE and sets ledger_oauth cookie', async () => {
      const request = new Request(`${appOrigin}/api/auth/login`, { method: 'GET' });
      const response = await loginHandler(request, {});

      expect(response.status).toBe(302);
      expect(createAuthRequest).toHaveBeenCalledTimes(1);

      const location = response.headers.get('location');
      const authUrl = new URL(location);
      expect(authUrl.origin).toBe('https://accounts.google.com');
      expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authUrl.searchParams.get('code_challenge')).toBeTruthy();
      const state = authUrl.searchParams.get('state');
      expect(state).toBeTruthy();

      const setCookies = response.headers.getSetCookie();
      expect(setCookies).toHaveLength(1);
      expect(setCookies[0]).toContain('ledger_oauth=');
      expect(setCookies[0]).toContain('HttpOnly');
      expect(setCookies[0]).toContain('Path=/api/auth');

      const cookieValue = setCookies[0].split(';')[0].slice('ledger_oauth='.length);
      const tx = decryptOAuthTx(cookieValue, sessionSecret);
      expect(tx).not.toBeNull();
      expect(tx.state).toBe(state);
      expect(tx.verifier).toBeTruthy();
    });
  });

  describe('GET /api/auth/callback', () => {
    const makeTxCookie = (state = 'valid-state', verifier = 'valid-verifier') =>
      `ledger_oauth=${encryptOAuthTx({ state, verifier, ts: Date.now() }, sessionSecret)}`;

    it('sets session cookie, clears ledger_oauth, and redirects to / on happy path', async () => {
      exchangeCode.mockResolvedValue({
        accessToken: 'at-123',
        expiresIn: 3600,
        refreshToken: 'rt-123',
        idToken: 'id-token-jwt',
        scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
      });
      readIdToken.mockReturnValue({
        sub: 'google-sub-1',
        email: 'user@example.com',
        name: 'Test User',
      });

      const request = new Request(
        `${appOrigin}/api/auth/callback?code=auth-code&state=valid-state`,
        {
          method: 'GET',
          headers: { Cookie: makeTxCookie('valid-state', 'pkce-verifier') },
        },
      );

      const response = await callbackHandler(request, { ip: '1.2.3.4' });

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(`${appOrigin}/`);
      expect(exchangeCode).toHaveBeenCalledWith(
        expect.objectContaining({ clientId: baseEnv.GOOGLE_CLIENT_ID }),
        'auth-code',
        'pkce-verifier',
      );
      expect(readIdToken).toHaveBeenCalledWith(
        'id-token-jwt',
        expect.objectContaining({ clientId: baseEnv.GOOGLE_CLIENT_ID }),
      );

      const setCookies = response.headers.getSetCookie();
      const sessionCookie = setCookies.find((c) => c.startsWith('ledger_session='));
      const clearOAuthCookie = setCookies.find((c) => c.startsWith('ledger_oauth='));
      expect(sessionCookie).toBeTruthy();
      expect(clearOAuthCookie).toContain('ledger_oauth=;');
      expect(clearOAuthCookie).toContain('Max-Age=0');

      const rawSession = sessionCookie.split(';')[0].slice('ledger_session='.length);
      const session = decryptSession(rawSession, sessionSecret);
      expect(session).toMatchObject({
        v: 1,
        sub: 'google-sub-1',
        email: 'user@example.com',
        name: 'Test User',
        rt: 'rt-123',
        at: 'at-123',
      });
      expect(typeof session.atExp).toBe('number');
      expect(typeof session.exp).toBe('number');
    });

    it('redirects with auth_error=denied when access_denied is returned', async () => {
      const request = new Request(
        `${appOrigin}/api/auth/callback?error=access_denied`,
        { method: 'GET' },
      );

      const response = await callbackHandler(request, { ip: '1.2.3.4' });

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(`${appOrigin}/?auth_error=denied`);
      const setCookies = response.headers.getSetCookie();
      expect(setCookies.some((c) => c.startsWith('ledger_oauth=;') && c.includes('Max-Age=0'))).toBe(true);
    });

    it('redirects with auth_error=scope when SCOPE_MISSING is thrown', async () => {
      const err = new Error('Missing scope');
      err.code = 'SCOPE_MISSING';
      exchangeCode.mockRejectedValue(err);

      const request = new Request(
        `${appOrigin}/api/auth/callback?code=auth-code&state=valid-state`,
        {
          method: 'GET',
          headers: { Cookie: makeTxCookie('valid-state') },
        },
      );

      const response = await callbackHandler(request, { ip: '1.2.3.4' });

      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(`${appOrigin}/?auth_error=scope`);
    });

    it('redirects with auth_error=state when state is missing or mismatched', async () => {
      const reqMissing = new Request(`${appOrigin}/api/auth/callback?code=auth-code`, {
        method: 'GET',
        headers: { Cookie: makeTxCookie('valid-state') },
      });
      const resMissing = await callbackHandler(reqMissing, { ip: '1.2.3.4' });
      expect(resMissing.status).toBe(302);
      expect(resMissing.headers.get('location')).toBe(`${appOrigin}/?auth_error=state`);

      const reqMismatch = new Request(
        `${appOrigin}/api/auth/callback?code=auth-code&state=wrong-state`,
        {
          method: 'GET',
          headers: { Cookie: makeTxCookie('valid-state') },
        },
      );
      const resMismatch = await callbackHandler(reqMismatch, { ip: '1.2.3.4' });
      expect(resMismatch.status).toBe(302);
      expect(resMismatch.headers.get('location')).toBe(`${appOrigin}/?auth_error=state`);
    });

    it('redirects with auth_error=exchange when exchangeCode or readIdToken fails', async () => {
      const exchangeErr = new Error('Exchange failed');
      exchangeErr.code = 'EXCHANGE_FAILED';
      exchangeCode.mockRejectedValueOnce(exchangeErr);

      const reqBadExchange = new Request(
        `${appOrigin}/api/auth/callback?code=auth-code&state=valid-state`,
        {
          method: 'GET',
          headers: { Cookie: makeTxCookie('valid-state') },
        },
      );
      const resBadExchange = await callbackHandler(reqBadExchange, { ip: '1.2.3.4' });
      expect(resBadExchange.status).toBe(302);
      expect(resBadExchange.headers.get('location')).toBe(`${appOrigin}/?auth_error=exchange`);

      exchangeCode.mockResolvedValueOnce({
        accessToken: 'at-123',
        expiresIn: 3600,
        refreshToken: 'rt-123',
        idToken: 'bad-id-token',
      });
      readIdToken.mockImplementationOnce(() => {
        const err = new Error('Bad ID token');
        err.code = 'EXCHANGE_FAILED';
        throw err;
      });

      const reqBadIdToken = new Request(
        `${appOrigin}/api/auth/callback?code=auth-code&state=valid-state`,
        {
          method: 'GET',
          headers: { Cookie: makeTxCookie('valid-state') },
        },
      );
      const resBadIdToken = await callbackHandler(reqBadIdToken, { ip: '1.2.3.4' });
      expect(resBadIdToken.status).toBe(302);
      expect(resBadIdToken.headers.get('location')).toBe(`${appOrigin}/?auth_error=exchange`);
    });

    it('redirects with auth_error=not_allowed when email is not in ALLOWED_EMAILS', async () => {
      process.env.ALLOWED_EMAILS = 'allowed@example.com';
      resetConfigForTests();

      exchangeCode.mockResolvedValue({
        accessToken: 'at-123',
        expiresIn: 3600,
        refreshToken: 'rt-123',
        idToken: 'id-token-jwt',
      });
      readIdToken.mockReturnValue({
        sub: 'google-sub-2',
        email: 'intruder@example.com',
        name: 'Intruder',
      });

      const request = new Request(
        `${appOrigin}/api/auth/callback?code=auth-code&state=valid-state`,
        {
          method: 'GET',
          headers: { Cookie: makeTxCookie('valid-state') },
        },
      );

      const response = await callbackHandler(request, { ip: '1.2.3.4' });
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe(`${appOrigin}/?auth_error=not_allowed`);
    });

    it('returns 429 RATE_LIMITED after 5 failed callback attempts from the same IP', async () => {
      for (let i = 0; i < 5; i++) {
        const req = new Request(`${appOrigin}/api/auth/callback?error=access_denied`, {
          method: 'GET',
        });
        const res = await callbackHandler(req, { ip: '9.9.9.9' });
        expect(res.status).toBe(302);
      }

      const blockedReq = new Request(`${appOrigin}/api/auth/callback?error=access_denied`, {
        method: 'GET',
      });
      const blockedRes = await callbackHandler(blockedReq, { ip: '9.9.9.9' });
      expect(blockedRes.status).toBe(429);
      const body = await blockedRes.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe('RATE_LIMITED');
    });
  });

  describe('POST /api/auth/logout', () => {
    it('revokes refresh token and clears session and oauth cookies', async () => {
      const sessionVal = encryptSession(
        {
          v: 1,
          sub: 'google-sub-1',
          email: 'user@example.com',
          name: 'Test User',
          rt: 'rt-to-revoke',
          exp: Date.now() + 60_000,
        },
        sessionSecret,
      );

      const request = new Request(`${appOrigin}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: appOrigin,
          'X-Requested-With': 'ledger-app',
          Cookie: `ledger_session=${sessionVal}`,
        },
      });

      const response = await logoutHandler(request, {});
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
      expect(revokeToken).toHaveBeenCalledWith('rt-to-revoke');

      const setCookies = response.headers.getSetCookie();
      expect(setCookies.some((c) => c.startsWith('ledger_session=;') && c.includes('Max-Age=0'))).toBe(true);
      expect(setCookies.some((c) => c.startsWith('ledger_oauth=;') && c.includes('Max-Age=0'))).toBe(true);
    });

    it('works even without a session cookie', async () => {
      const request = new Request(`${appOrigin}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: appOrigin,
          'X-Requested-With': 'ledger-app',
        },
      });

      const response = await logoutHandler(request, {});
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ success: true });
      expect(revokeToken).not.toHaveBeenCalled();

      const setCookies = response.headers.getSetCookie();
      expect(setCookies.some((c) => c.startsWith('ledger_session=;') && c.includes('Max-Age=0'))).toBe(true);
      expect(setCookies.some((c) => c.startsWith('ledger_oauth=;') && c.includes('Max-Age=0'))).toBe(true);
    });

    it('returns 403 when X-Requested-With: ledger-app header is missing', async () => {
      const request = new Request(`${appOrigin}/api/auth/logout`, {
        method: 'POST',
        headers: {
          Origin: appOrigin,
        },
      });

      const response = await logoutHandler(request, {});
      expect(response.status).toBe(403);
      const body = await response.json();
      expect(body.success).toBe(false);
      expect(body.error.code).toBe('FORBIDDEN_ORIGIN');
    });
  });
});
