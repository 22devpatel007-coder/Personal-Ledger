import { parseCsv, CsvError } from './csv.js';
import { parseRupeesToPaise, calculateBalance, MoneyError } from './money.js';
import { validateTransactionInput } from './validation.js';

const MAX_IMPORT_CSV_ROWS = 100000;
const MAX_ERRORS = 50;
const MAX_CHUNK_ROWS = 500;
const BATCH_ID_REGEX = /^[a-f0-9]{12}$/;
const DMY_DATE_REGEX = /^(\d{2})[/-](\d{2})[/-](\d{4})$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const HEADER_ALIASES = {
  date: 'date',
  deduction: 'deduction',
  debit: 'deduction',
  addition: 'addition',
  credit: 'addition',
  description: 'description',
  about: 'description',
  note: 'description',
  balance: 'balance',
  'new balance': 'balance',
};

function emptyStats() {
  return { count: 0, totalAdditionsPaise: 0, totalDeductionsPaise: 0 };
}

function mapHeaders(headerRow) {
  const cols = {
    date: -1,
    deduction: -1,
    addition: -1,
    description: -1,
    balance: -1,
  };

  for (let i = 0; i < headerRow.length; i++) {
    const normalized = String(headerRow[i] ?? '').trim().toLowerCase();
    const canonical = HEADER_ALIASES[normalized];
    if (canonical && cols[canonical] === -1) {
      cols[canonical] = i;
    }
  }

  return cols;
}

function normalizeDateString(raw) {
  if (typeof raw !== 'string') {
    return '';
  }
  const trimmed = raw.trim();
  if (ISO_DATE_REGEX.test(trimmed)) {
    return trimmed;
  }
  const match = DMY_DATE_REGEX.exec(trimmed);
  if (match) {
    return `${match[3]}-${match[2]}-${match[1]}`;
  }
  return trimmed;
}

function parseCleanedAmount(raw, field, line, errors) {
  if (raw === undefined || raw === null) {
    return { paise: 0, ok: true };
  }
  const cleaned = String(raw).replace(/[₹,\s]/g, '');
  if (cleaned === '') {
    return { paise: 0, ok: true };
  }
  try {
    return { paise: parseRupeesToPaise(cleaned), ok: true };
  } catch (err) {
    if (errors.length < MAX_ERRORS) {
      const message =
        err instanceof MoneyError && err.code === 'AMOUNT_TOO_LARGE'
          ? 'Amount is too large'
          : 'Enter a valid amount';
      errors.push({ line, field, message });
    }
    return { paise: 0, ok: false };
  }
}

function parseOptionalBalance(raw) {
  if (raw === undefined || raw === null) {
    return { present: false, paise: undefined, invalid: false };
  }
  const cleaned = String(raw).replace(/[₹,\s]/g, '');
  if (cleaned === '') {
    return { present: false, paise: undefined, invalid: false };
  }
  try {
    return { present: true, paise: parseRupeesToPaise(cleaned), invalid: false };
  } catch {
    return { present: true, paise: undefined, invalid: true };
  }
}

/**
 * Parses, normalizes, and validates a CSV string for transaction import.
 * @param {string} text
 * @param {{ todayISO?: string }} [options]
 * @returns {{
 *   ok: boolean,
 *   rows: Array<{ line: number, date: string, deductionPaise: number, additionPaise: number, description: string, balancePaise?: number }>,
 *   errors: Array<{ line: number, field: string, message: string }>,
 *   warnings: Array<{ line: number, field: string, message: string, expectedPaise?: number, actualPaise?: number }>,
 *   stats: { count: number, totalAdditionsPaise: number, totalDeductionsPaise: number }
 * }}
 */
export function mapAndValidateCsv(text, { todayISO } = {}) {
  let parsed;
  try {
    parsed = parseCsv(text, { maxRows: MAX_IMPORT_CSV_ROWS });
  } catch (err) {
    const message = err instanceof CsvError ? err.message : 'Malformed CSV';
    return {
      ok: false,
      rows: [],
      errors: [{ line: 1, field: 'file', message }],
      warnings: [],
      stats: emptyStats(),
    };
  }

  if (parsed.rows.length < 2) {
    return {
      ok: false,
      rows: [],
      errors: [{ line: 1, field: 'file', message: 'CSV has no data rows' }],
      warnings: [],
      stats: emptyStats(),
    };
  }

  const cols = mapHeaders(parsed.rows[0]);
  const headerErrors = [];
  if (cols.date === -1) {
    headerErrors.push({ line: 1, field: 'date', message: 'Missing required "date" column' });
  }
  if (cols.deduction === -1 && cols.addition === -1) {
    headerErrors.push({
      line: 1,
      field: 'file',
      message: 'Missing required "deduction" or "addition" column',
    });
  }
  if (headerErrors.length > 0) {
    return {
      ok: false,
      rows: [],
      errors: headerErrors,
      warnings: [],
      stats: emptyStats(),
    };
  }

  const errors = [];
  const warnings = [];
  const rows = [];
  let totalAdditionsPaise = 0;
  let totalDeductionsPaise = 0;
  let prevDate = null;
  let prevBalancePaise = null;

  for (let i = 1; i < parsed.rows.length; i++) {
    if (errors.length >= MAX_ERRORS) {
      break;
    }
    const rawRow = parsed.rows[i];
    const line = i + 1;

    const date = normalizeDateString(rawRow[cols.date]);
    const ded =
      cols.deduction !== -1
        ? parseCleanedAmount(rawRow[cols.deduction], 'deduction', line, errors)
        : { paise: 0, ok: true };
    const add =
      cols.addition !== -1
        ? parseCleanedAmount(rawRow[cols.addition], 'addition', line, errors)
        : { paise: 0, ok: true };
    const description = cols.description !== -1 ? (rawRow[cols.description] ?? '') : '';

    const amountParseFailed = !ded.ok || !add.ok;
    const validation = validateTransactionInput(
      {
        date,
        deductionPaise: ded.ok ? ded.paise : 1,
        additionPaise: add.ok ? add.paise : 1,
        description,
        idempotencyKey: 'imp-000000000000-000000',
      },
      { todayISO }
    );

    if (!validation.ok) {
      for (const err of validation.errors) {
        if (amountParseFailed && err.message === 'Enter a deduction or an addition') {
          continue;
        }
        if (errors.length >= MAX_ERRORS) {
          break;
        }
        errors.push({ line, field: err.field, message: err.message });
      }
      continue;
    }

    if (amountParseFailed) {
      continue;
    }

    const val = validation.value;

    if (prevDate !== null && val.date < prevDate) {
      warnings.push({
        line,
        field: 'date',
        message: 'Dates are not in ascending order',
      });
    }
    prevDate = val.date;

    const bal = cols.balance !== -1 ? parseOptionalBalance(rawRow[cols.balance]) : { present: false };
    if (bal.present && !bal.invalid) {
      if (prevBalancePaise !== null) {
        const expectedPaise = calculateBalance(
          prevBalancePaise,
          val.deductionPaise,
          val.additionPaise
        );
        if (expectedPaise !== bal.paise) {
          warnings.push({
            line,
            field: 'balance',
            expectedPaise,
            actualPaise: bal.paise,
            message: `Balance mismatch: expected ${expectedPaise}, got ${bal.paise}`,
          });
        }
      }
      prevBalancePaise = bal.paise;
    } else if (bal.present && bal.invalid) {
      warnings.push({
        line,
        field: 'balance',
        message: 'Could not parse balance value',
      });
      if (prevBalancePaise !== null) {
        prevBalancePaise = calculateBalance(
          prevBalancePaise,
          val.deductionPaise,
          val.additionPaise
        );
      }
    } else if (prevBalancePaise !== null) {
      prevBalancePaise = calculateBalance(
        prevBalancePaise,
        val.deductionPaise,
        val.additionPaise
      );
    }

    totalAdditionsPaise += val.additionPaise;
    totalDeductionsPaise += val.deductionPaise;

    const rowOut = {
      line,
      date: val.date,
      deductionPaise: val.deductionPaise,
      additionPaise: val.additionPaise,
      description: val.description,
    };
    if (bal.present && !bal.invalid) {
      rowOut.balancePaise = bal.paise;
    }
    rows.push(rowOut);
  }

  if (errors.length > 0) {
    return {
      ok: false,
      rows: [],
      errors,
      warnings: [],
      stats: emptyStats(),
    };
  }

  return {
    ok: true,
    rows,
    errors: [],
    warnings,
    stats: {
      count: rows.length,
      totalAdditionsPaise,
      totalDeductionsPaise,
    },
  };
}

/**
 * Validates an import chunk payload received by the server import endpoint.
 * @param {unknown} raw
 * @param {{ todayISO?: string }} [options]
 * @returns {{ ok: true, value: { batchId: string, startIndex: number, afterRow: number, rows: Array<object> } } | { ok: false, errors: Array<{ field: string, message: string, index?: number }> }}
 */
export function validateImportChunk(raw, { todayISO } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      errors: [{ field: 'body', message: 'Invalid import chunk' }],
    };
  }

  const errors = [];

  if (typeof raw.batchId !== 'string' || !BATCH_ID_REGEX.test(raw.batchId)) {
    errors.push({ field: 'batchId', message: 'Invalid batchId' });
  }
  if (!Number.isSafeInteger(raw.startIndex) || raw.startIndex < 0) {
    errors.push({ field: 'startIndex', message: 'Invalid startIndex' });
  }
  if (!Number.isSafeInteger(raw.afterRow) || raw.afterRow < 2) {
    errors.push({ field: 'afterRow', message: 'Invalid afterRow' });
  }
  if (!Array.isArray(raw.rows) || raw.rows.length < 1 || raw.rows.length > MAX_CHUNK_ROWS) {
    errors.push({ field: 'rows', message: 'rows must be an array of 1 to 500 items' });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const validatedRows = [];
  for (let i = 0; i < raw.rows.length; i++) {
    if (errors.length >= MAX_ERRORS) {
      break;
    }
    const item = raw.rows[i];
    const rowObj = item && typeof item === 'object' && !Array.isArray(item) ? item : {};
    const idempotencyKey = `imp-${raw.batchId}-${String(raw.startIndex + i).padStart(6, '0')}`;
    const res = validateTransactionInput({ ...rowObj, idempotencyKey }, { todayISO });
    if (!res.ok) {
      for (const err of res.errors) {
        if (errors.length >= MAX_ERRORS) {
          break;
        }
        errors.push({ index: i, field: err.field, message: err.message });
      }
    } else {
      validatedRows.push(res.value);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      batchId: raw.batchId,
      startIndex: raw.startIndex,
      afterRow: raw.afterRow,
      rows: validatedRows,
    },
  };
}
