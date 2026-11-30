# GOOGLE_LOGIN_PLAN.md — v2: Google Sign-In + auto-created personal Google Sheet (Netlify)

> Put this file in `docs/`. Read order: PROJECT → ARCHITECTURE → this file → PHASES → TASKS → PROMPT.
> Where this file conflicts with ARCHITECTURE/PROJECT/TASKS, **this file wins for v2** (see §2). Everything not listed in §2 stays as is.
> PROMPT.md rules still apply: MAIN does all work, one task at a time, PowerShell, minimal diffs, ask the human before deleting any file or adding a package, STOP and write QUESTIONS.md when unsure. Phase prefix for v2 is `G`.

## 1. Goal
Any user signs in with Google. The app creates a `Personal Ledger` spreadsheet **in that user's own Drive**, and all data stays in it (readable in the Google Sheets app on any device, with or without this app). New data uses the existing form. Old data comes in through CSV import. No service account, no `LEDGER_USERS`, no access keys, no manual user setup.

## 2. Decisions (LOCKED for v2)
| ID | Decision | Replaces |
|---|---|---|
| V1 | Hosting stays **Netlify** (Functions v2). No move to Cloudflare. | — |
| V2 | Auth = Google OAuth 2.0 **authorization-code flow + PKCE, server-side**. No Google script in the browser, so CSP stays unchanged (§12 item 9 holds). | D6, §7 |
| V3 | Scopes: `openid email profile https://www.googleapis.com/auth/drive.file` (the app only sees files it created). | service account |
| V4 | Session = **encrypted HttpOnly cookie** (AES-256-GCM) holding the Google refresh token. No database. | `localStorage['ledger.accessKey']` |
| V5 | One spreadsheet per user, created in the user's Drive by the app, found again via Drive `appProperties`. Columns A–I, opening row, tab name unchanged. | D4 ownership, H-P0-1/2 |
| V6 | Old data = **CSV file import only** (no paste, no Drive Picker). | — |
| V7 | `GET /api/ledger` is **paginated** (Netlify response cap ~6 MB; the real ledger is large). | §6 ledger response |
| V8 | Writes unchanged: server-authoritative math in paise, append-only, `RAW`, idempotency key in column I. | — |
| V9 | No new runtime dependency. `google-auth-library` becomes unused (remove only after human approval, G7). | §2 |
| V10 | Optional `ALLOWED_EMAILS` allowlist (empty = anyone may sign in). | — |
| V11 | PDF export is best-effort with a fallback message. | D12 |
Unchanged: D1, D2, D3, D5, D7–D11, D13, all of `shared/money.js`, `format.js`, `validation.js`.

## 3. Flow
```
Browser ──GET /api/auth/login──► 302 Google consent ──► GET /api/auth/callback ──► Set-Cookie, 302 /
Browser ──GET /api/ledger (cookie)──► find sheet (cookie sid → Drive search) ──► Sheets read
   404 LEDGER_NOT_FOUND ──► SetupScreen(opening balance) ──POST /api/setup-ledger──► create+init sheet
Browser ──POST /api/import-transactions (chunks of ≤500 rows)──► append
```

## 4. Contracts

### 4.1 Env (`.env.example`, empty values)
```
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
SESSION_SECRET=          # 32+ chars: node -p "require('crypto').randomBytes(32).toString('base64url')"
APP_ORIGIN=http://localhost:8888
GOOGLE_SHEET_NAME=Transactions
ALLOWED_EMAILS=          # optional, comma separated, case-insensitive
```
`config.js` validates: client id/secret non-empty, `SESSION_SECRET` ≥ 32 chars, `APP_ORIGIN` valid origin without trailing slash, sheet name regex as before, allowlist emails valid. Failure → `CONFIG_ERROR` (log variable name only). Removed vars: `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_PRIVATE_KEY`, `AUTH_SALT`, `LEDGER_USERS`.

### 4.2 Cookies and session
- `ledger_session` (name `__Host-ledger_session` when `APP_ORIGIN` is https): `HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=2592000`. On `http://localhost` omit `Secure` and the `__Host-` prefix (Safari rejects Secure on http).
- Value = base64url(iv12 ‖ tag16 ‖ ciphertext). Key = `crypto.hkdfSync('sha256', SESSION_SECRET, 'ledger', 'session-v1', 32)`.
- Plaintext JSON: `{ v:1, sub, email, name, rt, at?, atExp?, sid?, exp }` (`rt` refresh token, `at` access token, `sid` spreadsheet id, `exp` = login + 30 days). If the encoded value would exceed 3800 bytes, drop `at`.
- `ledger_oauth` (login transaction): `HttpOnly; SameSite=Lax; Path=/api/auth; Max-Age=600`, encrypted `{ state, verifier, ts }`.
- Decrypt failure, bad version or expired `exp` = signed out (never an exception).
- Access token: reuse if `atExp − now > 60 s`, else refresh with `rt`; if the session changed, the handler adds a fresh `Set-Cookie` to the response.

### 4.3 Endpoints (all JSON responses keep `no-store` + `nosniff`)
| Method + path | Auth | Notes |
|---|---|---|
| GET `/api/auth/login` | none | builds PKCE + state, sets `ledger_oauth`, 302 to Google (`access_type=offline&prompt=consent`) |
| GET `/api/auth/callback` | none | verifies state, exchanges code, checks scope/id_token/allowlist, sets session, 302 `/` |
| POST `/api/auth/logout` | optional | best-effort revoke of the refresh token, always clears cookies, 200 |
| GET `/api/ledger` | cookie | §4.5 |
| POST `/api/setup-ledger` | cookie | `{ openingPaise }` integer 0..MAX → create/init ledger, idempotent, returns same body as GET ledger |
| POST `/api/add-transaction` | cookie | body and steps as §6 of ARCHITECTURE |
| POST `/api/import-transactions` | cookie | §4.6 |
| GET `/api/export-pdf` | cookie | whole spreadsheet, best-effort (§5) |

Every non-GET request requires header `X-Requested-With: ledger-app` and, when `Origin` is present, `Origin === APP_ORIGIN`; otherwise `403 FORBIDDEN_ORIGIN`. OAuth callback failures are throttled per IP with `throttle.js` (5 per 15 min → 429).

### 4.4 New / changed error codes
`UNAUTHORIZED 401` (no or bad session) · `SESSION_EXPIRED 401` (Google refused the refresh token; cookie cleared) · `LEDGER_NOT_FOUND 404` · `LEDGER_INVALID 409` (tab/headers/opening row altered; envelope may carry `error.sheetUrl`) · `LEDGER_CHANGED 409` (sheet changed during an import) · `PAYLOAD_TOO_LARGE 413` (import limit 262144 bytes; others stay 2048). Removed: access-key `RATE_LIMITED` meaning (code kept for callback throttle).

### 4.5 Ledger response changes
- Query: `?limit=50` (default 50, max 200) and optional `?beforeRow=N` (older page).
- First page response = old shape plus `lastRow` (sheet row number of the last data row), `pageInfo: { hasMore, nextBeforeRow }`, `user: { name, email }`. `summary`, `currentBalancePaise`, `integrity` are computed from **all** rows. `transactions` = newest-first page; the opening row appears only when it falls in the page.
- `beforeRow` response = `{ success, transactions, pageInfo }` only.
- DTO gains `rowNumber`. No `sheetUrl` secrecy issue: it is the user's own sheet.
- Server still reads `A1:I` once per request (v1). G9 optimizes if needed.

### 4.6 CSV import
**File rules (client):** ≤ 5 MB, ≤ 100,000 data rows, UTF-8 (strip BOM), CRLF/LF, RFC-4180 quotes, delimiter auto-detect `,` `;` tab. Header row required; names case-insensitive: `date`; `deduction` | `debit`; `addition` | `credit`; `description` | `about` | `note`; optional `balance` | `new balance` (cross-check only); other columns ignored. Fully blank lines skipped.
**Normalization:** amounts strip `₹`, spaces and commas, then `parseRupeesToPaise`; dates accept `YYYY-MM-DD`, `DD-MM-YYYY`, `DD/MM/YYYY` (day first; the preview shows the first 5 parsed dates so the user can confirm). Row rules = existing validation (date 2000-01-01..today+366, not both zero, description ≤ 200, no control chars). Errors list line + field (show first 50, block import). Warnings (do not block): dates not ascending; `balance` column mismatch (first mismatch line + expected vs actual).
**Batch id:** first 12 hex chars of SHA-256 of the normalized file text (`crypto.subtle`; if unavailable, random 12 hex saved in localStorage). Same file ⇒ same keys ⇒ re-import never duplicates.
**Chunk request:** `{ batchId, startIndex, afterRow, rows:[{date,deductionPaise,additionPaise,description}] }`, 1..500 rows. Row key = `imp-<batchId>-<index 6 digits>` (matches `/^[A-Za-z0-9-]{16,64}$/`).
**Server per chunk:** validate → read `A{afterRow}:I` (tiny range) →
1. only the `afterRow` row exists → `prev = its F`, compute balances row by row with `calculateBalance`, **one** `values:append` → `{ success, applied, lastRow, currentBalancePaise, duplicate:false }`;
2. rows after `afterRow` already carry this chunk's first key → treat as applied → `duplicate:true` with current `lastRow` and balance (no write);
3. anything else → `409 LEDGER_CHANGED`.
`lastRow` from the append `updatedRange`; if unparsable use `afterRow + rows.length`. Chunks are sent sequentially; the client shows progress, stops on error, and can resume by re-selecting the same file (server skips applied chunks). Before starting, the client calls GET ledger for `lastRow`; if `integrity.ok` is false, import is blocked.
UI warning before start: "Import appends after the existing last row. Import old data before adding new entries."

### 4.7 Ledger sheet lookup / creation
1. Try `session.sid` directly (read). On 404/403/410 on that file → step 2.
2. Drive `files.list` q=`appProperties has { key='ledger' and value='v1' } and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`, `orderBy=createdTime`, `pageSize=10`, `fields=files(id,createdTime)`. Use the oldest; update `sid` in the cookie. None → `LEDGER_NOT_FOUND`.
3. Create (`setup-ledger`): re-run step 2 first (idempotent). Else Drive `files.create` `{ name:'Personal Ledger', mimeType:'application/vnd.google-apps.spreadsheet', appProperties:{ledger:'v1'} }` (property is set atomically), then `initializeLedgerSheet`.
4. `initializeLedgerSheet` is **resumable**: get tabs; if no `Transactions` tab and a single default tab exists → rename it; write headers + `OPENING` row (`RAW`) only if `A1` is empty; if A1 already holds the correct headers → no-op; otherwise `LEDGER_INVALID`. Then best-effort (failure ignored) one `batchUpdate`: freeze row 1, columns B and H as text, C:F number format `#,##0.00`.
5. Validate on read: headers equal `HEADERS`, row 2 is `OPENING`, else `LEDGER_INVALID` (never auto-repair a sheet that holds data).

## 5. Fallback matrix
| Situation | Handling |
|---|---|
| User cancels consent (`error=access_denied`) | redirect `/?auth_error=denied` → "Sign-in cancelled" |
| Drive box unticked (granted scope lacks `drive.file`) | no session; `/?auth_error=scope` → "Allow access to create your ledger" |
| State/PKCE cookie missing, wrong or > 10 min | `auth_error=state` → "Sign-in expired, try again" |
| Token exchange fails / no refresh token | `auth_error=exchange`; log status only |
| id_token `aud`/`iss`/`exp` bad or email not verified | `auth_error=exchange` |
| Email not in `ALLOWED_EMAILS` | no session; `auth_error=not_allowed` |
| Refresh token revoked/expired (`invalid_grant`) | 401 `SESSION_EXPIRED`, clear cookie, sign-in screen |
| Consent screen in Testing mode (refresh token dies in 7 days) | publish to production (H-G0-2); otherwise expect weekly re-login |
| Google API disabled in project (403 `accessNotConfigured`) | `CONFIG_ERROR`; log `reason` only |
| Sheets/Drive 429 or 5xx on **reads** | one retry after 1 s, then `SHEETS_ERROR` "Google is busy, try again" |
| Same on **append** | never auto-retry; client retries with the same idempotency key |
| Per-call timeouts | token 4 s, Sheets/Drive 6 s (Netlify sync limit ~10 s; verify in G6) |
| Sheet deleted/trashed by user | `LEDGER_NOT_FOUND` → SetupScreen with note "Your previous ledger was not found; export is not possible"; never auto-create without the user pressing Create |
| Tab renamed, headers changed, opening row missing | `LEDGER_INVALID` red banner + link to the sheet, saving disabled |
| Setup crashed halfway (sheet exists, not initialized) | next Create re-runs resumable init instead of creating a second sheet |
| Two tabs/devices press Create together | step 2 search before create; if two sheets exist, oldest wins, extras ignored |
| Drive search lags right after create | cookie `sid` is preferred over search |
| Two devices write at once | integrity check on next read + `LEDGER_INVALID`/inconsistency banner (known limitation §8 of ARCHITECTURE) |
| Double tap Save / import | button disabled while in flight; idempotency keys |
| Import interrupted (tab closed, network) | re-select the same file; applied chunks are skipped |
| Import file wrong format | header/line errors shown, nothing sent |
| Sheet changed during import | `LEDGER_CHANGED`; user reloads, re-selects the same file |
| Ledger larger than 6 MB response | pagination (V7) |
| PDF export rejected or > 5.5 MB (big ledgers) | try docs export URL → Drive `files.export` → else toast "PDF too large; open the sheet and use File → Download"; button stays |
| Offline | snapshot of the first page shown, saves and imports disabled (as before) |
| Snapshot belongs to another account | snapshot stores `sub`; ignore if different; Sign-out clears it |
| Old `ledger.accessKey` in localStorage | removed on startup |
| Cookies blocked/cleared | signed-out screen; data safe in Sheet; re-login finds the sheet via search |
| Revoke access in Google, sign in again | **test in G6**: if the old sheet is not found, user gets SetupScreen; old sheet stays in Drive and can be imported via CSV export |
| iOS standalone PWA cannot complete Google sign-in | **test in G6**; fallback: use the site in Safari; document in README |
| Logout | POST logout: revoke `rt` (best effort), clear cookies, clear snapshot |
| Netlify deploy previews | OAuth redirect URI is not registered there; login works only on localhost:8888 and the production URL |

## 6. Phases and tasks
Format: `Tier` SUB/MAIN/HUMAN · `Owns` = only files you may touch · `Verify` must pass. Every code task ships its test file. Minimal diff on existing files. No `console.log`, no secrets in logs (never log tokens, codes, cookies, CSV content).

### G0 — Prerequisites and docs
- **H-G0-1 (HUMAN):** create branch `feat/google-login` (old access-key version stays on `main`).
- **H-G0-2 (HUMAN) Google Cloud** (same project, Sheets API and Drive API already enabled): Google Auth Platform → set up consent screen (External; app name, support email) → add scopes `openid`, `email`, `profile`, `drive.file` → Clients → create **Web application** → Authorized redirect URI `http://localhost:8888/api/auth/callback` (add the production one in G8) → copy Client ID/Secret → Publishing status **In production**. Check that no verification is demanded (these scopes should be non-sensitive); if Google demands it, stay in Testing, add yourself as a test user, accept weekly re-login.
- **H-G0-3 (HUMAN):** fill `.env` per §4.1 (never share the secret).
- **G0-01 (MAIN):** add this file to `docs/`; add decisions V1–V11 to ARCHITECTURE §18; mark D4/D6/D12 and §7 as "superseded by GOOGLE_LOGIN_PLAN"; add the new files to STRUCTURE.md; add phase tracker rows G0–G9 to PHASES.md. Owns `docs/*`.
- **Gate:** docs consistent; `.env` has all vars.

### G1 — Shared logic (pure)
- **G1-01 `shared/csv.js` + test** · Owns those · `parseCsv(text, {maxRows}) → { delimiter, rows: string[][] }`; BOM, quotes, escaped quotes, CRLF, blank-line skipping, delimiter detection; throws `CsvError('TOO_MANY_ROWS'|'MALFORMED')`. Tests: quotes with commas/newlines, `;`, tab, BOM, ragged rows, 100,001 rows. Verify `npx vitest run shared/csv`.
- **G1-02 `shared/importRows.js` + test** · Depends G1-01 · `mapAndValidateCsv(text, {todayISO}) → { ok, rows:[{line,date,deductionPaise,additionPaise,description,balancePaise?}], errors, warnings, stats:{count,totalAdditionsPaise,totalDeductionsPaise} }`; `validateImportChunk(raw,{todayISO}) → {ok,value}|{ok:false,errors}` (server: integers only, 1..500 rows, `batchId` `/^[a-f0-9]{12}$/`, `startIndex`/`afterRow` integers ≥ 0/≥ 2, same row rules as `validation.js`; reuse its functions, do not copy rules). Tests: header aliases, `₹1,200.50`, `DD/MM/YYYY`, bad date, both zero, 201-char description, balance mismatch warning, descending dates warning, 501 rows rejected, string paise rejected. Verify `npx vitest run shared/importRows`.
- **Gate:** `npx vitest run shared` green.

### G2 — Backend auth foundation
- **G2-01 `config.js` rewrite + `config.test.js`** · §4.1. Tests: valid, each missing var, short secret, bad origin, allowlist parsing, memoize/reset.
- **G2-02 `utils/session.js` + test** · `encryptSession(obj,secret)`, `decryptSession(str,secret)→obj|null`, `buildSessionCookie`, `buildClearCookie`, `parseCookies(header)`, OAuth-tx variants. Tests: roundtrip, tampered byte → null, wrong secret → null, expired → null, size guard drops `at`, cookie flags for http vs https.
- **G2-03 `utils/googleOAuth.js` + test** · `createAuthRequest(config)→{url,txCookieValue}` (state 16 bytes, PKCE S256), `exchangeCode(config,code,verifier)`, `refreshAccessToken(config,rt)` (maps `invalid_grant` → `HttpError(401,'SESSION_EXPIRED')`), `readIdToken(idToken,config)` (payload decode from the token response; check `iss`, `aud`, `exp`, `email_verified`), `revokeToken(rt)` (best effort). Mock `fetch`. Tests: URL params exact, scope missing → error, bad `aud`, unverified email, refresh ok/invalid_grant/5xx.
- **G2-04 `utils/handler.js` + `http.js` (minimal diff) + tests** · `createHandler({methods, auth=true}, fn)`: config → method → origin + `X-Requested-With` for non-GET → `requireUser` (cookie → session → valid access token → `{user:{id:sub,email,name}, accessToken, session}`) → `fn` → append `Set-Cookie` if session changed → errors via `errorResponse`. `http.js`: add `redirect(url, cookies[])`, `appendCookie`. Tests: 401 no cookie, expired session, refresh path sets cookie, CSRF header missing → 403, passthrough.
- **G2-05 auth endpoints** · Owns `netlify/functions/auth-login.js auth-callback.js auth-logout.js tests/functions/auth.test.js` · §4.3 and the fallback rows for consent errors. Tests: login redirect URL + cookie; callback happy path sets session; denied/scope/state/exchange/not_allowed redirects; throttle 429; logout clears cookies even without a session.
- **Gate:** `npx vitest run netlify tests` green; no old `auth.js` import left in new code (file removal waits for G7).

### G3 — Google data layer
- **G3-01 `utils/googleSheets.js` rewrite + test** · functions take `accessToken`: `readLedgerRows`, `readFrom(afterRow)`, `appendRows(values[][])` (returns `{updatedRange}`), `initializeLedgerSheet`. One internal `googleFetch` (timeout, one GET retry on 429/5xx, status/reason-only logging, 404/403-on-file → internal `FILE_UNAVAILABLE`). Writes `valueInputOption=RAW&insertDataOption=INSERT_ROWS`. Tests: read ok, wrong header → `LEDGER_INVALID`, retry on 429, no retry on append, init resumable cases (empty sheet, renamed tab, already initialized, foreign content → `LEDGER_INVALID`), formatting failure ignored.
- **G3-02 `utils/googleDrive.js` + test** · `findLedgerSheet`, `createLedgerFile`, `resolveLedger(user, {create})` implementing §4.7 incl. cookie `sid` update flag. Tests: sid hit, sid 404 → search, none → `LEDGER_NOT_FOUND`, two found → oldest, create is idempotent.
- **G3-03 `ledgerCore.js` minimal diff + test update** · add `rowNumber` to DTO, `paginate(rows,{limit,beforeRow})`, `getLastRow`. Existing tests stay green.
- **Gate:** `npx vitest run netlify` green.

### G4 — Endpoints
- **G4-01 `ledger.js`** (§4.5; `LEDGER_NOT_FOUND`; integrity false still 200).
- **G4-02 `setup-ledger.js`** (validate `openingPaise`; create via `resolveLedger({create:true})`; returns ledger body).
- **G4-03 `add-transaction.js`** minimal diff: user token + resolved sheet instead of service account; steps unchanged.
- **G4-04 `import-transactions.js`** (§4.6, body limit 262144, one append per chunk).
- **G4-05 `export-pdf.js` + `googleExport.js`** minimal diff: user token, fallback chain from §5; filename date in IST.
- **G4-06 tests** · `tests/functions/{ledger,setup-ledger,add-transaction,import-transactions,export-pdf}.test.js` (mock `googleSheets.js`, `googleDrive.js`, `googleOAuth.js`). Must cover: 401; first page + `beforeRow` page; `lastRow`; setup idempotent; add happy path (19929 − 500 + 4000 = 23429), duplicate replay, 409 mismatch, no append on integrity failure; import happy chunk, replay chunk (no append), `LEDGER_CHANGED`, 501 rows, oversized body, balances chained across rows; PDF fallbacks; no secrets in any error body.
- **G4-07 `scripts/smoke-test.mjs` rewrite** · takes `<baseUrl> <ledger_session cookie value>` (copy from DevTools → Application → Cookies); steps as before (add ₹1/₹2, replay key, balance +₹1 once, 401 without cookie); never prints the cookie.
- **Gate:** `npx vitest run` all green.

### G5 — Frontend
- **G5-01 `ledgerApi.js` rewrite** · remove access-key functions; `fetch` same-origin with `X-Requested-With: ledger-app` on non-GET; `signIn()` = `location.assign('/api/auth/login')`; `signOut()`; `fetchLedger({beforeRow})`, `setupLedger(openingPaise)`, `saveTransaction`, `importChunk(payload)`, `downloadPdf`; 401/`SESSION_EXPIRED` → call `onUnauthorized`; 15 s timeout → `ApiError(0,'NETWORK')`; remove legacy `ledger.accessKey` on load.
- **G5-02 `useLedger.js`** · statuses `loading|ready|signedOut|setupRequired|invalid|error`; `loadMore()`; snapshot stores `sub` and only the first page; `save()` as before.
- **G5-03 `LockScreen.jsx/.css` + `SetupScreen.jsx/.css`** · LockScreen = "Sign in with Google" button (own styling, no Google asset/script) + message from `?auth_error` (denied, scope, state, exchange, not_allowed, config), then `history.replaceState` to clean the URL. SetupScreen = opening balance input (`inputmode=decimal`, parsed by `parseRupeesToPaise`) + "Create my ledger" (disabled while creating).
- **G5-04 `utils/batchId.js` (+ test) and `components/ImportPanel.jsx/.css`** · flow: choose `.csv` → parse + validate (`mapAndValidateCsv`) → preview (counts, totals, first 5 dates, final balance, warnings, errors) → confirm → sequential chunks of 500 with progress and Cancel → result summary; resumable by re-selecting the same file; blocks if offline or integrity false; shows the §4.6 warning. "Download CSV template" link built client-side.
- **G5-05 `TransactionHistory` (Load more button, minimal diff) and `QuickActions` ("Import old data" button, minimal diff).**
- **G5-06 `App.jsx` wiring** (minimal diff): states from G5-02, Sign out button replaces Lock, `ImportPanel` shown on demand, `LEDGER_INVALID` banner with sheet link, toasts per ARCHITECTURE §14 plus: SESSION_EXPIRED → sign-in screen, PDF fallback message.
- **Gate:** `npm run build` and `npx vitest run` green.
- **H-G5-1 (HUMAN):** `npm run dev:full`, sign in, create ledger, add a transaction, check the sheet in Google Drive, reload, sign out, sign in again (same sheet found).

### G6 — Platform checks and fallbacks
- **G6-01 (MAIN):** verify the service worker never intercepts `/api/*` navigation (`navigateFallbackDenylist` already has `/^\/api\//`); verify `netlify.toml` CSP needs no change; verify cookie flags on http vs https; check Netlify function timeout setting versus the §5 budgets; record in PROGRESS.md.
- **H-G6-1 (HUMAN) device matrix:** Android Chrome install + sign-in; iPhone Safari; **iPhone standalone sign-in**; macOS Chrome; sign-in after revoking access at myaccount.google.com/permissions (does the old sheet come back?); second Google account on same device (snapshot not shared); cookie cleared → re-login finds sheet.

### G7 — Hardening and cleanup
- **G7-01 (MAIN) security audit** against ARCHITECTURE §12 plus: no tokens/codes/cookies in logs or errors; cookies HttpOnly/Secure; PKCE + state verified; CSRF header enforced; allowlist works; `grep` for `refresh_token`, `client_secret`, `SESSION_SECRET` in `src/` and `dist/` = 0; update checklist wording in PROGRESS.md.
- **G7-02 (MAIN, ask human first):** remove obsolete files `utils/auth.js`, `auth.test.js`, `scripts/hash-key.mjs`, `scripts/setup-sheet.mjs`, old `LEDGER_USERS` code and `hash-key` npm script, and (with approval) the unused `google-auth-library` dependency. Update `.env.example`.
- **G7-03 README:** new setup (Google steps from H-G0-2), env vars, import guide, sign-in notes for iOS standalone, known limitations. No secrets.

### G8 — Deploy and migrate
- **H-G8-1 (HUMAN):** Netlify env vars (§4.1; `APP_ORIGIN` = live URL, no trailing slash); add `https://<site>.netlify.app/api/auth/callback` to the OAuth client; deploy.
- **H-G8-2 (HUMAN) migrate your data:** in the old sheet use File → Download → CSV (columns Date, Deduction, Addition, Description; keep the balance column for the cross-check); sign in on the live site; create the ledger with the **same opening balance** the old data starts from; Import → check preview/warnings → run; confirm the final balance equals the old sheet's last balance.
- **H-G8-3 (HUMAN):** run smoke test on production; install the PWA; add one real transaction.
- **G8-01 (MAIN):** tick PROJECT §9 (adapted: sign-in replaces access key) with evidence; update PHASES/PROGRESS.

### G9 — Scale optimization (only if needed)
Trigger: `GET /api/ledger` slower than ~3 s or more than ~30,000 rows. Option: add a hidden `Meta` tab with formulas (`COUNTA`, `SUM` for totals) so the server reads one cell for the row count and totals, then only the page range; integrity is checked on the returned page and the tail. Needs its own task spec and human approval before work starts.

## 7. Acceptance (final gate)
- [ ] Sign in with Google works; wrong/cancelled consent shows the right message
- [ ] First login creates `Personal Ledger` in the user's Drive; second login reuses it (also after clearing cookies)
- [ ] Add transaction appends exactly one row; replay creates none
- [ ] CSV import of the real file: final balance equals old sheet; re-importing the same file adds nothing
- [ ] Large ledger loads (first page quick, Load more works, summary totals correct)
- [ ] Sheet opens and is editable in the Google Sheets app on phone, without this app
- [ ] Session expiry/revoke returns to sign-in without data loss
- [ ] No tokens, secrets or cookies in repo, bundle, logs or error bodies
- [ ] `npm test` and `npm run build` pass; device matrix filled

## 8. Open risks (verify, do not assume)
1. `drive.file` and `openid/email/profile` should be non-sensitive (no Google verification); confirm in the consent screen. If not, Testing mode means weekly re-login.
2. After revoking access and signing in again, the app may not see its earlier sheet (G6 test); CSV import is the recovery path.
3. PDF export of a Sheets file with `drive.file` and for very large ledgers may fail; fallback in §5.
4. Google sign-in inside an iOS standalone PWA; fallback in §5.
5. Netlify function timeout and the free-plan usage limits: check current Netlify pricing page before deploy.
6. `prompt=consent` on every login creates a new refresh token each time (Google keeps ~100 per account); logout revokes the old one.
