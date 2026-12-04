import { useState, useEffect, useCallback, useRef } from 'react';
import {
  signIn,
  setUnauthorizedHandler,
  downloadPdf,
  downloadCsv,
  importChunk,
} from './services/ledgerApi.js';
import { saveBlob } from './utils/download.js';
import { useLedger } from './hooks/useLedger.js';
import LockScreen from './components/LockScreen.jsx';
import SetupScreen from './components/SetupScreen.jsx';
import ImportPanel from './components/ImportPanel.jsx';
import EditTransactionModal from './components/EditTransactionModal.jsx';
import LedgerSwitcher from './components/LedgerSwitcher.jsx';
import OfflineBanner from './components/OfflineBanner.jsx';
import BalanceCard from './components/BalanceCard.jsx';
import TransactionForm from './components/TransactionForm.jsx';
import SummaryCard from './components/SummaryCard.jsx';
import TransactionHistory from './components/TransactionHistory.jsx';
import HistorySearch from './components/HistorySearch.jsx';
import QuickActions from './components/QuickActions.jsx';
import InstallButton from './components/InstallButton.jsx';
import Toast from './components/Toast.jsx';

const VISIBLE_STEP = 3;

function LimitBanner({ limits }) {
  if (!limits || (!limits.warn && !limits.full)) {
    return null;
  }
  const isFull = Boolean(limits.full);
  return (
    <div
      className="card"
      role="alert"
      style={{
        borderColor: isFull ? 'var(--red)' : '#d97706',
        background: isFull ? '#fdf2f2' : '#fffbeb',
        color: isFull ? 'var(--red)' : '#92400e',
        fontSize: '14px',
      }}
    >
      {isFull
        ? 'Ledger is full. New entries are blocked. Download CSV and create a new ledger.'
        : 'This ledger is almost full (80%). Download the CSV now, then create a new ledger with your current balance as the opening balance.'}
    </div>
  );
}

export default function App() {
  const {
    data,
    limits,
    ledgers,
    activeLedgerId,
    filter,
    status,
    error,
    saving,
    loadingMore,
    isOffline,
    isStale,
    lastSyncedAt,
    refresh,
    loadMore,
    setFilter,
    clearFilter,
    setup,
    save,
    update,
    remove,
    switchLedger,
    signOut,
  } = useLedger();

  const [toast, setToast] = useState(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingCsv, setDownloadingCsv] = useState(false);
  const [creatingLedger, setCreatingLedger] = useState(false);
  const [creatingNewLedger, setCreatingNewLedger] = useState(false);
  const [switchingLedger, setSwitchingLedger] = useState(false);
  const [setupError, setSetupError] = useState(null);
  const [showImport, setShowImport] = useState(false);
  const [editingTx, setEditingTx] = useState(null);
  const [visibleCount, setVisibleCount] = useState(VISIBLE_STEP);

  useEffect(() => {
    setVisibleCount(VISIBLE_STEP);
  }, [filter, data?.fetchedAt]);

  const statusRef = useRef(status);
  statusRef.current = status;

  const dismissToast = useCallback(() => {
    setToast(null);
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      if (
        statusRef.current === 'ready' ||
        statusRef.current === 'setupRequired' ||
        statusRef.current === 'invalid'
      ) {
        refresh();
      }
    });
    return () => setUnauthorizedHandler(null);
  }, [refresh]);

  useEffect(() => {
    if (error?.code === 'SESSION_EXPIRED') {
      setToast({
        message: 'Session expired. Please sign in again.',
        type: 'error',
      });
    }
  }, [error]);

  const handleSignOut = async () => {
    setShowImport(false);
    setEditingTx(null);
    setCreatingNewLedger(false);
    setSetupError(null);
    await signOut();
  };

  const handleSetup = async (openingPaise, name) => {
    if (creatingLedger || isOffline) return;
    setCreatingLedger(true);
    setSetupError(null);
    try {
      await setup(openingPaise, name);
      setCreatingNewLedger(false);
      setShowImport(false);
      setEditingTx(null);
    } catch (err) {
      if (err?.code === 'SESSION_EXPIRED') {
        setToast({
          message: 'Session expired. Please sign in again.',
          type: 'error',
        });
        return;
      }
      if (err?.status === 401 || err?.code === 'UNAUTHORIZED') {
        return;
      }
      if (err?.code === 'LEDGER_LIMIT') {
        setSetupError('Maximum number of ledgers (20) reached.');
        setToast({ message: 'Maximum number of ledgers (20) reached.', type: 'error' });
        return;
      }
      setSetupError(err?.message || 'Could not create ledger. Please try again.');
    } finally {
      setCreatingLedger(false);
    }
  };

  const handleSwitchLedger = async (id) => {
    if (!id || id === activeLedgerId || switchingLedger || isOffline) return;
    setSwitchingLedger(true);
    setShowImport(false);
    setEditingTx(null);
    try {
      await switchLedger(id);
    } catch (err) {
      if (err?.code === 'SESSION_EXPIRED') {
        setToast({
          message: 'Session expired. Please sign in again.',
          type: 'error',
        });
        return;
      }
      if (err?.status !== 401 && err?.code !== 'UNAUTHORIZED') {
        setToast({
          message: err?.message || 'Could not switch ledger',
          type: 'error',
        });
      }
    } finally {
      setSwitchingLedger(false);
    }
  };

  const handleDownloadCsv = async () => {
    if (downloadingCsv || isOffline) return;
    setDownloadingCsv(true);
    try {
      const { blob, filename } = await downloadCsv();
      await saveBlob(blob, filename);
    } catch (err) {
      if (err?.code === 'SESSION_EXPIRED') {
        setToast({
          message: 'Session expired. Please sign in again.',
          type: 'error',
        });
        return;
      }
      if (err?.status !== 401 && err?.code !== 'UNAUTHORIZED') {
        setToast({
          message: err?.message || 'Could not download CSV',
          type: 'error',
        });
      }
    } finally {
      setDownloadingCsv(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (downloadingPdf || isOffline) return;
    setDownloadingPdf(true);
    try {
      const { blob, filename } = await downloadPdf();
      await saveBlob(blob, filename);
    } catch (err) {
      if (err?.code === 'SESSION_EXPIRED') {
        setToast({
          message: 'Session expired. Please sign in again.',
          type: 'error',
        });
        return;
      }
      if (err?.status !== 401 && err?.code !== 'UNAUTHORIZED') {
        if (err?.code === 'EXPORT_TOO_LARGE' || err?.code === 'SHEETS_ERROR') {
          setToast({
            message:
              err.message || 'PDF too large; open the sheet and use File → Download',
            type: 'error',
          });
        } else {
          setToast({ message: 'Could not download PDF', type: 'error' });
        }
      }
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleSave = async (payload) => {
    try {
      await save(payload);
      setToast({ message: 'Transaction saved', type: 'success' });
    } catch (err) {
      if (err?.code === 'SESSION_EXPIRED') {
        setToast({
          message: 'Session expired. Please sign in again.',
          type: 'error',
        });
        throw err;
      }
      if (err?.status === 401 || err?.code === 'UNAUTHORIZED') {
        throw err;
      }
      if (err?.status === 429 || err?.code === 'RATE_LIMITED') {
        setToast({ message: 'Too many attempts, try later', type: 'error' });
      } else if (err?.code === 'LEDGER_FULL') {
        setToast({
          message: 'Ledger is full. New entries are blocked. Download CSV and create a new ledger.',
          type: 'error',
        });
      } else if (err?.code === 'LEDGER_INCONSISTENT') {
        setToast({
          message: 'Ledger data is inconsistent. Saving is disabled.',
          type: 'error',
        });
      } else if (err?.code === 'VALIDATION_ERROR') {
        setToast({
          message: err.message || 'Please check your entries',
          type: 'error',
        });
      } else {
        setToast({
          message: 'Could not save. Your entries are kept — try again.',
          type: 'error',
        });
      }
      throw err;
    }
  };

  const handleEditError = (err, fallbackMsg) => {
    if (err?.code === 'SESSION_EXPIRED') {
      setToast({
        message: 'Session expired. Please sign in again.',
        type: 'error',
      });
      return;
    }
    if (err?.status === 401 || err?.code === 'UNAUTHORIZED') {
      return;
    }
    if (err?.code === 'LEDGER_CHANGED') {
      setEditingTx(null);
      setToast({ message: 'Ledger changed, reloaded', type: 'error' });
    } else if (err?.code === 'EDIT_TOO_LARGE') {
      setToast({
        message: 'Too many later rows to edit here. Download CSV and start a new ledger.',
        type: 'error',
      });
    } else if (err?.code === 'LEDGER_INCONSISTENT') {
      setEditingTx(null);
      setToast({
        message: 'Ledger data is inconsistent. Saving is disabled.',
        type: 'error',
      });
    } else if (err?.code === 'VALIDATION_ERROR') {
      setToast({
        message: err.message || 'Please check your entries',
        type: 'error',
      });
    } else {
      setToast({
        message: err?.message || fallbackMsg,
        type: 'error',
      });
    }
  };

  const handleUpdate = async (payload) => {
    try {
      await update(payload);
      setEditingTx(null);
      setToast({ message: 'Transaction updated', type: 'success' });
    } catch (err) {
      handleEditError(err, 'Could not update transaction.');
      throw err;
    }
  };

  const handleDelete = async (payload) => {
    try {
      await remove(payload);
      setEditingTx(null);
      setToast({ message: 'Transaction deleted', type: 'success' });
    } catch (err) {
      handleEditError(err, 'Could not delete transaction.');
      throw err;
    }
  };

  const integrityFailed = data?.integrity?.ok === false;
  const firstBadRow = data?.integrity?.firstBadRow;
  const isLedgerFull = Boolean(limits?.full);
  const formDisabled = isOffline || integrityFailed || isLedgerFull;
  const canEdit = status === 'ready' && !isOffline && !integrityFailed;
  const isFiltered = Boolean(filter?.date || filter?.q);
  const loadedCount = Array.isArray(data?.transactions) ? data.transactions.length : 0;
  const hasMoreToShow = visibleCount < loadedCount || Boolean(data?.pageInfo?.hasMore);

  const handleShowMore = async () => {
    if (visibleCount < loadedCount) {
      setVisibleCount((c) => c + VISIBLE_STEP);
      return;
    }
    if (data?.pageInfo?.hasMore) {
      const res = await loadMore();
      if (res) {
        setVisibleCount((c) => c + VISIBLE_STEP);
      }
    }
  };

  return (
    <div className="container">
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '22px', color: 'var(--navy)' }}>
          Personal Ledger
        </h1>
        {status !== 'signedOut' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {status !== 'setupRequired' && !creatingNewLedger && ledgers.length > 0 && (
              <LedgerSwitcher
                ledgers={ledgers}
                activeId={activeLedgerId}
                disabled={isOffline || saving || switchingLedger}
                onSelect={handleSwitchLedger}
                onNewLedger={() => {
                  setSetupError(null);
                  setCreatingNewLedger(true);
                }}
              />
            )}
            <button type="button" className="btn" onClick={handleSignOut}>
              Sign out
            </button>
          </div>
        )}
      </header>

      {status === 'signedOut' && <LockScreen onSignIn={signIn} error={null} />}

      {(status === 'setupRequired' || creatingNewLedger) && (
        <SetupScreen
          onSetup={handleSetup}
          onCreate={handleSetup}
          onCancel={
            creatingNewLedger
              ? () => {
                  setCreatingNewLedger(false);
                  setSetupError(null);
                }
              : undefined
          }
          isNewLedger={creatingNewLedger}
          creating={creatingLedger}
          error={setupError}
          isOffline={isOffline}
          notFound={error?.code === 'LEDGER_NOT_FOUND'}
        />
      )}

      {status === 'invalid' && (
        <div
          className="card"
          role="alert"
          style={{
            borderColor: 'var(--red)',
            background: '#fdf2f2',
            color: 'var(--red)',
            fontSize: '14px',
          }}
        >
          <p style={{ marginTop: 0 }}>
            Your ledger sheet format is invalid (renamed tab, missing headers, or missing OPENING row). Saving is disabled.
          </p>
          <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
            {error?.sheetUrl && (
              <a
                href={error.sheetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn"
              >
                Open Google Sheet
              </a>
            )}
            <button type="button" className="btn" onClick={refresh}>
              Retry
            </button>
          </div>
        </div>
      )}

      {status !== 'signedOut' &&
        status !== 'setupRequired' &&
        status !== 'invalid' &&
        !creatingNewLedger && (
          <>
            <InstallButton />

            <OfflineBanner
              isOffline={isOffline}
              isStale={isStale}
              lastSyncedAt={lastSyncedAt}
            />

            <LimitBanner limits={limits} />

            {integrityFailed && (
              <div
                className="card"
                role="alert"
                style={{
                  borderColor: 'var(--red)',
                  background: '#fdf2f2',
                  color: 'var(--red)',
                  fontSize: '14px',
                }}
              >
                {`Ledger data is inconsistent at row ${firstBadRow ?? '?'}. Saving is disabled.`}
              </div>
            )}

            {status === 'loading' && !data && (
              <div className="card" role="status">
                Loading ledger…
              </div>
            )}

            {status === 'error' && !data && (
              <div className="card" role="alert">
                <p className="error-text" style={{ marginTop: 0 }}>
                  {error?.message || 'Could not load ledger.'}
                </p>
                <button type="button" className="btn" onClick={refresh}>
                  Retry
                </button>
              </div>
            )}

            {data && (
              <>
                <BalanceCard
                  balancePaise={data.currentBalancePaise}
                  stale={isStale}
                  lastSyncedAt={lastSyncedAt}
                />
                <TransactionForm
                  previousBalancePaise={data.currentBalancePaise}
                  disabled={formDisabled}
                  saving={saving}
                  onSave={handleSave}
                />
                <SummaryCard
                  summary={data.summary}
                  balancePaise={data.currentBalancePaise}
                />
                <HistorySearch
                  filter={filter}
                  onChange={(next) => {
                    if (!saving && !editingTx) {
                      setFilter(next);
                    }
                  }}
                  onClear={() => {
                    if (!saving && !editingTx) {
                      clearFilter();
                    }
                  }}
                  disabled={isOffline || saving || Boolean(editingTx)}
                  matchCount={data?.matchCount ?? null}
                />
                <TransactionHistory
                  transactions={data.transactions}
                  hasMore={data.pageInfo?.hasMore}
                  loadingMore={loadingMore}
                  onLoadMore={loadMore}
                  visibleCount={visibleCount}
                  hasMoreToShow={hasMoreToShow}
                  onShowMore={handleShowMore}
                  isFiltered={isFiltered}
                  canEdit={canEdit}
                  onEdit={(tx) => setEditingTx(tx)}
                  onDelete={(tx) => setEditingTx(tx)}
                />
                <QuickActions
                  sheetUrl={data.sheetUrl}
                  onDownloadPdf={handleDownloadPdf}
                  downloading={downloadingPdf}
                  onDownloadCsv={handleDownloadCsv}
                  downloadingCsv={downloadingCsv}
                  disabled={isOffline}
                  importDisabled={isLedgerFull}
                  onImportClick={() => setShowImport((v) => !v)}
                />
                {showImport && !isLedgerFull && (
                  <ImportPanel
                    lastRow={data.lastRow}
                    previousBalancePaise={data.currentBalancePaise}
                    integrityOk={data.integrity?.ok !== false}
                    isOffline={isOffline}
                    onImportChunk={importChunk}
                    onComplete={async () => {
                      setShowImport(false);
                      await refresh();
                      setToast({ message: 'Import complete', type: 'success' });
                    }}
                    onClose={() => setShowImport(false)}
                  />
                )}
                {editingTx && (
                  <EditTransactionModal
                    transaction={editingTx}
                    lastRow={data.lastRow}
                    saving={saving}
                    onSave={handleUpdate}
                    onDelete={handleDelete}
                    onClose={() => setEditingTx(null)}
                  />
                )}
              </>
            )}
          </>
        )}

      <Toast
        message={toast?.message}
        type={toast?.type}
        onClose={dismissToast}
      />
    </div>
  );
}