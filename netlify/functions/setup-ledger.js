import { MAX_AMOUNT_PAISE } from '../../shared/money.js';
import { createHandler } from './utils/handler.js';
import { HttpError, jsonResponse } from './utils/http.js';
import { resolveLedger } from './utils/googleDrive.js';
import { readLedgerRows } from './utils/googleSheets.js';
import {
  checkIntegrity,
  computeSummary,
  getCurrentBalance,
  getLastRow,
  paginate,
} from './utils/ledgerCore.js';

export const config = { path: '/api/setup-ledger' };

const MAX_BODY_BYTES = 2048;

export default createHandler(
  { methods: ['POST'] },
  async ({ request, user, accessToken, session, config, setSessionSid }) => {
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request payload too large');
    }

    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body');
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body');
    }

    const { openingPaise } = body;
    if (!Number.isSafeInteger(openingPaise) || openingPaise < 0 || openingPaise > MAX_AMOUNT_PAISE) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', [
        { field: 'openingPaise', message: 'Enter a valid amount' },
      ]);
    }

    const { spreadsheetId, sidChanged } = await resolveLedger(config, session, accessToken, {
      create: true,
      openingPaise,
    });

    if (sidChanged) {
      setSessionSid(spreadsheetId);
    }

    const sheetUrl = `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

    let rows;
    try {
      rows = await readLedgerRows(config, spreadsheetId, accessToken);
    } catch (err) {
      if (err instanceof HttpError && err.code === 'LEDGER_INVALID') {
        return jsonResponse(409, {
          success: false,
          error: {
            code: 'LEDGER_INVALID',
            message: err.message,
            sheetUrl,
          },
        });
      }
      throw err;
    }

    const { transactions, pageInfo } = paginate(rows, { limit: 50 });
    const summary = computeSummary(rows);
    const currentBalancePaise = getCurrentBalance(rows);
    const integrity = checkIntegrity(rows);
    const lastRow = getLastRow(rows);
    const fetchedAt = new Date().toISOString();

    return jsonResponse(200, {
      success: true,
      user: {
        name: user.name,
        email: user.email,
      },
      currentBalancePaise,
      summary,
      transactions,
      lastRow,
      pageInfo,
      integrity,
      sheetUrl,
      fetchedAt,
    });
  }
);
