import { matchPath } from 'react-router-dom';

/** Public privacy notice URL (Play Store, in-app link). Keep in sync with index.js Route. */
export const PRIVACY_POLICY_PATH = '/privacidade';

/** City picker is open when this query param is present (`?buscar` or `?buscar=`). */
export const CITY_PICKER_QUERY_PARAM = 'buscar';

/** Embed-your-site dialog is open when this query param is present. */
export const EMBED_DIALOG_QUERY_PARAM = 'incorporar';

export function searchWithQueryFlag(search, param, open) {
  const params = new URLSearchParams(search || '');
  if (open) {
    if (!params.has(param)) params.set(param, '');
  } else {
    params.delete(param);
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

export function searchWithCityPicker(search, open) {
  return searchWithQueryFlag(search, CITY_PICKER_QUERY_PARAM, open);
}

export function searchWithEmbedDialog(search, open) {
  return searchWithQueryFlag(search, EMBED_DIALOG_QUERY_PARAM, open);
}

const privacyPolicyPattern = { path: PRIVACY_POLICY_PATH, end: true };

/** Whether the current URL is the privacy policy route (class components, pre-router init). */
export function isPrivacyPolicyLocation(pathname) {
  if (!pathname || typeof pathname !== 'string') return false;
  const normalized = pathname.replace(/\/$/, '') || '/';
  return Boolean(matchPath(privacyPolicyPattern, normalized));
}
