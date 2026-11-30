export const MAX_AMOUNT_PAISE = 1000000000;

export class MoneyError extends Error {
  code;

  constructor(code, message) {
    super(message || code);
    this.name = 'MoneyError';
    this.code = code;
  }
}

const RUPEES_REGEX = /^\d+(\.\d{1,2})?$/;

export function parseRupeesToPaise(input) {
  if (input === null || input === undefined) {
    return 0;
  }

  let str;
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) {
      throw new MoneyError('INVALID_AMOUNT');
    }
    str = String(input);
  } else if (typeof input === 'string') {
    str = input.trim();
    if (str === '') {
      return 0;
    }
  } else {
    throw new MoneyError('INVALID_AMOUNT');
  }

  if (!RUPEES_REGEX.test(str)) {
    throw new MoneyError('INVALID_AMOUNT');
  }

  const [intStr, fracStr = ''] = str.split('.');
  const intPart = Number(intStr);
  const fracPart = Number(fracStr.padEnd(2, '0'));
  const totalPaise = intPart * 100 + fracPart;

  if (totalPaise > MAX_AMOUNT_PAISE) {
    throw new MoneyError('AMOUNT_TOO_LARGE');
  }

  return totalPaise;
}

export function calculateBalance(prevPaise, dedPaise, addPaise) {
  if (
    !Number.isSafeInteger(prevPaise) ||
    !Number.isSafeInteger(dedPaise) ||
    !Number.isSafeInteger(addPaise)
  ) {
    throw new TypeError('amounts must be safe integers');
  }
  return prevPaise - dedPaise + addPaise;
}

export function rupeesNumberToPaise(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new MoneyError('INVALID_AMOUNT');
  }
  return Math.round(n * 100);
}

export function paiseToRupeesNumber(paise) {
  if (!Number.isSafeInteger(paise)) {
    throw new TypeError('paise must be a safe integer');
  }
  return Number((paise / 100).toFixed(2));
}
