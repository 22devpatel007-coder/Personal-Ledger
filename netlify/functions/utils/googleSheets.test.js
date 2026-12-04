import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  readLedgerRows,
  readFrom,
  appendRows,
  appendRow,
  initializeLedgerSheet,
  getSheetId,
  writeTail,
} from './googleSheets.js';
import { HEADERS, OPENING_ID } from './ledgerCore.js';
import { HttpError } from './http.js';

describe('googleSheets', () => {
  const config = {
    sheetName: 'Transactions',
  };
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

  describe('readLedgerRows', () => {
    it('reads ledger rows successfully and parses data correctly', async () => {
      const sheetData = {
        values: [
          HEADERS,
          ['OPENING', '2026-02-01', 0, 0, 0, 19929, 'Opening Balance', '2026-02-01T00:00:00.000Z', ''],
          ['tx-1', '2026-02-02', 19929, 500, 4000, 23429, 'Salary & Bills', '2026-02-02T10:00:00.000Z', 'idem-1'],
        ],
      };

      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => sheetData,
      });

      const rows = await readLedgerRows(config, 'spreadsheet-abc-123', accessToken);

      expect(rows).toHaveLength(2);
      expect(rows[0]).toEqual({
        rowNumber: 2,
        id: OPENING_ID,
        date: '2026-02-01',
        previousBalancePaise: 0,
        deductionPaise: 0,
        additionPaise: 0,
        newBalancePaise: 1992900,
        description: 'Opening Balance',
        createdAt: '2026-02-01T00:00:00.000Z',
        idempotencyKey: '',
        isOpening: true,
      });
      expect(rows[1]).toEqual({
        rowNumber: 3,
        id: 'tx-1',
        date: '2026-02-02',
        previousBalancePaise: 1992900,
        deductionPaise: 50000,
        additionPaise: 400000,
        newBalancePaise: 2342900,
        description: 'Salary & Bills',
        createdAt: '2026-02-02T10:00:00.000Z',
        idempotencyKey: 'idem-1',
        isOpening: false,
      });

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe(
        `https://sheets.googleapis.com/v4/spreadsheets/spreadsheet-abc-123/values/${encodeURIComponent(
          "'Transactions'!A1:I"
        )}?valueRenderOption=UNFORMATTED_VALUE`
      );
      expect(calledInit.method).toBe('GET');
      expect(calledInit.headers.Authorization).toBe(`Bearer ${accessToken}`);
    });

    it('throws 409 LEDGER_INVALID when sheet headers do not match', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          values: [
            ['Wrong ID', ...HEADERS.slice(1)],
            ['OPENING', '2026-02-01', 0, 0, 0, 19929, 'Opening Balance', '2026-02-01T00:00:00.000Z', ''],
          ],
        }),
      });

      await expect(readLedgerRows(config, 'spreadsheet-abc-123', accessToken)).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_INVALID',
      });
    });

    it('throws 409 LEDGER_INVALID when OPENING row is missing', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          values: [
            HEADERS,
            ['tx-not-opening', '2026-02-02', 19929, 500, 4000, 23429, 'Tx 1', '2026-02-02T10:00:00.000Z', 'idem-1'],
          ],
        }),
      });

      await expect(readLedgerRows(config, 'spreadsheet-abc-123', accessToken)).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_INVALID',
      });
    });

    it('throws 409 LEDGER_INVALID when sheet is empty', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ values: [] }),
      });

      await expect(readLedgerRows(config, 'spreadsheet-abc-123', accessToken)).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_INVALID',
      });
    });

    it('throws 404 FILE_UNAVAILABLE on 404 response', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 404,
      });

      await expect(readLedgerRows(config, 'missing-id', accessToken)).rejects.toSatisfy(err => {
        expect(err).toBeInstanceOf(HttpError);
        expect(err.status).toBe(404);
        expect(err.code).toBe('FILE_UNAVAILABLE');
        return true;
      });
    });

    it('throws 404 FILE_UNAVAILABLE on 403 file permission error', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({
          error: { errors: [{ reason: 'insufficientFilePermissions' }] },
        }),
      });

      await expect(readLedgerRows(config, 'forbidden-id', accessToken)).rejects.toMatchObject({
        status: 404,
        code: 'FILE_UNAVAILABLE',
      });
    });

    it('throws 500 CONFIG_ERROR on 403 accessNotConfigured', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({
          error: { errors: [{ reason: 'accessNotConfigured' }] },
        }),
      });

      await expect(readLedgerRows(config, 'sheet-id', accessToken)).rejects.toMatchObject({
        status: 500,
        code: 'CONFIG_ERROR',
      });
    });

    it('retries once on 429 during GET and succeeds', async () => {
      vi.useFakeTimers();

      fetchMock
        .mockResolvedValueOnce({ ok: false, status: 429 })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            values: [
              HEADERS,
              ['OPENING', '2026-02-01', 0, 0, 0, 100, 'Opening', '2026-02-01T00:00:00.000Z', ''],
            ],
          }),
        });

      const promise = readLedgerRows(config, 'sheet-id', accessToken);
      await vi.advanceTimersByTimeAsync(1000);
      const rows = await promise;

      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(OPENING_ID);
    });

    it('throws 502 SHEETS_ERROR on network error', async () => {
      fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'));

      await expect(readLedgerRows(config, 'sheet-id', accessToken)).rejects.toMatchObject({
        status: 502,
        code: 'SHEETS_ERROR',
      });
    });
  });

  describe('readFrom', () => {
    it('reads from the specified row number and preserves rowNumber offsets', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          values: [
            ['tx-4', '2026-02-05', 1000, 100, 0, 900, 'Coffee', '2026-02-05T09:00:00.000Z', 'k4'],
          ],
        }),
      });

      const rows = await readFrom(config, 'sid', 5, accessToken);

      expect(rows).toHaveLength(1);
      expect(rows[0].rowNumber).toBe(5);
      expect(rows[0].id).toBe('tx-4');

      const [calledUrl] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe(
        `https://sheets.googleapis.com/v4/spreadsheets/sid/values/${encodeURIComponent(
          "'Transactions'!A5:I"
        )}?valueRenderOption=UNFORMATTED_VALUE`
      );
    });
  });

  describe('appendRows / appendRow', () => {
    it('sends POST with valueInputOption=RAW and { values: rowsValues }', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          updates: { updatedRange: "'Transactions'!A3:I4" },
        }),
      });

      const rowsValues = [
        ['tx-1', '2026-02-03', 100, 10, 0, 90, 'Tea', '2026-02-03T10:00:00.000Z', 'k1'],
        ['tx-2', '2026-02-03', 90, 0, 50, 140, 'Refund', '2026-02-03T11:00:00.000Z', 'k2'],
      ];

      const result = await appendRows(config, 'sheet-xyz', rowsValues, accessToken);
      expect(result).toEqual({ updatedRange: "'Transactions'!A3:I4" });

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe(
        `https://sheets.googleapis.com/v4/spreadsheets/sheet-xyz/values/${encodeURIComponent(
          "'Transactions'!A1:I"
        )}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`
      );
      expect(calledInit.method).toBe('POST');
      expect(calledInit.headers).toEqual({
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      });
      expect(calledInit.body).toBe(JSON.stringify({ values: rowsValues }));
    });

    it('appendRow wraps a single row into rowsValues array', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ updates: { updatedRange: "'Transactions'!A3:I3" } }),
      });

      const row = ['tx-1', '2026-02-03', 100, 10, 0, 90, 'Tea', '2026-02-03T10:00:00.000Z', 'k1'];
      const result = await appendRow(config, 'sheet-xyz', row, accessToken);
      expect(result).toEqual({ updatedRange: "'Transactions'!A3:I3" });
      expect(fetchMock.mock.calls[0][1].body).toBe(JSON.stringify({ values: [row] }));
    });

    it('does NOT retry on 429 or 500 during appendRows', async () => {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 429 });

      await expect(appendRows(config, 'sheet-xyz', [['tx-1']], accessToken)).rejects.toMatchObject({
        status: 502,
        code: 'SHEETS_ERROR',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('initializeLedgerSheet', () => {
    it('writes HEADERS and OPENING row on an empty matching sheet and applies formatting', async () => {
      fetchMock
        // 1. GET metadata
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            sheets: [{ properties: { sheetId: 42, title: 'Transactions' } }],
          }),
        })
        // 2. GET A1:I2 (empty)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({}),
        })
        // 3. POST appendRows
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ updates: { updatedRange: "'Transactions'!A1:I2" } }),
        })
        // 4. POST batchUpdate formatting
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({}),
        });

      await initializeLedgerSheet(config, 'sid-1', 250000, accessToken);

      expect(fetchMock).toHaveBeenCalledTimes(4);

      const appendCall = fetchMock.mock.calls[2];
      expect(appendCall[0]).toContain(':append?valueInputOption=RAW&insertDataOption=INSERT_ROWS');
      const appendBody = JSON.parse(appendCall[1].body);
      expect(appendBody.values).toHaveLength(2);
      expect(appendBody.values[0]).toEqual(HEADERS);
      expect(appendBody.values[1][0]).toBe(OPENING_ID);
      expect(appendBody.values[1][5]).toBe(2500);
      expect(appendBody.values[1][6]).toBe('Opening Balance');

      const formatCall = fetchMock.mock.calls[3];
      expect(formatCall[0]).toBe('https://sheets.googleapis.com/v4/spreadsheets/sid-1:batchUpdate');
    });

    it('renames single default tab when config.sheetName is not present', async () => {
      fetchMock
        // 1. GET metadata with single Sheet1
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }],
          }),
        })
        // 2. POST batchUpdate rename
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({}),
        })
        // 3. GET A1:I2 (empty)
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ values: [] }),
        })
        // 4. POST appendRows
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ updates: { updatedRange: "'Transactions'!A1:I2" } }),
        })
        // 5. POST batchUpdate formatting
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({}),
        });

      await initializeLedgerSheet(config, 'sid-2', 0, accessToken);

      const renameCall = fetchMock.mock.calls[1];
      expect(renameCall[0]).toBe('https://sheets.googleapis.com/v4/spreadsheets/sid-2:batchUpdate');
      expect(JSON.parse(renameCall[1].body)).toEqual({
        requests: [
          {
            updateSheetProperties: {
              properties: { sheetId: 0, title: 'Transactions' },
              fields: 'title',
            },
          },
        ],
      });
    });

    it('throws 409 LEDGER_INVALID when multiple tabs exist and config.sheetName is missing', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          sheets: [
            { properties: { sheetId: 0, title: 'Sheet1' } },
            { properties: { sheetId: 1, title: 'Sheet2' } },
          ],
        }),
      });

      await expect(initializeLedgerSheet(config, 'sid-3', 0, accessToken)).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_INVALID',
      });
    });

    it('is a no-op when sheet is already initialized with HEADERS and OPENING', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            sheets: [{ properties: { sheetId: 0, title: 'Transactions' } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            values: [
              HEADERS,
              ['OPENING', '2026-02-01', 0, 0, 0, 500, 'Opening Balance', '2026-02-01T00:00:00.000Z', ''],
            ],
          }),
        });

      await initializeLedgerSheet(config, 'sid-4', 50000, accessToken);

      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('throws 409 LEDGER_INVALID when sheet already has incompatible content', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            sheets: [{ properties: { sheetId: 0, title: 'Transactions' } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            values: [['Foreign', 'Header']],
          }),
        });

      await expect(initializeLedgerSheet(config, 'sid-5', 0, accessToken)).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_INVALID',
      });
    });

    it('ignores formatting batchUpdate failure', async () => {
      fetchMock
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            sheets: [{ properties: { sheetId: 0, title: 'Transactions' } }],
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ values: [] }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({ updates: { updatedRange: "'Transactions'!A1:I2" } }),
        })
        .mockResolvedValueOnce({
          ok: false,
          status: 500,
        });

      await expect(initializeLedgerSheet(config, 'sid-6', 1000, accessToken)).resolves.toBeUndefined();
    });
  });

  describe('getSheetId', () => {
    it('returns numeric sheetId when tab exists', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          sheets: [
            { properties: { sheetId: 0, title: 'Other' } },
            { properties: { sheetId: 12345, title: 'Transactions' } },
          ],
        }),
      });

      const sheetId = await getSheetId(accessToken, 'sid-1', 'Transactions');
      expect(sheetId).toBe(12345);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe(
        'https://sheets.googleapis.com/v4/spreadsheets/sid-1?fields=sheets.properties'
      );
      expect(calledInit.method).toBe('GET');
      expect(calledInit.headers.Authorization).toBe(`Bearer ${accessToken}`);
    });

    it('throws 409 LEDGER_INVALID when tab is missing', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          sheets: [{ properties: { sheetId: 0, title: 'Sheet1' } }],
        }),
      });

      await expect(getSheetId(accessToken, 'sid-1', 'Transactions')).rejects.toMatchObject({
        status: 409,
        code: 'LEDGER_INVALID',
      });
    });
  });

  describe('writeTail', () => {
    it('sends updateCells with userEnteredValue and formula-safe stringValue / numberValue for edit', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({}),
      });

      const values = [
        ['tx-1', '2026-02-02', 1000, 100, 0, 900, '=1+1', '2026-02-02T10:00:00.000Z', 'k1'],
        ['tx-2', '2026-02-03', 900, 0, 50, 950, 'Note', '2026-02-03T10:00:00.000Z', null],
      ];

      const result = await writeTail(accessToken, 'sid-edit', {
        sheetId: 42,
        firstRow: 3,
        values,
      });

      expect(result).toEqual({ updated: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      const [calledUrl, calledInit] = fetchMock.mock.calls[0];
      expect(calledUrl).toBe('https://sheets.googleapis.com/v4/spreadsheets/sid-edit:batchUpdate');
      expect(calledInit.method).toBe('POST');

      const body = JSON.parse(calledInit.body);
      expect(body).toEqual({
        requests: [
          {
            updateCells: {
              range: {
                sheetId: 42,
                startRowIndex: 2,
                endRowIndex: 4,
                startColumnIndex: 0,
                endColumnIndex: 9,
              },
              rows: [
                {
                  values: [
                    { userEnteredValue: { stringValue: 'tx-1' } },
                    { userEnteredValue: { stringValue: '2026-02-02' } },
                    { userEnteredValue: { numberValue: 1000 } },
                    { userEnteredValue: { numberValue: 100 } },
                    { userEnteredValue: { numberValue: 0 } },
                    { userEnteredValue: { numberValue: 900 } },
                    { userEnteredValue: { stringValue: '=1+1' } },
                    { userEnteredValue: { stringValue: '2026-02-02T10:00:00.000Z' } },
                    { userEnteredValue: { stringValue: 'k1' } },
                  ],
                },
                {
                  values: [
                    { userEnteredValue: { stringValue: 'tx-2' } },
                    { userEnteredValue: { stringValue: '2026-02-03' } },
                    { userEnteredValue: { numberValue: 900 } },
                    { userEnteredValue: { numberValue: 0 } },
                    { userEnteredValue: { numberValue: 50 } },
                    { userEnteredValue: { numberValue: 950 } },
                    { userEnteredValue: { stringValue: 'Note' } },
                    { userEnteredValue: { stringValue: '2026-02-03T10:00:00.000Z' } },
                    { userEnteredValue: { stringValue: '' } },
                  ],
                },
              ],
              fields: 'userEnteredValue',
            },
          },
        ],
      });
    });

    it('sends deleteDimension before updateCells when deleteRow and values are both provided', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({}),
      });

      const values = [
        ['tx-2', '2026-02-03', 1000, 0, 50, 1050, 'Shifted', '2026-02-03T10:00:00.000Z', 'k2'],
      ];

      const result = await writeTail(accessToken, 'sid-del', {
        sheetId: 7,
        firstRow: 3,
        values,
        deleteRow: 3,
      });

      expect(result).toEqual({ updated: true });

      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.requests).toHaveLength(2);
      expect(body.requests[0]).toEqual({
        deleteDimension: {
          range: {
            sheetId: 7,
            dimension: 'ROWS',
            startIndex: 2,
            endIndex: 3,
          },
        },
      });
      expect(body.requests[1].updateCells.range).toEqual({
        sheetId: 7,
        startRowIndex: 2,
        endRowIndex: 3,
        startColumnIndex: 0,
        endColumnIndex: 9,
      });
    });

    it('sends only deleteDimension when deleting the last row with empty values', async () => {
      fetchMock.mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({}),
      });

      const result = await writeTail(accessToken, 'sid-del-last', {
        sheetId: 7,
        firstRow: 5,
        values: [],
        deleteRow: 5,
      });

      expect(result).toEqual({ updated: true });
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body).toEqual({
        requests: [
          {
            deleteDimension: {
              range: {
                sheetId: 7,
                dimension: 'ROWS',
                startIndex: 4,
                endIndex: 5,
              },
            },
          },
        ],
      });
    });

    it('returns { updated: false } without calling fetch when there are no requests', async () => {
      const result = await writeTail(accessToken, 'sid-noop', {
        sheetId: 7,
        firstRow: 3,
        values: [],
        deleteRow: null,
      });

      expect(result).toEqual({ updated: false });
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('does NOT retry on 5xx and throws SHEETS_ERROR', async () => {
      fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });

      await expect(
        writeTail(accessToken, 'sid-err', {
          sheetId: 7,
          firstRow: 3,
          values: [['tx-1', '2026-02-02', 0, 0, 0, 0, 'Test', '2026-02-02T10:00:00.000Z', 'k1']],
        })
      ).rejects.toMatchObject({
        status: 502,
        code: 'SHEETS_ERROR',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});
