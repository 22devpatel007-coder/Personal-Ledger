import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { isBlocked, recordFailure, reset } from './throttle.js';

export function hashAccessKey(key, salt) {
  return crypto.createHash('sha256').update(salt + key).digest('hex');
}

export async function authenticate(request, context, config) {
  const ip = context?.ip || 'unknown';

  if (isBlocked(ip)) {
    throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Try later.');
  }

  const headerVal = typeof request?.headers?.get === 'function'
    ? request.headers.get('x-access-key')
    : (request?.headers ? (request.headers['x-access-key'] || request.headers['X-Access-Key']) : null);

  if (!headerVal || typeof headerVal !== 'string' || headerVal.trim() === '' || headerVal.trim().length > 128) {
    await new Promise((r) => setTimeout(r, 300));
    recordFailure(ip);
    throw new HttpError(401, 'UNAUTHORIZED', 'Invalid access key');
  }

  const key = headerVal.trim();
  const candidateHash = hashAccessKey(key, config.authSalt);
  const candidateBuf = Buffer.from(candidateHash, 'hex');

  let matchedUser = null;
  for (const u of (config?.users || [])) {
    const userBuf = Buffer.from(u.accessKeyHash, 'hex');
    const match = candidateBuf.length === userBuf.length && crypto.timingSafeEqual(candidateBuf, userBuf);
    if (match) {
      matchedUser = u;
    }
  }

  if (!matchedUser) {
    await new Promise((r) => setTimeout(r, 300));
    recordFailure(ip);
    throw new HttpError(401, 'UNAUTHORIZED', 'Invalid access key');
  }

  reset(ip);
  return {
    id: matchedUser.id,
    name: matchedUser.name,
    spreadsheetId: matchedUser.spreadsheetId,
  };
}
