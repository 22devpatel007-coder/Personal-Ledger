import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHandler } from './handler.js';
import { HttpError, jsonResponse } from './http.js';
import { resetConfigForTests } from './config.js';
import { decryptSession, encryptSession, getSessionCookieName, parseCookies } from './session.js';
import * as googleOAuth from './googleOAuth.js';

describe('handler utils (createHandler)', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const appOrigin = 'http://localhost:8888';
  const sessionSecret = 'test-session-secret-with-at-least-32-chars!!';

  const validEnv = {
    GOOGLE_CLIENT_ID: 'client-id.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'client-secret-value',
    SESSION_SECRET: sessionSecret,
    APP_ORIGIN: appOrigin,
    GOOGLE_SHEET_NAME: 'Transactions',
  };

  function makeSessionCookie(overrides = {}) {
    const payload = {
      v: 1,
      sub: 'google-sub-123',
      email: 'user@example.com',
      name: 'Test User',
      rt: 'refresh-token-123',
      at: 'access-token-fresh',
      atExp: Date.now() + 300_000,
      exp: Date.now() + 86_400_000,
      ...overrides,
    };
    const encrypted = encryptSession(payload, sessionSecret);
    return `${getSessionCookieName(appOrigin)}=${encrypted}`;
  }

  beforeEach(() => {
    resetConfigForTests();
    process.env = { ...originalEnv, ...validEnv };
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetConfigForTests();
    process.env = originalEnv;
  });

  describe('Method check', () => {
    it('returns 405 METHOD_NOT_ALLOWED when request method is not allowed', async () => {
      const handler = createHandler({ methods: ['GET'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const reqPost = new Request('http://localhost:8888/api/ledger', {
        method: 'POST',
        headers: {
          cookie: makeSessionCookie(),
          'X-Requested-With': 'ledger-app',
        },
      });
      const resPost = await handler(reqPost, { ip: '1.2.3.4' });
      expect(resPost.status).toBe(405);
      expect(await resPost.json()).toEqual({
        success: false,
        error: {
          code: 'METHOD_NOT_ALLOWED',
          message: 'Method POST not allowed',
        },
      });
    });

    it('returns 405 when request has no method or empty method', async () => {
      const handler = createHandler({ methods: ['GET'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const res = await handler({ method: '' }, { ip: '1.2.3.4' });
      expect(res.status).toBe(405);
      const body = await res.json();
      expect(body.error.code).toBe('METHOD_NOT_ALLOWED');
    });

    it('matches allowed methods case-insensitively', async () => {
      const handler = createHandler({ methods: ['get'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: makeSessionCookie() },
      });
      const res = await handler(req, { ip: '1.2.3.4' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true });
    });
  });

  describe('Origin and CSRF checks', () => {
    it('returns 403 FORBIDDEN_ORIGIN when Origin does not match appOrigin', async () => {
      const handler = createHandler({ methods: ['GET'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: {
          cookie: makeSessionCookie(),
          origin: 'https://malicious-site.example.com',
        },
      });

      const res = await handler(req, { ip: '1.2.3.4' });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          code: 'FORBIDDEN_ORIGIN',
          message: 'Request not allowed',
        },
      });
    });

    it('returns 403 FORBIDDEN_ORIGIN when X-Requested-With is missing on POST', async () => {
      const handler = createHandler({ methods: ['POST'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'POST',
        headers: {
          cookie: makeSessionCookie(),
          origin: appOrigin,
        },
      });

      const res = await handler(req, { ip: '1.2.3.4' });
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          code: 'FORBIDDEN_ORIGIN',
          message: 'Request not allowed',
        },
      });
    });

    it('returns 403 FORBIDDEN_ORIGIN when X-Requested-With has wrong value on POST', async () => {
      const handler = createHandler({ methods: ['POST'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'POST',
        headers: {
          cookie: makeSessionCookie(),
          origin: appOrigin,
          'X-Requested-With': 'other-app',
        },
      });

      const res = await handler(req, { ip: '1.2.3.4' });
      expect(res.status).toBe(403);
    });

    it('allows POST when X-Requested-With is ledger-app', async () => {
      const handler = createHandler({ methods: ['POST'] }, async () => {
        return jsonResponse(200, { ok: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'POST',
        headers: {
          cookie: makeSessionCookie(),
          origin: appOrigin,
          'X-Requested-With': 'ledger-app',
        },
      });

      const res = await handler(req, { ip: '1.2.3.4' });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true });
    });
  });

  describe('Cookie session auth', () => {
    it('returns 401 UNAUTHORIZED when session cookie is missing', async () => {
      const handler = createHandler({ methods: ['GET'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', { method: 'GET' });
      const res = await handler(req, {});

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          code: 'UNAUTHORIZED',
          message: 'Sign in required',
        },
      });
    });

    it('returns 401 UNAUTHORIZED when session cookie is invalid or expired', async () => {
      const handler = createHandler({ methods: ['GET'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const reqBad = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: `${getSessionCookieName(appOrigin)}=not-valid-ciphertext` },
      });
      const resBad = await handler(reqBad, {});
      expect(resBad.status).toBe(401);

      const reqExpired = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: makeSessionCookie({ exp: Date.now() - 1000 }) },
      });
      const resExpired = await handler(reqExpired, {});
      expect(resExpired.status).toBe(401);
    });

    it('returns 401 SESSION_EXPIRED and clears session cookie when refreshAccessToken fails with SESSION_EXPIRED', async () => {
      vi.spyOn(googleOAuth, 'refreshAccessToken').mockRejectedValue(
        new HttpError(401, 'SESSION_EXPIRED', 'Session expired')
      );

      const handler = createHandler({ methods: ['GET'] }, async () => {
        return jsonResponse(200, { success: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: makeSessionCookie({ at: undefined, atExp: undefined }) },
      });
      const res = await handler(req, {});

      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          code: 'SESSION_EXPIRED',
          message: 'Session expired',
        },
      });

      const setCookies = res.headers.getSetCookie();
      expect(setCookies).toHaveLength(1);
      expect(setCookies[0]).toContain(`${getSessionCookieName(appOrigin)}=;`);
      expect(setCookies[0]).toContain('Max-Age=0');
    });

    it('reuses fresh access token without refreshing or setting Set-Cookie', async () => {
      const refreshSpy = vi.spyOn(googleOAuth, 'refreshAccessToken');
      const mockFn = vi.fn().mockImplementation(async ({ user, accessToken }) => {
        return jsonResponse(200, { user, accessToken });
      });

      const handler = createHandler({ methods: ['GET'] }, mockFn);
      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: makeSessionCookie({ at: 'fresh-at', atExp: Date.now() + 120_000 }) },
      });

      const res = await handler(req, {});
      expect(res.status).toBe(200);
      expect(refreshSpy).not.toHaveBeenCalled();
      expect(res.headers.getSetCookie()).toEqual([]);
      expect(await res.json()).toEqual({
        user: { id: 'google-sub-123', email: 'user@example.com', name: 'Test User' },
        accessToken: 'fresh-at',
      });
    });

    it('refreshes near-expiry access token and sets updated Set-Cookie', async () => {
      const refreshSpy = vi.spyOn(googleOAuth, 'refreshAccessToken').mockResolvedValue({
        accessToken: 'new-access-token',
        expiresIn: 3600,
      });

      const handler = createHandler({ methods: ['GET'] }, async ({ accessToken }) => {
        return jsonResponse(200, { accessToken });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: makeSessionCookie({ at: 'stale-at', atExp: Date.now() + 30_000 }) },
      });

      const res = await handler(req, {});
      expect(res.status).toBe(200);
      expect(refreshSpy).toHaveBeenCalledWith(expect.objectContaining({ clientId: validEnv.GOOGLE_CLIENT_ID }), 'refresh-token-123');
      expect(await res.json()).toEqual({ accessToken: 'new-access-token' });

      const setCookies = res.headers.getSetCookie();
      expect(setCookies).toHaveLength(1);
      const parsed = parseCookies(setCookies[0].split(';')[0]);
      const decrypted = decryptSession(parsed[getSessionCookieName(appOrigin)], sessionSecret);
      expect(decrypted.at).toBe('new-access-token');
      expect(decrypted.atExp).toBeGreaterThan(Date.now() + 3_500_000);
    });

    it('updates session cookie when fn calls setSessionSid', async () => {
      const handler = createHandler({ methods: ['POST'] }, async ({ setSessionSid }) => {
        setSessionSid('sheet-id-999');
        return jsonResponse(200, { updated: true });
      });

      const req = new Request('http://localhost:8888/api/ledger', {
        method: 'POST',
        headers: {
          cookie: makeSessionCookie(),
          'X-Requested-With': 'ledger-app',
        },
      });

      const res = await handler(req, {});
      expect(res.status).toBe(200);
      const setCookies = res.headers.getSetCookie();
      expect(setCookies).toHaveLength(1);
      const parsed = parseCookies(setCookies[0].split(';')[0]);
      const decrypted = decryptSession(parsed[getSessionCookieName(appOrigin)], sessionSecret);
      expect(decrypted.sid).toBe('sheet-id-999');
    });
  });

  describe('auth: false passthrough', () => {
    it('invokes fn with request, context, and config without requiring a session cookie', async () => {
      const mockFn = vi.fn().mockImplementation(async ({ config, user }) => {
        return jsonResponse(200, {
          hasUser: Boolean(user),
          appOrigin: config.appOrigin,
        });
      });

      const handler = createHandler({ methods: ['GET'], auth: false }, mockFn);
      const req = new Request('http://localhost:8888/api/auth/me', { method: 'GET' });
      const context = { ip: '1.2.3.4' };

      const res = await handler(req, context);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        hasUser: false,
        appOrigin,
      });
      expect(mockFn).toHaveBeenCalledTimes(1);
      expect(mockFn.mock.calls[0][0].request).toBe(req);
      expect(mockFn.mock.calls[0][0].context).toBe(context);
    });
  });

  describe('Error handling in fn', () => {
    it('catches thrown HttpError and formats with errorResponse', async () => {
      const handler = createHandler({ methods: ['POST'] }, async () => {
        throw new HttpError(400, 'VALIDATION_ERROR', 'Amount required', [
          { field: 'addition', message: 'Enter a deduction or an addition' },
        ]);
      });

      const request = new Request('http://localhost:8888/api/ledger', {
        method: 'POST',
        headers: {
          cookie: makeSessionCookie(),
          'X-Requested-With': 'ledger-app',
        },
      });

      const res = await handler(request, { ip: '1.2.3.4' });
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Amount required',
          fields: [{ field: 'addition', message: 'Enter a deduction or an addition' }],
        },
      });
    });

    it('catches thrown generic Error and returns 500 INTERNAL without leaking details', async () => {
      const handler = createHandler({ methods: ['GET'] }, async () => {
        throw new Error('Database connection string with secret');
      });

      const request = new Request('http://localhost:8888/api/ledger', {
        method: 'GET',
        headers: { cookie: makeSessionCookie() },
      });

      const res = await handler(request, { ip: '1.2.3.4' });
      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: {
          code: 'INTERNAL',
          message: 'Something went wrong',
        },
      });
      expect(JSON.stringify(body)).not.toContain('secret');
      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Unhandled error',
        'Error',
        'Database connection string with secret'
      );
    });
  });
});
