import { HttpError } from './http.js';
import { rupeesNumberToPaise, paiseToRupeesNumber } from '../../../shared/money.js';

export const HEADERS = [
  'Transaction ID',
  'Date',
  'Previous Balance',
  'Deduction',
  'Addition',
  'New Balance',
  'Description',
  'Created At',
  'Idempotency Key',
];

export const OPENING_ID = 'OPENING';

function isRowBlank(row) {
  if (!row || !Array.isArray(row) || row.length === 0) {
    return true;
  }
  return row.every(
    cell => cell === undefined || cell === null || (typeof cell === 'string' && cell.trim() === '')
  );
}

function parseAmountCell(cell, rowNumber) {
  if (
    cell === undefined ||
    cell === null ||
    cell === '' ||
    (typeof cell === 'string' && cell.trim() === '')
  ) {
    return 0;
  }
  if (typeof cell !== 'number' && typeof cell !== 'string') {
    throw new HttpError(500, 'CONFIG_ERROR', 'Invalid number in sheet row ' + rowNumber);
  }
  const n = typeof cell === 'number' ? cell : Number(cell);
  if (!Number.isFinite(n)) {
    throw new HttpError(500, 'CONFIG_ERROR', 'Invalid number in sheet row ' + rowNumber);
  }
  try {
    return rupeesNumberToPaise(n);
  } catch {
    throw new HttpError(500, 'CONFIG_ERROR', 'Invalid number in sheet row ' + rowNumber);
  }
}

export function parseRows(values, startRowNumber = 2) {
  if (!Array.isArray(values)) {
    return [];
  }

  const result = [];

  for (let index = 0; index < values.length; index++) {
    const row = values[index];
    if (isRowBlank(row)) {
      continue;
    }

    const rowNumber = index + startRowNumber;
    const [
      rawId,
      rawDate,
      rawPreviousBalance,
      rawDeduction,
      rawAddition,
      rawNewBalance,
      rawDescription,
      rawCreatedAt,
      rawIdempotencyKey,
    ] = row;

    const id = rawId !== undefined && rawId !== null ? String(rawId) : '';
    const date = rawDate !== undefined && rawDate !== null ? String(rawDate) : '';
    const previousBalancePaise = parseAmountCell(rawPreviousBalance, rowNumber);
    const deductionPaise = parseAmountCell(rawDeduction, rowNumber);
    const additionPaise = parseAmountCell(rawAddition, rowNumber);
    const newBalancePaise = parseAmountCell(rawNewBalance, rowNumber);
    const description = rawDescription !== undefined && rawDescription !== null ? String(rawDescription) : '';
    const createdAt = rawCreatedAt !== undefined && rawCreatedAt !== null ? String(rawCreatedAt) : '';
    const idempotencyKey = rawIdempotencyKey !== undefined && rawIdempotencyKey !== null ? String(rawIdempotencyKey) : '';
    const isOpening = id === OPENING_ID;

    result.push({
      rowNumber,
      id,
      date,
      previousBalancePaise,
      deductionPaise,
      additionPaise,
      newBalancePaise,
      description,
      createdAt,
      idempotencyKey,
      isOpening,
    });
  }

  return result;
}

export function getCurrentBalance(rows) {
  if (!rows || rows.length === 0) {
    throw new HttpError(500, 'CONFIG_ERROR', 'Ledger is empty');
  }
  return rows[rows.length - 1].newBalancePaise;
}

export function computeSummary(rows) {
  let totalAdditionsPaise = 0;
  let totalDeductionsPaise = 0;
  let totalTransactions = 0;

  if (Array.isArray(rows)) {
    for (const row of rows) {
      if (row.isOpening) {
        continue;
      }
      totalAdditionsPaise += row.additionPaise;
      totalDeductionsPaise += row.deductionPaise;
      totalTransactions += 1;
    }
  }

  return {
    totalAdditionsPaise,
    totalDeductionsPaise,
    totalTransactions,
  };
}

export function checkIntegrity(rows) {
  if (!rows || rows.length === 0 || rows[0].id !== OPENING_ID) {
    return { ok: false, firstBadRow: 2 };
  }

  for (let i = 1; i < rows.length; i++) {
    const prevRow = rows[i - 1];
    const currRow = rows[i];

    if (currRow.previousBalancePaise !== prevRow.newBalancePaise) {
      return { ok: false, firstBadRow: currRow.rowNumber };
    }

    const expectedNew = currRow.previousBalancePaise - currRow.deductionPaise + currRow.additionPaise;
    if (currRow.newBalancePaise !== expectedNew) {
      return { ok: false, firstBadRow: currRow.rowNumber };
    }
  }

  return { ok: true, firstBadRow: null };
}

export function findByIdempotencyKey(rows, key) {
  if (!key || typeof key !== 'string' || key.trim() === '' || !Array.isArray(rows)) {
    return undefined;
  }
  return rows.find(row => Boolean(row.idempotencyKey) && row.idempotencyKey === key);
}

export function buildRowValues(tx) {
  return [
    tx.id,
    tx.date,
    paiseToRupeesNumber(tx.previousBalancePaise),
    paiseToRupeesNumber(tx.deductionPaise),
    paiseToRupeesNumber(tx.additionPaise),
    paiseToRupeesNumber(tx.newBalancePaise),
    tx.description || '',
    tx.createdAt || '',
    tx.idempotencyKey || '',
  ];
}

export function toTransactionDTO(row) {
  return {
    rowNumber: row.rowNumber,
    id: row.id,
    date: row.date,
    previousBalancePaise: row.previousBalancePaise,
    deductionPaise: row.deductionPaise,
    additionPaise: row.additionPaise,
    newBalancePaise: row.newBalancePaise,
    description: row.description,
    createdAt: row.createdAt,
    isOpening: row.isOpening,
  };
}

export function getLastRow(rows) {
  return Array.isArray(rows) && rows.length > 0 ? rows[rows.length - 1].rowNumber : 1;
}

/**
 * Returns the number of transaction data rows excluding the opening row.
 */
export function getRowCount(rows) {
  return Array.isArray(rows) ? rows.filter(r => !r.isOpening && r.id !== OPENING_ID).length : 0;
}

/**
 * Builds a 2D array of sheet row values for all rows starting at `firstChangedRow`.
 */
export function buildTailValues(rows, firstChangedRow) {
  return Array.isArray(rows)
    ? rows.filter(r => r.rowNumber >= firstChangedRow).map(buildRowValues)
    : [];
}

export function paginate(rows, { limit = 50, beforeRow = null } = {}) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const parsedLimit = limit === null || limit === undefined ? NaN : Number(limit);
  const clampedLimit = Number.isFinite(parsedLimit)
    ? Math.min(200, Math.max(1, Math.trunc(parsedLimit)))
    : 50;

  const hasBeforeRow = Number.isInteger(beforeRow) && beforeRow > 0;
  const filtered = hasBeforeRow
    ? safeRows.filter(row => row.rowNumber < beforeRow)
    : safeRows.slice();

  const reversedFiltered = filtered.reverse();
  const pageRows = reversedFiltered.slice(0, clampedLimit);
  const hasMore = reversedFiltered.length > clampedLimit;
  const nextBeforeRow = hasMore && pageRows.length > 0 ? pageRows[pageRows.length - 1].rowNumber : null;

  return {
    transactions: pageRows.map(toTransactionDTO),
    pageInfo: {
      hasMore,
      nextBeforeRow,
    },
  };
}
