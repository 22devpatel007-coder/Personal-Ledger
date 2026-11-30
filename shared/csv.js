/**
 * Error thrown by {@link parseCsv} when CSV input is malformed or exceeds row limits.
 */
export class CsvError extends Error {
  /**
   * @param {'TOO_MANY_ROWS' | 'MALFORMED'} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = 'CsvError';
    this.code = code;
  }
}

const CANDIDATE_DELIMITERS = [',', ';', '\t'];

/**
 * Auto-detects the delimiter from the first non-empty logical line.
 * Counts occurrences outside quotes and picks the highest count (> 0), defaulting to ','.
 * @param {string} text
 * @returns {string}
 */
function detectDelimiter(text) {
  const len = text.length;
  let i = 0;

  // Skip leading blank lines (whitespace-only lines)
  while (i < len) {
    let lineStart = i;
    let hasNonSpace = false;
    while (i < len && text[i] !== '\n' && text[i] !== '\r') {
      if (text[i] !== ' ' && text[i] !== '\t') {
        hasNonSpace = true;
      }
      i++;
    }
    if (hasNonSpace) {
      i = lineStart;
      break;
    }
    if (i < len && text[i] === '\r') i++;
    if (i < len && text[i] === '\n') i++;
  }

  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;

  while (i < len) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && i + 1 < len && text[i + 1] === '"') {
        i += 2;
        continue;
      }
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (ch === '\r' || ch === '\n') {
        break;
      }
      if (ch === ',' || ch === ';' || ch === '\t') {
        counts[ch]++;
      }
    }
    i++;
  }

  let best = ',';
  let bestCount = 0;
  for (const delim of CANDIDATE_DELIMITERS) {
    if (counts[delim] > bestCount) {
      bestCount = counts[delim];
      best = delim;
    }
  }
  return best;
}

/**
 * Parses RFC-4180 CSV text with auto-detected delimiter (`,`, `;`, or `\t`).
 * @param {string} text
 * @param {{ maxRows?: number }} [options]
 * @returns {{ delimiter: string, rows: string[][] }}
 */
export function parseCsv(text, { maxRows = 100000 } = {}) {
  if (typeof text !== 'string') {
    throw new CsvError('MALFORMED', 'Malformed CSV');
  }

  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  if (text.length === 0) {
    return { delimiter: ',', rows: [] };
  }

  const delimiter = detectDelimiter(text);
  const rows = [];
  const len = text.length;

  let currentRow = [];
  let field = '';
  // States: 0 = atFieldStart, 1 = inUnquotedField, 2 = inQuotedField, 3 = afterClosingQuote
  let state = 0;

  const pushRow = () => {
    currentRow.push(field);
    field = '';
    state = 0;
    const isBlank = currentRow.every((cell) => cell.trim() === '');
    if (!isBlank) {
      rows.push(currentRow);
      if (rows.length - 1 > maxRows) {
        throw new CsvError('TOO_MANY_ROWS', 'Too many rows');
      }
    }
    currentRow = [];
  };

  for (let i = 0; i < len; i++) {
    const ch = text[i];

    if (state === 2) {
      if (ch === '"') {
        if (i + 1 < len && text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          state = 3;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (state === 3) {
      if (ch === delimiter) {
        currentRow.push(field);
        field = '';
        state = 0;
      } else if (ch === '\r') {
        if (i + 1 < len && text[i + 1] === '\n') {
          i++;
        }
        pushRow();
      } else if (ch === '\n') {
        pushRow();
      } else {
        throw new CsvError('MALFORMED', 'Malformed CSV');
      }
      continue;
    }

    // state === 0 (atFieldStart) or state === 1 (inUnquotedField)
    if (ch === '"') {
      if (state === 0) {
        state = 2;
      } else {
        throw new CsvError('MALFORMED', 'Malformed CSV');
      }
    } else if (ch === delimiter) {
      currentRow.push(field);
      field = '';
      state = 0;
    } else if (ch === '\r') {
      if (i + 1 < len && text[i + 1] === '\n') {
        i++;
      }
      pushRow();
    } else if (ch === '\n') {
      pushRow();
    } else {
      field += ch;
      state = 1;
    }
  }

  if (state === 2) {
    throw new CsvError('MALFORMED', 'Malformed CSV');
  }

  if (currentRow.length > 0 || field.length > 0 || state === 3) {
    pushRow();
  }

  return { delimiter, rows };
}
