import { formatDateTime } from '../../shared/format.js';
import './OfflineBanner.css';

export default function OfflineBanner({ isOffline = false, isStale = false, lastSyncedAt = null }) {
  if (!isOffline && !isStale) return null;

  return (
    <div className="offline-banner" role="status">
      {isOffline ? (
        <span>You are offline. Saving is disabled.</span>
      ) : (
        <span>Showing cached data.</span>
      )}
      {lastSyncedAt && (
        <span className="offline-banner__time">
          {' '}Last synced {formatDateTime(lastSyncedAt)}
        </span>
      )}
    </div>
  );
}
