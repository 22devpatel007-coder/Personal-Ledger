import { createHandler } from './utils/handler.js';
import { jsonResponse } from './utils/http.js';
import { listLedgers } from './utils/googleDrive.js';

export const config = { path: '/api/ledgers' };

/**
 * Lists the user's Drive ledger spreadsheets and returns the active ledger ID.
 */
export default createHandler({ methods: ['GET'] }, async ({ accessToken, session }) => {
  const ledgers = await listLedgers(accessToken);
  const activeId =
    session?.sid && ledgers.some((l) => l.id === session.sid)
      ? session.sid
      : ledgers[0]?.id || null;

  return jsonResponse(200, {
    success: true,
    activeId,
    ledgers,
  });
});
