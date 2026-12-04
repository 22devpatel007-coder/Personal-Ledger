import { useState, useEffect, useCallback, useRef } from 'react';
import {
  deleteTransaction,
  fetchLedger,
  listLedgers,
  saveTransaction,
  selectLedger,
  setupLedger,
  signOut as apiSignOut,
  updateTransaction,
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

function saveSnapshot(sub, ledgerId, data, syncedAt) {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        SNAPSHOT_KEY,
        JSON.stringify({ sub: sub || '', ledgerId: ledgerId || '', data, syncedAt })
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

function getLedgerIdFromUrl(sheetUrl) {
  if (typeof sheetUrl !== 'string') return '';
  const match = sheetUrl.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]+)/);
  return match ? match[1] : '';
}

export function useLedger() {
  const [snapshot] = useState(() => loadSnapshot());

  const [data, setData] = useState(() => snapshot?.data ?? null);
  const [status, setStatus] = useState('loading');
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [ledgers, setLedgers] = useState([]);
  const [activeLedgerId, setActiveLedgerId] = useState(() => snapshot?.ledgerId || null);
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

  const refreshLedgers = useCallback(async (fallbackId = null) => {
    try {
      const res = await listLedgers();
      if (Array.isArray(res?.ledgers)) {
        setLedgers(res.ledgers);
      }
      if (res?.activeId !== undefined) {
        setActiveLedgerId(res.activeId || fallbackId || null);
      } else if (fallbackId) {
        setActiveLedgerId(fallbackId);
      }
    } catch {
      // Best-effort ledger list refresh
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const res = await fetchLedger({ limit: 50 });
      const syncedAt = res?.fetchedAt || new Date().toISOString();
      const sub = getSnapshotSub(res);
      const ledgerId = getLedgerIdFromUrl(res?.sheetUrl);
      dataRef.current = res;
      setData(res);
      if (ledgerId) {
        setActiveLedgerId(ledgerId);
      }
      setLastSyncedAt(syncedAt);
      setIsStale(false);
      setStatus('ready');
      setError(null);
      saveSnapshot(sub, ledgerId, res, syncedAt);
      refreshLedgers(ledgerId);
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
  }, [refreshLedgers]);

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
  }, [refreshLedgers]);

  const setup = useCallback(
    async (openingPaise, name) => {
      const res = await setupLedger(openingPaise, name);
      const syncedAt = res?.fetchedAt || new Date().toISOString();
      const sub = getSnapshotSub(res);
      const ledgerId = getLedgerIdFromUrl(res?.sheetUrl);
      dataRef.current = res;
      setData(res);
      if (ledgerId) {
        setActiveLedgerId(ledgerId);
      }
      setLastSyncedAt(syncedAt);
      setIsStale(false);
      setStatus('ready');
      setError(null);
      saveSnapshot(sub, ledgerId, res, syncedAt);
      refreshLedgers(ledgerId);
      return res;
    },
    [refreshLedgers]
  );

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

  const update = useCallback(
    async (payload) => {
      setSaving(true);
      try {
        const res = await updateTransaction(payload);
        await refresh();
        return res;
      } catch (err) {
        if (err?.code === 'LEDGER_CHANGED') {
          await refresh();
        }
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [refresh]
  );

  const remove = useCallback(
    async (payload) => {
      setSaving(true);
      try {
        const res = await deleteTransaction(payload);
        await refresh();
        return res;
      } catch (err) {
        if (err?.code === 'LEDGER_CHANGED') {
          await refresh();
        }
        throw err;
      } finally {
        setSaving(false);
      }
    },
    [refresh]
  );

  const switchLedger = useCallback(
    async (id) => {
      const res = await selectLedger(id);
      if (Array.isArray(res?.ledgers)) {
        setLedgers(res.ledgers);
      }
      setActiveLedgerId(res?.activeId || id);
      await refresh();
      return res;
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
  }, [refreshLedgers]);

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
    limits: data?.limits ?? null,
    ledgers,
    activeLedgerId,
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
    update,
    remove,
    switchLedger,
    signOut,
  };
}

export default useLedger;
