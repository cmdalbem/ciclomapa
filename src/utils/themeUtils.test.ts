import {
  getSystemThemePreference,
  resolveThemePreference,
  themePreferenceFromSavedState,
} from './themeUtils';

describe('getSystemThemePreference', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it('returns true when prefers-color-scheme is dark', () => {
    window.matchMedia = jest.fn().mockImplementation((query) => ({
      matches: query === '(prefers-color-scheme: dark)',
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    expect(getSystemThemePreference()).toBe(true);
  });

  it('returns false when prefers-color-scheme is light', () => {
    window.matchMedia = jest.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      addEventListener: jest.fn(),
      removeEventListener: jest.fn(),
      addListener: jest.fn(),
      removeListener: jest.fn(),
      dispatchEvent: jest.fn(),
    }));

    expect(getSystemThemePreference()).toBe(false);
  });

  it('returns false when matchMedia is unavailable', () => {
    const saved = window.matchMedia;
    // @ts-expect-error simulate environments without matchMedia
    window.matchMedia = undefined;

    expect(getSystemThemePreference()).toBe(false);

    window.matchMedia = saved;
  });
});

describe('resolveThemePreference', () => {
  it('pins light and dark regardless of the system value', () => {
    expect(resolveThemePreference('light', true)).toBe(false);
    expect(resolveThemePreference('dark', false)).toBe(true);
  });

  it('follows the system value when preference is system', () => {
    expect(resolveThemePreference('system', true)).toBe(true);
    expect(resolveThemePreference('system', false)).toBe(false);
  });
});

describe('themePreferenceFromSavedState', () => {
  it('reads a saved three-way preference', () => {
    expect(themePreferenceFromSavedState({ themePreference: 'system', isDarkMode: true })).toBe(
      'system'
    );
  });

  it('migrates an older pinned isDarkMode boolean', () => {
    expect(themePreferenceFromSavedState({ isDarkMode: true })).toBe('dark');
    expect(themePreferenceFromSavedState({ isDarkMode: false })).toBe('light');
  });

  it('defaults to system when nothing usable is saved', () => {
    expect(themePreferenceFromSavedState({})).toBe('system');
    expect(themePreferenceFromSavedState({ themePreference: 'nope' })).toBe('system');
  });
});
