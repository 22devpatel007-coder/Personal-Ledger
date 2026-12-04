import { HttpError } from './http.js';
import { HEADERS, OPENING_ID, buildRowValues, parseRows } from './ledgerCore.js';

const REQUEST_TIMEOUT_MS = 6000;
const RETRY_DELAY_MS = 1000;

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function headersMatch(row) {
  return (
    Array.isArray(row) &&
    row.length === HEADERS.length &&
    HEADERS.every((h, i) => row[i] === h)
  );
}

/**
 * Performs an authenticated Google API fetch with a 6s timeout,
 * optional single retry on 429/5xx for idempotent GETs, and normalized error mapping.
 */
export async function googleFetch(url, options = {}, accessToken, { allowRetry = false } = {}) {
  const maxAttempts = allowRetry ? 2 : 1;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    const headers = {
      ...(options.headers || {}),
      Authorization: `Bearer ${accessToken}`,
    };

    if (options.body) {
      headers['Content-Type'] = 'application/json';
    }

    try {
      const res = await fetch(url, {
        ...options,
        headers,
        signal: controller.signal,
      });

      if (res.ok) {
        return await res.json();
      }

      if (allowRetry && attempt < maxAttempts && (res.status === 429 || res.status >= 500)) {
        clearTimeout(timer);
        await sleep(RETRY_DELAY_MS);
        continue;
      }

      if (res.status === 403) {
        let reason;
        try {
          const errData = await res.json();
          reason = errData?.error?.errors?.[0]?.reason;
        } catch {
          // Ignore non-JSON 403 bodies
        }
        if (reason === 'accessNotConfigured') {
          console.error('Google API error:', reason);
          throw new HttpError(500, 'CONFIG_ERROR', 'Server configuration error');
        }
        throw new HttpError(404, 'FILE_UNAVAILABLE', 'Spreadsheet not found');
      }

      if (res.status === 404) {
        throw new HttpError(404, 'FILE_UNAVAILABLE', 'Spreadsheet not found');
      }

      console.error('Google API error status:', res.status);
      throw new HttpError(502, 'SHEETS_ERROR', 'Google is busy, try again');
    } catch (err) {
      if (err instanceof HttpError) {
        throw err;
      }
      console.error('Google API request failed or timed out');
      throw new HttpError(502, 'SHEETS_ERROR', 'Google is busy, try again');
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Reads all ledger rows from A1:I and validates headers + OPENING row.
 */
export async function readLedgerRows(config, spreadsheetId, accessToken) {
  const range = `'${config.sheetName}'!A1:I`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;

  const data = await googleFetch(url, { method: 'GET' }, accessToken, { allowRetry: true });
  const values = data?.values;

  if (!Array.isArray(values) || values.length < 2 || !headersMatch(values[0]) || values[1]?.[0] !== OPENING_ID) {
    throw new HttpError(409, 'LEDGER_INVALID', 'Ledger sheet format is invalid');
  }

  return parseRows(values.slice(1));
}

/**
 * Reads ledger rows starting at `afterRow` (1-based sheet row number).
 */
export async function readFrom(config, spreadsheetId, afterRow, accessToken) {
  const range = `'${config.sheetName}'!A${afterRow}:I`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;

  const data = await googleFetch(url, { method: 'GET' }, accessToken, { allowRetry: true });
  return parseRows(data?.values || [], afterRow);
}

/**
 * Appends multiple rows to the ledger sheet using RAW input. Never retried.
 */
export async function appendRows(config, spreadsheetId, rowsValues, accessToken) {
  const range = `'${config.sheetName}'!A1:I`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`;

  const data = await googleFetch(
    url,
    {
      method: 'POST',
      body: JSON.stringify({ values: rowsValues }),
    },
    accessToken,
    { allowRetry: false }
  );

  return {
    updatedRange: data?.updates?.updatedRange || data?.updatedRange || '',
  };
}

/**
 * Convenience wrapper to append a single row to the ledger sheet.
 */
export async function appendRow(config, spreadsheetId, rowValues, accessToken) {
  return appendRows(config, spreadsheetId, [rowValues], accessToken);
}

/**
 * Resumably initializes a ledger spreadsheet with the expected tab, headers, OPENING row,
 * and best-effort formatting.
 */
export async function initializeLedgerSheet(config, spreadsheetId, openingPaise, accessToken) {
  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=sheets.properties`;

  const meta = await googleFetch(metaUrl, { method: 'GET' }, accessToken, { allowRetry: true });
  const sheets = Array.isArray(meta?.sheets) ? meta.sheets : [];

  let targetSheet = sheets.find(s => s?.properties?.title === config.sheetName);
  let targetSheetId = targetSheet?.properties?.sheetId;

  if (!targetSheet) {
    if (sheets.length === 1 && sheets[0]?.properties?.sheetId !== undefined) {
      targetSheetId = sheets[0].properties.sheetId;
      const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`;
      await googleFetch(
        batchUrl,
        {
          method: 'POST',
          body: JSON.stringify({
            requests: [
              {
                updateSheetProperties: {
                  properties: {
                    sheetId: targetSheetId,
                    title: config.sheetName,
                  },
                  fields: 'title',
                },
              },
            ],
          }),
        },
        accessToken,
        { allowRetry: false }
      );
    } else {
      throw new HttpError(409, 'LEDGER_INVALID', 'Ledger sheet tab missing');
    }
  }

  const range = `'${config.sheetName}'!A1:I2`;
  const rangeUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE`;

  const rangeData = await googleFetch(rangeUrl, { method: 'GET' }, accessToken, { allowRetry: true });
  const values = Array.isArray(rangeData?.values) ? rangeData.values : [];

  if (values.length === 0) {
    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
    }).format(new Date());

    const openingRow = buildRowValues({
      id: OPENING_ID,
      date: todayIST,
      previousBalancePaise: 0,
      deductionPaise: 0,
      additionPaise: 0,
      newBalancePaise: openingPaise,
      description: 'Opening Balance',
      createdAt: new Date().toISOString(),
      idempotencyKey: '',
    });

    await appendRows(config, spreadsheetId, [HEADERS, openingRow], accessToken);

    try {
      const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        spreadsheetId
      )}:batchUpdate`;
      await googleFetch(
        batchUrl,
        {
          method: 'POST',
          body: JSON.stringify({
            requests: [
              {
                updateSheetProperties: {
                  properties: {
                    sheetId: targetSheetId,
                    gridProperties: { frozenRowCount: 1 },
                  },
                  fields: 'gridProperties.frozenRowCount',
                },
              },
              {
                repeatCell: {
                  range: { sheetId: targetSheetId, startColumnIndex: 1, endColumnIndex: 2 },
                  cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
                  fields: 'userEnteredFormat.numberFormat',
                },
              },
              {
                repeatCell: {
                  range: { sheetId: targetSheetId, startColumnIndex: 7, endColumnIndex: 8 },
                  cell: { userEnteredFormat: { numberFormat: { type: 'TEXT' } } },
                  fields: 'userEnteredFormat.numberFormat',
                },
              },
              {
                repeatCell: {
                  range: { sheetId: targetSheetId, startColumnIndex: 2, endColumnIndex: 6 },
                  cell: {
                    userEnteredFormat: {
                      numberFormat: { type: 'NUMBER', pattern: '#,##0.00' },
                    },
                  },
                  fields: 'userEnteredFormat.numberFormat',
                },
              },
            ],
          }),
        },
        accessToken,
        { allowRetry: false }
      );
    } catch {
      // Best-effort formatting: ignore failures
    }
    return;
  }

  if (headersMatch(values[0]) && values[1]?.[0] === OPENING_ID) {
    return;
  }

  throw new HttpError(409, 'LEDGER_INVALID', 'Ledger sheet already has incompatible content');
}

/**
 * Resolves the numeric sheetId for a given tab title, or throws 409 LEDGER_INVALID if missing.
 */
export async function getSheetId(accessToken, spreadsheetId, sheetName) {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=sheets.properties`;

  const meta = await googleFetch(url, { method: 'GET' }, accessToken, { allowRetry: true });
  const sheets = Array.isArray(meta?.sheets) ? meta.sheets : [];
  const target = sheets.find(s => s?.properties?.title === sheetName);
  const sheetId = target?.properties?.sheetId;

  if (typeof sheetId === 'number') {
    return sheetId;
  }

  throw new HttpError(409, 'LEDGER_INVALID', 'Ledger sheet tab missing');
}

/**
 * Atomically deletes a row and/or overwrites a contiguous tail of ledger rows via batchUpdate.
 * Never retried. Uses userEnteredValue.stringValue / numberValue to preserve RAW formula-safe semantics.
 */
export async function writeTail(
  accessToken,
  spreadsheetId,
  { sheetId, firstRow, values = [], deleteRow = null }
) {
  const requests = [];

  if (Number.isInteger(deleteRow) && deleteRow >= 3) {
    requests.push({
      deleteDimension: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: deleteRow - 1,
          endIndex: deleteRow,
        },
      },
    });
  }

  if (Array.isArray(values) && values.length > 0) {
    requests.push({
      updateCells: {
        range: {
          sheetId,
          startRowIndex: firstRow - 1,
          endRowIndex: firstRow - 1 + values.length,
          startColumnIndex: 0,
          endColumnIndex: 9,
        },
        rows: values.map(row => ({
          values: row.map(cell =>
            typeof cell === 'number'
              ? { userEnteredValue: { numberValue: cell } }
              : { userEnteredValue: { stringValue: String(cell ?? '') } }
          ),
        })),
        fields: 'userEnteredValue',
      },
    });
  }

  if (requests.length === 0) {
    return { updated: false };
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  await googleFetch(
    url,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    },
    accessToken,
    { allowRetry: false }
  );

  return { updated: true };
}
