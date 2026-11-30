import { useState, useRef } from 'react';
import { todayLocalISO } from '../../shared/format.js';
import { parseDraft } from '../../shared/validation.js';
import { newIdempotencyKey } from '../utils/idempotency.js';
import CalculationPreview from './CalculationPreview.jsx';
import './TransactionForm.css';

export default function TransactionForm({
  previousBalancePaise = 0,
  disabled = false,
  saving = false,
  onSave,
}) {
  const [draft, setDraft] = useState(() => ({
    date: todayLocalISO(),
    deduction: '',
    addition: '',
    description: '',
  }));

  const idempotencyKeyRef = useRef(null);
  const [hasSubmitted, setHasSubmitted] = useState(false);

  const todayISO = todayLocalISO();
  const previewParsed = parseDraft(draft, { todayISO });

  const handleChange = (field) => (e) => {
    const value = e.target.value;
    setDraft((prev) => ({
      ...prev,
      [field]: value,
    }));
    idempotencyKeyRef.current = null;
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

    if (!idempotencyKeyRef.current) {
      idempotencyKeyRef.current = newIdempotencyKey();
    }

    const payload = {
      date: previewParsed.value.date,
      deductionPaise: previewParsed.value.deductionPaise,
      additionPaise: previewParsed.value.additionPaise,
      description: previewParsed.value.description,
      idempotencyKey: idempotencyKeyRef.current,
    };

    try {
      if (typeof onSave === 'function') {
        await onSave(payload);
      }
      setDraft({
        date: todayLocalISO(),
        deduction: '',
        addition: '',
        description: '',
      });
      setHasSubmitted(false);
      idempotencyKeyRef.current = null;
    } catch {
      // Keep draft values! Keep idempotencyKeyRef.current unchanged so retry uses the same key per §8!
    }
  };

  return (
    <form noValidate onSubmit={handleSubmit} className="card tx-form">
      <h2 className="tx-form-title">Add Transaction</h2>

      <div className="tx-form-field">
        <label htmlFor="tx-date">Date</label>
        <input
          id="tx-date"
          type="date"
          value={draft.date}
          onChange={handleChange('date')}
          disabled={disabled || saving}
        />
        {getError('date') && (
          <span className="error-text">{getError('date')}</span>
        )}
      </div>

      <div className="tx-form-field">
        <label htmlFor="tx-deduction">Deduction Amount</label>
        <input
          id="tx-deduction"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft.deduction}
          placeholder="0.00"
          onChange={handleChange('deduction')}
          disabled={disabled || saving}
        />
        {getError('deduction') && (
          <span className="error-text">{getError('deduction')}</span>
        )}
      </div>

      <div className="tx-form-field">
        <label htmlFor="tx-addition">Addition Amount</label>
        <input
          id="tx-addition"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          value={draft.addition}
          placeholder="0.00"
          onChange={handleChange('addition')}
          disabled={disabled || saving}
        />
        {getError('addition') && (
          <span className="error-text">{getError('addition')}</span>
        )}
      </div>

      <div className="tx-form-field">
        <label htmlFor="tx-description">Description / About (optional)</label>
        <input
          id="tx-description"
          type="text"
          maxLength={200}
          value={draft.description}
          placeholder="e.g. Groceries, Rent, Salary"
          onChange={handleChange('description')}
          disabled={disabled || saving}
        />
        {getError('description') && (
          <span className="error-text">{getError('description')}</span>
        )}
      </div>

      <CalculationPreview
        previousPaise={previousBalancePaise}
        deductionPaise={
          previewParsed.ok ? previewParsed.value.deductionPaise : null
        }
        additionPaise={
          previewParsed.ok ? previewParsed.value.additionPaise : null
        }
        isValid={previewParsed.ok}
      />

      {disabled && (
        <div className="disabled-note">Saving needs an internet connection</div>
      )}

      <button
        type="submit"
        className="btn btn-primary"
        disabled={disabled || saving}
      >
        {saving ? 'Saving…' : 'Save Transaction'}
      </button>
    </form>
  );
}

export { TransactionForm };
