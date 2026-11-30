import { MAX_AMOUNT_PAISE, parseRupeesToPaise, MoneyError } from './money.js';

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const IDEMPOTENCY_KEY_REGEX = /^[A-Za-z0-9-]{16,64}$/;

export function isValidISODate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return false;
  }
  const [y, m, d] = s.split('-').map(Number);
  if (m < 1 || m > 12) {
    return false;
  }
  const isLeap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return d >= 1 && d <= daysInMonth[m - 1];
}

function getMaxDateISO(todayISO) {
  let ty, tm, td;
  const isoStr = typeof todayISO === 'string' ? todayISO.trim() : '';
  if (isValidISODate(isoStr)) {
    [ty, tm, td] = isoStr.split('-').map(Number);
  } else {
    const now = new Date();
    ty = now.getFullYear();
    tm = now.getMonth() + 1;
    td = now.getDate();
  }
  const maxD = new Date(ty, tm - 1, td + 366);
  const y = String(maxD.getFullYear()).padStart(4, '0');
  const m = String(maxD.getMonth() + 1).padStart(2, '0');
  const d = String(maxD.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function validateDateInput(date, todayISO, errors) {
  if (typeof date !== 'string' || !isValidISODate(date)) {
    errors.push({ field: 'date', message: 'Enter a valid date' });
    return;
  }
  const maxISO = getMaxDateISO(todayISO);
  if (date < '2000-01-01' || date > maxISO) {
    errors.push({ field: 'date', message: 'Enter a valid date' });
  }
}

function validateDescriptionInput(rawDescription, errors) {
  if (rawDescription === null || rawDescription === undefined) {
    return '';
  }
  if (typeof rawDescription !== 'string') {
    errors.push({
      field: 'description',
      message: 'Description must be 200 characters or fewer'
    });
    return '';
  }
  const trimmed = rawDescription.trim();
  if (trimmed.length > 200) {
    errors.push({
      field: 'description',
      message: 'Description must be 200 characters or fewer'
    });
    return trimmed;
  }
  if (CONTROL_CHARS_REGEX.test(trimmed)) {
    errors.push({
      field: 'description',
      message: 'Description contains invalid characters'
    });
    return trimmed;
  }
  return trimmed;
}

export function validateTransactionInput(raw, options = {}) {
  const { todayISO } = options || {};
  const errors = [];

  const target = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};

  // date
  validateDateInput(target.date, todayISO, errors);

  // deductionPaise & additionPaise
  let deductionPaise = target.deductionPaise;
  let hasDeductionError = false;
  if (deductionPaise === undefined || deductionPaise === null) {
    deductionPaise = 0;
  } else if (!Number.isSafeInteger(deductionPaise) || deductionPaise < 0) {
    hasDeductionError = true;
    errors.push({ field: 'deduction', message: 'Enter a valid amount' });
  } else if (deductionPaise > MAX_AMOUNT_PAISE) {
    hasDeductionError = true;
    errors.push({ field: 'deduction', message: 'Amount is too large' });
  }

  let additionPaise = target.additionPaise;
  let hasAdditionError = false;
  if (additionPaise === undefined || additionPaise === null) {
    additionPaise = 0;
  } else if (!Number.isSafeInteger(additionPaise) || additionPaise < 0) {
    hasAdditionError = true;
    errors.push({ field: 'addition', message: 'Enter a valid amount' });
  } else if (additionPaise > MAX_AMOUNT_PAISE) {
    hasAdditionError = true;
    errors.push({ field: 'addition', message: 'Amount is too large' });
  }

  if (!hasDeductionError && !hasAdditionError) {
    if (deductionPaise === 0 && additionPaise === 0) {
      errors.push({ field: 'addition', message: 'Enter a deduction or an addition' });
    }
  }

  // description
  const description = validateDescriptionInput(target.description, errors);

  // idempotencyKey
  if (
    typeof target.idempotencyKey !== 'string' ||
    !IDEMPOTENCY_KEY_REGEX.test(target.idempotencyKey)
  ) {
    errors.push({ field: 'idempotencyKey', message: 'Invalid request key' });
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      date: target.date,
      deductionPaise,
      additionPaise,
      description,
      idempotencyKey: target.idempotencyKey
    }
  };
}

export function parseDraft(draft, options = {}) {
  const { todayISO } = options || {};
  const errors = [];

  const target = draft && typeof draft === 'object' && !Array.isArray(draft) ? draft : {};

  // date
  validateDateInput(target.date, todayISO, errors);

  // deduction & addition
  let deductionPaise = 0;
  let hasDeductionError = false;
  try {
    deductionPaise = parseRupeesToPaise(target.deduction);
  } catch (err) {
    hasDeductionError = true;
    if (err instanceof MoneyError && err.code === 'AMOUNT_TOO_LARGE') {
      errors.push({ field: 'deduction', message: 'Amount is too large' });
    } else {
      errors.push({ field: 'deduction', message: 'Enter a valid amount' });
    }
  }

  let additionPaise = 0;
  let hasAdditionError = false;
  try {
    additionPaise = parseRupeesToPaise(target.addition);
  } catch (err) {
    hasAdditionError = true;
    if (err instanceof MoneyError && err.code === 'AMOUNT_TOO_LARGE') {
      errors.push({ field: 'addition', message: 'Amount is too large' });
    } else {
      errors.push({ field: 'addition', message: 'Enter a valid amount' });
    }
  }

  if (!hasDeductionError && !hasAdditionError) {
    if (deductionPaise === 0 && additionPaise === 0) {
      errors.push({ field: 'addition', message: 'Enter a deduction or an addition' });
    }
  }

  // description
  const description = validateDescriptionInput(target.description, errors);

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    value: {
      date: target.date,
      deductionPaise,
      additionPaise,
      description
    }
  };
}
