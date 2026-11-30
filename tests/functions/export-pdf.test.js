import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import exportPdfHandler from '../../netlify/functions/export-pdf.js';
import { exportSpreadsheetPdf } from '../../netlify/functions/utils/googleExport.js';
import { resolveLedger } from '../../netlify/functions/utils/googleDrive.js';
import { resetConfigForTests } from '../../netlify/functions/utils/config.js';
import { encryptSession } from '../../netlify/functions/utils/session.js';
import { HttpError } from '../../netlify/functions/utils/http.js';

vi.mock('../../netlify/functions/utils/googleExport.js', () => ({
  exportSpreadsheetPdf: vi.fn(),
}));

vi.mock('../../netlify/functions/utils/googleDrive.js', () => ({
  resolveLedger: vi.fn(),
}));

describe('GET /api/export-pdf endpoint', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const SESSION_SECRET = '0123456789abcdef0123456789abcdef';
  const validEnv = {
    GOOGLE_CLIENT_ID: 'client-id-123',
    GOOGLE_CLIENT_SECRET: 'client-secret-456',
    SESSION_SECRET,
    APP_ORIGIN: 'http://localhost:8888',
    GOOGLE_SHEET_NAME: 'Transactions',
  };

  function buildSessionCookie(overrides = {}) {
    const payload = {
      v: 1,
      sub: 'u1',
      email: 'a@example.com',
      name: 'Alice',
      rt: 'rt-1',
      at: 'at-1',
      atExp: Date.now() + 3600_000,
      sid: 'sheet123456789012345',
      exp: Date.now() + 86400_000,
      ...overrides,
    };
    const encrypted = encryptSession(payload, SESSION_SECRET);
    return `ledger_session=${encrypted}`;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    resetConfigForTests();
    process.env = { ...originalEnv, ...validEnv };
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    resetConfigForTests();
    process.env = originalEnv;
    consoleErrorSpy.mockRestore();
  });

  it('returns 401 without session cookie', async () => {
    const request = new Request('http://localhost:8888/api/export-pdf', {
      method: 'GET',
    });
    const response = await exportPdfHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(401);
    const body = await response.json();
    expect(body).toEqual({
      success: false,
      error: {
        code: 'UNAUTHORIZED',
        message: expect.any(String),
      },
    });
  });

  it('returns 200 with application/pdf and Content-Disposition', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
    exportSpreadsheetPdf.mockResolvedValueOnce(pdfBytes);

    const request = new Request('http://localhost:8888/api/export-pdf', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await exportPdfHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('application/pdf');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="Personal-Ledger-\d{4}-\d{2}-\d{2}\.pdf"$/
    );
    const body = await response.arrayBuffer();
    expect(body.byteLength).toBe(4);
    expect(resolveLedger).not.toHaveBeenCalled();
    expect(exportSpreadsheetPdf).toHaveBeenCalledWith(
      expect.anything(),
      'sheet123456789012345',
      'at-1'
    );
  });

  it('resolves sid via resolveLedger when session.sid is missing', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
    resolveLedger.mockResolvedValueOnce({
      spreadsheetId: 'resolved-sheet-999',
      sidChanged: true,
    });
    exportSpreadsheetPdf.mockResolvedValueOnce(pdfBytes);

    const request = new Request('http://localhost:8888/api/export-pdf', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie({ sid: undefined }) },
    });
    const response = await exportPdfHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(200);
    expect(resolveLedger).toHaveBeenCalledTimes(1);
    expect(resolveLedger).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ sub: 'u1', email: 'a@example.com' }),
      'at-1',
      { create: false }
    );
    expect(exportSpreadsheetPdf).toHaveBeenCalledWith(
      expect.anything(),
      'resolved-sheet-999',
      'at-1'
    );
    expect(response.headers.get('Set-Cookie')).toContain('ledger_session=');
  });

  it('passes through EXPORT_TOO_LARGE error', async () => {
    exportSpreadsheetPdf.mockRejectedValueOnce(
      new HttpError(413, 'EXPORT_TOO_LARGE', 'PDF too large; open the sheet and use File → Download')
    );

    const request = new Request('http://localhost:8888/api/export-pdf', {
      method: 'GET',
      headers: { Cookie: buildSessionCookie() },
    });
    const response = await exportPdfHandler(request, { ip: '127.0.0.1' });

    expect(response.status).toBe(413);
    const body = await response.json();
    expect(body.error.code).toBe('EXPORT_TOO_LARGE');
  });
});
