import { useState, useEffect, useRef } from 'react';
import './HistorySearch.css';

const SEARCH_DEBOUNCE_MS = 300;

/**
 * Search and date filter bar for transaction history.
 */
export default function HistorySearch({
  filter,
  onChange,
  onClear,
  disabled = false,
  matchCount = null,
}) {
  const [text, setText] = useState(filter?.q || '');
  const timerRef = useRef(null);

  useEffect(() => {
    setText(filter?.q || '');
  }, [filter?.q]);

  useEffect(() => () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
  }, []);

  const clearPendingTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleDateChange = (e) => {
    clearPendingTimer();
    if (typeof onChange === 'function') {
      onChange({ date: e.target.value, q: text });
    }
  };

  const handleTextChange = (e) => {
    const nextText = e.target.value;
    setText(nextText);
    clearPendingTimer();
    const currentDate = filter?.date || '';
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      if (typeof onChange === 'function') {
        onChange({ date: currentDate, q: nextText });
      }
    }, SEARCH_DEBOUNCE_MS);
  };

  const handleClear = () => {
    clearPendingTimer();
    setText('');
    if (typeof onClear === 'function') {
      onClear();
    }
  };

  const isFilterActive = Boolean(filter?.date || filter?.q);
  const canClear = Boolean(filter?.date || text);

  return (
    <div className="card history-search">
      <div className="history-search__controls">
        <input
          type="date"
          className="history-search__date"
          value={filter?.date || ''}
          onChange={handleDateChange}
          aria-label="Filter by date"
          disabled={disabled}
        />
        <input
          type="search"
          className="history-search__input"
          value={text}
          onChange={handleTextChange}
          maxLength={50}
          autoComplete="off"
          placeholder="Search description..."
          aria-label="Search description"
          disabled={disabled}
        />
        <button
          type="button"
          className="btn history-search__clear"
          onClick={handleClear}
          disabled={disabled || !canClear}
        >
          Clear
        </button>
      </div>
      {isFilterActive && typeof matchCount === 'number' && (
        <div className="history-search__count">
          {matchCount === 1 ? '1 match' : `${matchCount} matches`}
        </div>
      )}
    </div>
  );
}
