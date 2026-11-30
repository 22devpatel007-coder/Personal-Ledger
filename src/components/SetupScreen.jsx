import { useState } from 'react';
import { MoneyError, parseRupeesToPaise } from '../../shared/money.js';
import './SetupScreen.css';

export default function SetupScreen({
  onSetup,
  creating = false,
  error,
  isOffline = false,
  notFound = false,
}) {
  const [balanceInput, setBalanceInput] = useState('0');
  const [validationError, setValidationError] = useState(null);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (creating || isOffline) return;

    setValidationError(null);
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

    if (onSetup) {
      onSetup(paise);
    }
  };

  const displayError = validationError || error;

  return (
    <div className="card setup-screen">
      <h2 className="setup-screen__title">Create Your Ledger</h2>

      {notFound && (
        <p className="setup-screen__note" role="status">
          Your previous ledger was not found; export is not possible.
        </p>
      )}

      <form onSubmit={handleSubmit} className="setup-screen__form" noValidate>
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

        <button
          type="submit"
          className="btn btn-primary setup-screen__submit"
          disabled={creating || isOffline}
        >
          {creating ? 'Creating…' : 'Create my ledger'}
        </button>
      </form>
    </div>
  );
}
