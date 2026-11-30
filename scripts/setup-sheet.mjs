import { JWT } from 'google-auth-library';
import { parseRupeesToPaise, paiseToRupeesNumber } from '../shared/money.js';
import { todayLocalISO } from '../shared/format.js';

const HEADERS = ['Transaction ID', 'Date', 'Previous Balance', 'Deduction', 'Addition',
  'New Balance', 'Description', 'Created At', 'Idempotency Key'];

const [name, opening, email] = process.argv.slice(2);
if (!name || !/^[A-Za-z0-9 _-]{1,50}$/.test(name) || !opening || !/^\S+@\S+\.\S+$/.test(email || '')) {
  console.error('Usage: node --env-file=.env scripts/setup-sheet.mjs "<name>" <openingRupees> <your@gmail.com>');
  process.exit(1);
}

const { GOOGLE_SERVICE_ACCOUNT_EMAIL: clientEmail, GOOGLE_PRIVATE_KEY: rawKey } = process.env;
const sheetName = process.env.GOOGLE_SHEET_NAME || 'Transactions';
if (!clientEmail || !rawKey) {
  console.error('Missing GOOGLE_SERVICE_ACCOUNT_EMAIL or GOOGLE_PRIVATE_KEY in .env');
  process.exit(1);
}

const client = new JWT({
  email: clientEmail,
  key: rawKey.replace(/\\n/g, '\n'),
  scopes: ['https://www.googleapis.com/auth/spreadsheets', 'https://www.googleapis.com/auth/drive'],
});

let step = 'init';
try {
  const openingRupees = paiseToRupeesNumber(parseRupeesToPaise(opening));
  const today = todayLocalISO();

  step = 'create';
  const created = await client.request({
    url: 'https://sheets.googleapis.com/v4/spreadsheets',
    method: 'POST',
    data: { properties: { title: `Personal Ledger - ${name}` }, sheets: [{ properties: { title: sheetName } }] },
  });
  const id = created.data.spreadsheetId;

  step = 'write';
  const range = encodeURIComponent(`'${sheetName}'!A1:I2`);
  await client.request({
    url: `https://sheets.googleapis.com/v4/spreadsheets/${id}/values/${range}?valueInputOption=RAW`,
    method: 'PUT',
    data: { values: [HEADERS,
      ['OPENING', today, 0, 0, 0, openingRupees, 'Opening Balance', new Date().toISOString(), '']] },
  });

  step = 'share';
  await client.request({
    url: `https://www.googleapis.com/drive/v3/files/${id}/permissions?sendNotificationEmail=false`,
    method: 'POST',
    data: { type: 'user', role: 'writer', emailAddress: email },
  });

  console.log(`Created. spreadsheetId: ${id}`);
} catch (err) {
  const g = err && err.response && err.response.data && err.response.data.error;
  console.error(`Failed at ${step}:`, (g && g.message) || (err && err.message));
  process.exit(1);
}