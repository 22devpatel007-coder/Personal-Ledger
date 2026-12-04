import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./googleSheets.js', () => ({
  initializeLedgerSheet: vi.fn(),
}));

import { listLedgers, findLedgerSheet, createLedgerFile, resolveLedger } from './googleDrive.js';
import { initializeLedgerSheet } from './googleSheets.js';
import { HttpError } from './http.js';
import { MAX_LEDGERS } from '../../../shared/limits.js';

describe('googleDrive', () => {
  const config = { sheetName: 'Transactions' };
  const accessToken = 'user-oauth-access-token';

  let fetchMock;
  let consoleErrorSpy;

  beforeEach(() => {
    vi.clearAllMocks();
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    consoleErrorSpy.mockRestore();
  });

  describe('listLedgers', () => {
    it('queries Drive with expected params and normalizes missing name/createdTime', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          files: [
            { id: 'id-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
            { id: 'id-2' },
          ],
        }),
      });

      const ledgers = await listLedgers(accessToken);

      expect(ledgers).toEqual([
        { id: 'id-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
        { id: 'id-2', name: 'Personal Ledger', createdTime: '' },
      ]);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      const parsed = new URL(calledUrl);
      expect(parsed.searchParams.get('orderBy')).toBe('createdTime');
      expect(parsed.searchParams.get('pageSize')).toBe(String(MAX_LEDGERS + 1));
      expect(parsed.searchParams.get('fields')).toBe('files(id,name,createdTime)');
      expect(calledInit.method).toBe('GET');
    });

    it('caps returned ledgers at MAX_LEDGERS (20) when 21 files are returned', async () => {
      const files = Array.from({ length: MAX_LEDGERS + 1 }, (_, i) => ({
        id: `ledger-${i + 1}`,
        name: `Ledger ${i + 1}`,
        createdTime: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      }));
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ files }),
      });

      const ledgers = await listLedgers(accessToken);

      expect(ledgers).toHaveLength(MAX_LEDGERS);
      expect(ledgers[0].id).toBe('ledger-1');
      expect(ledgers[MAX_LEDGERS - 1].id).toBe(`ledger-${MAX_LEDGERS}`);
    });
  });

  describe('findLedgerSheet', () => {
    it('returns the oldest file ID and sends expected query params', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          files: [
            { id: 'oldest-sheet-id', createdTime: '2026-01-01T00:00:00.000Z' },
            { id: 'newer-sheet-id', createdTime: '2026-02-01T00:00:00.000Z' },
          ],
        }),
      });

      const id = await findLedgerSheet(accessToken);

      expect(id).toBe('oldest-sheet-id');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      const parsed = new URL(calledUrl);
      expect(`${parsed.origin}${parsed.pathname}`).toBe('https://www.googleapis.com/drive/v3/files');
      expect(parsed.searchParams.get('q')).toBe(
        "appProperties has { key='ledger' and value='v1' } and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false"
      );
      expect(parsed.searchParams.get('orderBy')).toBe('createdTime');
      expect(parsed.searchParams.get('pageSize')).toBe('10');
      expect(parsed.searchParams.get('fields')).toBe('files(id,createdTime)');
      expect(calledInit.method).toBe('GET');
      expect(calledInit.headers.Authorization).toBe(`Bearer ${accessToken}`);
    });

    it('returns null when no matching files are found', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ files: [] }),
      });

      const id = await findLedgerSheet(accessToken);
      expect(id).toBeNull();
    });

    it('retries once after 1s on 429 and succeeds', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockResolvedValueOnce({
          ok: false,
          status: 429,
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ files: [{ id: 'sheet-after-retry' }] }),
        });

      const promise = findLedgerSheet(accessToken);
      await vi.advanceTimersByTimeAsync(1000);
      const id = await promise;

      expect(id).toBe('sheet-after-retry');
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('throws 500 CONFIG_ERROR on 403 accessNotConfigured', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({
          error: { errors: [{ reason: 'accessNotConfigured' }] },
        }),
      });

      await expect(findLedgerSheet(accessToken)).rejects.toMatchObject({
        name: 'HttpError',
        status: 500,
        code: 'CONFIG_ERROR',
      });
    });

    it('throws 502 SHEETS_ERROR on non-2xx error without retry on 400', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 400,
      });

      await expect(findLedgerSheet(accessToken)).rejects.toMatchObject({
        name: 'HttpError',
        status: 502,
        code: 'SHEETS_ERROR',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('throws 502 SHEETS_ERROR when request times out at 6s', async () => {
      vi.useFakeTimers();

      fetchMock.mockImplementationOnce((_url, init) => {
        return new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            reject(new DOMException('Aborted', 'AbortError'));
          });
        });
      });

      const promise = findLedgerSheet(accessToken);
      const expectation = expect(promise).rejects.toMatchObject({
        name: 'HttpError',
        status: 502,
        code: 'SHEETS_ERROR',
      });
      await vi.advanceTimersByTimeAsync(6000);
      await expectation;
    });
  });

  describe('createLedgerFile', () => {
    it('sends appProperties ledger=v1 and returns the created file id', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ id: 'created-sheet-id' }),
      });

      const id = await createLedgerFile(accessToken);

      expect(id).toBe('created-sheet-id');
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe('https://www.googleapis.com/drive/v3/files?fields=id');
      expect(calledInit.method).toBe('POST');
      expect(calledInit.headers.Authorization).toBe(`Bearer ${accessToken}`);
      expect(calledInit.headers['Content-Type']).toBe('application/json');
      expect(JSON.parse(calledInit.body)).toEqual({
        name: 'Personal Ledger',
        mimeType: 'application/vnd.google-apps.spreadsheet',
        appProperties: { ledger: 'v1' },
      });
    });

    it('does not retry POST on 503 and throws 502 SHEETS_ERROR', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 503,
      });

      await expect(createLedgerFile(accessToken)).rejects.toMatchObject({
        name: 'HttpError',
        status: 502,
        code: 'SHEETS_ERROR',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('resolveLedger', () => {
    it('create:false returns oldest ledger and sidChanged:true when session.sid is not in list', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          files: [
            { id: 'drive-sheet-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
            { id: 'drive-sheet-2', name: 'Business', createdTime: '2026-02-01T00:00:00.000Z' },
          ],
        }),
      });

      const result = await resolveLedger(config, { sid: 'stale-sid' }, accessToken, { create: false });

      expect(result).toEqual({
        spreadsheetId: 'drive-sheet-1',
        name: 'Personal Ledger',
        sidChanged: true,
        ledgers: [
          { id: 'drive-sheet-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
          { id: 'drive-sheet-2', name: 'Business', createdTime: '2026-02-01T00:00:00.000Z' },
        ],
      });
      expect(initializeLedgerSheet).not.toHaveBeenCalled();
    });

    it('create:false returns matching ledger and sidChanged:false when session.sid is in list', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          files: [
            { id: 'drive-sheet-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
            { id: 'drive-sheet-2', name: 'Business', createdTime: '2026-02-01T00:00:00.000Z' },
          ],
        }),
      });

      const result = await resolveLedger(
        config,
        { sid: 'drive-sheet-2' },
        accessToken,
        { create: false }
      );

      expect(result).toEqual({
        spreadsheetId: 'drive-sheet-2',
        name: 'Business',
        sidChanged: false,
        ledgers: [
          { id: 'drive-sheet-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
          { id: 'drive-sheet-2', name: 'Business', createdTime: '2026-02-01T00:00:00.000Z' },
        ],
      });
    });

    it('create:false throws 404 LEDGER_NOT_FOUND when no sheet exists', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ files: [] }),
      });

      await expect(
        resolveLedger(config, { sid: null }, accessToken, { create: false })
      ).rejects.toBeInstanceOf(HttpError);

      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ files: [] }),
      });

      await expect(
        resolveLedger(config, { sid: null }, accessToken, { create: false })
      ).rejects.toMatchObject({
        status: 404,
        code: 'LEDGER_NOT_FOUND',
      });
    });

    it('create:true reuses existing sheet and calls initializeLedgerSheet without creating a second file', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ files: [{ id: 'existing-sheet-1' }] }),
      });
      initializeLedgerSheet.mockResolvedValueOnce(undefined);

      const result = await resolveLedger(
        config,
        { sid: null },
        accessToken,
        { create: true, openingPaise: 50000 }
      );

      expect(result).toEqual({
        spreadsheetId: 'existing-sheet-1',
        name: 'Personal Ledger',
        sidChanged: true,
        ledgers: [{ id: 'existing-sheet-1', name: 'Personal Ledger', createdTime: '' }],
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(initializeLedgerSheet).toHaveBeenCalledTimes(1);
      expect(initializeLedgerSheet).toHaveBeenCalledWith(
        config,
        'existing-sheet-1',
        50000,
        accessToken
      );
    });

    it('create:true creates and initializes a new sheet when none exists', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ files: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ id: 'new-sheet-99' }),
        });
      initializeLedgerSheet.mockResolvedValueOnce(undefined);

      const result = await resolveLedger(
        config,
        { sid: null },
        accessToken,
        { create: true, openingPaise: 12345 }
      );

      expect(result).toEqual({
        spreadsheetId: 'new-sheet-99',
        name: 'Personal Ledger',
        sidChanged: true,
      });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][1].method).toBe('POST');
      expect(initializeLedgerSheet).toHaveBeenCalledTimes(1);
      expect(initializeLedgerSheet).toHaveBeenCalledWith(
        config,
        'new-sheet-99',
        12345,
        accessToken
      );
    });

    it('create:true with custom name creates named ledger and reuses same-named ledger without creating a second file', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            files: [{ id: 'personal-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ id: 'business-1' }),
        });
      initializeLedgerSheet.mockResolvedValueOnce(undefined);

      const created = await resolveLedger(
        config,
        { sid: 'personal-1' },
        accessToken,
        { create: true, openingPaise: 25000, name: 'Business' }
      );

      expect(created).toEqual({
        spreadsheetId: 'business-1',
        name: 'Business',
        sidChanged: true,
      });
      expect(JSON.parse(fetchMock.mock.calls[1][1].body).name).toBe('Business');

      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          files: [
            { id: 'personal-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
            { id: 'business-1', name: 'Business', createdTime: '2026-02-01T00:00:00.000Z' },
          ],
        }),
      });
      initializeLedgerSheet.mockResolvedValueOnce(undefined);

      const reused = await resolveLedger(
        config,
        { sid: 'business-1' },
        accessToken,
        { create: true, openingPaise: 25000, name: 'Business' }
      );

      expect(reused).toEqual({
        spreadsheetId: 'business-1',
        name: 'Business',
        sidChanged: false,
        ledgers: [
          { id: 'personal-1', name: 'Personal Ledger', createdTime: '2026-01-01T00:00:00.000Z' },
          { id: 'business-1', name: 'Business', createdTime: '2026-02-01T00:00:00.000Z' },
        ],
      });
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(initializeLedgerSheet).toHaveBeenCalledTimes(2);
    });

    it('create:true throws 409 LEDGER_LIMIT when MAX_LEDGERS (20) ledgers already exist', async () => {
      const files = Array.from({ length: MAX_LEDGERS }, (_, i) => ({
        id: `ledger-${i + 1}`,
        name: `Ledger ${i + 1}`,
        createdTime: `2026-01-${String(i + 1).padStart(2, '0')}T00:00:00.000Z`,
      }));
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ files }),
      });

      await expect(
        resolveLedger(config, { sid: 'ledger-1' }, accessToken, {
          create: true,
          name: 'New Ledger 21',
        })
      ).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_LIMIT',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(initializeLedgerSheet).not.toHaveBeenCalled();
    });
  });
});
