import { HttpError, appendCookie, checkOrigin, errorResponse } from './http.js';
import { getConfig } from './config.js';
import {
  buildClearSessionCookie,
  buildSessionCookie,
  decryptSession,
  encryptSession,
  getSessionCookieName,
  parseCookies,
} from './session.js';
import { refreshAccessToken } from './googleOAuth.js';

const CSRF_HEADER_NAME = 'X-Requested-With';
const CSRF_HEADER_VALUE = 'ledger-app';
const ACCESS_TOKEN_FRESHNESS_MS = 60_000;

/**
 * Resolves a valid access token from the session, refreshing via Google OAuth if needed.
 */
async function resolveAccessToken(config, session) {
  if (
    session.at &&
    typeof session.atExp === 'number' &&
    session.atExp - Date.now() > ACCESS_TOKEN_FRESHNESS_MS
  ) {
    return { accessToken: session.at, session, refreshed: false };
  }

  const refreshed = await refreshAccessToken(config, session.rt);
  const updatedSession = {
    ...session,
    at: refreshed.accessToken,
    atExp: Date.now() + refreshed.expiresIn * 1000,
  };
  return { accessToken: refreshed.accessToken, session: updatedSession, refreshed: true };
}

/**
 * Wraps a Netlify Function handler with method, origin, CSRF, and cookie session checks.
 */
export function createHandler({ methods, auth = true } = {}, fn) {
  const allowedMethods = Array.isArray(methods)
    ? methods.map((m) => (typeof m === 'string' ? m.toUpperCase() : ''))
    : [];

  return async function handler(request, context) {
    let config;
    try {
      config = getConfig();

      const method = request?.method ? request.method.toUpperCase() : '';
      if (!method || !allowedMethods.includes(method)) {
        throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method ' + method + ' not allowed');
      }

      checkOrigin(request, config.appOrigin);

      if (method !== 'GET' && request.headers.get(CSRF_HEADER_NAME) !== CSRF_HEADER_VALUE) {
        throw new HttpError(403, 'FORBIDDEN_ORIGIN', 'Request not allowed');
      }

      if (!auth) {
        return await fn({ request, context, config });
      }

      const cookies = parseCookies(request.headers.get('cookie'));
      const rawCookie = cookies[getSessionCookieName(config.appOrigin)];
      const decrypted = decryptSession(rawCookie, config.sessionSecret);
      if (!decrypted) {
        throw new HttpError(401, 'UNAUTHORIZED', 'Sign in required');
      }

      const resolved = await resolveAccessToken(config, decrypted);
      let session = resolved.session;
      let sessionChanged = resolved.refreshed;

      const user = {
        id: session.sub,
        email: session.email,
        name: session.name,
      };

      const setSessionSid = (sid) => {
        session = { ...session, sid };
        sessionChanged = true;
      };

      let response = await fn({
        request,
        context,
        user,
        accessToken: resolved.accessToken,
        session,
        config,
        setSessionSid,
      });

      if (sessionChanged) {
        const encrypted = encryptSession(session, config.sessionSecret);
        response = appendCookie(response, buildSessionCookie(encrypted, config.appOrigin));
      }

      return response;
    } catch (err) {
      const res = errorResponse(err);
      if (err instanceof HttpError && err.code === 'SESSION_EXPIRED' && config) {
        return appendCookie(res, buildClearSessionCookie(config.appOrigin));
      }
      return res;
    }
  };
}
