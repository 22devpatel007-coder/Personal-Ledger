import { useState } from 'react';
import { MoneyError, parseRupeesToPaise } from '../../shared/money.js';
import './SetupScreen.css';

const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;

export default function SetupScreen({
  onCreate,
  onSetup,
  onCancel,
  creating = false,
  error,
  isOffline = false,
  notFound = false,
  isNewLedger = false,
}) {
  const [nameInput, setNameInput] = useState(
    isNewLedger ? '' : 'Personal Ledger'
  );
  const [balanceInput, setBalanceInput] = useState('0');
  const [validationError, setValidationError] = useState(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (creating || isOffline) return;

    setValidationError(null);
    const trimmedName = nameInput.trim();
    if (trimmedName.length === 0 || trimmedName.length > 50) {
      setValidationError('Enter a ledger name (1–50 characters)');
      return;
    }
    if (CONTROL_CHAR_RE.test(trimmedName)) {
      setValidationError('Ledger name cannot contain control characters');
      return;
    }

    let paise;
    try {
      const trimmed = balanceInput.trim();
      paise = trimmed === '' ? 0 : parseRupeesToPaise(trimmed);
    } catch (err) {
      if (err instanceof MoneyError) {
        setValidationError(
          err.code === 'AMOUNT_TOO_LARGE'
            ? 'Amount is too large'
            : 'Enter a valid amount'
        );
        return;
      }
      throw err;
    }

    const submitHandler = onCreate || onSetup;
    if (submitHandler) {
      submitHandler(paise, trimmedName);
    }
  };

  const displayError = validationError || error;

  return (
    <div className="card setup-screen">
      <h2 className="setup-screen__title">
        {isNewLedger ? 'Create New Ledger' : 'Create Your Ledger'}
      </h2>

      {notFound && (
        <p className="setup-screen__note" role="status">
          Your previous ledger was not found; export is not possible.
        </p>
      )}

      <form onSubmit={handleSubmit} className="setup-screen__form" noValidate>
        <div className="setup-screen__field">
          <label htmlFor="ledger-name" className="setup-screen__label">
            Ledger Name
          </label>
          <input
            id="ledger-name"
            className="setup-screen__input"
            type="text"
            maxLength={50}
            placeholder={isNewLedger ? 'e.g. Business Ledger' : undefined}
            autoComplete="off"
            value={nameInput}
            onChange={(e) => {
              setNameInput(e.target.value);
              if (validationError) setValidationError(null);
            }}
            disabled={creating}
          />
        </div>

        <div className="setup-screen__field">
          <label htmlFor="opening-balance" className="setup-screen__label">
            Opening Balance (₹)
          </label>
          <input
            id="opening-balance"
            className="setup-screen__input"
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={balanceInput}
            onChange={(e) => {
              setBalanceInput(e.target.value);
              if (validationError) setValidationError(null);
            }}
            disabled={creating}
          />
        </div>

        {displayError && (
          <p className="error-text setup-screen__error" role="alert">
            {displayError}
          </p>
        )}

        <div className="setup-screen__actions">
          <button
            type="submit"
            className="btn btn-primary setup-screen__submit"
            disabled={creating || isOffline}
          >
            {creating ? 'Creating…' : 'Create my ledger'}
          </button>
          {onCancel && (
            <button
              type="button"
              className="btn setup-screen__cancel"
              onClick={onCancel}
              disabled={creating}
            >
              Cancel
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
