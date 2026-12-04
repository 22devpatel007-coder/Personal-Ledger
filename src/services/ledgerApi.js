try {
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem('ledger.accessKey');
  }
} catch {
  // Ignore storage errors
}

export class ApiError extends Error {
  constructor(status, code, message, fields, extra) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (fields !== undefined) {
      this.fields = fields;
    }
    if (extra?.sheetUrl !== undefined) {
      this.sheetUrl = extra.sheetUrl;
    }
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(fn) {
  unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

export function signIn() {
  window.location.assign('/api/auth/login');
}

export async function signOut() {
  return request('/api/auth/logout', {
    method: 'POST',
  });
}

function extractFilename(header, fallback = 'Personal-Ledger.pdf') {
  if (!header || typeof header !== 'string') {
    return fallback;
  }
  const encoded = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (encoded && encoded[1]?.trim()) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch {
      // Ignore URI decode error
    }
  }
  const quoted = header.match(/filename="([^"]+)"/i);
  if (quoted && quoted[1]?.trim()) {
    return quoted[1].trim();
  }
  const unquoted = header.match(/filename=([^;]+)/i);
  if (unquoted && unquoted[1]?.trim()) {
    return unquoted[1].trim().replace(/^["']|["']$/g, '');
  }
  return fallback;
}

async function request(path, options = {}) {
  const { isBlob = false, defaultFilename = 'Personal-Ledger.pdf', ...fetchOptions } = options;
  const method = (fetchOptions.method || 'GET').toUpperCase();

  const headers = {
    ...(fetchOptions.headers || {}),
  };

  if (method !== 'GET') {
    headers['X-Requested-With'] = 'ledger-app';
  }

  if (fetchOptions.body) {
    headers['Content-Type'] = 'application/json';
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, 15000);

  try {
    const res = await fetch(path, {
      ...fetchOptions,
      credentials: 'same-origin',
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      let data = null;
      try {
        data = await res.json();
      } catch {
        // Body was not JSON or empty
      }

      const errObj = data?.error || {};

      if (res.status === 401) {
        if (typeof unauthorizedHandler === 'function') {
          try {
            unauthorizedHandler();
          } catch {
            // Ignore handler errors
          }
        }
        throw new ApiError(
          401,
          errObj.code || 'UNAUTHORIZED',
          errObj.message || 'Unauthorized'
        );
      }

      throw new ApiError(
        res.status,
        errObj.code || 'ERROR',
        errObj.message || 'Request failed',
        errObj.fields,
        errObj.sheetUrl !== undefined ? { sheetUrl: errObj.sheetUrl } : undefined
      );
    }

    if (isBlob) {
      const disposition = res.headers.get('content-disposition');
      const filename = extractFilename(disposition, defaultFilename);
      const blob = await res.blob();
      return { blob, filename };
    }

    return await res.json();
  } catch (err) {
    if (err instanceof ApiError) {
      throw err;
    }
    throw new ApiError(0, 'NETWORK', 'Network error');
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchLedger({ limit = 50, beforeRow = null, date = null, q = null } = {}) {
  const params = new URLSearchParams();
  params.set('limit', String(limit));
  if (beforeRow != null) {
    params.set('beforeRow', String(beforeRow));
  }
  if (typeof date === 'string' && date.trim() !== '') {
    params.set('date', date.trim());
  }
  if (typeof q === 'string' && q.trim() !== '') {
    params.set('q', q.trim());
  }
  return request(`/api/ledger?${params.toString()}`);
}

export async function setupLedger(openingPaise, name) {
  const payload = name !== undefined ? { openingPaise, name } : { openingPaise };
  return request('/api/setup-ledger', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function saveTransaction(payload) {
  return request('/api/add-transaction', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateTransaction(payload) {
  return request('/api/update-transaction', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function deleteTransaction(payload) {
  return request('/api/delete-transaction', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function importChunk(payload) {
  return request('/api/import-transactions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function listLedgers() {
  return request('/api/ledgers');
}

export async function selectLedger(id) {
  return request('/api/select-ledger', {
    method: 'POST',
    body: JSON.stringify({ id }),
  });
}

export async function downloadPdf() {
  return request('/api/export-pdf', { isBlob: true, defaultFilename: 'Personal-Ledger.pdf' });
}

export async function downloadCsv() {
  return request('/api/export-csv', { isBlob: true, defaultFilename: 'Personal-Ledger.csv' });
}
