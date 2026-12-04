import crypto from 'node:crypto';
import { createHandler } from './utils/handler.js';
import { HttpError, jsonResponse } from './utils/http.js';
import { readLedgerRows, appendRow } from './utils/googleSheets.js';
import { resolveLedger } from './utils/googleDrive.js';
import {
  getCurrentBalance,
  checkIntegrity,
  findByIdempotencyKey,
  buildRowValues,
  toTransactionDTO,
  getRowCount,
} from './utils/ledgerCore.js';
import { ledgerLimitState } from '../../shared/limits.js';
import { calculateBalance } from '../../shared/money.js';
import { validateTransactionInput } from '../../shared/validation.js';

export const config = { path: '/api/add-transaction' };

export default createHandler({ methods: ['POST'] }, async ({ request, accessToken, session, config, setSessionSid }) => {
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
  const todayISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const validation = validateTransactionInput(body, { todayISO });
  if (!validation.ok) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', validation.errors);
  }
  const txInput = validation.value;

  // 4. Resolve ledger sheet and read current rows
  let spreadsheetId = session?.sid;
  let rows;
  try {
    if (!spreadsheetId) {
      const resolved = await resolveLedger(config, session, accessToken, { create: false });
      spreadsheetId = resolved.spreadsheetId;
      setSessionSid(spreadsheetId);
    }
    try {
      rows = await readLedgerRows(config, spreadsheetId, accessToken);
    } catch (err) {
      if (err instanceof HttpError && err.code === 'FILE_UNAVAILABLE' && session?.sid) {
        const resolved = await resolveLedger(config, session, accessToken, { create: false });
        spreadsheetId = resolved.spreadsheetId;
        setSessionSid(spreadsheetId);
        rows = await readLedgerRows(config, spreadsheetId, accessToken);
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
    throw new HttpError(409, 'LEDGER_INCONSISTENT', 'Ledger integrity check failed. Further writes are refused.');
  }

  // 6. Idempotency lookup
  const existing = findByIdempotencyKey(rows, txInput.idempotencyKey);
  if (existing) {
    const samePayload =
      existing.date === txInput.date &&
      existing.deductionPaise === txInput.deductionPaise &&
      existing.additionPaise === txInput.additionPaise &&
      existing.description === txInput.description;
    if (samePayload) {
      return jsonResponse(200, {
        success: true,
        duplicate: true,
        transaction: toTransactionDTO(existing),
        currentBalancePaise: getCurrentBalance(rows),
      });
    }
    throw new HttpError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key already used with different payload');
  }

  if (ledgerLimitState(getRowCount(rows)).full) {
    throw new HttpError(409, 'LEDGER_FULL', 'Ledger is full. New entries are blocked.');
  }

  // 7. Compute new balance
  const lastNew = getCurrentBalance(rows);
  const newBalancePaise = calculateBalance(lastNew, txInput.deductionPaise, txInput.additionPaise);

  // 8. Build row values
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const newRow = {
    id,
    date: txInput.date,
    previousBalancePaise: lastNew,
    deductionPaise: txInput.deductionPaise,
    additionPaise: txInput.additionPaise,
    newBalancePaise,
    description: txInput.description,
    createdAt,
    idempotencyKey: txInput.idempotencyKey,
    isOpening: false,
  };
  const rowValues = buildRowValues(newRow);

  // 9. Append row
  await appendRow(config, spreadsheetId, rowValues, accessToken);

  // 10. Return 201 response
  return jsonResponse(201, {
    success: true,
    duplicate: false,
    transaction: toTransactionDTO(newRow),
    currentBalancePaise: newBalancePaise,
  });
});
