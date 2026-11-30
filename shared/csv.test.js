import { describe, it, expect } from 'vitest';
import { CsvError, parseCsv } from './csv.js';

describe('parseCsv', () => {
  it('parses quotes with commas, embedded newlines, and escaped quotes', () => {
    const input = [
      'date,description,amount',
      '2025-01-15,"Coffee, ""special""\nwith milk",4.50',
      '2025-01-16,"Line 1\r\nLine 2",12.00',
    ].join('\r\n');

    const result = parseCsv(input);
    expect(result.delimiter).toBe(',');
    expect(result.rows).toEqual([
      ['date', 'description', 'amount'],
      ['2025-01-15', 'Coffee, "special"\nwith milk', '4.50'],
      ['2025-01-16', 'Line 1\r\nLine 2', '12.00'],
    ]);
  });

  it('auto-detects semicolon delimiter', () => {
    const input = 'date;merchant;amount\n2025-02-01;"Shop, Inc";19.99\n';
    const result = parseCsv(input);
    expect(result.delimiter).toBe(';');
    expect(result.rows).toEqual([
      ['date', 'merchant', 'amount'],
      ['2025-02-01', 'Shop, Inc', '19.99'],
    ]);
  });

  it('auto-detects tab delimiter', () => {
    const input = 'date\tmerchant\tamount\n2025-02-01\tCafe\t5.25';
    const result = parseCsv(input);
    expect(result.delimiter).toBe('\t');
    expect(result.rows).toEqual([
      ['date', 'merchant', 'amount'],
      ['2025-02-01', 'Cafe', '5.25'],
    ]);
  });

  it('strips UTF-8 BOM at start', () => {
    const input = '\uFEFFa,b,c\n1,2,3';
    const result = parseCsv(input);
    expect(result.delimiter).toBe(',');
    expect(result.rows).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('preserves ragged rows and skips blank lines', () => {
    const input = '\n  \nheader1,header2,header3\n\nonly1\na,b\n,,,\n1,2,3,4\n';
    const result = parseCsv(input);
    expect(result.rows).toEqual([
      ['header1', 'header2', 'header3'],
      ['only1'],
      ['a', 'b'],
      ['1', '2', '3', '4'],
    ]);
  });

  it('throws CsvError MALFORMED on unclosed quote', () => {
    const input = 'a,b\n"unclosed,val';
    expect(() => parseCsv(input)).toThrow(CsvError);
    try {
      parseCsv(input);
    } catch (err) {
      expect(err).toBeInstanceOf(CsvError);
      expect(err.code).toBe('MALFORMED');
    }
  });

  it('throws CsvError MALFORMED on stray quote inside unquoted field', () => {
    const input = 'a,b\nfoo"bar,baz';
    expect(() => parseCsv(input)).toThrowError(CsvError);
    try {
      parseCsv(input);
    } catch (err) {
      expect(err.code).toBe('MALFORMED');
    }
  });

  it('throws CsvError TOO_MANY_ROWS when data rows exceed maxRows (100,001 data rows)', () => {
    const header = 'a,b';
    const dataRows = Array.from({ length: 100001 }, (_, i) => `${i},x`);
    const input = `${header}\n${dataRows.join('\n')}`;

    try {
      parseCsv(input);
      expect.unreachable('Expected TOO_MANY_ROWS');
    } catch (err) {
      expect(err).toBeInstanceOf(CsvError);
      expect(err.code).toBe('TOO_MANY_ROWS');
    }
  });

  it('allows exactly maxRows data rows and throws on maxRows + 1', () => {
    const ok = 'h1,h2\n1,a\n2,b\n3,c';
    expect(parseCsv(ok, { maxRows: 3 }).rows).toHaveLength(4);

    const tooMany = `${ok}\n4,d`;
    try {
      parseCsv(tooMany, { maxRows: 3 });
      expect.unreachable('Expected TOO_MANY_ROWS');
    } catch (err) {
      expect(err).toBeInstanceOf(CsvError);
      expect(err.code).toBe('TOO_MANY_ROWS');
    }
  });
});
