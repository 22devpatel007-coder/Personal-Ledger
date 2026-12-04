import { ledgerLimitState } from '../../shared/limits.js';
import { filterRows, parseHistoryFilter } from '../../shared/ledgerFilter.js';
import { createHandler } from './utils/handler.js';
import { HttpError, jsonResponse } from './utils/http.js';
import { resolveLedger } from './utils/googleDrive.js';
import { readLedgerRows } from './utils/googleSheets.js';
import {
  checkIntegrity,
  computeSummary,
  getCurrentBalance,
  getLastRow,
  getRowCount,
  paginate,
} from './utils/ledgerCore.js';

export const config = { path: '/api/ledger' };

function buildSheetUrl(spreadsheetId) {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
}

/**
 * Reads the user's ledger rows using the cached session spreadsheet ID,
 * falling back to Drive discovery if the ID is missing or unavailable.
 */
async function resolveAndReadLedger(config, session, accessToken, setSessionSid) {
  let spreadsheetId = session?.sid;

  if (spreadsheetId) {
    try {
      const rows = await readLedgerRows(config, spreadsheetId, accessToken);
      return { spreadsheetId, rows };
    } catch (err) {
      if (err instanceof HttpError && err.code === 'LEDGER_INVALID') {
        return { invalidError: err, spreadsheetId };
      }
      if (!(err instanceof HttpError && err.code === 'FILE_UNAVAILABLE')) {
        throw err;
      }
    }
  }

  const resolved = await resolveLedger(config, session, accessToken, { create: false });
  spreadsheetId = resolved.spreadsheetId;
  if (resolved.sidChanged) {
    setSessionSid(spreadsheetId);
  }

  try {
    const rows = await readLedgerRows(config, spreadsheetId, accessToken);
    return { spreadsheetId, rows };
  } catch (err) {
    if (err instanceof HttpError && err.code === 'LEDGER_INVALID') {
      return { invalidError: err, spreadsheetId };
    }
    throw err;
  }
}

export default createHandler(
  { methods: ['GET'] },
  async ({ request, user, accessToken, session, config, setSessionSid }) => {
    const { searchParams } = new URL(request.url);
    const filterResult = parseHistoryFilter(searchParams);
    if (!filterResult.ok) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', filterResult.errors);
    }

    const { spreadsheetId, rows, invalidError } = await resolveAndReadLedger(
      config,
      session,
      accessToken,
      setSessionSid
    );

    if (invalidError) {
      return jsonResponse(409, {
        success: false,
        error: {
          code: 'LEDGER_INVALID',
          message: invalidError.message,
          sheetUrl: buildSheetUrl(spreadsheetId),
        },
      });
    }

    const rawLimit = searchParams.get('limit');
    const parsedLimit = rawLimit !== null && rawLimit.trim() !== '' ? Number(rawLimit) : NaN;
    const limit = Number.isFinite(parsedLimit)
      ? Math.min(200, Math.max(1, Math.trunc(parsedLimit)))
      : 50;

    const rawBeforeRow = searchParams.get('beforeRow');
    let beforeRow = null;
    if (rawBeforeRow !== null && rawBeforeRow.trim() !== '') {
      const parsedBeforeRow = Number(rawBeforeRow);
      if (Number.isInteger(parsedBeforeRow) && parsedBeforeRow > 0) {
        beforeRow = parsedBeforeRow;
      }
    }

    const filterValue = filterResult.value;
    const hasFilter = Boolean(filterValue.date || filterValue.q);
    const filteredRows = hasFilter ? filterRows(rows, filterValue) : rows;
    const { transactions, pageInfo } = paginate(filteredRows, { limit, beforeRow });

    if (beforeRow !== null) {
      return jsonResponse(200, {
        success: true,
        transactions,
        pageInfo,
      });
    }

    const summary = computeSummary(rows);
    const currentBalancePaise = getCurrentBalance(rows);
    const integrity = checkIntegrity(rows);
    const lastRow = getLastRow(rows);
    const limits = ledgerLimitState(getRowCount(rows));
    const sheetUrl = buildSheetUrl(spreadsheetId);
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
      limits,
      filter: hasFilter ? filterValue : null,
      matchCount: filteredRows.length,
      sheetUrl,
      fetchedAt,
    });
  }
);
