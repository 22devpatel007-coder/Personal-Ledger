import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  encryptSession,
  decryptSession,
  encryptOAuthTx,
  decryptOAuthTx,
  isHttpsOrigin,
  getSessionCookieName,
  buildSessionCookie,
  buildClearSessionCookie,
  buildOAuthCookie,
  buildClearOAuthCookie,
  parseCookies,
} from './session.js';

const SECRET = 'test-session-secret-32-bytes-minimum-length!';
const OTHER_SECRET = 'different-session-secret-32-bytes-minimum!';

afterEach(() => {
  vi.useRealTimers();
});

describe('session encryption and decryption', () => {
  it('roundtrips a valid v1 session payload', () => {
    const payload = {
      v: 1,
      sub: 'user-123',
      email: 'user@example.com',
      rt: 'refresh-token-abc',
      at: 'access-token-xyz',
      atExp: Date.now() + 3600_000,
      exp: Date.now() + 86_400_000,
    };

    const token = encryptSession(payload, SECRET);
    expect(typeof token).toBe('string');
    expect(token.length).toBeGreaterThan(28);

    const decoded = decryptSession(token, SECRET);
    expect(decoded).toEqual(payload);
  });

  it('returns null when a byte in the token is tampered', () => {
    const payload = { v: 1, sub: 'user-123', exp: Date.now() + 60_000 };
    const token = encryptSession(payload, SECRET);

    const buf = Buffer.from(token, 'base64url');
    buf[buf.length - 1] ^= 0xff;
    const tampered = buf.toString('base64url');

    expect(decryptSession(tampered, SECRET)).toBeNull();
  });

  it('returns null when decrypted with the wrong secret', () => {
    const payload = { v: 1, sub: 'user-123', exp: Date.now() + 60_000 };
    const token = encryptSession(payload, SECRET);

    expect(decryptSession(token, OTHER_SECRET)).toBeNull();
  });

  it('returns null when session exp is expired', () => {
    const payload = { v: 1, sub: 'user-123', exp: Date.now() - 1 };
    const token = encryptSession(payload, SECRET);

    expect(decryptSession(token, SECRET)).toBeNull();
  });

  it('returns null when session exp equals Date.now()', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);

    const payload = { v: 1, sub: 'user-123', exp: 1_700_000_000_000 };
    const token = encryptSession(payload, SECRET);

    expect(decryptSession(token, SECRET)).toBeNull();
  });

  it('returns null when version v is not 1', () => {
    const payload = { v: 2, sub: 'user-123', exp: Date.now() + 60_000 };
    const token = encryptSession(payload, SECRET);

    expect(decryptSession(token, SECRET)).toBeNull();
  });

  it('never throws on malformed, short, or non-string inputs', () => {
    expect(decryptSession('', SECRET)).toBeNull();
    expect(decryptSession(null, SECRET)).toBeNull();
    expect(decryptSession(undefined, SECRET)).toBeNull();
    expect(decryptSession('short', SECRET)).toBeNull();
    expect(decryptSession(Buffer.alloc(27).toString('base64url'), SECRET)).toBeNull();
    expect(decryptSession('not!valid@base64url###', SECRET)).toBeNull();
    expect(decryptSession('validlookingtoken', '')).toBeNull();
  });

  it('drops at and atExp from a shallow copy when encoded cookie exceeds 3800 bytes', () => {
    const payload = {
      v: 1,
      sub: 'user-123',
      rt: 'r'.repeat(400),
      at: 'a'.repeat(3200),
      atExp: Date.now() + 3600_000,
      exp: Date.now() + 86_400_000,
    };

    const token = encryptSession(payload, SECRET);
    expect(token.length).toBeLessThanOrEqual(3800);

    // Original object must not be mutated
    expect(payload.at).toBeDefined();
    expect(payload.atExp).toBeDefined();

    const decoded = decryptSession(token, SECRET);
    expect(decoded).not.toBeNull();
    expect(decoded.at).toBeUndefined();
    expect(decoded.atExp).toBeUndefined();
    expect(decoded.rt).toBe(payload.rt);
    expect(decoded.sub).toBe('user-123');
  });
});

describe('OAuth transaction cookie helpers', () => {
  it('roundtrips a valid OAuth transaction payload', () => {
    vi.useFakeTimers();
    const now = 1_700_000_000_000;
    vi.setSystemTime(now);

    const tx = { state: 'state-xyz', verifier: 'verifier-123', ts: now };
    const token = encryptOAuthTx(tx, SECRET);

    expect(decryptOAuthTx(token, SECRET)).toEqual(tx);
  });

  it('returns null when OAuth transaction is older than 10 minutes', () => {
    vi.useFakeTimers();
    const start = 1_700_000_000_000;
    vi.setSystemTime(start);

    const tx = { state: 'state-xyz', verifier: 'verifier-123', ts: start };
    const token = encryptOAuthTx(tx, SECRET);

    vi.setSystemTime(start + 600_001);
    expect(decryptOAuthTx(token, SECRET)).toBeNull();
  });

  it('returns null on wrong secret or missing fields', () => {
    const tx = { state: 'state-xyz', verifier: 'verifier-123', ts: Date.now() };
    const token = encryptOAuthTx(tx, SECRET);
    expect(decryptOAuthTx(token, OTHER_SECRET)).toBeNull();

    const badTxToken = encryptOAuthTx({ state: 'only-state', ts: Date.now() }, SECRET);
    expect(decryptOAuthTx(badTxToken, SECRET)).toBeNull();
  });
});

describe('cookie builders', () => {
  const httpOrigin = 'http://localhost:8888';
  const httpsOrigin = 'https://example.netlify.app';

  it('detects https origins and session cookie names', () => {
    expect(isHttpsOrigin(httpOrigin)).toBe(false);
    expect(isHttpsOrigin(httpsOrigin)).toBe(true);
    expect(getSessionCookieName(httpOrigin)).toBe('ledger_session');
    expect(getSessionCookieName(httpsOrigin)).toBe('__Host-ledger_session');
  });

  it('builds session cookie without __Host- or Secure for http://localhost:8888', () => {
    expect(buildSessionCookie('abc123', httpOrigin)).toBe(
      'ledger_session=abc123; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000',
    );
    expect(buildClearSessionCookie(httpOrigin)).toBe(
      'ledger_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0',
    );
  });

  it('builds session cookie with __Host- and Secure for https://example.netlify.app', () => {
    expect(buildSessionCookie('abc123', httpsOrigin)).toBe(
      '__Host-ledger_session=abc123; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000',
    );
    expect(buildClearSessionCookie(httpsOrigin)).toBe(
      '__Host-ledger_session=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0',
    );
  });

  it('builds OAuth cookies with Path=/api/auth and conditional Secure', () => {
    expect(buildOAuthCookie('txval', httpOrigin)).toBe(
      'ledger_oauth=txval; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600',
    );
    expect(buildOAuthCookie('txval', httpsOrigin)).toBe(
      'ledger_oauth=txval; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600; Secure',
    );
    expect(buildClearOAuthCookie(httpOrigin)).toBe(
      'ledger_oauth=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0',
    );
    expect(buildClearOAuthCookie(httpsOrigin)).toBe(
      'ledger_oauth=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0; Secure',
    );
  });
});

describe('parseCookies', () => {
  it('parses multiple cookies and handles values with =', () => {
    const parsed = parseCookies('__Host-ledger_session=tok123; ledger_oauth=abc%3Ddef; extra=a=b');
    expect(parsed).toEqual({
      '__Host-ledger_session': 'tok123',
      ledger_oauth: 'abc=def',
      extra: 'a=b',
    });
  });

  it('returns an empty object for missing or empty Cookie headers', () => {
    expect(parseCookies(undefined)).toEqual({});
    expect(parseCookies(null)).toEqual({});
    expect(parseCookies('')).toEqual({});
    expect(parseCookies('   ')).toEqual({});
  });

  it('falls back to raw value on malformed URI encoding', () => {
    expect(parseCookies('bad=%E0%A4%A')).toEqual({ bad: '%E0%A4%A' });
  });
});
