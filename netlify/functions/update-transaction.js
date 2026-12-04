import { createHandler } from './utils/handler.js';
import { HttpError, jsonResponse } from './utils/http.js';
import { readLedgerRows, getSheetId, writeTail } from './utils/googleSheets.js';
import { resolveLedger } from './utils/googleDrive.js';
import {
  OPENING_ID,
  checkIntegrity,
  getLastRow,
  buildTailValues,
} from './utils/ledgerCore.js';
import { validateTransactionInput } from '../../shared/validation.js';
import { applyEdit } from '../../shared/ledgerEdit.js';
import { REWRITE_LIMIT_ROWS } from '../../shared/limits.js';

export const config = { path: '/api/update-transaction' };

/**
 * Updates an existing transaction row and atomically rewrites the recomputed tail.
 */
export default createHandler(
  { methods: ['POST'] },
  async ({ request, accessToken, session, config: appConfig, setSessionSid }) => {
    // 1. Body size check
    const rawBody = await request.text();
    if (Buffer.byteLength(rawBody, 'utf8') > 2048) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Payload too large');
    }

    // 2. JSON parse
    let body;
    try {
      body = JSON.parse(rawBody);
    } catch {
      throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object');
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object');
    }

    // 3. Validate input
    const errors = [];
    const hasValidRowNumber = Number.isInteger(body.rowNumber) && body.rowNumber >= 3;
    if (!hasValidRowNumber) {
      errors.push({ field: 'rowNumber', message: 'Invalid rowNumber' });
    }
    if (
      !Number.isInteger(body.expectedLastRow) ||
      body.expectedLastRow < (hasValidRowNumber ? body.rowNumber : 3)
    ) {
      errors.push({ field: 'expectedLastRow', message: 'Invalid expectedLastRow' });
    }
    if (typeof body.id !== 'string' || body.id.trim().length === 0) {
      errors.push({ field: 'id', message: 'Invalid id' });
    }

    const todayISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date()
    );
    const validation = validateTransactionInput(
      { ...body, idempotencyKey: 'edit-000000000000' },
      { todayISO }
    );
    if (!validation.ok) {
      errors.push(...validation.errors);
    }
    if (errors.length > 0) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', errors);
    }

    const { rowNumber, expectedLastRow, id } = body;
    const txInput = validation.value;

    // 4. Resolve ledger sheet and read all rows
    let spreadsheetId = session?.sid;
    let rows;
    try {
      if (!spreadsheetId) {
        const resolved = await resolveLedger(appConfig, session, accessToken, { create: false });
        spreadsheetId = resolved.spreadsheetId;
        setSessionSid(spreadsheetId);
      }
      try {
        rows = await readLedgerRows(appConfig, spreadsheetId, accessToken);
      } catch (err) {
        if (err instanceof HttpError && err.code === 'FILE_UNAVAILABLE' && session?.sid) {
          const resolved = await resolveLedger(appConfig, session, accessToken, { create: false });
          spreadsheetId = resolved.spreadsheetId;
          setSessionSid(spreadsheetId);
          rows = await readLedgerRows(appConfig, spreadsheetId, accessToken);
        } else {
          throw err;
        }
      }
    } catch (err) {
      if (err instanceof HttpError && err.code === 'LEDGER_INVALID') {
        return jsonResponse(409, {
          success: false,
          error: {
            code: 'LEDGER_INVALID',
            message: err.message,
            sheetUrl: `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
          },
        });
      }
      throw err;
    }

    // 5. Integrity check
    const integrity = checkIntegrity(rows);
    if (!integrity.ok) {
      throw new HttpError(
        409,
        'LEDGER_INCONSISTENT',
        'Ledger integrity check failed. Further writes are refused.'
      );
    }

    // 6. Concurrency / target row check
    const lastRow = getLastRow(rows);
    const target = rows.find((r) => r.rowNumber === rowNumber);
    if (
      lastRow !== expectedLastRow ||
      !target ||
      target.isOpening ||
      target.id === OPENING_ID ||
      target.id !== id
    ) {
      throw new HttpError(409, 'LEDGER_CHANGED', 'Ledger changed, please reload.');
    }

    // 7. Tail length check
    const tailLength = rows.filter((r) => r.rowNumber >= rowNumber).length;
    if (tailLength > REWRITE_LIMIT_ROWS) {
      throw new HttpError(409, 'EDIT_TOO_LARGE', 'Too many later rows to edit here.');
    }

    // 8. Pure recompute
    const edited = applyEdit(rows, rowNumber, {
      date: txInput.date,
      deductionPaise: txInput.deductionPaise,
      additionPaise: txInput.additionPaise,
      description: txInput.description,
    });

    // 9. Build tail values
    const tailValues = buildTailValues(edited.rows, edited.firstChangedRow);

    // 10. Resolve sheetId and perform single atomic write
    const sheetId = await getSheetId(accessToken, spreadsheetId, appConfig.sheetName);
    await writeTail(accessToken, spreadsheetId, {
      sheetId,
      firstRow: edited.firstChangedRow,
      values: tailValues,
      deleteRow: null,
    });

    // 11. Return 200 response
    return jsonResponse(200, {
      success: true,
      currentBalancePaise: edited.currentBalancePaise,
      lastRow: edited.newLastRow,
      rewrittenRows: tailValues.length,
    });
  }
);
