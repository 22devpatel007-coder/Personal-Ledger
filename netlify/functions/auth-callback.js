import { createHandler } from './utils/handler.js';
import { HttpError, redirect } from './utils/http.js';
import {
  buildClearOAuthCookie,
  buildSessionCookie,
  decryptOAuthTx,
  encryptSession,
  parseCookies,
} from './utils/session.js';
import { exchangeCode, readIdToken } from './utils/googleOAuth.js';
import { isBlocked, recordFailure, reset } from './utils/throttle.js';

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const config = { path: '/api/auth/callback' };

export default createHandler(
  { methods: ['GET'], auth: false },
  async ({ request, context, config: appConfig }) => {
    const ip = context?.ip || 'unknown';
    if (isBlocked(ip)) {
      throw new HttpError(429, 'RATE_LIMITED', 'Too many attempts. Try later.');
    }

    const failRedirect = (reason) => {
      recordFailure(ip);
      return redirect(`${appConfig.appOrigin}/?auth_error=${reason}`, [
        buildClearOAuthCookie(appConfig.appOrigin),
      ]);
    };

    const { searchParams } = new URL(request.url);
    const error = searchParams.get('error');
    if (error) {
      return failRedirect('denied');
    }

    const code = searchParams.get('code');
    const state = searchParams.get('state');
    const cookies = parseCookies(request.headers.get('cookie'));
    const tx = decryptOAuthTx(cookies.ledger_oauth, appConfig.sessionSecret);

    if (!tx || !code || !state || tx.state !== state) {
      return failRedirect('state');
    }

    let tokens;
    try {
      tokens = await exchangeCode(appConfig, code, tx.verifier);
    } catch (err) {
      if (err?.code === 'SCOPE_MISSING') {
        return failRedirect('scope');
      }
      return failRedirect('exchange');
    }

    let profile;
    try {
      profile = readIdToken(tokens.idToken, appConfig);
    } catch {
      return failRedirect('exchange');
    }

    if (
      appConfig.allowedEmails.length > 0 &&
      !appConfig.allowedEmails.includes(profile.email.toLowerCase())
    ) {
      return failRedirect('not_allowed');
    }

    reset(ip);

    const now = Date.now();
    const session = {
      v: 1,
      sub: profile.sub,
      email: profile.email,
      name: profile.name,
      rt: tokens.refreshToken,
      at: tokens.accessToken,
      atExp: now + tokens.expiresIn * 1000,
      exp: now + SESSION_TTL_MS,
    };

    const encrypted = encryptSession(session, appConfig.sessionSecret);
    return redirect(`${appConfig.appOrigin}/`, [
      buildSessionCookie(encrypted, appConfig.appOrigin),
      buildClearOAuthCookie(appConfig.appOrigin),
    ]);
  },
);
