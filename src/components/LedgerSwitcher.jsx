import './LedgerSwitcher.css';

/**
 * Header control for switching between user ledgers and starting a new ledger.
 */
export default function LedgerSwitcher({
  ledgers = [],
  activeId,
  disabled = false,
  onSelect,
  onNewLedger,
}) {
  return (
    <div className="ledger-switcher">
      <select
        className="ledger-switcher__select"
        aria-label="Active ledger"
        value={activeId || ''}
        onChange={(e) => onSelect && onSelect(e.target.value)}
        disabled={disabled || ledgers.length === 0}
      >
        {ledgers.map((l) => (
          <option key={l.id} value={l.id}>
            {l.name}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="btn ledger-switcher__new-btn"
        onClick={onNewLedger}
        disabled={disabled || ledgers.length >= 20}
      >
        + New ledger
      </button>
    </div>
  );
}
