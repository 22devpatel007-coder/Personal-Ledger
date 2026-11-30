import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HttpError, jsonResponse, errorResponse, checkOrigin, redirect, appendCookie } from './http.js';

describe('http utils', () => {
  describe('HttpError', () => {
    it('creates an HttpError instance with status, code, and message', () => {
      const err = new HttpError(400, 'BAD_REQUEST', 'Invalid request');
      expect(err).toBeInstanceOf(Error);
      expect(err).toBeInstanceOf(HttpError);
      expect(err.name).toBe('HttpError');
      expect(err.status).toBe(400);
      expect(err.code).toBe('BAD_REQUEST');
      expect(err.message).toBe('Invalid request');
      expect(err.fields).toBeUndefined();
    });

    it('attaches optional fields when provided', () => {
      const fields = [{ field: 'date', message: 'Enter a valid date' }];
      const err = new HttpError(422, 'VALIDATION_ERROR', 'Validation failed', fields);
      expect(err.status).toBe(422);
      expect(err.code).toBe('VALIDATION_ERROR');
      expect(err.message).toBe('Validation failed');
      expect(err.fields).toEqual(fields);
    });
  });

  describe('jsonResponse', () => {
    it('creates a Response with given status, serialized body, and security headers', async () => {
      const data = { success: true, count: 42 };
      const res = jsonResponse(201, data);

      expect(res).toBeInstanceOf(Response);
      expect(res.status).toBe(201);
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');

      const parsed = await res.json();
      expect(parsed).toEqual(data);
    });
  });

  describe('errorResponse', () => {
    let consoleErrorSpy;

    beforeEach(() => {
      consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
      consoleErrorSpy.mockRestore();
    });

    it('formats an HttpError without fields correctly', async () => {
      const err = new HttpError(404, 'NOT_FOUND', 'Item not found');
      const res = errorResponse(err);

      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');

      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Item not found',
        },
      });
      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it('formats an HttpError with fields correctly', async () => {
      const fields = [{ field: 'addition', message: 'Enter a deduction or an addition' }];
      const err = new HttpError(400, 'VALIDATION_ERROR', 'Validation failed', fields);
      const res = errorResponse(err);

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Validation failed',
          fields,
        },
      });
      expect(consoleErrorSpy).not.toHaveBeenCalled();
    });

    it('handles unexpected Error without leaking message or stack, logging to console.error', async () => {
      const secretMessage = 'Secret database password in connection string';
      const genericErr = new Error(secretMessage);
      const res = errorResponse(genericErr);

      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: {
          code: 'INTERNAL',
          message: 'Something went wrong',
        },
      });

      // Verify no leak
      expect(JSON.stringify(body)).not.toContain(secretMessage);
      expect(body.error.stack).toBeUndefined();

      // Verify console.error was called
      expect(consoleErrorSpy).toHaveBeenCalledWith('Unhandled error', 'Error', secretMessage);
    });

    it('handles non-Error objects gracefully', async () => {
      const res = errorResponse('some string error');

      expect(res.status).toBe(500);
      const body = await res.json();
      expect(body).toEqual({
        success: false,
        error: {
          code: 'INTERNAL',
          message: 'Something went wrong',
        },
      });
      expect(consoleErrorSpy).toHaveBeenCalled();
    });
  });

  describe('checkOrigin', () => {
    const allowedOrigin = 'https://app.example.com';

    it('does not throw when Origin header is absent', () => {
      const req = new Request('https://api.example.com/api/ledger');
      expect(() => checkOrigin(req, allowedOrigin)).not.toThrow();
    });

    it('does not throw when Origin header matches appOrigin', () => {
      const req = new Request('https://api.example.com/api/ledger', {
        headers: { origin: allowedOrigin },
      });
      expect(() => checkOrigin(req, allowedOrigin)).not.toThrow();
    });

    it('throws HttpError 403 FORBIDDEN_ORIGIN when Origin does not match appOrigin', () => {
      const req = new Request('https://api.example.com/api/ledger', {
        headers: { origin: 'https://evil.example.com' },
      });

      expect(() => checkOrigin(req, allowedOrigin)).toThrow(HttpError);

      try {
        checkOrigin(req, allowedOrigin);
      } catch (err) {
        expect(err.status).toBe(403);
        expect(err.code).toBe('FORBIDDEN_ORIGIN');
        expect(err.message).toBe('Request not allowed');
      }
    });
  });

  describe('redirect', () => {
    it('creates a 302 Response with Location and security headers', () => {
      const res = redirect('https://accounts.google.com/o/oauth2/v2/auth?state=abc');
      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=abc');
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.getSetCookie()).toEqual([]);
    });

    it('appends all provided Set-Cookie headers', () => {
      const c1 = 'ledger_session=abc; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000';
      const c2 = 'ledger_oauth=; HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=0';
      const res = redirect('/', [c1, c2]);

      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('/');
      expect(res.headers.getSetCookie()).toEqual([c1, c2]);
    });
  });

  describe('appendCookie', () => {
    it('appends Set-Cookie while preserving status, headers, and body', async () => {
      const base = jsonResponse(201, { ok: true });
      const cookie1 = 'ledger_session=first; Path=/; HttpOnly';
      const cookie2 = 'extra=second; Path=/; HttpOnly';

      const withOne = appendCookie(base, cookie1);
      const withTwo = appendCookie(withOne, cookie2);

      expect(withTwo.status).toBe(201);
      expect(withTwo.headers.get('content-type')).toBe('application/json; charset=utf-8');
      expect(withTwo.headers.get('cache-control')).toBe('no-store');
      expect(withTwo.headers.getSetCookie()).toEqual([cookie1, cookie2]);
      expect(await withTwo.json()).toEqual({ ok: true });
    });
  });
});
