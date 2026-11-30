import { formatPaise, formatDateTime } from '../../shared/format.js';
import './BalanceCard.css';

export default function BalanceCard({ balancePaise = 0, stale = false, lastSyncedAt = null }) {
  const balance = balancePaise ?? 0;
  const balanceClass = balance < 0 ? 'negative' : 'positive';

  return (
    <div className="card balance-card">
      <div className="balance-label">Current Balance</div>
      <div className={`balance-amount ${balanceClass}`}>
        {formatPaise(balance)}
      </div>
      {stale ? (
        <div className="balance-stale">
          Last synced {formatDateTime(lastSyncedAt)}
        </div>
      ) : null}
    </div>
  );
}

export { BalanceCard };
