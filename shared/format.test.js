import { describe, it, expect } from 'vitest';
import {
  formatPaise,
  formatDateDisplay,
  todayLocalISO,
  formatDateTime,
} from './format.js';

describe('shared/format.js', () => {
  describe('formatPaise', () => {
    it('formats positive paise in INR currency format', () => {
      expect(formatPaise(2342900)).toBe('₹23,429.00');
    });

    it('formats negative paise in INR currency format', () => {
      expect(formatPaise(-50000)).toBe('-₹500.00');
    });

    it('formats zero paise', () => {
      expect(formatPaise(0)).toBe('₹0.00');
    });

    it('formats -0 paise without negative sign', () => {
      expect(formatPaise(-0)).toBe('₹0.00');
    });

    it('formats 1 lakh rupees (10000000 paise) with lakh grouping', () => {
      expect(formatPaise(10000000)).toBe('₹1,00,000.00');
    });

    it('formats 1 crore rupees (1000000000 paise)', () => {
      expect(formatPaise(1000000000)).toBe('₹1,00,00,000.00');
    });

    it('formats fractional rupees correctly', () => {
      expect(formatPaise(100)).toBe('₹1.00');
      expect(formatPaise(50)).toBe('₹0.50');
      expect(formatPaise(1)).toBe('₹0.01');
    });
  });

  describe('formatDateDisplay', () => {
    it('converts YYYY-MM-DD to DD-MM-YYYY', () => {
      expect(formatDateDisplay('2026-02-01')).toBe('01-02-2026');
      expect(formatDateDisplay('2026-12-31')).toBe('31-12-2026');
      expect(formatDateDisplay('2000-01-05')).toBe('05-01-2000');
    });

    it('returns empty string for non-string or falsy input', () => {
      expect(formatDateDisplay('')).toBe('');
      expect(formatDateDisplay(null)).toBe('');
      expect(formatDateDisplay(undefined)).toBe('');
    });
  });

  describe('todayLocalISO', () => {
    it('formats a provided Date using local year, month, day', () => {
      expect(todayLocalISO(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
      expect(todayLocalISO(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31');
    });

    it('defaults to current local date when called with no arguments', () => {
      const now = new Date();
      const expectedY = String(now.getFullYear()).padStart(4, '0');
      const expectedM = String(now.getMonth() + 1).padStart(2, '0');
      const expectedD = String(now.getDate()).padStart(2, '0');
      expect(todayLocalISO()).toBe(`${expectedY}-${expectedM}-${expectedD}`);
    });
  });

  describe('formatDateTime', () => {
    it('formats Date with single-digit components and zero-pads them', () => {
      const date = new Date(2026, 1, 1, 9, 5); // 1 Feb 2026, 09:05
      expect(formatDateTime(date)).toBe('01-02-2026 09:05');
    });

    it('formats Date with double-digit components correctly', () => {
      const date = new Date(2026, 11, 25, 14, 45); // 25 Dec 2026, 14:45
      expect(formatDateTime(date)).toBe('25-12-2026 14:45');
    });

    it('parses and formats an ISO date string input using local time', () => {
      const date = new Date(2026, 1, 1, 9, 5);
      expect(formatDateTime(date.toISOString())).toBe('01-02-2026 09:05');
    });

    it('returns empty string for invalid dates or falsy inputs', () => {
      expect(formatDateTime(null)).toBe('');
      expect(formatDateTime(undefined)).toBe('');
      expect(formatDateTime('')).toBe('');
      expect(formatDateTime('invalid-date')).toBe('');
      expect(formatDateTime(new Date('invalid'))).toBe('');
    });
  });
});
