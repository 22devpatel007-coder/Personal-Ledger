import { HttpError } from './http.js';
import { initializeLedgerSheet } from './googleSheets.js';
import { MAX_LEDGERS } from '../../../shared/limits.js';

const DRIVE_FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const REQUEST_TIMEOUT_MS = 6000;
const RETRY_DELAY_MS = 1000;
const LEDGER_QUERY =
  "appProperties has { key='ledger' and value='v1' } and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Performs an authenticated Google Drive API fetch with a 6s timeout,
 * optional single retry on 429/5xx for idempotent GETs, and normalized error mapping.
 */
async function driveFetch(url, options = {}, accessToken, { allowRetry = false } = {}) {
  const maxAttempts = allowRetry ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const headers = {
      ...(options.headers || {}),
      Authorization: `Bearer ${accessToken}`,
    };

    if (options.body) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const res = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });

      if (res.ok) {
        return await res.json();
      }

      if (allowRetry && attempt < maxAttempts && (res.status === 429 || res.status >= 500)) {
        clearTimeout(timer);
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      if (res.status === 403) {
        let reason;
        try {
          const errData = await res.json();
          reason = errData?.error?.errors?.[0]?.reason;
        } catch {
          // Ignore non-JSON 403 bodies
        }
        if (reason === 'accessNotConfigured') {
          console.error('Google Drive API error:', reason);
          throw new HttpError(500, 'CONFIG_ERROR', 'Server configuration error');
        }
      }

      console.error('Google Drive API error status:', res.status);
      throw new HttpError(502, 'SHEETS_ERROR', 'Google is busy, try again');
    } catch (err) {
      if (err instanceof HttpError) {
        throw err;
      }
      console.error('Google Drive API request failed or timed out');
      throw new HttpError(502, 'SHEETS_ERROR', 'Google is busy, try again');
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Lists up to MAX_LEDGERS ledger spreadsheets in Google Drive ordered oldest-first.
 */
export async function listLedgers(accessToken) {
  const params = new URLSearchParams({
    q: LEDGER_QUERY,
    orderBy: 'createdTime',
    pageSize: String(MAX_LEDGERS + 1),
    fields: 'files(id,name,createdTime)',
  });
  const url = `${DRIVE_FILES_URL}?${params.toString()}`;
  const data = await driveFetch(url, { method: 'GET' }, accessToken, { allowRetry: true });
  const files = Array.isArray(data?.files) ? data.files : [];
  return files.slice(0, MAX_LEDGERS).map((f) => ({
    id: f.id,
    name: f.name || 'Personal Ledger',
    createdTime: f.createdTime || '',
  }));
}

/**
 * Searches Google Drive for the user's ledger spreadsheet (oldest matching file wins).
 * Returns the spreadsheetId or null if none exists.
 */
export async function findLedgerSheet(accessToken) {
  const params = new URLSearchParams({
    q: LEDGER_QUERY,
    orderBy: 'createdTime',
    pageSize: '10',
    fields: 'files(id,createdTime)',
  });
  const url = `${DRIVE_FILES_URL}?${params.toString()}`;
  const data = await driveFetch(url, { method: 'GET' }, accessToken, { allowRetry: true });
  return data?.files?.[0]?.id || null;
}

/**
 * Creates a new ledger spreadsheet in Google Drive tagged with appProperties.ledger='v1'.
 * Never retried on failure.
 */
export async function createLedgerFile(accessToken, name = 'Personal Ledger') {
  const url = `${DRIVE_FILES_URL}?fields=id`;
  const data = await driveFetch(
    url,
    {
      method: 'POST',
      body: JSON.stringify({
        name,
        mimeType: 'application/vnd.google-apps.spreadsheet',
        appProperties: { ledger: 'v1' },
      }),
    },
    accessToken,
    { allowRetry: false }
  );

  if (!data?.id) {
    throw new HttpError(502, 'SHEETS_ERROR', 'Google is busy, try again');
  }
  return data.id;
}

/**
 * Resolves the user's ledger spreadsheet via Drive search, optionally creating and
 * initializing it when `create` is true.
 */
export async function resolveLedger(
  config,
  session,
  accessToken,
  { create = false, openingPaise = 0, name = 'Personal Ledger' } = {}
) {
  const ledgers = await listLedgers(accessToken);

  if (!create) {
    const match = session?.sid ? ledgers.find((l) => l.id === session.sid) : null;
    if (match) {
      return {
        spreadsheetId: match.id,
        name: match.name,
        sidChanged: false,
        ledgers,
      };
    }
    if (ledgers.length > 0) {
      return {
        spreadsheetId: ledgers[0].id,
        name: ledgers[0].name,
        sidChanged: true,
        ledgers,
      };
    }
    throw new HttpError(404, 'LEDGER_NOT_FOUND', 'Ledger not found');
  }

  const targetName =
    typeof name === 'string' && name.trim() ? name.trim() : 'Personal Ledger';
  const existing = ledgers.find((l) => l.name === targetName);
  if (existing) {
    await initializeLedgerSheet(config, existing.id, openingPaise, accessToken);
    return {
      spreadsheetId: existing.id,
      name: existing.name,
      sidChanged: existing.id !== session?.sid,
      ledgers,
    };
  }

  if (ledgers.length >= MAX_LEDGERS) {
    throw new HttpError(409, 'LEDGER_LIMIT', 'Maximum number of ledgers reached');
  }

  const newId = await createLedgerFile(accessToken, targetName);
  await initializeLedgerSheet(config, newId, openingPaise, accessToken);
  return {
    spreadsheetId: newId,
    name: targetName,
    sidChanged: true,
  };
}
