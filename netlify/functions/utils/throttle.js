const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000; // 15 minutes

const map = new Map();

function getIpKey(ip) {
  if (!ip) {
    return 'unknown';
  }
  if (typeof ip === 'string') {
    return ip.trim() || 'unknown';
  }
  return 'unknown';
}

export function isBlocked(ip) {
  const key = getIpKey(ip);
  const now = Date.now();
  const entry = map.get(key);

  if (entry) {
    if (now >= entry.resetAt) {
      map.delete(key);
      return false;
    }
    if (entry.count >= MAX_FAILURES) {
      return true;
    }
  }

  return false;
}

export function recordFailure(ip) {
  const key = getIpKey(ip);
  const now = Date.now();
  const entry = map.get(key);

  if (entry && now < entry.resetAt) {
    entry.count += 1;
  } else {
    map.set(key, { count: 1, resetAt: now + WINDOW_MS });
  }
}

export function reset(ip) {
  const key = getIpKey(ip);
  map.delete(key);
}

export function resetThrottleForTests() {
  map.clear();
}
