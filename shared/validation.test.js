import { describe, it, expect } from 'vitest';
import {
  isValidISODate,
  validateTransactionInput,
  parseDraft,
} from './validation.js';

describe('isValidISODate', () => {
  it('returns true for valid ISO calendar dates', () => {
    expect(isValidISODate('2026-02-01')).toBe(true);
    expect(isValidISODate('2026-12-31')).toBe(true);
    expect(isValidISODate('2000-01-01')).toBe(true);
    expect(isValidISODate('2024-02-29')).toBe(true); // Leap year
    expect(isValidISODate('2000-02-29')).toBe(true); // Century leap year
  });

  it('returns false for invalid calendar dates (e.g. 2026-02-30, 2026-04-31)', () => {
    expect(isValidISODate('2026-02-30')).toBe(false);
    expect(isValidISODate('2026-04-31')).toBe(false);
    expect(isValidISODate('2023-02-29')).toBe(false); // Non-leap year
    expect(isValidISODate('1900-02-29')).toBe(false); // Non-leap century
    expect(isValidISODate('2026-02-00')).toBe(false);
  });

  it('returns false for invalid month numbers (e.g. 2026-13-01, 2026-00-10)', () => {
    expect(isValidISODate('2026-13-01')).toBe(false);
    expect(isValidISODate('2026-00-10')).toBe(false);
  });

  it('returns false for invalid date formats (e.g. 26-02-01, 2026/02/01)', () => {
    expect(isValidISODate('26-02-01')).toBe(false);
    expect(isValidISODate('2026-2-1')).toBe(false);
    expect(isValidISODate('2026/02/01')).toBe(false);
    expect(isValidISODate('01-02-2026')).toBe(false);
  });

  it('returns false for non-string, empty, or garbage input', () => {
    expect(isValidISODate('')).toBe(false);
    expect(isValidISODate('   ')).toBe(false);
    expect(isValidISODate('garbage')).toBe(false);
    expect(isValidISODate(null)).toBe(false);
    expect(isValidISODate(undefined)).toBe(false);
    expect(isValidISODate(20260201)).toBe(false);
    expect(isValidISODate({})).toBe(false);
    expect(isValidISODate([])).toBe(false);
  });
});

describe('Date range validation', () => {
  const baseValidServerTx = {
    date: '2026-02-01',
    deductionPaise: 50000,
    additionPaise: 0,
    description: 'Valid server tx',
    idempotencyKey: '0123456789abcdef',
  };

  const baseValidDraft = {
    date: '2026-02-01',
    deduction: '500',
    addition: '',
    description: 'Valid draft',
  };

  it('rejects dates prior to 2000-01-01 (e.g. 1999-12-31)', () => {
    const serverResult = validateTransactionInput({
      ...baseValidServerTx,
      date: '1999-12-31',
    });
    expect(serverResult.ok).toBe(false);
    expect(serverResult.errors).toEqual(
      expect.arrayContaining([{ field: 'date', message: 'Enter a valid date' }])
    );

    const draftResult = parseDraft({
      ...baseValidDraft,
      date: '1999-12-31',
    });
    expect(draftResult.ok).toBe(false);
    expect(draftResult.errors).toEqual(
      expect.arrayContaining([{ field: 'date', message: 'Enter a valid date' }])
    );
  });

  it('accepts date 2000-01-01 as lower boundary', () => {
    const serverResult = validateTransactionInput({
      ...baseValidServerTx,
      date: '2000-01-01',
    });
    expect(serverResult.ok).toBe(true);

    const draftResult = parseDraft({
      ...baseValidDraft,
      date: '2000-01-01',
    });
    expect(draftResult.ok).toBe(true);
  });

  it('given todayISO = 2026-02-01: today + 366 days is valid and today + 367 days is invalid', () => {
    const options = { todayISO: '2026-02-01' };
    // 2026 is non-leap (365 days):
    // 2026-02-01 + 366 days = 2027-02-02 (valid boundary)
    // 2026-02-01 + 367 days = 2027-02-03 (invalid)

    // today + 366 days -> valid
    const serverValid = validateTransactionInput(
      { ...baseValidServerTx, date: '2027-02-02' },
      options
    );
    expect(serverValid.ok).toBe(true);

    const draftValid = parseDraft(
      { ...baseValidDraft, date: '2027-02-02' },
      options
    );
    expect(draftValid.ok).toBe(true);

    // today + 367 days -> invalid
    const serverInvalid = validateTransactionInput(
      { ...baseValidServerTx, date: '2027-02-03' },
      options
    );
    expect(serverInvalid.ok).toBe(false);
    expect(serverInvalid.errors).toEqual(
      expect.arrayContaining([{ field: 'date', message: 'Enter a valid date' }])
    );

    const draftInvalid = parseDraft(
      { ...baseValidDraft, date: '2027-02-03' },
      options
    );
    expect(draftInvalid.ok).toBe(false);
    expect(draftInvalid.errors).toEqual(
      expect.arrayContaining([{ field: 'date', message: 'Enter a valid date' }])
    );
  });
});

describe('validateTransactionInput (server)', () => {
  const validTx = {
    date: '2026-02-01',
    deductionPaise: 50000,
    additionPaise: 0,
    description: 'Weekly groceries',
    idempotencyKey: '0123456789abcdef',
  };

  it('returns ok: true and parsed values for valid payload', () => {
    const result = validateTransactionInput(validTx);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 0,
      description: 'Weekly groceries',
      idempotencyKey: '0123456789abcdef',
    });
  });

  it('rejects both-zero (deductionPaise: 0, additionPaise: 0) on field addition', () => {
    const result = validateTransactionInput({
      ...validTx,
      deductionPaise: 0,
      additionPaise: 0,
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([
      { field: 'addition', message: 'Enter a deduction or an addition' },
    ]);
  });

  it('rejects negative paise for deductionPaise or additionPaise with "Enter a valid amount"', () => {
    const resDeduction = validateTransactionInput({
      ...validTx,
      deductionPaise: -100,
    });
    expect(resDeduction.ok).toBe(false);
    expect(resDeduction.errors).toContainEqual({
      field: 'deduction',
      message: 'Enter a valid amount',
    });

    const resAddition = validateTransactionInput({
      ...validTx,
      deductionPaise: 0,
      additionPaise: -50,
    });
    expect(resAddition.ok).toBe(false);
    expect(resAddition.errors).toContainEqual({
      field: 'addition',
      message: 'Enter a valid amount',
    });
  });

  it('rejects float paise (e.g. 50.5) with "Enter a valid amount"', () => {
    const resDeduction = validateTransactionInput({
      ...validTx,
      deductionPaise: 50.5,
    });
    expect(resDeduction.ok).toBe(false);
    expect(resDeduction.errors).toContainEqual({
      field: 'deduction',
      message: 'Enter a valid amount',
    });

    const resAddition = validateTransactionInput({
      ...validTx,
      deductionPaise: 0,
      additionPaise: 10.25,
    });
    expect(resAddition.ok).toBe(false);
    expect(resAddition.errors).toContainEqual({
      field: 'addition',
      message: 'Enter a valid amount',
    });
  });

  it('rejects non-integer / string paise values with "Enter a valid amount"', () => {
    const invalidValues = ['50000', NaN, Infinity, -Infinity, true, {}, []];
    for (const val of invalidValues) {
      const res = validateTransactionInput({
        ...validTx,
        deductionPaise: val,
      });
      expect(res.ok).toBe(false);
      expect(res.errors).toContainEqual({
        field: 'deduction',
        message: 'Enter a valid amount',
      });
    }
  });

  it('rejects paise exceeding MAX_AMOUNT_PAISE with "Amount is too large"', () => {
    const result = validateTransactionInput({
      ...validTx,
      deductionPaise: 1000000001, // > 1000000000
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual({
      field: 'deduction',
      message: 'Amount is too large',
    });
  });

  it('defaults null/undefined deductionPaise or additionPaise to 0 if other amount is valid', () => {
    const res1 = validateTransactionInput({
      ...validTx,
      deductionPaise: null,
      additionPaise: 25000,
    });
    expect(res1.ok).toBe(true);
    expect(res1.value.deductionPaise).toBe(0);
    expect(res1.value.additionPaise).toBe(25000);

    const res2 = validateTransactionInput({
      ...validTx,
      deductionPaise: 30000,
      additionPaise: undefined,
    });
    expect(res2.ok).toBe(true);
    expect(res2.value.deductionPaise).toBe(30000);
    expect(res2.value.additionPaise).toBe(0);
  });

  describe('description validation', () => {
    it('accepts description of exactly 200 characters', () => {
      const desc200 = 'a'.repeat(200);
      const result = validateTransactionInput({
        ...validTx,
        description: desc200,
      });
      expect(result.ok).toBe(true);
      expect(result.value.description).toBe(desc200);
    });

    it('rejects description of 201 characters with "Description must be 200 characters or fewer"', () => {
      const desc201 = 'a'.repeat(201);
      const result = validateTransactionInput({
        ...validTx,
        description: desc201,
      });
      expect(result.ok).toBe(false);
      expect(result.errors).toContainEqual({
        field: 'description',
        message: 'Description must be 200 characters or fewer',
      });
    });

    it('rejects control characters with "Description contains invalid characters"', () => {
      const controlChars = ['\u0000', '\u001F', '\u007F', 'Hello\u0007World'];
      for (const desc of controlChars) {
        const result = validateTransactionInput({
          ...validTx,
          description: desc,
        });
        expect(result.ok).toBe(false);
        expect(result.errors).toContainEqual({
          field: 'description',
          message: 'Description contains invalid characters',
        });
      }
    });

    it('trims leading and trailing whitespace in description', () => {
      const result = validateTransactionInput({
        ...validTx,
        description: '   hello world   ',
      });
      expect(result.ok).toBe(true);
      expect(result.value.description).toBe('hello world');
    });

    it('handles null and undefined description by converting to empty string', () => {
      const resNull = validateTransactionInput({
        ...validTx,
        description: null,
      });
      expect(resNull.ok).toBe(true);
      expect(resNull.value.description).toBe('');

      const resUndefined = validateTransactionInput({
        ...validTx,
        description: undefined,
      });
      expect(resUndefined.ok).toBe(true);
      expect(resUndefined.value.description).toBe('');
    });
  });

  describe('idempotencyKey validation', () => {
    it('rejects 15 characters with "Invalid request key"', () => {
      const result = validateTransactionInput({
        ...validTx,
        idempotencyKey: '0123456789abcde', // 15 chars
      });
      expect(result.ok).toBe(false);
      expect(result.errors).toContainEqual({
        field: 'idempotencyKey',
        message: 'Invalid request key',
      });
    });

    it('accepts 16 characters', () => {
      const result = validateTransactionInput({
        ...validTx,
        idempotencyKey: '0123456789abcdef', // 16 chars
      });
      expect(result.ok).toBe(true);
    });

    it('accepts 64 characters with alphanumeric and hyphens', () => {
      const key64 = 'a-'.repeat(32); // 64 chars
      const result = validateTransactionInput({
        ...validTx,
        idempotencyKey: key64,
      });
      expect(result.ok).toBe(true);
      expect(result.value.idempotencyKey).toBe(key64);
    });

    it('rejects 65 characters with "Invalid request key"', () => {
      const key65 = 'a'.repeat(65);
      const result = validateTransactionInput({
        ...validTx,
        idempotencyKey: key65,
      });
      expect(result.ok).toBe(false);
      expect(result.errors).toContainEqual({
        field: 'idempotencyKey',
        message: 'Invalid request key',
      });
    });

    it('rejects key with spaces with "Invalid request key"', () => {
      const result = validateTransactionInput({
        ...validTx,
        idempotencyKey: '01234567 89abcdef',
      });
      expect(result.ok).toBe(false);
      expect(result.errors).toContainEqual({
        field: 'idempotencyKey',
        message: 'Invalid request key',
      });
    });

    it('rejects missing, null, undefined, or empty key on server with "Invalid request key"', () => {
      const missingCases = [undefined, null, '', '   ', 1234567890123456];
      for (const key of missingCases) {
        const result = validateTransactionInput({
          ...validTx,
          idempotencyKey: key,
        });
        expect(result.ok).toBe(false);
        expect(result.errors).toContainEqual({
          field: 'idempotencyKey',
          message: 'Invalid request key',
        });
      }
    });
  });

  it('handles null, non-object, or empty input gracefully', () => {
    const resNull = validateTransactionInput(null);
    expect(resNull.ok).toBe(false);
    expect(resNull.errors.length).toBeGreaterThan(0);

    const resEmpty = validateTransactionInput({});
    expect(resEmpty.ok).toBe(false);
    expect(resEmpty.errors.length).toBeGreaterThan(0);
  });
});

describe('parseDraft (client)', () => {
  const validDraft = {
    date: '2026-02-01',
    deduction: '500',
    addition: '',
    description: 'Draft note',
  };

  it('parses valid draft with string amounts to paise numbers', () => {
    const result = parseDraft(validDraft);
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({
      date: '2026-02-01',
      deductionPaise: 50000,
      additionPaise: 0,
      description: 'Draft note',
    });
  });

  it('draft never requires idempotencyKey and returned value does not include key', () => {
    const result = parseDraft(validDraft);
    expect(result.ok).toBe(true);
    expect(result.value).not.toHaveProperty('idempotencyKey');

    // Even if an idempotencyKey is supplied, draft does not require or keep it
    const withKey = parseDraft({ ...validDraft, idempotencyKey: 'irrelevant-key' });
    expect(withKey.ok).toBe(true);
    expect(withKey.value).not.toHaveProperty('idempotencyKey');
  });

  it('handles empty draft amounts = 0 when other amount is ok', () => {
    // deduction = "", addition = "500" -> ok, deductionPaise: 0, additionPaise: 50000
    const res1 = parseDraft({
      ...validDraft,
      deduction: '',
      addition: '500',
    });
    expect(res1.ok).toBe(true);
    expect(res1.value.deductionPaise).toBe(0);
    expect(res1.value.additionPaise).toBe(50000);

    // deduction = "500", addition = "" -> ok, deductionPaise: 50000, additionPaise: 0
    const res2 = parseDraft({
      ...validDraft,
      deduction: '500',
      addition: '',
    });
    expect(res2.ok).toBe(true);
    expect(res2.value.deductionPaise).toBe(50000);
    expect(res2.value.additionPaise).toBe(0);

    // deduction = "   ", addition = "100" -> ok, deductionPaise: 0, additionPaise: 10000
    const res3 = parseDraft({
      ...validDraft,
      deduction: '   ',
      addition: '100',
    });
    expect(res3.ok).toBe(true);
    expect(res3.value.deductionPaise).toBe(0);
    expect(res3.value.additionPaise).toBe(10000);

    // deduction = null, addition = "200" -> ok, deductionPaise: 0, additionPaise: 20000
    const res4 = parseDraft({
      ...validDraft,
      deduction: null,
      addition: '200',
    });
    expect(res4.ok).toBe(true);
    expect(res4.value.deductionPaise).toBe(0);
    expect(res4.value.additionPaise).toBe(20000);
  });

  it('rejects both-zero (deduction = 0, addition = 0) with error on field addition', () => {
    const zeroCases = [
      { deduction: '0', addition: '0' },
      { deduction: '', addition: '' },
      { deduction: '  ', addition: '0' },
      { deduction: null, addition: undefined },
    ];

    for (const amounts of zeroCases) {
      const result = parseDraft({
        ...validDraft,
        ...amounts,
      });
      expect(result.ok).toBe(false);
      expect(result.errors).toEqual([
        { field: 'addition', message: 'Enter a deduction or an addition' },
      ]);
    }
  });

  it('rejects invalid money strings with "Enter a valid amount"', () => {
    const invalidDeduction = parseDraft({
      ...validDraft,
      deduction: 'abc',
    });
    expect(invalidDeduction.ok).toBe(false);
    expect(invalidDeduction.errors).toContainEqual({
      field: 'deduction',
      message: 'Enter a valid amount',
    });

    const invalidAddition = parseDraft({
      ...validDraft,
      deduction: '',
      addition: '-50',
    });
    expect(invalidAddition.ok).toBe(false);
    expect(invalidAddition.errors).toContainEqual({
      field: 'addition',
      message: 'Enter a valid amount',
    });
  });

  it('rejects draft amounts exceeding MAX_AMOUNT_PAISE with "Amount is too large"', () => {
    const result = parseDraft({
      ...validDraft,
      deduction: '10000000.01',
    });
    expect(result.ok).toBe(false);
    expect(result.errors).toContainEqual({
      field: 'deduction',
      message: 'Amount is too large',
    });
  });

  it('validates description identically to server', () => {
    // 200 chars ok
    const res200 = parseDraft({
      ...validDraft,
      description: 'x'.repeat(200),
    });
    expect(res200.ok).toBe(true);
    expect(res200.value.description).toBe('x'.repeat(200));

    // 201 chars rejected
    const res201 = parseDraft({
      ...validDraft,
      description: 'x'.repeat(201),
    });
    expect(res201.ok).toBe(false);
    expect(res201.errors).toContainEqual({
      field: 'description',
      message: 'Description must be 200 characters or fewer',
    });

    // Control char rejected
    const resControl = parseDraft({
      ...validDraft,
      description: 'Notes\u001Fwith control char',
    });
    expect(resControl.ok).toBe(false);
    expect(resControl.errors).toContainEqual({
      field: 'description',
      message: 'Description contains invalid characters',
    });

    // Trimmed
    const resTrim = parseDraft({
      ...validDraft,
      description: '   hello draft   ',
    });
    expect(resTrim.ok).toBe(true);
    expect(resTrim.value.description).toBe('hello draft');
  });

  it('handles null, non-object, or empty draft input gracefully', () => {
    const resNull = parseDraft(null);
    expect(resNull.ok).toBe(false);
    expect(resNull.errors.length).toBeGreaterThan(0);

    const resEmpty = parseDraft({});
    expect(resEmpty.ok).toBe(false);
    expect(resEmpty.errors.length).toBeGreaterThan(0);
  });
});
