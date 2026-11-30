import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getConfig, resetConfigForTests } from './config.js';
import { HttpError } from './http.js';

describe('config utils', () => {
  const originalEnv = process.env;
  let consoleErrorSpy;

  const validEnv = {
    GOOGLE_CLIENT_ID: '1234567890-abc.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'GOCSPX-super-secret-client-secret',
    SESSION_SECRET: '0123456789abcdef0123456789abcdef', // 32 chars
    APP_ORIGIN: 'http://localhost:8888',
    GOOGLE_SHEET_NAME: 'Transactions',
    ALLOWED_EMAILS: 'Alice@Example.com, bob@example.com',
  };

  beforeEach(() => {
    resetConfigForTests();
    process.env = { ...originalEnv, ...validEnv };
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    resetConfigForTests();
    process.env = originalEnv;
    consoleErrorSpy.mockRestore();
  });

  describe('Happy path', () => {
    it('loads, parses, freezes, and returns valid configuration with ALLOWED_EMAILS', () => {
      const config = getConfig();

      expect(config.clientId).toBe(validEnv.GOOGLE_CLIENT_ID);
      expect(config.clientSecret).toBe(validEnv.GOOGLE_CLIENT_SECRET);
      expect(config.sessionSecret).toBe(validEnv.SESSION_SECRET);
      expect(config.appOrigin).toBe(validEnv.APP_ORIGIN);
      expect(config.sheetName).toBe('Transactions');
      expect(config.allowedEmails).toEqual(['alice@example.com', 'bob@example.com']);

      expect(Object.isFrozen(config)).toBe(true);
      expect(Object.isFrozen(config.allowedEmails)).toBe(true);
    });

    it('returns empty frozen allowedEmails when ALLOWED_EMAILS is unset or blank', () => {
      delete process.env.ALLOWED_EMAILS;
      const configUnset = getConfig();
      expect(configUnset.allowedEmails).toEqual([]);
      expect(Object.isFrozen(configUnset.allowedEmails)).toBe(true);

      resetConfigForTests();
      process.env.ALLOWED_EMAILS = '   ,  , ';
      const configBlank = getConfig();
      expect(configBlank.allowedEmails).toEqual([]);
      expect(Object.isFrozen(configBlank.allowedEmails)).toBe(true);
    });

    it('trims GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET', () => {
      process.env.GOOGLE_CLIENT_ID = '  my-client-id  ';
      process.env.GOOGLE_CLIENT_SECRET = '  my-client-secret  ';
      const config = getConfig();
      expect(config.clientId).toBe('my-client-id');
      expect(config.clientSecret).toBe('my-client-secret');
    });

    it('defaults GOOGLE_SHEET_NAME to "Transactions" when undefined or empty', () => {
      delete process.env.GOOGLE_SHEET_NAME;
      expect(getConfig().sheetName).toBe('Transactions');

      resetConfigForTests();
      process.env.GOOGLE_SHEET_NAME = '';
      expect(getConfig().sheetName).toBe('Transactions');
    });

    it('accepts custom valid GOOGLE_SHEET_NAME', () => {
      process.env.GOOGLE_SHEET_NAME = 'Custom_Ledger-2026';
      expect(getConfig().sheetName).toBe('Custom_Ledger-2026');
    });

    it('memoizes the config and returns the identical reference on repeated calls', () => {
      const config1 = getConfig();
      const config2 = getConfig();
      expect(config1).toBe(config2);

      process.env.APP_ORIGIN = 'https://changed.example.com';
      expect(getConfig()).toBe(config1);
      expect(getConfig().appOrigin).toBe('http://localhost:8888');

      resetConfigForTests();
      const config3 = getConfig();
      expect(config3).not.toBe(config1);
      expect(config3.appOrigin).toBe('https://changed.example.com');
    });
  });

  describe('Error cases throwing HttpError 500 CONFIG_ERROR', () => {
    function expectConfigError(varName) {
      expect(() => getConfig()).toThrow(HttpError);
      try {
        getConfig();
      } catch (err) {
        expect(err.status).toBe(500);
        expect(err.code).toBe('CONFIG_ERROR');
        expect(err.message).toBe('Server configuration error');
      }
      expect(consoleErrorSpy).toHaveBeenCalledWith('Config invalid:', varName);
    }

    describe('GOOGLE_CLIENT_ID', () => {
      it('throws when missing', () => {
        delete process.env.GOOGLE_CLIENT_ID;
        expectConfigError('GOOGLE_CLIENT_ID');
      });

      it('throws when empty or whitespace-only', () => {
        process.env.GOOGLE_CLIENT_ID = '   ';
        expectConfigError('GOOGLE_CLIENT_ID');
      });
    });

    describe('GOOGLE_CLIENT_SECRET', () => {
      it('throws when missing', () => {
        delete process.env.GOOGLE_CLIENT_SECRET;
        expectConfigError('GOOGLE_CLIENT_SECRET');
      });

      it('throws when empty or whitespace-only', () => {
        process.env.GOOGLE_CLIENT_SECRET = '   ';
        expectConfigError('GOOGLE_CLIENT_SECRET');
      });
    });

    describe('SESSION_SECRET', () => {
      it('throws when missing', () => {
        delete process.env.SESSION_SECRET;
        expectConfigError('SESSION_SECRET');
      });

      it('throws when length is less than 32 characters', () => {
        process.env.SESSION_SECRET = 'a'.repeat(31);
        expectConfigError('SESSION_SECRET');
      });
    });

    describe('APP_ORIGIN', () => {
      it('throws when missing', () => {
        delete process.env.APP_ORIGIN;
        expectConfigError('APP_ORIGIN');
      });

      it('throws when empty string', () => {
        process.env.APP_ORIGIN = '';
        expectConfigError('APP_ORIGIN');
      });

      it('throws when ending with trailing slash', () => {
        process.env.APP_ORIGIN = 'http://localhost:8888/';
        expectConfigError('APP_ORIGIN');
      });

      it('throws when not a valid URL', () => {
        process.env.APP_ORIGIN = 'not-a-valid-origin';
        expectConfigError('APP_ORIGIN');
      });

      it('throws when URL includes a path', () => {
        process.env.APP_ORIGIN = 'http://localhost:8888/app';
        expectConfigError('APP_ORIGIN');
      });
    });

    describe('GOOGLE_SHEET_NAME', () => {
      it('throws when sheet name contains invalid characters', () => {
        process.env.GOOGLE_SHEET_NAME = 'Transactions!';
        expectConfigError('GOOGLE_SHEET_NAME');
      });

      it('throws when sheet name exceeds 50 characters', () => {
        process.env.GOOGLE_SHEET_NAME = 'a'.repeat(51);
        expectConfigError('GOOGLE_SHEET_NAME');
      });
    });

    describe('ALLOWED_EMAILS', () => {
      it('throws when any email entry is invalid', () => {
        process.env.ALLOWED_EMAILS = 'alice@example.com, not-an-email';
        expectConfigError('ALLOWED_EMAILS');
      });

      it('throws when email is missing domain TLD', () => {
        process.env.ALLOWED_EMAILS = 'alice@localhost';
        expectConfigError('ALLOWED_EMAILS');
      });
    });
  });
});
