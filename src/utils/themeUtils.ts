/**
 * Theme detection utilities (system preference, saved preference, etc.).
 * Used by App for initial theme state and desktop Claro / Escuro / Sistema.
 */

export type ThemePreference = 'light' | 'dark' | 'system';

export function getSystemThemePreference(): boolean {
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  }
  return false;
}

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'light' || value === 'dark' || value === 'system';
}

export function resolveThemePreference(
  preference: ThemePreference,
  systemIsDark = getSystemThemePreference()
): boolean {
  if (preference === 'dark') return true;
  if (preference === 'light') return false;
  return systemIsDark;
}

/** New saves use themePreference. Older appstate only had a pinned isDarkMode boolean. */
export function themePreferenceFromSavedState(prev: {
  themePreference?: unknown;
  isDarkMode?: unknown;
}): ThemePreference {
  if (isThemePreference(prev.themePreference)) return prev.themePreference;
  if (prev.isDarkMode === true) return 'dark';
  if (prev.isDarkMode === false) return 'light';
  return 'system';
}
