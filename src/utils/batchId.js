const LOCAL_STORAGE_PREFIX = 'cal-pwa:import-batch:';
const BATCH_ID_REGEX = /^[a-f0-9]{12}$/;

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function simpleTextKey(text) {
  const sample = text.slice(0, 1024);
  let hash = 2166136261;
  for (let i = 0; i < sample.length; i++) {
    hash ^= sample.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `${LOCAL_STORAGE_PREFIX}${text.length}-${(hash >>> 0).toString(16)}`;
}

function generateRandomBatchId() {
  const bytes = new Uint8Array(6);
  if (globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * Computes a 12-character lowercase hex batch ID for a normalized CSV string.
 * Uses SHA-256 via Web Crypto when available, falling back to a random ID
 * cached in localStorage keyed by text length and prefix hash.
 *
 * @param {string} normalizedText
 * @returns {Promise<string>}
 */
export async function computeBatchId(normalizedText) {
  const text = typeof normalizedText === 'string' ? normalizedText : String(normalizedText ?? '');

  if (globalThis.crypto?.subtle?.digest) {
    const encoded = new TextEncoder().encode(text);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
    return bytesToHex(new Uint8Array(digest).slice(0, 6));
  }

  const storageKey = simpleTextKey(text);
  try {
    const existing = globalThis.localStorage?.getItem(storageKey);
    if (existing && BATCH_ID_REGEX.test(existing)) {
      return existing;
    }
  } catch {
    // Ignore localStorage read errors (e.g. restricted storage).
  }

  const id = generateRandomBatchId();
  try {
    globalThis.localStorage?.setItem(storageKey, id);
  } catch {
    // Ignore localStorage write errors.
  }
  return id;
}
