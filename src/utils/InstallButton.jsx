import { useState, useSyncExternalStore } from 'react';
import { canPromptInstall, subscribe, promptInstall } from '../utils/installPrompt.js';
import { isIOS, isStandalone } from '../utils/platform.js';

export default function InstallButton() {
  const canPrompt = useSyncExternalStore(subscribe, canPromptInstall, () => false);
  const [showSteps, setShowSteps] = useState(false);

  if (isStandalone()) return null;
  if (!canPrompt && !isIOS()) return null;

  const onClick = () => (canPrompt ? promptInstall() : setShowSteps((v) => !v));

  return (
    <>
      <button type="button" className="btn" onClick={onClick}>Install app</button>
      {showSteps && !canPrompt && (
        <p role="status">In Safari, tap Share, then "Add to Home Screen".</p>
      )}
    </>
  );
}