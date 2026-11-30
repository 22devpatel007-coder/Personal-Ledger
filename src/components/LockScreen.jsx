import { useEffect, useState } from 'react';
import './LockScreen.css';

const AUTH_ERROR_MESSAGES = {
  denied: 'Sign-in cancelled',
  scope: 'Allow access to create your ledger',
  state: 'Sign-in expired, try again',
  exchange: 'Could not complete sign-in. Please try again.',
  not_allowed: 'This account is not allowed to sign in.',
  config: 'Server configuration error.',
};

export default function LockScreen({ onSignIn, error }) {
  const [authError, setAuthError] = useState(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('auth_error');
    if (code) {
      setAuthError(
        AUTH_ERROR_MESSAGES[code] || 'Could not complete sign-in. Please try again.'
      );
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  const displayError = error || authError;

  return (
    <div className="card lock-screen">
      <h2 className="lock-screen__title">Personal Ledger</h2>
      <p className="lock-screen__subtitle">
        Sign in with Google to access your ledger.
      </p>

      {displayError && (
        <p className="error-text lock-screen__error" role="alert">
          {displayError}
        </p>
      )}

      <button
        type="button"
        className="btn btn-primary lock-screen__signin"
        onClick={() => onSignIn && onSignIn()}
      >
        Sign in with Google
      </button>
    </div>
  );
}
