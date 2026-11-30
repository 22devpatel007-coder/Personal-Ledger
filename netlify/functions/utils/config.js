import { HttpError } from './http.js';

let cachedConfig = null;

const SHEET_NAME_RE = /^[A-Za-z0-9 _-]{1,50}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function fail(varName) {
  console.error('Config invalid:', varName);
  throw new HttpError(500, 'CONFIG_ERROR', 'Server configuration error');
}

function requireNonEmptyTrimmed(varName) {
  const raw = process.env[varName];
  if (typeof raw !== 'string') {
    fail(varName);
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    fail(varName);
  }
  return trimmed;
}

function parseAppOrigin() {
  const appOrigin = process.env.APP_ORIGIN;
  if (typeof appOrigin !== 'string' || appOrigin.length === 0 || appOrigin.endsWith('/')) {
    fail('APP_ORIGIN');
  }
  let origin;
  try {
    origin = new URL(appOrigin).origin;
  } catch {
    fail('APP_ORIGIN');
  }
  if (origin !== appOrigin) {
    fail('APP_ORIGIN');
  }
  return appOrigin;
}

function parseSheetName() {
  let sheetName = process.env.GOOGLE_SHEET_NAME;
  if (sheetName === undefined || sheetName === null || sheetName === '') {
    sheetName = 'Transactions';
  }
  if (typeof sheetName !== 'string' || !SHEET_NAME_RE.test(sheetName)) {
    fail('GOOGLE_SHEET_NAME');
  }
  return sheetName;
}

function parseAllowedEmails() {
  const raw = process.env.ALLOWED_EMAILS;
  if (raw === undefined || raw === null || raw.trim() === '') {
    return Object.freeze([]);
  }
  const emails = raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry.length > 0);

  for (const email of emails) {
    if (!EMAIL_RE.test(email)) {
      fail('ALLOWED_EMAILS');
    }
  }
  return Object.freeze(emails);
}

/**
 * Validates and returns the memoized server configuration for Google OAuth v2.
 * Throws HttpError(500, 'CONFIG_ERROR', 'Server configuration error') if any env var is invalid.
 */
export function getConfig() {
  if (cachedConfig !== null) {
    return cachedConfig;
  }

  const clientId = requireNonEmptyTrimmed('GOOGLE_CLIENT_ID');
  const clientSecret = requireNonEmptyTrimmed('GOOGLE_CLIENT_SECRET');

  const sessionSecret = process.env.SESSION_SECRET;
  if (typeof sessionSecret !== 'string' || sessionSecret.length < 32) {
    fail('SESSION_SECRET');
  }

  const appOrigin = parseAppOrigin();
  const sheetName = parseSheetName();
  const allowedEmails = parseAllowedEmails();

  cachedConfig = Object.freeze({
    clientId,
    clientSecret,
    sessionSecret,
    appOrigin,
    sheetName,
    allowedEmails,
  });

  return cachedConfig;
}

/**
 * Clears the memoized configuration (for unit tests).
 */
export function resetConfigForTests() {
  cachedConfig = null;
}
