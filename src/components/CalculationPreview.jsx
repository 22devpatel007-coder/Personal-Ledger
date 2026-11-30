import { formatPaise } from '../../shared/format.js';
import { calculateBalance } from '../../shared/money.js';
import './CalculationPreview.css';

export default function CalculationPreview({
  previousPaise = 0,
  deductionPaise = null,
  additionPaise = null,
  isValid,
}) {
  const isSafePrev = Number.isSafeInteger(previousPaise ?? 0);
  const isSafeDed =
    deductionPaise !== null &&
    deductionPaise !== undefined &&
    Number.isSafeInteger(deductionPaise);
  const isSafeAdd =
    additionPaise !== null &&
    additionPaise !== undefined &&
    Number.isSafeInteger(additionPaise);

  const valid =
    (isValid !== undefined
      ? Boolean(isValid)
      : deductionPaise !== null && additionPaise !== null) &&
    isSafePrev &&
    isSafeDed &&
    isSafeAdd;

  const previousText = isSafePrev ? formatPaise(previousPaise ?? 0) : '—';

  let deductionText = '—';
  let additionText = '—';
  let newBalanceText = '—';
  let newBalanceClass = '';
  let hasDeduction = false;
  let hasAddition = false;

  if (valid) {
    const prev = previousPaise ?? 0;
    const ded = deductionPaise ?? 0;
    const add = additionPaise ?? 0;

    if (ded > 0) {
      deductionText = formatPaise(ded);
      hasDeduction = true;
    }
    if (add > 0) {
      additionText = formatPaise(add);
      hasAddition = true;
    }

    const newPaise = calculateBalance(prev, ded, add);
    newBalanceText = formatPaise(newPaise);
    newBalanceClass = newPaise < 0 ? 'negative' : 'positive';
  }

  return (
    <div className="calc-preview">
      <div className="calc-preview-title">Calculation Preview</div>
      <div className="calc-preview-grid">
        <div className="calc-preview-item">
          <span className="calc-preview-label">Previous Balance</span>
          <span className="calc-preview-value">{previousText}</span>
        </div>
        <div className="calc-preview-item">
          <span className="calc-preview-label">Deduction</span>
          <span className={`calc-preview-value ${hasDeduction ? 'negative' : ''}`}>
            {deductionText}
          </span>
        </div>
        <div className="calc-preview-item">
          <span className="calc-preview-label">Addition</span>
          <span className={`calc-preview-value ${hasAddition ? 'positive' : ''}`}>
            {additionText}
          </span>
        </div>
        <div className="calc-preview-item">
          <span className="calc-preview-label">Predicted New Balance</span>
          <span className={`calc-preview-value calc-preview-new ${newBalanceClass}`}>
            {newBalanceText}
          </span>
        </div>
      </div>
    </div>
  );
}

export { CalculationPreview };
