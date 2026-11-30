import crypto from 'node:crypto';

const HKDF_SALT = 'ledger';
const HKDF_INFO = 'session-v1';
const KEY_LEN = 32;
const IV_LEN = 12;
const AUTH_TAG_LEN = 16;
const MIN_TOKEN_BYTES = IV_LEN + AUTH_TAG_LEN;
const MAX_SESSION_COOKIE_BYTES = 3800;
const SESSION_MAX_AGE_SECONDS = 2592000;
const OAUTH_MAX_AGE_SECONDS = 600;
const OAUTH_MAX_AGE_MS = 600_000;

/**
 * Derives a 32-byte AES-256-GCM key from the session secret via HKDF-SHA256.
 */
function deriveKey(secret) {
  if (typeof secret !== 'string' && !Buffer.isBuffer(secret)) {
    throw new TypeError('Session secret must be a string or Buffer');
  }
  if (secret.length === 0) {
    throw new TypeError('Session secret must not be empty');
  }
  return Buffer.from(crypto.hkdfSync('sha256', secret, HKDF_SALT, HKDF_INFO, KEY_LEN));
}

/**
 * Encrypts a JSON-serializable object into base64url(iv12 || authTag16 || ciphertext).
 */
function sealPayload(obj, secret) {
  const key = deriveKey(secret);
  const iv = crypto.randomBytes(IV_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(obj), 'utf8');
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, ciphertext]).toString('base64url');
}

/**
 * Decrypts a base64url(iv12 || authTag16 || ciphertext) payload. Never throws.
 */
function unsealPayload(str, secret) {
  try {
    if (typeof str !== 'string' || str.length === 0) {
      return null;
    }
    const buf = Buffer.from(str, 'base64url');
    if (buf.length < MIN_TOKEN_BYTES) {
      return null;
    }
    const key = deriveKey(secret);
    const iv = buf.subarray(0, IV_LEN);
    const authTag = buf.subarray(IV_LEN, MIN_TOKEN_BYTES);
    const ciphertext = buf.subarray(MIN_TOKEN_BYTES);

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Encrypts a session payload. Drops `at` and `atExp` from a shallow copy if
 * the resulting encoded cookie value would exceed 3800 bytes.
 */
export function encryptSession(obj, secret) {
  const encoded = sealPayload(obj, secret);
  if (encoded.length > MAX_SESSION_COOKIE_BYTES && obj && Object.prototype.hasOwnProperty.call(obj, 'at')) {
    const trimmed = { ...obj };
    delete trimmed.at;
    delete trimmed.atExp;
    return sealPayload(trimmed, secret);
  }
  return encoded;
}

/**
 * Decrypts and validates a session cookie value. Never throws; returns null on any failure.
 */
export function decryptSession(str, secret) {
  const obj = unsealPayload(str, secret);
  if (!obj) {
    return null;
  }
  if (obj.v !== 1) {
    return null;
  }
  if (typeof obj.exp === 'number' && obj.exp <= Date.now()) {
    return null;
  }
  return obj;
}

/**
 * Encrypts an OAuth transaction payload ({ state, verifier, ts }).
 */
export function encryptOAuthTx(obj, secret) {
  return sealPayload(obj, secret);
}

/**
 * Decrypts and validates an OAuth transaction payload. Returns null if invalid or older than 10 min.
 */
export function decryptOAuthTx(str, secret) {
  const obj = unsealPayload(str, secret);
  if (!obj) {
    return null;
  }
  if (
    typeof obj.state !== 'string' || obj.state.length === 0 ||
    typeof obj.verifier !== 'string' || obj.verifier.length === 0 ||
    typeof obj.ts !== 'number' || !Number.isFinite(obj.ts)
  ) {
    return null;
  }
  if (Date.now() - obj.ts > OAUTH_MAX_AGE_MS) {
    return null;
  }
  return obj;
}

/**
 * Returns true when appOrigin uses HTTPS.
 */
export function isHttpsOrigin(appOrigin) {
  return typeof appOrigin === 'string' && appOrigin.startsWith('https://');
}

/**
 * Returns the session cookie name for the given origin (`__Host-ledger_session` on HTTPS).
 */
export function getSessionCookieName(appOrigin) {
  return isHttpsOrigin(appOrigin) ? '__Host-ledger_session' : 'ledger_session';
}

function buildCookieHeader(name, value, appOrigin, path, maxAge) {
  const parts = [`${name}=${value}`, 'HttpOnly'];
  if (isHttpsOrigin(appOrigin)) {
    parts.push('Secure');
  }
  parts.push('SameSite=Lax', `Path=${path}`, `Max-Age=${maxAge}`);
  return parts.join('; ');
}

/**
 * Builds the Set-Cookie header value for the session cookie.
 */
export function buildSessionCookie(value, appOrigin) {
  return buildCookieHeader(getSessionCookieName(appOrigin), value, appOrigin, '/', SESSION_MAX_AGE_SECONDS);
}

/**
 * Builds the Set-Cookie header value that clears the session cookie.
 */
export function buildClearSessionCookie(appOrigin) {
  return buildCookieHeader(getSessionCookieName(appOrigin), '', appOrigin, '/', 0);
}

/**
 * Builds the Set-Cookie header value for the OAuth transaction cookie.
 */
export function buildOAuthCookie(value, appOrigin) {
  const base = `ledger_oauth=${value}; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=${OAUTH_MAX_AGE_SECONDS}`;
  return isHttpsOrigin(appOrigin) ? `${base}; Secure` : base;
}

/**
 * Builds the Set-Cookie header value that clears the OAuth transaction cookie.
 */
export function buildClearOAuthCookie(appOrigin) {
  const base = 'ledger_oauth=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0';
  return isHttpsOrigin(appOrigin) ? `${base}; Secure` : base;
}

/**
 * Parses an HTTP Cookie header string into a plain { [name]: value } object.
 */
export function parseCookies(header) {
  if (typeof header !== 'string' || header.trim() === '') {
    return {};
  }
  const cookies = Object.create(null);
  for (const part of header.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) {
      continue;
    }
    const name = part.slice(0, eqIdx).trim();
    if (!name) {
      continue;
    }
    const rawVal = part.slice(eqIdx + 1).trim();
    try {
      cookies[name] = decodeURIComponent(rawVal);
    } catch {
      cookies[name] = rawVal;
    }
  }
  return { ...cookies };
}
