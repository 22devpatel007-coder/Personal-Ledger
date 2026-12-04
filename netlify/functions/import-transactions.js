import crypto from 'node:crypto';
import { createHandler } from './utils/handler.js';
import { HttpError, jsonResponse } from './utils/http.js';
import { readFrom, appendRows } from './utils/googleSheets.js';
import { resolveLedger } from './utils/googleDrive.js';
import { buildRowValues } from './utils/ledgerCore.js';
import { ledgerLimitState } from '../../shared/limits.js';
import { calculateBalance } from '../../shared/money.js';
import { validateImportChunk } from '../../shared/importRows.js';

export const config = { path: '/api/import-transactions' };

const MAX_IMPORT_BODY_BYTES = 262144;

export default createHandler({ methods: ['POST'] }, async ({ request, accessToken, session, config, setSessionSid }) => {
  // 1. Body size check
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_IMPORT_BODY_BYTES) {
    throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Payload too large');
  }

  // 2. JSON parse
  let parsed;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new HttpError(400, 'INVALID_JSON', 'Request body must be a JSON object');
  }

  // 3. Validate import chunk
  const todayISO = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const validation = validateImportChunk(parsed, { todayISO });
  if (!validation.ok) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', validation.errors);
  }
  const { batchId, startIndex, afterRow, rows } = validation.value;

  // 4. Resolve spreadsheetId and read tiny range starting at afterRow
  let spreadsheetId = session?.sid;
  if (!spreadsheetId) {
    const resolved = await resolveLedger(config, session, accessToken, { create: false });
    spreadsheetId = resolved.spreadsheetId;
    setSessionSid(spreadsheetId);
  }

  let existingRows;
  try {
    existingRows = await readFrom(config, spreadsheetId, afterRow, accessToken);
  } catch (err) {
    if (err instanceof HttpError && err.code === 'FILE_UNAVAILABLE' && session?.sid) {
      const resolved = await resolveLedger(config, session, accessToken, { create: false });
      spreadsheetId = resolved.spreadsheetId;
      setSessionSid(spreadsheetId);
      existingRows = await readFrom(config, spreadsheetId, afterRow, accessToken);
    } else {
      throw err;
    }
  }

  // 5. Verify anchor row
  if (!existingRows[0] || existingRows[0].rowNumber !== afterRow) {
    throw new HttpError(409, 'LEDGER_CHANGED', 'Sheet changed during import. Please reload and try again.');
  }

  const firstKey = 'imp-' + batchId + '-' + String(startIndex).padStart(6, '0');

  // Case 1: Normal append
  if (existingRows.length === 1) {
    if (ledgerLimitState(Math.max(0, afterRow - 2)).full) {
      throw new HttpError(409, 'LEDGER_FULL', 'Ledger is full. New entries are blocked.');
    }
    let prevBalance = existingRows[0].newBalancePaise;
    const createdAt = new Date().toISOString();
    const rowsValues = [];

    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const newBalancePaise = calculateBalance(prevBalance, row.deductionPaise, row.additionPaise);
      const idempotencyKey = 'imp-' + batchId + '-' + String(startIndex + i).padStart(6, '0');
      rowsValues.push(
        buildRowValues({
          id: crypto.randomUUID(),
          date: row.date,
          previousBalancePaise: prevBalance,
          deductionPaise: row.deductionPaise,
          additionPaise: row.additionPaise,
          newBalancePaise,
          description: row.description,
          createdAt,
          idempotencyKey,
        })
      );
      prevBalance = newBalancePaise;
    }

    const { updatedRange } = await appendRows(config, spreadsheetId, rowsValues, accessToken);
    const match = /(?:!|:)[A-Z]+(\d+)$/.exec(updatedRange || '');
    const lastRow = match ? Number(match[1]) : afterRow + rows.length;

    return jsonResponse(200, {
      success: true,
      applied: rows.length,
      lastRow,
      currentBalancePaise: prevBalance,
      duplicate: false,
    });
  }

  // Case 2: Replay of already-applied chunk
  if (existingRows.length > 1 && existingRows.slice(1).some(r => r.idempotencyKey === firstKey)) {
    const lastExisting = existingRows[existingRows.length - 1];
    return jsonResponse(200, {
      success: true,
      applied: 0,
      lastRow: lastExisting.rowNumber,
      currentBalancePaise: lastExisting.newBalancePaise,
      duplicate: true,
    });
  }

  // Case 3: Sheet changed concurrently
  throw new HttpError(409, 'LEDGER_CHANGED', 'Sheet changed during import. Please reload and try again.');
});
