/*
 * OSM & Overpass
 */

/** Identifies CicloMapa on Nominatim / Overpass (User-Agent). Browsers send Referer too. */
export const CICLOMAPA_USER_AGENT =
  'CicloMapa/3.0 (https://ciclomapa.app; contato@ciclomapa.org.br)';

export const OSM_DATA_MAX_AGE_DAYS = 30;

/**
 * Bump when layer filters or computeTypologies change which layer a feature belongs to,
 * or when the length dedupe changes what gets counted.
 * Saved city data (cache and Firestore) is stored with this number. Anything saved under
 * another number has its `type` values cleared and is classified again on load.
 */
export const CLASSIFICATION_RULES_VERSION = 2;

export const LENGTH_CALCULATE_STRATEGIES = [
  'random', // Consider a random side each time
  'optimistic', // Consider always the side the longest
  'pessimistic', // Consider always the side the shortest
  'average', // Ignore sides, cut total raw street length by half and call it a day
];
export const DEFAULT_LENGTH_CALCULATE_STRATEGIES = 'pessimistic';
export const LENGTH_COUNTED_LAYER_IDS = [
  'ciclovia',
  'ciclofaixa',
  'ciclorrota',
  'calcada-compartilhada',
  // 'baixa-velocidade',
  // 'trilha',
  // 'proibido',
];

/** City switcher card km and mini donut: ciclovia + ciclofaixa only (same slice as the city hall comparison). */
export const CITY_SWITCHER_MINI_CHART_LAYER_IDS = ['ciclovia', 'ciclofaixa'];

export const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
];

export const AREA_ID_OVERRIDES = {
  'Vitória, Espirito Santo, Brasil': 3601825817,
  // DF itself (rel 421151). 2662005 is RIDE/Entorno, a much bigger planning region.
  'Brasília, Distrito Federal, Brasil': 3600421151,
  'København, Capital RegionDenmark, Denmark': 3602192363,
  'Comuna 1, Buenos Aires, Argentina': 3601224652,
  'Stockholm, Stockholm, Sweden': 3600398021,
  'Madri, Madrid, Espanha': 3605326784,
};

/*
 * Layout
 */

export const MOBILE_MAX_WIDTH = '480px';
export const IS_MOBILE =
  window.matchMedia && window.matchMedia(`(max-width: ${MOBILE_MAX_WIDTH})`).matches;

export {
  TOPBAR_HEIGHT,
  ROUTE_COLORS,
  MAP_COLORS,
  FAVORITE_COLORS,
  INFRASTRUCTURE_BADGE_TOKENS,
} from './design-tokens.js';

/*
 * Environment
 */

export const IS_PROD = window.location.hostname === 'ciclomapa.app';

/*
 * Routing
 */

// Settings

export const DIRECTIONS_MAX_RESULTS_DESKTOP = 5;
export const DIRECTIONS_MAX_RESULTS_MOBILE = 3;
export const DIRECTIONS_MAX_RESULTS = IS_MOBILE
  ? DIRECTIONS_MAX_RESULTS_MOBILE
  : DIRECTIONS_MAX_RESULTS_DESKTOP;
export const MIN_ROUTE_COVERAGE_PERCENT_TO_DISPLAY = 5;
/** Total climb (m) at/above which route cards tint ↑ elevation as a soft warning. */
export const ROUTE_ASCEND_WARNING_M = 100;

/**
 * Route score weights by infrastructure type (keys match `coverageByType` labels where
 * applicable; higher = better). `Rua` is uncovered mileage (implicit in breakdowns, weight 0).
 */
export const ROUTE_INFRASTRUCTURE_QUALITY_WEIGHTS = Object.freeze({
  Ciclovia: 1.0,
  'Calçada compartilhada': 1.0,
  Ciclofaixa: 0.8,
  Ciclorrota: 0.4,
  Rua: 0,
});

/*
 * City picker
 */
/**
 * Older cities-only recent list. Used when picking catalog stat candidates.
 * The Recentes section shows unified recent items instead.
 */
export const MAX_RECENT_CITIES = IS_MOBILE ? 3 : 6;
/** Unified recent cities and places kept in `localStorage`. */
export const MAX_RECENT_ITEMS_STORED = 10;
/**
 * Recentes shown in the city picker, and Favoritos shown before the +N pill.
 * Extra stored recents stay hidden. Recentes have no expand control.
 */
export const MAX_RECENT_ITEMS_DISPLAY = IS_MOBILE ? 3 : 5;
export const ENABLE_MAP_CLICK_TO_SET_POINTS = false;
export const ENABLE_AUTO_AREA_CHANGE_ON_POINT = true;
// Auto-fill the route panel's origin with the user's current location when
// they open it. Mobile-only by default; flip to `true` to also enable on
// desktop (will require a one-time permission prompt for new users).
export const ENABLE_AUTOFILL_ORIGIN_ON_PANEL_OPEN = IS_MOBILE;
export const ENABLE_COMMENTS = !IS_MOBILE;
// Master kill switch. When on, the city boundary still only draws while Analytics
// or Routing is active (see App.shouldShowCityBoundary) — GeoJSON is deferred otherwise.
export const ENABLE_BOUNDARY_LAYER = true;
export const ENABLE_SATELLITE_TOGGLE = false;

// `inPt` is the label with its locative preposition ("Buscar no Brasil", "em Portugal").
// Sitemap generation (`scripts/generate-sitemap.mjs`) always uses PROD, not preview.
export const SUPPORTED_COUNTRIES_PROD = Object.freeze([
  { code: 'br', labelPt: 'Brasil', inPt: 'no Brasil', flag: '🇧🇷' },
]);

export const SUPPORTED_COUNTRIES_PREVIEW = Object.freeze([
  { code: 'br', labelPt: 'Brasil', inPt: 'no Brasil', flag: '🇧🇷' },
  { code: 'pt', labelPt: 'Portugal', inPt: 'em Portugal', flag: '🇵🇹' },
  { code: 'es', labelPt: 'Espanha', inPt: 'na Espanha', flag: '🇪🇸' },
  // { code: 'ar', labelPt: 'Argentina', flag: '🇦🇷' },
  // { code: 'bo', labelPt: 'Bolívia', flag: '🇧🇴' },
  // { code: 'cl', labelPt: 'Chile', flag: '🇨🇱' },
  // { code: 'co', labelPt: 'Colômbia', flag: '🇨🇴' },
  // { code: 'ec', labelPt: 'Equador', flag: '🇪🇨' },
  // { code: 'py', labelPt: 'Paraguai', flag: '🇵🇾' },
  // { code: 'pe', labelPt: 'Peru', flag: '🇵🇪' },
  // { code: 'uy', labelPt: 'Uruguai', flag: '🇺🇾' },
  // { code: 've', labelPt: 'Venezuela', flag: '🇻🇪' },
]);

export const SUPPORTED_COUNTRIES = IS_PROD ? SUPPORTED_COUNTRIES_PROD : SUPPORTED_COUNTRIES_PREVIEW;

export const SUPPORTED_COUNTRY_CODES = Object.freeze(SUPPORTED_COUNTRIES.map((c) => c.code));

/** Mapbox Geocoder `countries`: comma-separated ISO 3166-1 alpha-2. */
export const MAPBOX_GEOCODER_COUNTRIES = SUPPORTED_COUNTRY_CODES.join(',');

/**
 * Google Places script/Autocomplete region bias (one ccTLD). Searches still
 * restrict to all `SUPPORTED_COUNTRY_CODES` via componentRestrictions.
 */
export const GOOGLE_PLACES_DEFAULT_REGION = 'br';

export const SUPPORTED_COUNTRY_LABEL_PT_BY_CODE = Object.freeze(
  SUPPORTED_COUNTRIES.reduce((acc, { code, labelPt }) => {
    acc[code] = labelPt;
    return acc;
  }, /** @type {Record<string, string>} */ ({}))
);

/*
 * Map Layers
 */

export const DEFAULT_BORDER_WIDTH = 3;
export const DEFAULT_LINE_WIDTH_MULTIPLIER = 1;
export const LINE_WIDTH_MULTIPLIER_HOVER = 2;

export const DIRECTIONS_LINE_WIDTH = 24;
export const DIRECTIONS_LINE_BORDER_WIDTH = 4;

export const ROUTE_FIXED_WIDTH = 8;
export const ROUTE_LINE_PADDING_WIDTH = 2;
export const ROUTE_LINE_BORDER_WIDTH = 0;
export const ROUTE_LINE_BORDER_OPACITY = 0.1;

export const ROUTE_UNSELECTED_LIGHT_BORDER_WIDTH = 2;
export const ROUTE_UNSELECTED_LIGHT_BORDER_OPACITY = 0.5;

export const ROUTE_LINE_WIDTH = ROUTE_FIXED_WIDTH;
export const ROUTE_LINE_PADDING_GAP_WIDTH = ROUTE_FIXED_WIDTH + ROUTE_LINE_PADDING_WIDTH - 3;
export const ROUTE_LINE_GAP_WIDTH = ROUTE_FIXED_WIDTH - ROUTE_LINE_BORDER_WIDTH - 1;

export const NEAR_ROUTE_ENDPOINT_POI_RADIUS_KM = 0.4;
export const ROUTE_ENDPOINT_VISIBLE_POI_ICONS = ['poi-rental', 'poi-bikeparking'];

// At low zoom, line widths are scaled down by dividing lineWidth by these values.
export const LOW_ZOOM_WIDTH_DIVISOR = 5;
export const ROUTES_ACTIVE_LOW_ZOOM_WIDTH_DIVISOR = 15;

// At high zoom, line widths are scaled by multiplying lineWidth by these values.
export const ROUTES_ACTIVE_HIGH_ZOOM_WIDTH_MULTIPLIER = 0.5;

/*
 * Map
 */

export const DEFAULT_AREA = 'Fortaleza, Ceará, Brasil';
export const DEFAULT_LNG = -38.5225359;
export const DEFAULT_LAT = -3.7719909;
export const DEFAULT_ZOOM = 12;
export const INTERACTIVE_LAYERS_ZOOM_THRESHOLD = 15;
export const COMMENTS_ZOOM_THRESHOLD = 13;
export const MAP_AUTOCHANGE_AREA_ZOOM_THRESHOLD = 12;

export const PMTILES_COMPARE_KIND = {
  z13: 'z13',
};
export const MAP_PMTILES_COMPARE_KINDS = [PMTILES_COMPARE_KIND.z13];

const DEFAULT_PMTILES_FILENAME = 'brazil-poi.pmtiles';
export const PMTILES_FILENAME = process.env.REACT_APP_PMTILES_FILENAME || DEFAULT_PMTILES_FILENAME;

export function filenameForMapPmtilesKind() {
  return PMTILES_FILENAME;
}

export const PMTILES_POC_REGION = { off: 'off' };

export function filenamesForPmtilesPocRegion() {
  return { z13: PMTILES_FILENAME };
}
/** Mapbox source id for the PMTiles archive, and the single source-layer tippecanoe writes (`-l default`). */
export const PMTILES_SOURCE_ID = 'pmtiles-source';
export const PMTILES_SOURCE_LAYER = 'default';

/** Per-compare-kind vector source id (all stay loaded; toggles only flip layer visibility). */
export function pmtilesSourceIdForKind(kind) {
  return `${PMTILES_SOURCE_ID}--${kind}`;
}

/** Layer id suffix for a compare kind, e.g. `--pmtiles--z13`. */
export function pmtilesLayerSuffixForKind(kind) {
  return `--pmtiles--${kind}`;
}

/*
 * Debug & local development
 */

/**
 * Bicing (Barcelona) live availability (GBFS) on Estações — Preview / non-prod only by default.
 * Override with REACT_APP_ENABLE_BICING_LIVE=true|false.
 */
export const ENABLE_BICING_LIVE =
  process.env.REACT_APP_ENABLE_BICING_LIVE === 'true'
    ? true
    : process.env.REACT_APP_ENABLE_BICING_LIVE === 'false'
      ? false
      : !IS_PROD;

/**
 * When true and not in production: the About modal auto-opens once on each full page load,
 * ignoring per-city welcome storage (useful to QA the modal in dev/staging).
 * When false: auto-open uses per-city persistence (once per city per browser).
 */
export const ABOUT_MODAL_ALWAYS_AUTO_OPEN_IN_NON_PROD = false;

/**
 * City switcher: persist km totals in localStorage and reload them on startup.
 * True only on production so dev / preview always hit Firestore after a full refresh (in-memory cache still applies for the current tab).
 */
export const ENABLE_CITY_SWITCHER_STATS_CACHE = IS_PROD;

/**
 * OSM comparativo: persist per-city lengths in localStorage for a week.
 * Off outside production so localhost and preview always refetch.
 */
export const ENABLE_OSM_RANKING_LENGTHS_CACHE = IS_PROD;

export const DEFAULT_SIDEBAR_OPEN = false;
export const SAVE_TO_FIREBASE = true;
export const DISABLE_DATA_HEALTY_TEST = false;
export const THRESHOLD_NEW_VS_OLD_DATA_TOLERANCE = 0.1;
export const DISABLE_LOCAL_STORAGE = true;
const URL_PARAMS = new URLSearchParams(window.location.search);
export const FORCE_RECALCULATE_LENGTHS_ALWAYS = URL_PARAMS.get('debug') === 'true';

export const USE_PMTILES_SOURCE = true;

/**
 * The map renders from PMTiles only, so a layer toggle is only useful if the archive
 * actually contains that layer. generate-pmtiles.js stamps the included layer names
 * into the archive metadata (`description` -> `{ ciclomapa: { layers: [...] } }`) and
 * App reads it at startup. Archives built before that stamp existed have no list, so
 * we fall back to assuming these were left out (that's what every build did back then).
 */
export const PMTILES_FALLBACK_MISSING_LAYER_NAMES = new Set([
  'Baixa velocidade',
  'Trilha',
  'Proibido',
]);

/** Legend / layers panel grouping for the non-cycleway street layers. */
export const OUTRAS_VIAS_LAYER_NAMES = new Set(['Baixa velocidade', 'Trilha', 'Proibido']);

export const BROUTER_BASE_URL =
  process.env.REACT_APP_BROUTER_BASE_URL || 'https://brouter.ciclomapa.app';
/** Drop a BRouter alt if this fraction of its ~100m cells already sits on a kept route. 1 = keep all. */
export const BROUTER_ALT_MAX_SHARE_DEFAULT = 0.65;

/*
 * Mapbox
 */

export const MAPBOX_ACCESS_TOKEN = process.env.REACT_APP_MAPBOX_ACCESS_TOKEN;

export const GOOGLE_PLACES_API_KEY = process.env.REACT_APP_GOOGLE_PLACES_API_KEY;

export const MAP_STYLES = {
  DARK: 'mapbox://styles/cmdalbem/ckgpww8gi2nk619kkl0zrlodm',
  LIGHT: 'mapbox://styles/cmdalbem/cjxseldep7c0a1doc7ezn6aeb',
  // LIGHT: 'mapbox://styles/cmdalbem/cmf6j71jk00cv01sjezoh6fky'
};
