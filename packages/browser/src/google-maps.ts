/**
 * Lazy loader for the Google Maps JavaScript API.
 *
 * Only used by the host review flow's interactive Street View pane, and only
 * when `VITE_GOOGLE_MAPS_KEY` is set — with no key the app falls back to the
 * keyless svembed iframe, so this never loads and nothing external is fetched.
 *
 * The key is a browser key (baked into the bundle by design); its protection is
 * the HTTP-referrer + API restriction set in the Google Cloud console, not
 * secrecy. See ReviewStreetViewPanorama for how it's consumed.
 */

// The key comes from the site's config through a slot the app installs (D31): reading
// VITE_GOOGLE_MAPS_KEY from import.meta.env here would be bundler syntax (D39).
let installedKey: string | undefined;

/** Install the browser key (the app passes VITE_GOOGLE_MAPS_KEY, or its own config). */
export function setGoogleMapsKey(key: string | undefined): void {
  installedKey = key;
}

/** The configured browser key, or '' when none is set. */
export function googleMapsKey(): string {
  return (installedKey ?? '').trim();
}

/** True when a key is configured — gates the interactive Street View pane. */
export function hasGoogleMaps(): boolean {
  return googleMapsKey().length > 0;
}

// `any` throughout: we deliberately don't pull in @types/google.maps for the
// handful of calls the panorama needs.
let loader: Promise<any> | null = null;

/**
 * Load the Maps JS API once and resolve with `google.maps`. Subsequent calls
 * share the same promise. Rejects if no key is set or the script fails to load
 * (e.g. a bad key, referrer block, or the COEP header refusing the resource).
 */
export function loadGoogleMaps(): Promise<any> {
  if (loader) return loader;

  const key = googleMapsKey();
  const w = window as any;
  if (!key) {
    loader = Promise.reject(new Error('VITE_GOOGLE_MAPS_KEY is not set'));
    return loader;
  }
  if (w.google?.maps) {
    loader = Promise.resolve(w.google.maps);
    return loader;
  }

  loader = new Promise((resolve, reject) => {
    const callback = '__tpgGoogleMapsReady';
    w[callback] = () => resolve(w.google.maps);
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}` + `&v=weekly&loading=async&callback=${callback}`;
    script.async = true;
    script.onerror = () => reject(new Error('Failed to load the Google Maps JS API'));
    document.head.appendChild(script);
  });
  return loader;
}
