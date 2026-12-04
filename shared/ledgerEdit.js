import { calculateBalance } from './money.js';

/**
 * Validates rows and returns the index of the editable row matching `rowNumber`.
 * @param {Array<Object>} rows
 * @param {number} rowNumber
 * @returns {number}
 */
function validateAndFindTargetIndex(rows, rowNumber) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error('Rows must be a non-empty array');
  }

  const index = rows.findIndex((r) => r && r.rowNumber === rowNumber);
  if (index === -1) {
    throw new Error('Row not found');
  }

  const target = rows[index];
  if (target.isOpening || target.id === 'OPENING' || index === 0) {
    throw new Error('Opening row cannot be modified');
  }

  return index;
}

/**
 * Recomputes `previousBalancePaise` and `newBalancePaise` from `startIndex` through the tail.
 * @param {Array<Object>} rows
 * @param {number} startIndex
 */
function recomputeChainFrom(rows, startIndex) {
  for (let i = startIndex; i < rows.length; i += 1) {
    const prev = rows[i - 1].newBalancePaise;
    const newBal = calculateBalance(prev, rows[i].deductionPaise, rows[i].additionPaise);
    rows[i].previousBalancePaise = prev;
    rows[i].newBalancePaise = newBal;
  }
}

/**
 * Applies an edit patch to the row at `rowNumber` and recomputes all subsequent balances.
 * Does not mutate the input `rows` array or its row objects.
 *
 * @param {Array<Object>} rows
 * @param {number} rowNumber
 * @param {{ date: string, deductionPaise: number, additionPaise: number, description: string }} patch
 * @returns {{ rows: Array<Object>, firstChangedRow: number, newLastRow: number, currentBalancePaise: number }}
 */
export function applyEdit(rows, rowNumber, patch) {
  const index = validateAndFindTargetIndex(rows, rowNumber);
  if (!patch || typeof patch !== 'object') {
    throw new TypeError('patch must be an object');
  }

  const newRows = rows.map((r) => ({ ...r }));
  newRows[index] = {
    ...newRows[index],
    date: patch.date,
    deductionPaise: patch.deductionPaise,
    additionPaise: patch.additionPaise,
    description: patch.description,
  };

  recomputeChainFrom(newRows, index);

  const lastRow = newRows[newRows.length - 1];
  return {
    rows: newRows,
    firstChangedRow: rowNumber,
    newLastRow: lastRow.rowNumber,
    currentBalancePaise: lastRow.newBalancePaise,
  };
}

/**
 * Deletes the row at `rowNumber`, shifts subsequent `rowNumber` values, and recomputes balances.
 * Does not mutate the input `rows` array or its row objects.
 *
 * @param {Array<Object>} rows
 * @param {number} rowNumber
 * @returns {{ rows: Array<Object>, firstChangedRow: number, newLastRow: number, currentBalancePaise: number }}
 */
export function applyDelete(rows, rowNumber) {
  const index = validateAndFindTargetIndex(rows, rowNumber);
  const newRows = rows.filter((_, i) => i !== index).map((r) => ({ ...r }));

  for (let i = index; i < newRows.length; i += 1) {
    newRows[i].rowNumber = newRows[i - 1].rowNumber + 1;
  }

  recomputeChainFrom(newRows, index);

  const lastRow = newRows[newRows.length - 1];
  return {
    rows: newRows,
    firstChangedRow: rowNumber,
    newLastRow: lastRow.rowNumber,
    currentBalancePaise: lastRow.newBalancePaise,
  };
}
