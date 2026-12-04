// Environment helpers.

/**
 * True when the app is running on a local dev machine rather than a deployed
 * host. Used to gate dev-only / power-user tools (e.g. the host "Rig" button)
 * so they never show up on the public deployment.
 *
 * Runtime hostname check (not `import.meta.env.DEV`) so it's correct even for a
 * production build served locally (`npm run preview`). Subdomains of
 * `localhost` count (`tpg-tools.localhost`, the local dev proxy's URL): that TLD
 * is reserved for loopback.
 *
 * It hides the UI only: the code still ships. For code that must not be public
 * at all, see LOCAL_ONLY in vite.config.ts.
 */
export function isLocalhost(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  return h === 'localhost' || h.endsWith('.localhost') || h === '127.0.0.1' || h === '::1' || h === '[::1]' || h === '0.0.0.0' || h.endsWith('.local');
}
