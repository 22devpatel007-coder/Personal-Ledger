import crypto from 'node:crypto';
import { HttpError } from './http.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const OAUTH_SCOPE = `openid email profile ${DRIVE_FILE_SCOPE}`;
const REQUEST_TIMEOUT_MS = 4000;
const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

function codedError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

function redirectUriFor(config) {
  return `${config.appOrigin}/api/auth/callback`;
}

async function fetchWithTimeout(url, options) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    return await fetch(url, {
      ...options,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function postTokenParams(params) {
  return fetchWithTimeout(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
}

/**
 * Generates PKCE state/verifier and the Google OAuth 2.0 authorization URL.
 */
export function createAuthRequest(config) {
  const state = crypto.randomBytes(16).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', redirectUriFor(config));
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', OAUTH_SCOPE);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('state', state);
  url.searchParams.set('access_type', 'offline');
  url.searchParams.set('prompt', 'consent');

  return {
    url: url.toString(),
    state,
    verifier,
  };
}

/**
 * Exchanges an authorization code and PKCE verifier for Google OAuth tokens.
 */
export async function exchangeCode(config, code, verifier) {
  let res;
  try {
    res = await postTokenParams({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: redirectUriFor(config),
      grant_type: 'authorization_code',
      code_verifier: verifier,
    });
  } catch {
    console.error('Google token exchange request failed or timed out');
    throw codedError('EXCHANGE_FAILED', 'Token exchange failed');
  }

  if (!res.ok) {
    console.error('Google token exchange returned HTTP status:', res.status);
    throw codedError('EXCHANGE_FAILED', 'Token exchange failed');
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw codedError('EXCHANGE_FAILED', 'Invalid token response');
  }

  if (!data || !data.access_token || !data.refresh_token) {
    throw codedError('EXCHANGE_FAILED', 'Missing required tokens in response');
  }

  const scopes = typeof data.scope === 'string' ? data.scope.split(/\s+/) : [];
  if (!scopes.includes(DRIVE_FILE_SCOPE)) {
    throw codedError('SCOPE_MISSING', 'Required Drive scope was not granted');
  }

  return {
    accessToken: data.access_token,
    expiresIn: data.expires_in,
    refreshToken: data.refresh_token,
    idToken: data.id_token,
    scope: data.scope,
  };
}

/**
 * Refreshes a Google access token using a stored refresh token.
 */
export async function refreshAccessToken(config, rt) {
  let res;
  try {
    res = await postTokenParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: rt,
      grant_type: 'refresh_token',
    });
  } catch {
    console.error('Google token refresh request failed or timed out');
    throw new HttpError(502, 'SHEETS_ERROR', 'Could not reach Google');
  }

  if (!res.ok) {
    console.error('Google token refresh returned HTTP status:', res.status);
    let errBody = null;
    try {
      errBody = await res.json();
    } catch {
      // Ignore non-JSON error bodies
    }
    if ((res.status === 400 || res.status === 401) && errBody?.error === 'invalid_grant') {
      throw new HttpError(401, 'SESSION_EXPIRED', 'Session expired');
    }
    throw new HttpError(502, 'SHEETS_ERROR', 'Could not reach Google');
  }

  let data;
  try {
    data = await res.json();
  } catch {
    throw new HttpError(502, 'SHEETS_ERROR', 'Could not reach Google');
  }

  if (!data || !data.access_token) {
    throw new HttpError(502, 'SHEETS_ERROR', 'Could not reach Google');
  }

  return {
    accessToken: data.access_token,
    expiresIn: data.expires_in,
  };
}

/**
 * Decodes and validates the claims of a Google OAuth ID token.
 */
export function readIdToken(idToken, config) {
  if (typeof idToken !== 'string') {
    throw codedError('EXCHANGE_FAILED', 'Invalid ID token');
  }

  const parts = idToken.split('.');
  if (parts.length !== 3 || !parts[1]) {
    throw codedError('EXCHANGE_FAILED', 'Invalid ID token format');
  }

  let payload;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    payload = JSON.parse(json);
  } catch {
    throw codedError('EXCHANGE_FAILED', 'Invalid ID token payload');
  }

  if (
    !payload ||
    typeof payload !== 'object' ||
    !VALID_ISSUERS.has(payload.iss) ||
    payload.aud !== config.clientId ||
    typeof payload.exp !== 'number' ||
    !Number.isFinite(payload.exp) ||
    payload.exp * 1000 <= Date.now() ||
    payload.email_verified !== true ||
    typeof payload.sub !== 'string' ||
    payload.sub.length === 0 ||
    typeof payload.email !== 'string' ||
    payload.email.length === 0
  ) {
    throw codedError('EXCHANGE_FAILED', 'ID token claims verification failed');
  }

  return {
    sub: payload.sub,
    email: payload.email,
    name: payload.name || payload.email,
  };
}

/**
 * Best-effort revocation of a Google refresh token; never throws.
 */
export async function revokeToken(rt) {
  if (!rt) {
    return;
  }
  try {
    await fetchWithTimeout(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(rt)}`, {
      method: 'POST',
    });
  } catch {
    // Best-effort revocation intentionally swallows errors
  }
}
