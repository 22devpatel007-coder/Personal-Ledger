import { useState } from 'react';
import { isIOS, isStandalone } from '../utils/platform.js';
import './InstallHint.css';

const HINT_DISMISSED_KEY = 'ledger.hintDismissed';

function isDismissed() {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(HINT_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

export default function InstallHint() {
  const [dismissed, setDismissed] = useState(() => isDismissed());

  if (dismissed || !isIOS() || isStandalone()) {
    return null;
  }

  const handleDismiss = () => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(HINT_DISMISSED_KEY, '1');
      }
    } catch {
      // Ignore storage errors
    }
    setDismissed(true);
  };

  return (
    <div className="install-hint" role="note">
      <span className="install-hint__text">
        Install: tap Share, then Add to Home Screen
      </span>
      <button
        type="button"
        className="install-hint__dismiss"
        onClick={handleDismiss}
        aria-label="Dismiss install hint"
      >
        ×
      </button>
    </div>
  );
}
