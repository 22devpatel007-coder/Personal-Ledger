import { useRef, useState } from 'react';
import { mapAndValidateCsv } from '../../shared/importRows.js';
import { formatPaise, formatDateDisplay, todayLocalISO } from '../../shared/format.js';
import { computeBatchId } from '../utils/batchId.js';
import './ImportPanel.css';

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const CHUNK_SIZE = 500;
const MAX_DISPLAY_ERRORS = 50;
const TEMPLATE_CSV =
  'Date,Deduction,Addition,Description,Balance\n2026-01-01,0,1000,Opening or sample,1000\n';

/**
 * CSV import panel with client-side validation, preview, and sequential chunked upload.
 */
export default function ImportPanel({
  lastRow,
  previousBalancePaise,
  integrityOk = true,
  isOffline = false,
  onImportChunk,
  onComplete,
  onClose,
}) {
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState(null);
  const [batchId, setBatchId] = useState('');
  const [fileError, setFileError] = useState('');
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState({ uploaded: 0, total: 0 });
  const [importError, setImportError] = useState('');
  const [resultSummary, setResultSummary] = useState(null);

  const cancelRef = useRef(false);
  const fileReadIdRef = useRef(0);

  const handleDownloadTemplate = () => {
    const blob = new Blob([TEMPLATE_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ledger-import-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    setFileError('');
    setImportError('');
    setResultSummary(null);
    setParsed(null);
    setBatchId('');
    setProgress({ uploaded: 0, total: 0 });

    if (!file) {
      setFileName('');
      return;
    }

    setFileName(file.name);

    if (file.size > MAX_FILE_BYTES) {
      setFileError('File exceeds maximum size of 5 MB.');
      return;
    }

    const readId = ++fileReadIdRef.current;
    try {
      const text = await file.text();
      if (readId !== fileReadIdRef.current) {
        return;
      }

      const normalizedText = text.replace(/\r\n/g, '\n');
      const validationResult = mapAndValidateCsv(text, { todayISO: todayLocalISO() });
      const computedId = await computeBatchId(normalizedText);

      if (readId !== fileReadIdRef.current) {
        return;
      }

      setParsed(validationResult);
      setBatchId(computedId);
    } catch {
      if (readId === fileReadIdRef.current) {
        setFileError('Could not read the selected CSV file.');
      }
    }
  };

  const handleStartImport = async () => {
    if (
      isOffline ||
      !integrityOk ||
      !parsed?.ok ||
      importing ||
      typeof onImportChunk !== 'function'
    ) {
      return;
    }

    cancelRef.current = false;
    setImportError('');
    setResultSummary(null);
    setImporting(true);
    const totalRows = parsed.rows.length;
    setProgress({ uploaded: 0, total: totalRows });

    let currentAfterRow = lastRow;
    let uploadedCount = 0;
    let importedRows = 0;
    let skippedDuplicates = 0;

    try {
      for (let startIndex = 0; startIndex < totalRows; startIndex += CHUNK_SIZE) {
        if (cancelRef.current) {
          break;
        }

        const chunkRows = parsed.rows
          .slice(startIndex, startIndex + CHUNK_SIZE)
          .map(({ date, deductionPaise, additionPaise, description }) => ({
            date,
            deductionPaise,
            additionPaise,
            description,
          }));

        const res = await onImportChunk({
          batchId,
          startIndex,
          afterRow: currentAfterRow,
          rows: chunkRows,
        });

        if (res && typeof res.lastRow === 'number') {
          currentAfterRow = res.lastRow;
        }

        uploadedCount += chunkRows.length;
        const applied = typeof res?.applied === 'number' ? res.applied : chunkRows.length;
        importedRows += applied;
        if (res?.duplicate) {
          skippedDuplicates += Math.max(0, chunkRows.length - applied);
        }

        setProgress({ uploaded: uploadedCount, total: totalRows });
      }

      if (cancelRef.current) {
        setResultSummary({ importedRows, skippedDuplicates, cancelled: true });
      } else {
        setResultSummary({ importedRows, skippedDuplicates, cancelled: false });
        onComplete?.();
      }
    } catch (err) {
      setImportError(err?.message || 'Import failed. Please reload and try again.');
    } finally {
      setImporting(false);
    }
  };

  const handleCancelImport = () => {
    cancelRef.current = true;
  };

  const canStartImport = !isOffline && integrityOk && Boolean(parsed?.ok) && !importing;
  const hasValidProjectedBalance =
    parsed?.ok &&
    typeof previousBalancePaise === 'number' &&
    Number.isFinite(previousBalancePaise);
  const projectedBalancePaise = hasValidProjectedBalance
    ? previousBalancePaise +
      parsed.stats.totalAdditionsPaise -
      parsed.stats.totalDeductionsPaise
    : null;

  const firstFiveDates = parsed?.rows
    ? parsed.rows.slice(0, 5).map((row) => formatDateDisplay(row.date))
    : [];
  const displayedErrors = parsed?.errors ? parsed.errors.slice(0, MAX_DISPLAY_ERRORS) : [];

  return (
    <section className="card import-panel" aria-label="CSV Import">
      <div className="import-panel-header">
        <h2 className="import-panel-title">Import CSV</h2>
        {onClose && (
          <button
            type="button"
            className="btn import-close-btn"
            onClick={onClose}
            disabled={importing}
          >
            Close
          </button>
        )}
      </div>

      <div className="import-warning-banner" role="note">
        Import appends after the existing last row. Import old data before adding new entries.
      </div>

      {!integrityOk && (
        <div className="import-alert-error" role="alert">
          Ledger integrity check failed. Import is disabled until integrity is restored.
        </div>
      )}

      {isOffline && (
        <div className="import-alert-error" role="alert">
          You are offline. Reconnect to import transactions.
        </div>
      )}

      <div className="import-controls">
        <button
          type="button"
          className="btn"
          onClick={handleDownloadTemplate}
          disabled={importing}
        >
          Download CSV template
        </button>

        <label className="import-file-label">
          <span className="import-file-label-text">Select CSV file (max 5 MB)</span>
          <input
            type="file"
            accept=".csv,text/csv"
            className="import-file-input"
            onChange={handleFileChange}
            disabled={importing}
          />
        </label>
      </div>

      {fileName && <p className="import-file-name">Selected: {fileName}</p>}

      {fileError && (
        <p className="error-text" role="alert">
          {fileError}
        </p>
      )}

      {parsed && (
        <div className="import-preview">
          <h3 className="import-section-heading">Preview</h3>
          <dl className="import-stats-grid">
            <div className="import-stat">
              <dt>Rows</dt>
              <dd>{parsed.stats.count}</dd>
            </div>
            <div className="import-stat">
              <dt>Total Additions</dt>
              <dd>{formatPaise(parsed.stats.totalAdditionsPaise)}</dd>
            </div>
            <div className="import-stat">
              <dt>Total Deductions</dt>
              <dd>{formatPaise(parsed.stats.totalDeductionsPaise)}</dd>
            </div>
            {projectedBalancePaise !== null && (
              <div className="import-stat">
                <dt>Projected Final Balance</dt>
                <dd>{formatPaise(projectedBalancePaise)}</dd>
              </div>
            )}
          </dl>

          {firstFiveDates.length > 0 && (
            <p className="import-dates-preview">
              <strong>First {firstFiveDates.length} dates:</strong>{' '}
              {firstFiveDates.join(', ')}
            </p>
          )}

          {parsed.warnings.length > 0 && (
            <div className="import-warnings-box">
              <h4 className="import-list-heading">
                Warnings ({parsed.warnings.length})
              </h4>
              <ul className="import-message-list">
                {parsed.warnings.map((w, idx) => (
                  <li key={`${w.line}-${w.field}-${idx}`}>
                    Line {w.line} ({w.field}): {w.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {displayedErrors.length > 0 && (
            <div className="import-errors-box" role="alert">
              <h4 className="import-list-heading">
                Errors ({parsed.errors.length}
                {parsed.errors.length >= MAX_DISPLAY_ERRORS ? '+' : ''})
              </h4>
              <ul className="import-message-list">
                {displayedErrors.map((err, idx) => (
                  <li key={`${err.line}-${err.field}-${idx}`}>
                    Line {err.line} ({err.field}): {err.message}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {importing && (
        <div className="import-progress" aria-live="polite">
          <p className="import-progress-text">
            Uploaded {progress.uploaded} / {progress.total} rows
          </p>
          <progress
            className="import-progress-bar"
            value={progress.uploaded}
            max={progress.total || 1}
          />
        </div>
      )}

      {importError && (
        <div className="import-alert-error" role="alert">
          {importError}
        </div>
      )}

      {resultSummary && (
        <div className="import-result-summary" role="status">
          {resultSummary.cancelled ? (
            <span>
              Import cancelled. Imported {resultSummary.importedRows} rows
              {resultSummary.skippedDuplicates > 0
                ? `, skipped ${resultSummary.skippedDuplicates} duplicates`
                : ''}
              .
            </span>
          ) : (
            <span>
              Imported {resultSummary.importedRows} rows
              {resultSummary.skippedDuplicates > 0
                ? `, skipped ${resultSummary.skippedDuplicates} duplicates`
                : ''}
              .
            </span>
          )}
        </div>
      )}

      <div className="import-actions">
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleStartImport}
          disabled={!canStartImport}
        >
          Start Import
        </button>

        {importing && (
          <button
            type="button"
            className="btn"
            onClick={handleCancelImport}
          >
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}
