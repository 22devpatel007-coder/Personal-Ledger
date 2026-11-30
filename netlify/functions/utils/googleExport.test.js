import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { exportSpreadsheetPdf } from './googleExport.js';
import { HttpError } from './http.js';

describe('googleExport', () => {
  const mockConfig = {
    clientId: 'client-id-123',
    clientSecret: 'client-secret-456',
    sessionSecret: '0123456789abcdef0123456789abcdef',
    appOrigin: 'http://localhost:8888',
    sheetName: 'Transactions',
    allowedEmails: [],
  };
  const spreadsheetId = 'sheet123456789012345';
  const accessToken = 'mock-token-123';
  let consoleErrorSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('fetch', vi.fn());
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    consoleErrorSpy.mockRestore();
  });

  it('requests primary docs export URL without gid, with format=pdf and Bearer token', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
    global.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      arrayBuffer: async () => pdfBytes,
    });

    const result = await exportSpreadsheetPdf(mockConfig, spreadsheetId, accessToken);

    expect(result).toBe(pdfBytes);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = global.fetch.mock.calls[0];
    expect(calledUrl).toContain(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export`);
    expect(calledUrl).toContain('format=pdf');
    expect(calledUrl).not.toContain('gid');
    expect(calledInit.headers.Authorization).toBe(`Bearer ${accessToken}`);
  });

  it('falls back to Drive files.export when primary docs export returns non-2xx', async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer;
    global.fetch
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        arrayBuffer: async () => pdfBytes,
      });

    const result = await exportSpreadsheetPdf(mockConfig, spreadsheetId, accessToken);

    expect(result).toBe(pdfBytes);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const [primaryUrl] = global.fetch.mock.calls[0];
    const [fallbackUrl, fallbackInit] = global.fetch.mock.calls[1];
    expect(primaryUrl).toContain(`https://docs.google.com/spreadsheets/d/${spreadsheetId}/export`);
    expect(fallbackUrl).toBe(
      `https://www.googleapis.com/drive/v3/files/${spreadsheetId}/export?mimeType=application/pdf`
    );
    expect(fallbackInit.headers.Authorization).toBe(`Bearer ${accessToken}`);
  });

  it('throws 502 SHEETS_ERROR when both primary and fallback return non-2xx', async () => {
    global.fetch
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
      })
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
      });

    await expect(exportSpreadsheetPdf(mockConfig, spreadsheetId, accessToken)).rejects.toMatchObject({
      status: 502,
      code: 'SHEETS_ERROR',
    });
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('throws 502 SHEETS_ERROR on network failure for both endpoints', async () => {
    global.fetch
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce(new Error('Network down'));

    await expect(exportSpreadsheetPdf(mockConfig, spreadsheetId, accessToken)).rejects.toThrow(
      HttpError
    );
    expect(global.fetch).toHaveBeenCalledTimes(2);
  });

  it('throws 413 EXPORT_TOO_LARGE when PDF exceeds 5.5 MB', async () => {
    const oversize = new ArrayBuffer(Math.floor(5.5 * 1024 * 1024) + 1);
    global.fetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      arrayBuffer: async () => oversize,
    });

    await expect(exportSpreadsheetPdf(mockConfig, spreadsheetId, accessToken)).rejects.toMatchObject({
      status: 413,
      code: 'EXPORT_TOO_LARGE',
    });
  });
});
