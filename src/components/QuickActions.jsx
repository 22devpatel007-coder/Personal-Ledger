import './QuickActions.css';

export default function QuickActions({
  sheetUrl,
  onDownloadPdf,
  downloading = false,
  disabled = false,
  onImportClick,
}) {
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
          className="btn quick-actions__import"
          onClick={onImportClick}
          disabled={disabled}
        >
          Import old data
        </button>
      </div>
    </div>
  );
}
