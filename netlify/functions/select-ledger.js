import { createHandler } from './utils/handler.js';
import { HttpError, jsonResponse } from './utils/http.js';
import { listLedgers } from './utils/googleDrive.js';

export const config = { path: '/api/select-ledger' };

const MAX_BODY_BYTES = 2048;
const LEDGER_ID_RE = /^[A-Za-z0-9_-]{10,100}$/;

/**
 * Switches the active ledger spreadsheet in the user's session cookie.
 */
export default createHandler({ methods: ['POST'] }, async ({ request, accessToken, setSessionSid }) => {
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

  const { id } = body;
  if (typeof id !== 'string' || !LEDGER_ID_RE.test(id)) {
    throw new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', [
      { field: 'id', message: 'Invalid ledger id' },
    ]);
  }

  const ledgers = await listLedgers(accessToken);
  if (!ledgers.some((l) => l.id === id)) {
    throw new HttpError(404, 'LEDGER_NOT_FOUND', 'Ledger not found');
  }

  setSessionSid(id);

  return jsonResponse(200, {
    success: true,
    activeId: id,
    ledgers,
  });
});
