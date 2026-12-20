// Dev-only switch for the UI font (Inter vs Geist). Persisted in localStorage so it survives reloads.
export const DEBUG_FONT_STORAGE_KEY = 'ciclomapa-debug-font';

export function readDebugFontIsGeist() {
  try {
    return window.localStorage.getItem(DEBUG_FONT_STORAGE_KEY) === 'geist';
  } catch {
    return false;
  }
}

export function applyDebugFont(isGeist) {
  if (isGeist) document.documentElement.dataset.font = 'geist';
  else delete document.documentElement.dataset.font;
  try {
    window.localStorage.setItem(DEBUG_FONT_STORAGE_KEY, isGeist ? 'geist' : 'inter');
  } catch {
    // ignore
  }
}
