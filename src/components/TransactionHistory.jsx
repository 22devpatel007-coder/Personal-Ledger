import { formatPaise, formatDateDisplay } from '../../shared/format.js';
import './TransactionHistory.css';

export default function TransactionHistory({
  transactions,
  visibleCount,
  onShowMore,
  hasMoreToShow = false,
  isFiltered = false,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
  canEdit = false,
  onEdit,
  onDelete,
}) {
  if (!transactions || transactions.length === 0) {
    return (
      <div className="card tx-history">
        <div className="tx-empty">
          {isFiltered ? 'No transactions found' : 'No transactions yet'}
        </div>
      </div>
    );
  }

  const visibleTransactions = Number.isInteger(visibleCount) && visibleCount > 0
    ? transactions.slice(0, visibleCount)
    : transactions;

  const showMoreHandler = typeof onShowMore === 'function' ? onShowMore : onLoadMore;
  const canShowMore = (hasMoreToShow && typeof onShowMore === 'function')
    || (!hasMoreToShow && hasMore && typeof onLoadMore === 'function');

  const showActions = Boolean(
    canEdit && (typeof onEdit === 'function' || typeof onDelete === 'function'),
  );

  return (
    <div className="card tx-history">
      <table className="tx-table" aria-label="Transaction History">
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" className="tx-num">Previous</th>
            <th scope="col" className="tx-num">Deduction</th>
            <th scope="col" className="tx-num">Addition</th>
            <th scope="col" className="tx-num">New Balance</th>
            <th scope="col">Description</th>
            {showActions && (
              <th scope="col" className="tx-actions-col">Actions</th>
            )}
          </tr>
        </thead>
        <tbody>
          {visibleTransactions.map((tx, index) => {
            const isOpening = Boolean(tx.isOpening || tx.id === 'OPENING');
            const description = isOpening
              ? (tx.description || 'Opening Balance')
              : (tx.description || '');

            const hasDeduction = typeof tx.deductionPaise === 'number' && tx.deductionPaise > 0;
            const hasAddition = typeof tx.additionPaise === 'number' && tx.additionPaise > 0;
            const isNegativeBalance = typeof tx.newBalancePaise === 'number' && tx.newBalancePaise < 0;

            const previousBalanceText = tx.previousBalancePaise != null
              ? formatPaise(tx.previousBalancePaise)
              : '—';

            const deductionText = hasDeduction
              ? formatPaise(tx.deductionPaise)
              : '—';

            const additionText = hasAddition
              ? formatPaise(tx.additionPaise)
              : '—';

            const newBalanceText = tx.newBalancePaise != null
              ? formatPaise(tx.newBalancePaise)
              : '—';

            return (
              <tr
                key={tx.id || index}
                className={`tx-row ${isOpening ? 'tx-row--opening' : ''}`}
              >
                <td className="tx-cell tx-cell-date" data-label="Date">
                  {formatDateDisplay(tx.date)}
                </td>
                <td className="tx-cell tx-cell-prev tx-num" data-label="Previous">
                  {previousBalanceText}
                </td>
                <td
                  className={`tx-cell tx-cell-deduction tx-num ${hasDeduction ? 'tx-deduction' : ''}`}
                  data-label="Deduction"
                >
                  {deductionText}
                </td>
                <td
                  className={`tx-cell tx-cell-addition tx-num ${hasAddition ? 'tx-addition' : ''}`}
                  data-label="Addition"
                >
                  {additionText}
                </td>
                <td
                  className={`tx-cell tx-cell-balance tx-balance tx-num ${isNegativeBalance ? 'tx-negative' : ''}`}
                  data-label="New Balance"
                >
                  {newBalanceText}
                </td>
                <td className="tx-cell tx-cell-desc" data-label="Description">
                  {description}
                </td>
                {showActions && (
                  isOpening ? (
                    <td
                      className="tx-cell tx-cell-actions tx-cell-actions--empty"
                      data-label="Actions"
                      aria-hidden="true"
                    />
                  ) : (
                    <td className="tx-cell tx-cell-actions" data-label="Actions">
                      <div className="tx-actions">
                        {typeof onEdit === 'function' && (
                          <button
                            type="button"
                            className="btn tx-action-btn tx-action-edit"
                            onClick={() => onEdit(tx)}
                            aria-label={`Edit transaction ${description || tx.date}`}
                          >
                            Edit
                          </button>
                        )}
                        {(typeof onDelete === 'function' || typeof onEdit === 'function') && (
                          <button
                            type="button"
                            className="btn tx-action-btn tx-action-delete"
                            onClick={() => (
                              typeof onDelete === 'function'
                                ? onDelete(tx)
                                : onEdit(tx, { confirmDelete: true })
                            )}
                            aria-label={`Delete transaction ${description || tx.date}`}
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </td>
                  )
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
      {canShowMore && (
        <button
          type="button"
          className="btn tx-load-more"
          disabled={loadingMore}
          onClick={showMoreHandler}
        >
          {loadingMore ? 'Loading...' : 'Show more'}
        </button>
      )}
    </div>
  );
}

export { TransactionHistory };
