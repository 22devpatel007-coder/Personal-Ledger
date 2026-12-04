export const LEDGER_SOFT_LIMIT_ROWS = 5000; // PLACEHOLDER — set from H-G10-2
export const LEDGER_WARN_RATIO = 0.8;
export const REWRITE_LIMIT_ROWS = 2000; // PLACEHOLDER — set from H-G10-2
export const MAX_LEDGERS = 20;

/**
 * Compute warning and full-capacity flags for a ledger's current row count.
 * Non-finite or negative inputs are normalized to 0.
 *
 * @param {number} rowCount
 * @returns {{ rowCount: number, softLimit: number, warn: boolean, full: boolean }}
 */
export function ledgerLimitState(rowCount) {
  const safeCount =
    Number.isFinite(rowCount) && rowCount > 0 ? Math.trunc(rowCount) : 0;

  return {
    rowCount: safeCount,
    softLimit: LEDGER_SOFT_LIMIT_ROWS,
    warn: safeCount >= LEDGER_WARN_RATIO * LEDGER_SOFT_LIMIT_ROWS,
    full: safeCount >= LEDGER_SOFT_LIMIT_ROWS,
  };
}
