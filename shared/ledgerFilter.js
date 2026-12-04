import { isValidISODate } from './validation.js';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_REGEX = /[\x00-\x1f\x7f]/;

/**
 * Reads a raw parameter value from URLSearchParams or a plain object.
 * @param {URLSearchParams|Record<string, unknown>|null|undefined} searchParams
 * @param {string} key
 * @returns {unknown}
 */
function readParam(searchParams, key) {
  if (!searchParams) {
    return undefined;
  }
  if (typeof searchParams.get === 'function') {
    return searchParams.get(key);
  }
  if (typeof searchParams === 'object') {
    return searchParams[key];
  }
  return undefined;
}

/**
 * Parses and validates history filter parameters (`date` and `q`).
 * Empty or whitespace-only values are ignored (treated as `null`).
 *
 * @param {URLSearchParams|Record<string, unknown>|null|undefined} searchParams
 * @returns {{ ok: true, value: { date: string|null, q: string|null } } | { ok: false, errors: Array<{ field: string, message: string }> }}
 */
export function parseHistoryFilter(searchParams) {
  const errors = [];

  let date = null;
  const rawDate = readParam(searchParams, 'date');
  if (rawDate !== null && rawDate !== undefined) {
    if (typeof rawDate !== 'string') {
      errors.push({ field: 'date', message: 'Enter a valid date' });
    } else {
      const trimmedDate = rawDate.trim();
      if (trimmedDate.length > 0) {
        if (!isValidISODate(trimmedDate)) {
          errors.push({ field: 'date', message: 'Enter a valid date' });
        } else {
          date = trimmedDate;
        }
      }
    }
  }

  let q = null;
  const rawQ = readParam(searchParams, 'q');
  if (rawQ !== null && rawQ !== undefined) {
    if (typeof rawQ !== 'string') {
      errors.push({ field: 'q', message: 'Search text must be 1 to 50 characters' });
    } else {
      const trimmedQ = rawQ.trim();
      if (trimmedQ.length > 0) {
        if (trimmedQ.length > 50 || CONTROL_CHARS_REGEX.test(trimmedQ)) {
          errors.push({ field: 'q', message: 'Search text must be 1 to 50 characters' });
        } else {
          q = trimmedQ;
        }
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, value: { date, q } };
}

/**
 * Filters parsed ledger rows by exact `date` and/or case-insensitive literal substring `q`
 * on `row.description`. Returns a new array without mutating `rows`, preserving order.
 *
 * @param {Array<{ date?: string, description?: string }>} rows
 * @param {{ date?: string|null, q?: string|null }} [options]
 * @returns {Array<{ date?: string, description?: string }>}
 */
export function filterRows(rows, options = {}) {
  if (!Array.isArray(rows)) {
    return [];
  }

  const { date = null, q = null } = options || {};
  const hasDate = typeof date === 'string' && date.length > 0;
  const hasQ = typeof q === 'string' && q.length > 0;

  if (!hasDate && !hasQ) {
    return rows.slice();
  }

  const needle = hasQ ? q.toLowerCase() : null;

  return rows.filter((row) => {
    if (hasDate && row?.date !== date) {
      return false;
    }
    if (needle !== null) {
      const desc = String(row?.description ?? '').toLowerCase();
      if (!desc.includes(needle)) {
        return false;
      }
    }
    return true;
  });
}
