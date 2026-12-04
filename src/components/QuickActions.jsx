import './QuickActions.css';

export default function QuickActions({
  sheetUrl,
  onDownloadPdf,
  downloading = false,
  onDownloadCsv,
  downloadingCsv = false,
  onOpenImport,
  onImportClick,
  disabled = false,
  importDisabled = false,
}) {
  const handleImport = onOpenImport || onImportClick;

  return (
    <div className="card quick-actions">
      <h3 className="quick-actions__title">Quick Actions</h3>
      <div className="quick-actions__buttons">
        {sheetUrl && (
          <a
            href={sheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn quick-actions__link"
          >
            Open Google Sheet
          </a>
        )}
        <button
          type="button"
          className="btn btn-primary quick-actions__pdf"
          onClick={onDownloadPdf}
          disabled={disabled || downloading}
        >
          {downloading ? 'Preparing…' : 'Download PDF'}
        </button>
        <button
          type="button"
          className="btn quick-actions__csv"
          onClick={onDownloadCsv}
          disabled={disabled || downloadingCsv}
        >
          {downloadingCsv ? 'Downloading CSV...' : 'Download CSV'}
        </button>
        <button
          type="button"
          className="btn quick-actions__import"
          onClick={handleImport}
          disabled={disabled || importDisabled}
        >
          Import old data
        </button>
      </div>
    </div>
  );
}
