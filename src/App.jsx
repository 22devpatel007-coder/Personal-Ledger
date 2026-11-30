import { useState, useEffect, useCallback, useRef } from 'react';
import {
  signIn,
  setUnauthorizedHandler,
  downloadPdf,
  importChunk,
} from './services/ledgerApi.js';
import { saveBlob } from './utils/download.js';
import { useLedger } from './hooks/useLedger.js';
import LockScreen from './components/LockScreen.jsx';
import SetupScreen from './components/SetupScreen.jsx';
import ImportPanel from './components/ImportPanel.jsx';
import OfflineBanner from './components/OfflineBanner.jsx';
import BalanceCard from './components/BalanceCard.jsx';
import TransactionForm from './components/TransactionForm.jsx';
import SummaryCard from './components/SummaryCard.jsx';
import TransactionHistory from './components/TransactionHistory.jsx';
import QuickActions from './components/QuickActions.jsx';
import InstallButton from './components/InstallButton.jsx';
import Toast from './components/Toast.jsx';

export default function App() {
  const {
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
  } = useLedger();

  const [toast, setToast] = useState(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [creatingLedger, setCreatingLedger] = useState(false);
  const [setupError, setSetupError] = useState(null);
  const [showImport, setShowImport] = useState(false);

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
    setSetupError(null);
    await signOut();
  };

  const handleSetup = async (openingPaise) => {
    if (creatingLedger || isOffline) return;
    setCreatingLedger(true);
    setSetupError(null);
    try {
      await setup(openingPaise);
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
      setSetupError(err?.message || 'Could not create ledger. Please try again.');
    } finally {
      setCreatingLedger(false);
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

  const integrityFailed = data?.integrity?.ok === false;
  const firstBadRow = data?.integrity?.firstBadRow;
  const formDisabled = isOffline || integrityFailed;

  return (
    <div className="container">
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          marginBottom: '16px',
        }}
      >
        <h1 style={{ margin: 0, fontSize: '22px', color: 'var(--navy)' }}>
          Personal Ledger
        </h1>
        {status !== 'signedOut' && (
          <button type="button" className="btn" onClick={handleSignOut}>
            Sign out
          </button>
        )}
      </header>

      {status === 'signedOut' && <LockScreen onSignIn={signIn} error={null} />}

      {status === 'setupRequired' && (
        <SetupScreen
          onSetup={handleSetup}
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
        status !== 'invalid' && (
          <>
            <InstallButton />

            <OfflineBanner
              isOffline={isOffline}
              isStale={isStale}
              lastSyncedAt={lastSyncedAt}
            />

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
                <TransactionHistory
                  transactions={data.transactions}
                  hasMore={data.pageInfo?.hasMore}
                  loadingMore={loadingMore}
                  onLoadMore={loadMore}
                />
                <QuickActions
                  sheetUrl={data.sheetUrl}
                  onDownloadPdf={handleDownloadPdf}
                  downloading={downloadingPdf}
                  disabled={isOffline}
                  onImportClick={() => setShowImport((v) => !v)}
                />
                {showImport && (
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