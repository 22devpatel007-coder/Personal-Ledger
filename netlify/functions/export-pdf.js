import { createHandler } from './utils/handler.js';
import { resolveLedger } from './utils/googleDrive.js';
import { exportSpreadsheetPdf } from './utils/googleExport.js';

export const config = { path: '/api/export-pdf' };

export default createHandler(
  { methods: ['GET'] },
  async ({ session, accessToken, config: appConfig, setSessionSid }) => {
    let spreadsheetId = session?.sid;
    if (!spreadsheetId) {
      const resolved = await resolveLedger(appConfig, session, accessToken, { create: false });
      spreadsheetId = resolved.spreadsheetId;
      if (resolved.sidChanged) {
        setSessionSid(spreadsheetId);
      }
    }

    const pdfBuffer = await exportSpreadsheetPdf(appConfig, spreadsheetId, accessToken);
    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());

    return new Response(pdfBuffer, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="Personal-Ledger-${todayIST}.pdf"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
);
