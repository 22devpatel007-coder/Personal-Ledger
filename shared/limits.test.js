import { describe, it, expect } from 'vitest';
import {
  LEDGER_SOFT_LIMIT_ROWS,
  LEDGER_WARN_RATIO,
  REWRITE_LIMIT_ROWS,
  MAX_LEDGERS,
  ledgerLimitState,
} from './limits.js';

describe('limits constants', () => {
  it('exports expected limit constants', () => {
    expect(LEDGER_SOFT_LIMIT_ROWS).toBe(5000);
    expect(LEDGER_WARN_RATIO).toBe(0.8);
    expect(REWRITE_LIMIT_ROWS).toBe(2000);
    expect(MAX_LEDGERS).toBe(20);
  });
});

describe('ledgerLimitState', () => {
  const warnThreshold = Math.ceil(LEDGER_WARN_RATIO * LEDGER_SOFT_LIMIT_ROWS);
  const belowWarn = Math.floor(LEDGER_WARN_RATIO * LEDGER_SOFT_LIMIT_ROWS) - 1;

  it('returns warn=false and full=false at 0 rows', () => {
    expect(ledgerLimitState(0)).toEqual({
      rowCount: 0,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: false,
      full: false,
    });
  });

  it('returns warn=false and full=false just below 80% (79%)', () => {
    expect(ledgerLimitState(belowWarn)).toEqual({
      rowCount: belowWarn,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: false,
      full: false,
    });
  });

  it('returns warn=true and full=false at 80%', () => {
    expect(ledgerLimitState(warnThreshold)).toEqual({
      rowCount: warnThreshold,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: true,
      full: false,
    });
  });

  it('returns warn=true and full=false at 99% (softLimit - 1)', () => {
    const count = LEDGER_SOFT_LIMIT_ROWS - 1;
    expect(ledgerLimitState(count)).toEqual({
      rowCount: count,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: true,
      full: false,
    });
  });

  it('returns warn=true and full=true at 100% (softLimit)', () => {
    expect(ledgerLimitState(LEDGER_SOFT_LIMIT_ROWS)).toEqual({
      rowCount: LEDGER_SOFT_LIMIT_ROWS,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: true,
      full: true,
    });
  });

  it('returns warn=true and full=true above 100%', () => {
    const count = LEDGER_SOFT_LIMIT_ROWS + 250;
    expect(ledgerLimitState(count)).toEqual({
      rowCount: count,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: true,
      full: true,
    });
  });

  it('normalizes negative, fractional, and non-finite inputs safely', () => {
    const zeroState = {
      rowCount: 0,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: false,
      full: false,
    };

    expect(ledgerLimitState(-10)).toEqual(zeroState);
    expect(ledgerLimitState(NaN)).toEqual(zeroState);
    expect(ledgerLimitState(Infinity)).toEqual(zeroState);
    expect(ledgerLimitState(-Infinity)).toEqual(zeroState);
    expect(ledgerLimitState(undefined)).toEqual(zeroState);
    expect(ledgerLimitState(null)).toEqual(zeroState);
    expect(ledgerLimitState('5000')).toEqual(zeroState);

    expect(ledgerLimitState(4000.9)).toEqual({
      rowCount: 4000,
      softLimit: LEDGER_SOFT_LIMIT_ROWS,
      warn: true,
      full: false,
    });
  });
});
