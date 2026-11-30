import { useState, useEffect, useCallback, useRef } from 'react';
import {
  fetchLedger,
  saveTransaction,
  setupLedger,
  signOut as apiSignOut,
} from '../services/ledgerApi.js';

const SNAPSHOT_KEY = 'ledger.snapshot';

function loadSnapshot() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.data != null) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveSnapshot(sub, data, syncedAt) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        SNAPSHOT_KEY,
        JSON.stringify({ sub: sub || '', data, syncedAt })
      );
    }
  } catch {
    // Ignore storage errors (quota, blocked storage, etc.)
  }
}

function clearSnapshot() {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SNAPSHOT_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

function getSnapshotSub(res) {
  return res?.sub || res?.user?.email || '';
}

export function useLedger() {
  const [snapshot] = useState(() => loadSnapshot());

  const [data, setData] = useState(() => snapshot?.data ?? null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [isOffline, setIsOffline] = useState(() => {
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return !navigator.onLine;
    }
    return false;
  });
  const [isStale, setIsStale] = useState(() => Boolean(snapshot));
  const [lastSyncedAt, setLastSyncedAt] = useState(() => snapshot?.syncedAt ?? null);

  const dataRef = useRef(snapshot?.data ?? null);
  const loadingMoreRef = useRef(false);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchLedger({ limit: 50 });
      const syncedAt = res?.fetchedAt || new Date().toISOString();
      const sub = getSnapshotSub(res);
      dataRef.current = res;
      setData(res);
      setLastSyncedAt(syncedAt);
      setIsStale(false);
      setStatus('ready');
      setError(null);
      saveSnapshot(sub, res, syncedAt);
      return res;
    } catch (err) {
      setError(err);
      if (
        err?.status === 401 ||
        err?.code === 'UNAUTHORIZED' ||
        err?.code === 'SESSION_EXPIRED'
      ) {
        clearSnapshot();
        dataRef.current = null;
        setData(null);
        setIsStale(false);
        setLastSyncedAt(null);
        setStatus('signedOut');
      } else if (err?.status === 404 || err?.code === 'LEDGER_NOT_FOUND') {
        clearSnapshot();
        dataRef.current = null;
        setData(null);
        setIsStale(false);
        setLastSyncedAt(null);
        setStatus('setupRequired');
      } else if (err?.status === 409 || err?.code === 'LEDGER_INVALID') {
        dataRef.current = null;
        setData(null);
        setIsStale(false);
        setStatus('invalid');
      } else if (dataRef.current != null) {
        setIsStale(true);
        setStatus('ready');
      } else {
        setStatus('error');
      }
    }
  }, []);

  const loadMore = useCallback(async () => {
    const current = dataRef.current;
    if (!current?.pageInfo?.hasMore || loadingMoreRef.current) {
      return;
    }
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const res = await fetchLedger({
        limit: 50,
        beforeRow: current.pageInfo.nextBeforeRow,
      });
      const prev = dataRef.current || current;
      const merged = {
        ...prev,
        transactions: [
          ...(Array.isArray(prev.transactions) ? prev.transactions : []),
          ...(Array.isArray(res?.transactions) ? res.transactions : []),
        ],
        pageInfo: res?.pageInfo ?? prev.pageInfo,
      };
      dataRef.current = merged;
      setData(merged);
      return res;
    } catch (err) {
      setError(err);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, []);

  const setup = useCallback(async (openingPaise) => {
    const res = await setupLedger(openingPaise);
    const syncedAt = res?.fetchedAt || new Date().toISOString();
    const sub = getSnapshotSub(res);
    dataRef.current = res;
    setData(res);
    setLastSyncedAt(syncedAt);
    setIsStale(false);
    setStatus('ready');
    setError(null);
    saveSnapshot(sub, res, syncedAt);
    return res;
  }, []);

  const save = useCallback(
    async (payload) => {
      setSaving(true);
      try {
        const res = await saveTransaction(payload);
        await refresh();
        return res;
      } finally {
        setSaving(false);
      }
    },
    [refresh]
  );

  const signOut = useCallback(async () => {
    try {
      await apiSignOut();
    } finally {
      clearSnapshot();
      dataRef.current = null;
      setData(null);
      setIsStale(false);
      setLastSyncedAt(null);
      setError(null);
      setStatus('signedOut');
    }
  }, []);

  useEffect(() => {
    refresh();

    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      setIsOffline(false);
      refresh();
    };

    const handleOffline = () => {
      setIsOffline(true);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [refresh]);

  return {
    data,
    status,
    error,
    saving,
    loadingMore,
    isOffline,
    isStale,
    lastSyncedAt,
    refresh,
    loadMore,
    setup,
    save,
    signOut,
  };
}

export default useLedger;
