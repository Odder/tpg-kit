// The saved target of the classic pages: saveTarget and loadTarget, with their key. The other coordinate
// helpers are @tpg-kit/geo's; copyToClipboard is @tpg-kit/browser's.

const STORAGE_KEY = 'tpg_target_coords';

/**
 * Save target coordinates to localStorage
 */
export function saveTarget(coordString: string): void {
  try {
    localStorage.setItem(STORAGE_KEY, coordString);
  } catch (e) {
    console.warn('Could not save to localStorage:', e);
  }
}

/**
 * Load saved target coordinates from localStorage
 */
export function loadTarget(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch (e) {
    console.warn('Could not load from localStorage:', e);
    return null;
  }
}
