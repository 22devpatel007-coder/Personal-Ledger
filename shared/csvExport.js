const UTF8_BOM = '\uFEFF';
const CRLF = '\r\n';
const CSV_HEADER = 'date,deduction,addition,description,balance';
const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const NEEDS_QUOTE_RE = /[,"\r\n]/;

/**
 * Prepends a single quote to descriptions starting with spreadsheet formula triggers.
 * @param {unknown} value
 * @returns {string}
 */
function sanitizeDescription(value) {
  const str = value === null || value === undefined ? '' : String(value);
  return FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
}

/**
 * Escapes a single CSV field according to RFC-4180.
 * @param {unknown} value
 * @returns {string}
 */
function escapeCsvField(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (!NEEDS_QUOTE_RE.test(str)) {
    return str;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Formats an integer paise amount as a 2-decimal rupee string.
 * @param {unknown} paise
 * @returns {string}
 */
function formatPaise(paise) {
  if (typeof paise !== 'number' || !Number.isFinite(paise)) {
    return '';
  }
  return (paise / 100).toFixed(2);
}

/**
 * Builds an RFC-4180 CSV string (with UTF-8 BOM and CRLF line endings) from ledger rows.
 * Excludes opening rows, orders oldest first, and guards descriptions against formula injection.
 * @param {Array<{
 *   id?: string,
 *   isOpening?: boolean,
 *   date?: string,
 *   deductionPaise?: number,
 *   additionPaise?: number,
 *   description?: string,
 *   balancePaise?: number
 * }>} rows
 * @returns {string}
 */
export function buildCsv(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const dataRows = list
    .filter((row) => row && !row.isOpening && row.id !== 'OPENING')
    .sort((a, b) => {
      const da = String(a.date ?? '');
      const db = String(b.date ?? '');
      if (da < db) return -1;
      if (da > db) return 1;
      return 0;
    });

  const lines = [CSV_HEADER];

  for (const row of dataRows) {
    const fields = [
      escapeCsvField(row.date ?? ''),
      escapeCsvField(formatPaise(row.deductionPaise ?? 0)),
      escapeCsvField(formatPaise(row.additionPaise ?? 0)),
      escapeCsvField(sanitizeDescription(row.description ?? '')),
      escapeCsvField(formatPaise(row.balancePaise)),
    ];
    lines.push(fields.join(','));
  }

  return `${UTF8_BOM}${lines.join(CRLF)}${CRLF}`;
}
