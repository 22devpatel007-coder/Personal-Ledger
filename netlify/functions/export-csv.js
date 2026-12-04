import { createHandler } from './utils/handler.js';
import { HttpError } from './utils/http.js';
import { listLedgers, resolveLedger } from './utils/googleDrive.js';
import { readLedgerRows } from './utils/googleSheets.js';
import { buildCsv } from '../../shared/csvExport.js';

export const config = { path: '/api/export-csv' };

const MAX_CSV_BYTES = 5.5 * 1024 * 1024;

/**
 * Sanitizes a ledger name into a safe filename stem containing only [A-Za-z0-9_-].
 * @param {string | undefined | null} rawName
 * @returns {string}
 */
function sanitizeFilename(rawName) {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'Personal-Ledger';
}

/**
 * Resolves the active ledger and reads all rows, falling back to Drive discovery
 * if the cached session spreadsheet ID is missing or unavailable.
 */
async function resolveAndReadLedger(appConfig, session, accessToken, setSessionSid) {
  let spreadsheetId = session?.sid;

  if (spreadsheetId) {
    try {
      const rows = await readLedgerRows(appConfig, spreadsheetId, accessToken);
      return { spreadsheetId, rows, ledgers: null };
    } catch (err) {
      if (!(err instanceof HttpError && err.code === 'FILE_UNAVAILABLE')) {
        throw err;
      }
    }
  }

  const resolved = await resolveLedger(appConfig, session, accessToken, { create: false });
  spreadsheetId = resolved.spreadsheetId;
  if (resolved.sidChanged) {
    setSessionSid(spreadsheetId);
  }

  const rows = await readLedgerRows(appConfig, spreadsheetId, accessToken);
  return { spreadsheetId, rows, ledgers: resolved.ledgers || null };
}

export default createHandler(
  { methods: ['GET'] },
  async ({ session, accessToken, config: appConfig, setSessionSid }) => {
    const { spreadsheetId, rows, ledgers } = await resolveAndReadLedger(
      appConfig,
      session,
      accessToken,
      setSessionSid
    );

    const ledgerList = ledgers ?? (await listLedgers(accessToken));
    const matched = ledgerList.find((l) => l.id === spreadsheetId);
    const safeName = sanitizeFilename(matched?.name);

    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());

    const csv = buildCsv(rows);
    if (Buffer.byteLength(csv, 'utf8') > MAX_CSV_BYTES) {
      throw new HttpError(413, 'EXPORT_TOO_LARGE', 'CSV export exceeds size limit');
    }

    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${safeName}-${todayIST}.csv"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
);
