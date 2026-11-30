#!/usr/bin/env node
import crypto from 'node:crypto';

const [,, rawBaseUrl, rawCookieValue] = process.argv;
if (!rawBaseUrl || !rawCookieValue) {
  console.error('Usage: node scripts/smoke-test.mjs <baseUrl> <ledger_session cookie value>');
  process.exit(1);
}
const baseUrl = rawBaseUrl.replace(/\/+$/, '');
const cookieName = baseUrl.startsWith('https://') ? '__Host-ledger_session' : 'ledger_session';
const cookieValue = rawCookieValue.startsWith(`${cookieName}=`)
  ? rawCookieValue.slice(cookieName.length + 1)
  : rawCookieValue;
const cookieHeader = `${cookieName}=${cookieValue}`;

function fail(step, message) {
  console.error(`[FAIL] ${step}: ${message}`);
  process.exit(1);
}

async function run() {
  let initialBalancePaise;

  // Step 1: GET /api/ledger
  try {
    const res = await fetch(`${baseUrl}/api/ledger`, {
      method: 'GET',
      headers: {
        Cookie: cookieHeader,
      },
    });

    if (res.status !== 200) {
      fail('Step 1', `GET /api/ledger returned status ${res.status}`);
    }

    const data = await res.json().catch(() => null);
    if (!data || data.success !== true) {
      fail('Step 1', 'GET /api/ledger data.success is not true');
    }

    if (typeof data.currentBalancePaise !== 'number') {
      fail('Step 1', 'GET /api/ledger currentBalancePaise is not a number');
    }

    initialBalancePaise = data.currentBalancePaise;
    console.log(`[PASS] Step 1: GET /api/ledger (Balance: ${initialBalancePaise} paise)`);
  } catch (err) {
    fail('Step 1', `Request failed: ${err.message}`);
  }

  // Step 2: POST /api/add-transaction
  const key = crypto.randomUUID();
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  const payload = {
    date,
    deductionPaise: 100,
    additionPaise: 200,
    description: 'Smoke Test',
    idempotencyKey: key,
  };

  try {
    const res = await fetch(`${baseUrl}/api/add-transaction`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-Requested-With': 'ledger-app',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (res.status !== 201) {
      fail('Step 2', `POST /api/add-transaction returned status ${res.status}`);
    }

    const data = await res.json().catch(() => null);
    if (!data || data.success !== true || data.duplicate !== false) {
      fail('Step 2', 'POST /api/add-transaction did not return success=true and duplicate=false');
    }

    console.log(`[PASS] Step 2: POST /api/add-transaction (New balance: ${data.currentBalancePaise} paise)`);
  } catch (err) {
    fail('Step 2', `Request failed: ${err.message}`);
  }

  // Step 3: POST replay with identical payload and key
  try {
    const res = await fetch(`${baseUrl}/api/add-transaction`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'X-Requested-With': 'ledger-app',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    });

    if (res.status !== 200) {
      fail('Step 3', `POST /api/add-transaction replay returned status ${res.status}`);
    }

    const data = await res.json().catch(() => null);
    if (!data || data.success !== true || data.duplicate !== true) {
      fail('Step 3', 'POST /api/add-transaction replay duplicate check failed');
    }

    console.log('[PASS] Step 3: POST /api/add-transaction replay duplicate check');
  } catch (err) {
    fail('Step 3', `Request failed: ${err.message}`);
  }

  // Step 4: GET /api/ledger verification
  try {
    const res = await fetch(`${baseUrl}/api/ledger`, {
      method: 'GET',
      headers: {
        Cookie: cookieHeader,
      },
    });

    if (res.status !== 200) {
      fail('Step 4', `GET /api/ledger returned status ${res.status}`);
    }

    const data = await res.json().catch(() => null);
    if (!data || data.success !== true) {
      fail('Step 4', 'GET /api/ledger data.success is not true');
    }

    if (data.currentBalancePaise !== initialBalancePaise + 100) {
      fail('Step 4', `Balance mismatch: expected ${initialBalancePaise + 100}, got ${data.currentBalancePaise}`);
    }

    console.log('[PASS] Step 4: Balance verified (+100 paise once)');
  } catch (err) {
    fail('Step 4', `Request failed: ${err.message}`);
  }

  // Step 5: GET /api/ledger without cookie
  try {
    const res = await fetch(`${baseUrl}/api/ledger`, {
      method: 'GET',
    });

    if (res.status !== 401) {
      fail('Step 5', `Expected status 401 without cookie, got ${res.status}`);
    }

    console.log('[PASS] Step 5: Unauthorized check without cookie');
  } catch (err) {
    fail('Step 5', `Request failed: ${err.message}`);
  }

  console.log('All smoke test steps PASSED.');
  process.exit(0);
}

run().catch((err) => {
  console.error(`[FAIL] Unexpected error: ${err.message}`);
  process.exit(1);
});
