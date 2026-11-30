import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAuthRequest,
  exchangeCode,
  readIdToken,
  refreshAccessToken,
  revokeToken,
} from './googleOAuth.js';
import { HttpError } from './http.js';

const CONFIG = {
  clientId: 'test-client-id.apps.googleusercontent.com',
  clientSecret: 'test-client-secret',
  appOrigin: 'https://ledger.example.com',
};

function makeIdToken(payload) {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fake-signature`;
}

function makeResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  };
}

describe('googleOAuth', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe('createAuthRequest', () => {
    it('builds the Google OAuth URL with exact PKCE S256, offline, consent, and drive.file params', () => {
      const { url, state, verifier } = createAuthRequest(CONFIG);
      const parsed = new URL(url);

      expect(parsed.origin + parsed.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(parsed.searchParams.get('client_id')).toBe(CONFIG.clientId);
      expect(parsed.searchParams.get('redirect_uri')).toBe('https://ledger.example.com/api/auth/callback');
      expect(parsed.searchParams.get('response_type')).toBe('code');
      expect(parsed.searchParams.get('scope')).toBe(
        'openid email profile https://www.googleapis.com/auth/drive.file'
      );
      expect(parsed.searchParams.get('code_challenge_method')).toBe('S256');
      expect(parsed.searchParams.get('state')).toBe(state);
      expect(parsed.searchParams.get('access_type')).toBe('offline');
      expect(parsed.searchParams.get('prompt')).toBe('consent');

      const expectedChallenge = crypto.createHash('sha256').update(verifier).digest('base64url');
      expect(parsed.searchParams.get('code_challenge')).toBe(expectedChallenge);
      expect(state).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    });
  });

  describe('exchangeCode', () => {
    it('exchanges authorization code for tokens', async () => {
      const tokenPayload = {
        access_token: 'ya29.access',
        expires_in: 3599,
        refresh_token: '1//refresh',
        id_token: 'header.payload.sig',
        scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
      };
      fetch.mockResolvedValue(makeResponse(200, tokenPayload));

      const result = await exchangeCode(CONFIG, 'auth-code-123', 'verifier-xyz');

      expect(result).toEqual({
        accessToken: 'ya29.access',
        expiresIn: 3599,
        refreshToken: '1//refresh',
        idToken: 'header.payload.sig',
        scope: tokenPayload.scope,
      });

      expect(fetch).toHaveBeenCalledTimes(1);
      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe('https://oauth2.googleapis.com/token');
      expect(init.method).toBe('POST');
      expect(init.headers['Content-Type']).toBe('application/x-www-form-urlencoded');
      const sent = new URLSearchParams(init.body);
      expect(sent.get('code')).toBe('auth-code-123');
      expect(sent.get('client_id')).toBe(CONFIG.clientId);
      expect(sent.get('client_secret')).toBe(CONFIG.clientSecret);
      expect(sent.get('redirect_uri')).toBe('https://ledger.example.com/api/auth/callback');
      expect(sent.get('grant_type')).toBe('authorization_code');
      expect(sent.get('code_verifier')).toBe('verifier-xyz');
    });

    it('throws SCOPE_MISSING when drive.file scope is absent', async () => {
      fetch.mockResolvedValue(
        makeResponse(200, {
          access_token: 'ya29.access',
          expires_in: 3599,
          refresh_token: '1//refresh',
          id_token: 'header.payload.sig',
          scope: 'openid email profile',
        })
      );

      await expect(exchangeCode(CONFIG, 'code', 'verifier')).rejects.toMatchObject({
        code: 'SCOPE_MISSING',
      });
    });

    it('throws EXCHANGE_FAILED on non-2xx response', async () => {
      fetch.mockResolvedValue(makeResponse(400, { error: 'invalid_grant' }));

      await expect(exchangeCode(CONFIG, 'code', 'verifier')).rejects.toMatchObject({
        code: 'EXCHANGE_FAILED',
      });
    });

    it('throws EXCHANGE_FAILED when refresh_token is missing', async () => {
      fetch.mockResolvedValue(
        makeResponse(200, {
          access_token: 'ya29.access',
          expires_in: 3599,
          scope: 'openid email profile https://www.googleapis.com/auth/drive.file',
        })
      );

      await expect(exchangeCode(CONFIG, 'code', 'verifier')).rejects.toMatchObject({
        code: 'EXCHANGE_FAILED',
      });
    });

    it('throws EXCHANGE_FAILED on network error', async () => {
      fetch.mockRejectedValue(new Error('network down'));

      await expect(exchangeCode(CONFIG, 'code', 'verifier')).rejects.toMatchObject({
        code: 'EXCHANGE_FAILED',
      });
    });
  });

  describe('readIdToken', () => {
    const validClaims = () => ({
      iss: 'https://accounts.google.com',
      aud: CONFIG.clientId,
      exp: Math.floor(Date.now() / 1000) + 300,
      email_verified: true,
      sub: 'user-123',
      email: 'alice@example.com',
      name: 'Alice',
    });

    it('returns sub, email, and name for a valid ID token', () => {
      const token = makeIdToken(validClaims());
      expect(readIdToken(token, CONFIG)).toEqual({
        sub: 'user-123',
        email: 'alice@example.com',
        name: 'Alice',
      });
    });

    it('accepts accounts.google.com issuer and falls back name to email', () => {
      const claims = validClaims();
      claims.iss = 'accounts.google.com';
      delete claims.name;
      const token = makeIdToken(claims);

      expect(readIdToken(token, CONFIG)).toEqual({
        sub: 'user-123',
        email: 'alice@example.com',
        name: 'alice@example.com',
      });
    });

    it('rejects bad aud', () => {
      const claims = { ...validClaims(), aud: 'other-client-id' };
      expect(() => readIdToken(makeIdToken(claims), CONFIG)).toThrowError(
        expect.objectContaining({ code: 'EXCHANGE_FAILED' })
      );
    });

    it('rejects bad iss', () => {
      const claims = { ...validClaims(), iss: 'https://evil.example.com' };
      expect(() => readIdToken(makeIdToken(claims), CONFIG)).toThrowError(
        expect.objectContaining({ code: 'EXCHANGE_FAILED' })
      );
    });

    it('rejects expired exp', () => {
      const claims = { ...validClaims(), exp: Math.floor(Date.now() / 1000) - 10 };
      expect(() => readIdToken(makeIdToken(claims), CONFIG)).toThrowError(
        expect.objectContaining({ code: 'EXCHANGE_FAILED' })
      );
    });

    it('rejects email_verified: false', () => {
      const claims = { ...validClaims(), email_verified: false };
      expect(() => readIdToken(makeIdToken(claims), CONFIG)).toThrowError(
        expect.objectContaining({ code: 'EXCHANGE_FAILED' })
      );
    });

    it('rejects malformed JWT', () => {
      expect(() => readIdToken('not-a-jwt', CONFIG)).toThrowError(
        expect.objectContaining({ code: 'EXCHANGE_FAILED' })
      );
    });
  });

  describe('refreshAccessToken', () => {
    it('returns accessToken and expiresIn on success', async () => {
      fetch.mockResolvedValue(
        makeResponse(200, {
          access_token: 'ya29.new-access',
          expires_in: 3600,
        })
      );

      const res = await refreshAccessToken(CONFIG, '1//refresh');
      expect(res).toEqual({
        accessToken: 'ya29.new-access',
        expiresIn: 3600,
      });

      const [url, init] = fetch.mock.calls[0];
      expect(url).toBe('https://oauth2.googleapis.com/token');
      const sent = new URLSearchParams(init.body);
      expect(sent.get('client_id')).toBe(CONFIG.clientId);
      expect(sent.get('client_secret')).toBe(CONFIG.clientSecret);
      expect(sent.get('refresh_token')).toBe('1//refresh');
      expect(sent.get('grant_type')).toBe('refresh_token');
    });

    it('throws HttpError 401 SESSION_EXPIRED on invalid_grant', async () => {
      fetch.mockResolvedValue(makeResponse(400, { error: 'invalid_grant' }));

      await expect(refreshAccessToken(CONFIG, '1//revoked')).rejects.toSatisfy(
        (err) => err instanceof HttpError && err.status === 401 && err.code === 'SESSION_EXPIRED'
      );
    });

    it('throws HttpError 502 SHEETS_ERROR on 5xx response', async () => {
      fetch.mockResolvedValue(makeResponse(503, { error: 'temporarily_unavailable' }));

      await expect(refreshAccessToken(CONFIG, '1//refresh')).rejects.toSatisfy(
        (err) => err instanceof HttpError && err.status === 502 && err.code === 'SHEETS_ERROR'
      );
    });

    it('throws HttpError 502 SHEETS_ERROR on network error', async () => {
      fetch.mockRejectedValue(new Error('timeout'));

      await expect(refreshAccessToken(CONFIG, '1//refresh')).rejects.toSatisfy(
        (err) => err instanceof HttpError && err.status === 502 && err.code === 'SHEETS_ERROR'
      );
    });
  });

  describe('revokeToken', () => {
    it('posts to Google revoke endpoint and swallows network errors', async () => {
      fetch.mockRejectedValueOnce(new Error('network error'));
      await expect(revokeToken('1//token+abc')).resolves.toBeUndefined();

      expect(fetch).toHaveBeenCalledWith(
        'https://oauth2.googleapis.com/revoke?token=1%2F%2Ftoken%2Babc',
        expect.objectContaining({ method: 'POST' })
      );
    });
  });
});
