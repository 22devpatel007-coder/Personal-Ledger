# Personal Ledger Calculator (v3 — Google Sign-In)

A personal running-balance ledger PWA where each user signs in with Google and the app automatically creates and manages `Personal Ledger` spreadsheets in the user's own Google Drive.

## Requirements

- Node.js 20+ (`.nvmrc` is set to `20`)
- A Google Cloud project with **Google Sheets API** and **Google Drive API** enabled
- A Google OAuth 2.0 **Web application** client (`GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`)
- A Netlify account for deployment

## Google Cloud Setup

1. In Google Cloud Console, ensure **Google Sheets API** and **Google Drive API** are enabled.
2. Go to **Google Auth Platform** -> **Branding / Consent Screen** (External; app name and support email).
3. Add scopes: `openid`, `email`, `profile`, `https://www.googleapis.com/auth/drive.file`.
4. Go to **Clients** -> **Create Web application**:
   - Add authorized redirect URI: `http://localhost:8888/api/auth/callback` (and `https://<your-site>.netlify.app/api/auth/callback` for production).
   - Copy the Client ID and Client Secret.
5. Set Publishing status to **In production** (if left in Testing mode, add test users and note that refresh tokens expire after 7 days).

## Environment Variables

Copy `.env.example` to `.env` (`.env` is git-ignored):

- `GOOGLE_CLIENT_ID`: Google OAuth Client ID
- `GOOGLE_CLIENT_SECRET`: Google OAuth Client Secret
- `SESSION_SECRET`: 32+ random characters (e.g. `node -p "require('crypto').randomBytes(32).toString('base64url')"`)
- `APP_ORIGIN`: Allowed origin without trailing slash (`http://localhost:8888` locally, or `https://your-site.netlify.app` in production)
- `GOOGLE_SHEET_NAME`: Tab name inside the spreadsheet (default `Transactions`)
- `ALLOWED_EMAILS`: Optional comma-separated list of allowed Google emails (leave empty to allow any Google account)

## Local Setup & Scripts

```bash
npm install
npm run dev:full   # Runs Vite + Netlify Functions locally at http://localhost:8888
```

Available scripts:
- `npm run dev` — Start Vite dev server
- `npm run dev:full` — Start Netlify CLI dev server (frontend + `/api/*` functions)
- `npm run build` — Production build to `dist/`
- `npm run preview` — Preview production build
- `npm test` — Run Vitest test suite
- `npm run icons` — Regenerate PNG icons in `public/icons/` from SVG
- `node scripts/smoke-test.mjs <baseUrl> <ledger_session_cookie_value>` — Run end-to-end API smoke test

## Features (v4)

- **History search**: Filter transactions across the entire ledger by exact date (`YYYY-MM-DD`) and/or case-insensitive description text (plain text match). Search controls are disabled while offline.
- **Show more paging**: Transaction history initially displays 3 rows and reveals 3 more rows per **Show more** tap, fetching older rows from the server when needed.

## Features (v3)

- **Edit & delete transactions**: Edit or delete any transaction row from the history table; all later `Previous` and `New Balance` values are automatically recalculated. The opening balance row cannot be edited or deleted, and deletion is permanent.
- **CSV export**: Click **Download CSV** in Quick Actions to export the active ledger with re-importable columns (`Date`, `Description`, `Deduction`, `Addition`, `Balance`). Works even when a ledger has reached its size limit.
- **Multiple ledgers**: Manage up to 20 ledgers per Google account using the switcher in the header and the **+ New ledger** flow. Rename or delete ledgers directly in Google Drive.
- **Size limits & rollover**: At 80% capacity, a warning banner advises you to **Download CSV and start a new ledger with current balance as opening balance**. At 100% capacity, new entries and CSV imports are blocked (editing, deleting, and exporting remain available).

## CSV Import Guide (Migrating Existing Data)

1. In your existing sheet, export as CSV (`File -> Download -> Comma Separated Values (.csv)`).
2. Required columns (case-insensitive): `Date` (`YYYY-MM-DD`, `DD-MM-YYYY`, or `DD/MM/YYYY`), `Deduction` (or `Debit`), `Addition` (or `Credit`), optional `Description` (`About` / `Note`), and optional `Balance` (`New Balance`) for cross-check warnings.
3. Sign in, create your ledger with the starting opening balance, then click **Import old data** in Quick Actions.
4. Select your `.csv` file (up to 5 MB / 100,000 rows), review the preview/warnings, and click **Start Import**.
5. Imports upload in sequential chunks of 500 rows with deterministic idempotency keys, so re-selecting the same file safely resumes without duplicating rows.

## Deploy to Netlify

1. Push the repository to GitHub.
2. In Netlify, choose **Import from Git** (`npm run build`, publish `dist`, functions `netlify/functions`).
3. Set all environment variables in Netlify Site Settings (with `APP_ORIGIN` set to your live `https://...netlify.app` URL, no trailing slash).
4. Add `https://<your-site>.netlify.app/api/auth/callback` to your Google OAuth client's authorized redirect URIs.
5. Deploy.

## Device Install & Sign-In Notes

- **Android (Chrome)**: Open the site, tap the browser menu, and select **Install app** / **Add to Home screen**.
- **iPhone / iPad (Safari)**: Open the site in Safari, tap **Share**, then **Add to Home Screen**. Note: if Google Sign-In cannot complete inside iOS standalone PWA mode, sign in via Safari directly.
- **macOS (Chrome)**: Click the install icon in the address bar.

## Known Limitations

- **Single-writer assumption**: Two simultaneous writes by the same user from different devices can interleave; the integrity check detects mismatches on the next read and disables saving until repaired.
- **Large-ledger edits**: Editing or deleting very old rows in a large ledger rewrites all subsequent rows and can hit `EDIT_TOO_LARGE`.
- **Permanent deletes**: Deleting a transaction cannot be undone in the app; use Google Sheets **Version History** to recover deleted rows.
- **PDF export**: Best-effort export (5.5 MB limit). For very large ledgers, open the Google Sheet directly and use `File -> Download -> PDF`.
- **Netlify deploy previews**: OAuth redirect URIs are only registered for `localhost:8888` and the production URL.
- **History search URL**: Search text travels in the `GET` request URL and can appear in Netlify request logs (it is never logged by the app); do not search for secrets.
- **Exact-day date search**: Date search matches an exact day only (no date range or month filter).
- **Full-sheet reads**: The server still reads the whole sheet on each request; very large ledgers follow the existing limits and warnings.
