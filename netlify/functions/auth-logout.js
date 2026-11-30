import { createHandler } from './utils/handler.js';
import { appendCookie, jsonResponse } from './utils/http.js';
import {
  buildClearOAuthCookie,
  buildClearSessionCookie,
  decryptSession,
  getSessionCookieName,
  parseCookies,
} from './utils/session.js';
import { revokeToken } from './utils/googleOAuth.js';

export const config = { path: '/api/auth/logout' };

export default createHandler(
  { methods: ['POST'], auth: false },
  async ({ request, config: appConfig }) => {
    const cookies = parseCookies(request.headers.get('cookie'));
    const rawCookie = cookies[getSessionCookieName(appConfig.appOrigin)];
    const session = decryptSession(rawCookie, appConfig.sessionSecret);

    if (session?.rt) {
      await revokeToken(session.rt);
    }

    let response = jsonResponse(200, { success: true });
    response = appendCookie(response, buildClearSessionCookie(appConfig.appOrigin));
    response = appendCookie(response, buildClearOAuthCookie(appConfig.appOrigin));
    return response;
  },
);
