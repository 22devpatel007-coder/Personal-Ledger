const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
});

export function formatPaise(paise) {
  const amount = paise === 0 ? 0 : paise / 100;
  return inrFormatter.format(amount);
}

export function formatDateDisplay(isoString) {
  if (!isoString || typeof isoString !== 'string') {
    return '';
  }
  const [y, m, d] = isoString.split('-');
  return `${d}-${m}-${y}`;
}

export function todayLocalISO(date = new Date()) {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateTime(isoStringOrDate) {
  if (!isoStringOrDate) {
    return '';
  }
  const date = typeof isoStringOrDate === 'string'
    ? new Date(isoStringOrDate)
    : isoStringOrDate;

  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return '';
  }

  const d = String(date.getDate()).padStart(2, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const y = String(date.getFullYear()).padStart(4, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');

  return `${d}-${m}-${y} ${hours}:${minutes}`;
}
