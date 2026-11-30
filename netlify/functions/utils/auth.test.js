import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { hashAccessKey, authenticate } from './auth.js';
import { HttpError } from './http.js';
import { resetThrottleForTests } from './throttle.js';

describe('auth utils', () => {
  const salt = 'test-salt-1234567890abcdef';
  const key1 = 'valid-access-key-1';
  const key2 = 'valid-access-key-2';

  const user1 = {
    id: 'user_1',
    name: 'Alice',
    accessKeyHash: hashAccessKey(key1, salt),
    spreadsheetId: 'spreadsheet-id-alice-12345',
  };

  const user2 = {
    id: 'user_2',
    name: 'Bob',
    accessKeyHash: hashAccessKey(key2, salt),
    spreadsheetId: 'spreadsheet-id-bob-1234567',
  };

  const config = {
    authSalt: salt,
    users: [user1, user2],
  };

  async function expect401WithDelay(req, ctx) {
    const promise = authenticate(req, ctx, config);
    const assertion = expect(promise).rejects.toMatchObject({
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Invalid access key',
    });
    await vi.advanceTimersByTimeAsync(300);
    return assertion;
  }

  beforeEach(() => {
    resetThrottleForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    resetThrottleForTests();
  });

  describe('hashAccessKey', () => {
    it('produces sha256 hex string of salt + key', () => {
      const expected = crypto.createHash('sha256').update(salt + key1).digest('hex');
      const result = hashAccessKey(key1, salt);
      expect(result).toBe(expected);
      expect(result).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe('authenticate', () => {
    it('authenticates user1 successfully with Request headers', async () => {
      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': key1 },
      });
      const context = { ip: '1.2.3.4' };

      const user = await authenticate(request, context, config);
      expect(user).toEqual({
        id: user1.id,
        name: user1.name,
        spreadsheetId: user1.spreadsheetId,
      });
      // Ensure accessKeyHash is not leaked on user object
      expect(user.accessKeyHash).toBeUndefined();
    });

    it('authenticates user2 successfully (exercising comparison across multiple users)', async () => {
      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': key2 },
      });
      const context = { ip: '1.2.3.4' };

      const user = await authenticate(request, context, config);
      expect(user).toEqual({
        id: user2.id,
        name: user2.name,
        spreadsheetId: user2.spreadsheetId,
      });
    });

    it('authenticates when headers are provided as a plain object with x-access-key or X-Access-Key', async () => {
      const reqLower = { headers: { 'x-access-key': key1 } };
      const userLower = await authenticate(reqLower, { ip: '1.1.1.1' }, config);
      expect(userLower.id).toBe('user_1');

      const reqUpper = { headers: { 'X-Access-Key': key2 } };
      const userUpper = await authenticate(reqUpper, { ip: '1.1.1.1' }, config);
      expect(userUpper.id).toBe('user_2');
    });

    it('trims leading and trailing whitespace from the access key', async () => {
      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': `   ${key1}   ` },
      });

      const user = await authenticate(request, { ip: '1.2.3.4' }, config);
      expect(user.id).toBe(user1.id);
    });

    it('defaults ip to "unknown" when context or context.ip is omitted', async () => {
      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': key1 },
      });

      const userWithNoContext = await authenticate(request, undefined, config);
      expect(userWithNoContext.id).toBe(user1.id);

      const userWithEmptyContext = await authenticate(request, {}, config);
      expect(userWithEmptyContext.id).toBe(user1.id);
    });

    it('delays >=300ms and throws 401 UNAUTHORIZED on missing access key', async () => {
      vi.useFakeTimers();

      const request = new Request('http://localhost/api/ledger');
      const context = { ip: '1.2.3.4' };

      let settled = false;
      const promise = authenticate(request, context, config).catch((err) => {
        settled = true;
        return err;
      });

      // Advance by 200ms -> should still be pending
      await vi.advanceTimersByTimeAsync(200);
      expect(settled).toBe(false);

      // Advance past 300ms total -> should settle with HttpError(401)
      await vi.advanceTimersByTimeAsync(100);
      expect(settled).toBe(true);

      const error = await promise;
      expect(error).toBeInstanceOf(HttpError);
      expect(error.status).toBe(401);
      expect(error.code).toBe('UNAUTHORIZED');
      expect(error.message).toBe('Invalid access key');
    });

    it('delays >=300ms and throws 401 UNAUTHORIZED on empty or whitespace-only key', async () => {
      vi.useFakeTimers();

      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': '    ' },
      });

      await expect401WithDelay(request, { ip: '1.2.3.4' });
    });

    it('delays >=300ms and throws 401 UNAUTHORIZED when key length > 128 characters', async () => {
      vi.useFakeTimers();

      const longKey = 'a'.repeat(129);
      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': longKey },
      });

      await expect401WithDelay(request, { ip: '1.2.3.4' });
    });

    it('delays >=300ms and throws 401 UNAUTHORIZED on wrong key', async () => {
      vi.useFakeTimers();

      const request = new Request('http://localhost/api/ledger', {
        headers: { 'x-access-key': 'wrong-key-value' },
      });

      let settled = false;
      const promise = authenticate(request, { ip: '1.2.3.4' }, config).catch((err) => {
        settled = true;
        return err;
      });

      await vi.advanceTimersByTimeAsync(200);
      expect(settled).toBe(false);

      await vi.advanceTimersByTimeAsync(100);
      expect(settled).toBe(true);

      const err = await promise;
      expect(err).toBeInstanceOf(HttpError);
      expect(err.status).toBe(401);
      expect(err.code).toBe('UNAUTHORIZED');
    });

    describe('Throttling and rate limiting', () => {
      it('blocks IP with 429 RATE_LIMITED on the 6th consecutive failure', async () => {
        vi.useFakeTimers();

        const ip = '10.0.0.1';
        const badReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': 'wrong-key' },
        });

        // 5 consecutive failures
        for (let i = 0; i < 5; i++) {
          await expect401WithDelay(badReq, { ip });
        }

        // 6th attempt even with VALID key should throw 429 immediately without 300ms delay
        const goodReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': key1 },
        });

        let error = null;
        try {
          await authenticate(goodReq, { ip }, config);
        } catch (err) {
          error = err;
        }

        expect(error).toBeInstanceOf(HttpError);
        expect(error.status).toBe(429);
        expect(error.code).toBe('RATE_LIMITED');
        expect(error.message).toBe('Too many attempts. Try later.');
      });

      it('does not block a different IP when one IP is rate limited', async () => {
        vi.useFakeTimers();

        const badIp = '10.0.0.2';
        const goodIp = '10.0.0.3';
        const badReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': 'wrong-key' },
        });

        for (let i = 0; i < 5; i++) {
          await expect401WithDelay(badReq, { ip: badIp });
        }

        // badIp is now blocked
        await expect(authenticate(badReq, { ip: badIp }, config)).rejects.toMatchObject({
          status: 429,
        });

        // goodIp is NOT blocked and can authenticate successfully
        const goodReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': key1 },
        });
        const user = await authenticate(goodReq, { ip: goodIp }, config);
        expect(user.id).toBe(user1.id);
      });

      it('resets failure count on successful authentication', async () => {
        vi.useFakeTimers();

        const ip = '10.0.0.4';
        const badReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': 'wrong-key' },
        });
        const goodReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': key1 },
        });

        // 4 consecutive failures
        for (let i = 0; i < 4; i++) {
          await expect401WithDelay(badReq, { ip });
        }

        // 5th attempt is successful -> resets failures
        const user = await authenticate(goodReq, { ip }, config);
        expect(user.id).toBe(user1.id);

        // Can fail again without immediate 429 block
        await expect401WithDelay(badReq, { ip });
      });

      it('unblocks IP after window expiration (15 minutes)', async () => {
        vi.useFakeTimers();

        const ip = '10.0.0.5';
        const badReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': 'wrong-key' },
        });

        for (let i = 0; i < 5; i++) {
          await expect401WithDelay(badReq, { ip });
        }

        // IP is blocked
        await expect(authenticate(badReq, { ip }, config)).rejects.toMatchObject({ status: 429 });

        // Advance past 15 minutes window (15 * 60 * 1000 = 900,000 ms)
        await vi.advanceTimersByTimeAsync(15 * 60 * 1000 + 1000);

        // IP should now be unblocked; valid key succeeds
        const goodReq = new Request('http://localhost/api/ledger', {
          headers: { 'x-access-key': key1 },
        });
        const user = await authenticate(goodReq, { ip }, config);
        expect(user.id).toBe(user1.id);
      });
    });
  });
});
