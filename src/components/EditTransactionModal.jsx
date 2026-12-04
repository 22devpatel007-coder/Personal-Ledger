import { useState, useEffect } from 'react';
import { todayLocalISO } from '../../shared/format.js';
import { paiseToRupeesNumber } from '../../shared/money.js';
import { parseDraft } from '../../shared/validation.js';
import CalculationPreview from './CalculationPreview.jsx';
import './EditTransactionModal.css';

function buildDraft(transaction) {
  if (!transaction) {
    return {
      date: todayLocalISO(),
      deduction: '',
      addition: '',
      description: '',
    };
  }

  const deduction =
    Number.isSafeInteger(transaction.deductionPaise) && transaction.deductionPaise > 0
      ? String(paiseToRupeesNumber(transaction.deductionPaise))
      : '';
  const addition =
    Number.isSafeInteger(transaction.additionPaise) && transaction.additionPaise > 0
      ? String(paiseToRupeesNumber(transaction.additionPaise))
      : '';

  return {
    date: transaction.date || '',
    deduction,
    addition,
    description: transaction.description || '',
  };
}

/**
 * Modal dialog for editing or deleting an existing transaction row.
 */
export default function EditTransactionModal({
  transaction,
  lastRow,
  saving = false,
  onSave,
  onDelete,
  onClose,
}) {
  const [draft, setDraft] = useState(() => buildDraft(transaction));
  const [hasSubmitted, setHasSubmitted] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  useEffect(() => {
    setDraft(buildDraft(transaction));
    setHasSubmitted(false);
    setConfirmingDelete(false);
  }, [transaction]);

  useEffect(() => {
    if (!transaction) {
      return undefined;
    }
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !saving && typeof onClose === 'function') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [transaction, saving, onClose]);

  if (!transaction) {
    return null;
  }

  const todayISO = todayLocalISO();
  const previewParsed = parseDraft(draft, { todayISO });

  const handleChange = (field) => (e) => {
    const value = e.target.value;
    setDraft((prev) => ({
      ...prev,
      [field]: value,
    }));
  };

  const getError = (fieldName) => {
    if (!hasSubmitted || previewParsed.ok) {
      return null;
    }
    const match = previewParsed.errors?.find((err) => err.field === fieldName);
    return match ? match.message : null;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setHasSubmitted(true);

    if (!previewParsed.ok) {
      return;
    }

    if (typeof onSave === 'function') {
      await onSave({
        rowNumber: transaction.rowNumber,
        id: transaction.id,
        expectedLastRow: lastRow,
        ...previewParsed.value,
      });
    }
  };

  const handleConfirmDelete = async () => {
    if (typeof onDelete === 'function') {
      await onDelete({
        rowNumber: transaction.rowNumber,
        id: transaction.id,
        expectedLastRow: lastRow,
      });
    }
  };

  const handleBackdropClick = (e) => {
    if (e.target === e.currentTarget && !saving && typeof onClose === 'function') {
      onClose();
    }
  };

  return (
    <div className="edit-tx-backdrop" onClick={handleBackdropClick}>
      <div
        className="edit-tx-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="edit-tx-title"
      >
        <div className="edit-tx-header">
          <h2 id="edit-tx-title" className="edit-tx-title">
            Edit Transaction
          </h2>
          <button
            type="button"
            className="btn edit-tx-close-btn"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <form noValidate onSubmit={handleSubmit} className="edit-tx-form">
          <div className="edit-tx-field">
            <label htmlFor="edit-tx-date">Date</label>
            <input
              id="edit-tx-date"
              type="date"
              value={draft.date}
              onChange={handleChange('date')}
              disabled={saving}
            />
            {getError('date') && (
              <span className="error-text">{getError('date')}</span>
            )}
          </div>

          <div className="edit-tx-field">
            <label htmlFor="edit-tx-deduction">Deduction Amount</label>
            <input
              id="edit-tx-deduction"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={draft.deduction}
              placeholder="0.00"
              onChange={handleChange('deduction')}
              disabled={saving}
            />
            {getError('deduction') && (
              <span className="error-text">{getError('deduction')}</span>
            )}
          </div>

          <div className="edit-tx-field">
            <label htmlFor="edit-tx-addition">Addition Amount</label>
            <input
              id="edit-tx-addition"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={draft.addition}
              placeholder="0.00"
              onChange={handleChange('addition')}
              disabled={saving}
            />
            {getError('addition') && (
              <span className="error-text">{getError('addition')}</span>
            )}
          </div>

          <div className="edit-tx-field">
            <label htmlFor="edit-tx-description">Description / About (optional)</label>
            <input
              id="edit-tx-description"
              type="text"
              maxLength={200}
              value={draft.description}
              placeholder="e.g. Groceries, Rent, Salary"
              onChange={handleChange('description')}
              disabled={saving}
            />
            {getError('description') && (
              <span className="error-text">{getError('description')}</span>
            )}
          </div>

          <CalculationPreview
            previousPaise={transaction.previousBalancePaise ?? 0}
            deductionPaise={
              previewParsed.ok ? previewParsed.value.deductionPaise : null
            }
            additionPaise={
              previewParsed.ok ? previewParsed.value.additionPaise : null
            }
            isValid={previewParsed.ok}
          />

          <div className="edit-tx-actions">
            <button
              type="submit"
              className="btn btn-primary edit-tx-save-btn"
              disabled={saving}
            >
              {saving ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              className="btn edit-tx-cancel-btn"
              onClick={onClose}
              disabled={saving}
            >
              Cancel
            </button>
          </div>
        </form>

        <div className="edit-tx-danger-zone">
          {!confirmingDelete ? (
            <button
              type="button"
              className="btn edit-tx-delete-btn"
              onClick={() => setConfirmingDelete(true)}
              disabled={saving}
            >
              Delete
            </button>
          ) : (
            <div className="edit-tx-delete-confirm">
              <p className="edit-tx-delete-text">
                Delete this row permanently? Later balances will be recalculated.
              </p>
              <div className="edit-tx-delete-actions">
                <button
                  type="button"
                  className="btn edit-tx-confirm-delete-btn"
                  onClick={handleConfirmDelete}
                  disabled={saving}
                >
                  {saving ? 'Deleting…' : 'Confirm Delete'}
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setConfirmingDelete(false)}
                  disabled={saving}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export { EditTransactionModal };
