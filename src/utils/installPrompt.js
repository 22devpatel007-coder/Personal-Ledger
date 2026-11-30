let deferred = null;
const subs = new Set();
const notify = () => subs.forEach((f) => f());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export const canPromptInstall = () => deferred !== null;
export const subscribe = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};
export async function promptInstall() {
  if (!deferred) return false;
  const evt = deferred;
  deferred = null;
  notify();
  await evt.prompt();
  const { outcome } = await evt.userChoice;
  return outcome === 'accepted';
}