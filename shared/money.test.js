import { describe, it, expect } from 'vitest';
import {
  MAX_AMOUNT_PAISE,
  MoneyError,
  parseRupeesToPaise,
  calculateBalance,
  rupeesNumberToPaise,
  paiseToRupeesNumber,
} from './money.js';

function expectMoneyError(fn, expectedCode) {
  let threw = false;
  try {
    fn();
  } catch (err) {
    threw = true;
    expect(err).toBeInstanceOf(MoneyError);
    expect(err.code).toBe(expectedCode);
  }
  expect(threw).toBe(true);
}

describe('calculateBalance', () => {
  it('correctly calculates the PRD calculation table rows', () => {
    // Row 1: (1222900, 0, 400000 -> 1622900)
    expect(calculateBalance(1222900, 0, 400000)).toBe(1622900);
    // Row 2: (1622900, 30000, 400000 -> 1992900)
    expect(calculateBalance(1622900, 30000, 400000)).toBe(1992900);
    // Row 3: (1992900, 50000, 400000 -> 2342900)
    expect(calculateBalance(1992900, 50000, 400000)).toBe(2342900);
    // Row 4: (2342900, 0, 250000 -> 2592900)
    expect(calculateBalance(2342900, 0, 250000)).toBe(2592900);
    // Row 5: (2592900, 100000, 0 -> 2492900)
    expect(calculateBalance(2592900, 100000, 0)).toBe(2492900);
  });

  it('allows negative results', () => {
    expect(calculateBalance(10000, 50000, 0)).toBe(-40000);
  });

  it('throws TypeError on non-safe-integer arguments', () => {
    const invalidInputs = [1.5, '5', NaN, null, undefined, Infinity, -Infinity, true, {}, []];

    for (const input of invalidInputs) {
      expect(() => calculateBalance(input, 0, 0)).toThrow(TypeError);
      expect(() => calculateBalance(0, input, 0)).toThrow(TypeError);
      expect(() => calculateBalance(0, 0, input)).toThrow(TypeError);
    }
  });
});

describe('parseRupeesToPaise', () => {
  it('parses valid inputs to paise correctly', () => {
    expect(parseRupeesToPaise('')).toBe(0);
    expect(parseRupeesToPaise('  ')).toBe(0);
    expect(parseRupeesToPaise(null)).toBe(0);
    expect(parseRupeesToPaise(undefined)).toBe(0);
    expect(parseRupeesToPaise('500')).toBe(50000);
    expect(parseRupeesToPaise('500.5')).toBe(50050);
    expect(parseRupeesToPaise('0.01')).toBe(1);
    expect(parseRupeesToPaise('0')).toBe(0);
    expect(parseRupeesToPaise(19929)).toBe(1992900);
    expect(parseRupeesToPaise('10000000')).toBe(1000000000);
    expect(parseRupeesToPaise('10000000')).toBe(MAX_AMOUNT_PAISE);
  });

  it('throws MoneyError with code INVALID_AMOUNT for invalid inputs', () => {
    const invalidInputs = [
      '-5',
      '1,000',
      '5.123',
      'abc',
      '1e3',
      '.',
      '5.',
      0.1 + 0.2,
      NaN,
      Infinity,
      -Infinity,
      {},
      [],
    ];

    for (const input of invalidInputs) {
      expectMoneyError(() => parseRupeesToPaise(input), 'INVALID_AMOUNT');
    }
  });

  it('throws MoneyError with code AMOUNT_TOO_LARGE when amount exceeds MAX_AMOUNT_PAISE', () => {
    expectMoneyError(() => parseRupeesToPaise('10000000.01'), 'AMOUNT_TOO_LARGE');
    expectMoneyError(() => parseRupeesToPaise('10000001'), 'AMOUNT_TOO_LARGE');
  });
});

describe('paiseToRupeesNumber', () => {
  it('converts safe integer paise to rupees number', () => {
    expect(paiseToRupeesNumber(1992900)).toBe(19929);
    expect(paiseToRupeesNumber(0)).toBe(0);
    expect(paiseToRupeesNumber(50050)).toBe(500.5);
    expect(paiseToRupeesNumber(1)).toBe(0.01);
  });

  it('throws TypeError on non-safe-integer inputs', () => {
    const invalidInputs = [1.5, '100', NaN, null, undefined, Infinity, -Infinity, true, {}, []];

    for (const input of invalidInputs) {
      expect(() => paiseToRupeesNumber(input)).toThrow(TypeError);
    }
  });
});

describe('rupeesNumberToPaise', () => {
  it('converts finite number rupees to paise', () => {
    expect(rupeesNumberToPaise(19929.1)).toBe(1992910);
    expect(rupeesNumberToPaise(0)).toBe(0);
    expect(rupeesNumberToPaise(500)).toBe(50000);
    expect(rupeesNumberToPaise(0.01)).toBe(1);
  });

  it('throws MoneyError with code INVALID_AMOUNT on NaN or non-finite inputs', () => {
    const invalidInputs = [NaN, Infinity, -Infinity, '100', null, undefined, {}, []];

    for (const input of invalidInputs) {
      expectMoneyError(() => rupeesNumberToPaise(input), 'INVALID_AMOUNT');
    }
  });
});
