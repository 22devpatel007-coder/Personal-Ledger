import { formatPaise } from '../../shared/format.js';
import './SummaryCard.css';

export default function SummaryCard({ summary = null, balancePaise = 0 }) {
  const currentBalance = balancePaise ?? 0;
  const balanceClass = currentBalance < 0 ? 'negative' : 'positive';
  const totalAdditions = summary?.totalAdditionsPaise ?? 0;
  const totalDeductions = summary?.totalDeductionsPaise ?? 0;
  const totalTransactions = summary?.totalTransactions ?? 0;

  return (
    <div className="card summary-card">
      <h3 className="summary-title">Summary</h3>
      <div className="summary-grid">
        <div className="summary-item">
          <div className="summary-label">Current Balance</div>
          <div className={`summary-value ${balanceClass}`}>
            {formatPaise(currentBalance)}
          </div>
        </div>
        <div className="summary-item">
          <div className="summary-label">Total Additions</div>
          <div className="summary-value positive">
            {formatPaise(totalAdditions)}
          </div>
        </div>
        <div className="summary-item">
          <div className="summary-label">Total Deductions</div>
          <div className="summary-value negative">
            {formatPaise(totalDeductions)}
          </div>
        </div>
        <div className="summary-item">
          <div className="summary-label">Total Transactions</div>
          <div className="summary-value">
            {totalTransactions}
          </div>
        </div>
      </div>
    </div>
  );
}

export { SummaryCard };
