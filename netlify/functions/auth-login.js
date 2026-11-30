import { createHandler } from './utils/handler.js';
import { redirect } from './utils/http.js';
import { buildOAuthCookie, encryptOAuthTx } from './utils/session.js';
import { createAuthRequest } from './utils/googleOAuth.js';

export const config = { path: '/api/auth/login' };

export default createHandler({ methods: ['GET'], auth: false }, async ({ config: appConfig }) => {
  const { url, state, verifier } = createAuthRequest(appConfig);
  const txCookie = encryptOAuthTx({ state, verifier, ts: Date.now() }, appConfig.sessionSecret);
  const oauthCookie = buildOAuthCookie(txCookie, appConfig.appOrigin);

  return redirect(url, [oauthCookie]);
});
