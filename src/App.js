import React, { Component } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import debounce from 'lodash.debounce';

import { appNotification } from './antdNotification';
import AntdAppShell from './components/AntdAppShell.jsx';
import PwaUpdateBanner from './PwaUpdateBanner.jsx';

import { MdRemove as IconRemove, MdAdd as IconAdd } from 'react-icons/md';

import Analytics from './Analytics.js';
import OSMController from './OSMController.js';
import AppLayout from './AppLayout.js';
import Storage from './Storage.js';
import AirtableDatabase from './AirtableDatabase.js';
import { downloadObjectAsJson } from './utils/utils.js';
import { updateDocumentMeta } from './utils/documentMeta.js';
import { getSystemThemePreference } from './utils/themeUtils';
import { computeTypologies, cleanUpOSMTags, calculateLayersLengths } from './utils/geojsonUtils.js';
import {
  DEFAULT_LAYERS_VERSION,
  mapperLayerNeedsCityGeoJson,
  resolveLayersVersion,
} from './config/layersCatalog.js';
import { hallGroupIsAvailable, isHallMapperGroup } from './config/hallOverlays.js';
import { DEFAULT_PARALLEL_DEDUPE_ENGINE } from './utils/parallelDedupeEngines/engineTypes.js';
import {
  getCanonicalCitySlug,
  getPredefinedCitySlugDefinition,
  getPredefinedCityStaticLocation,
} from './config/citySlugCatalog.js';
import {
  CITY_PICKER_QUERY_PARAM,
  isPrivacyPolicyLocation,
  PRIVACY_POLICY_PATH,
  searchWithCityPicker,
} from './config/routes.js';
import { flyMapToCityFocus } from './Map.js';
import { flyMapTo, flyMapToCinematic } from './features/map/mapCamera.js';
import { isAreaBrowsePlaceResult } from './GooglePlacesGeocoder.js';
import { DirectionsProvider } from './contexts/DirectionsContext';
import {
  DEFAULT_LAT,
  DEFAULT_LNG,
  DEFAULT_ZOOM,
  OSM_DATA_MAX_AGE_DAYS,
  CLASSIFICATION_RULES_VERSION,
  SAVE_TO_FIREBASE,
  DISABLE_DATA_HEALTY_TEST,
  IS_PROD,
  ABOUT_MODAL_ALWAYS_AUTO_OPEN_IN_NON_PROD,
  THRESHOLD_NEW_VS_OLD_DATA_TOLERANCE,
  IS_MOBILE,
  PMTILES_FALLBACK_MISSING_LAYER_NAMES,
  PMTILES_FILENAME,
  USE_PMTILES_SOURCE,
  FORCE_RECALCULATE_LENGTHS_ALWAYS,
  MAP_STYLES,
  MAPBOX_ACCESS_TOKEN,
  DEFAULT_LENGTH_CALCULATE_STRATEGIES,
  DEFAULT_SIDEBAR_OPEN,
  ENABLE_SATELLITE_TOGGLE,
  ENABLE_BOUNDARY_LAYER,
  MAX_RECENT_CITIES,
  AREA_ID_OVERRIDES,
} from './config/constants.js';
import {
  maybeAutoOpenWelcomeAboutModal,
  scheduleAfterFirstPaint,
  shouldAutoOpenWelcomeAboutModal,
  shouldDeferMapBootUntilAfterPaint,
} from './AboutModal.js';
import { readFavorites, toggleFavorite } from './favoritesStore';
import { guessPlaceFromViewport, reverseGeocodePlace } from './features/map/mapboxGeocoding.js';
import userLocationCache from './features/geolocation/userLocationCache.js';
import { API_TYPES, trackCall } from './dev/apiTracker.js';
import { startDataLoad, finishDataLoad } from './dev/dataLoadTracker.js';

// v5+ no longer ships global type scale in the old Less bundle; this restores baseline
// margins for raw h1–p etc. (and complements Tailwind preflight). See antd/dist/reset.css.
import 'antd/dist/reset.css';
import './styles/theme-tailwind-overrides.css';
import './styles/App.less';

const RECENT_CITIES_STORAGE_KEY = 'ciclomapa_recent_cities_v1';
// Below this, "cidade segue o mapa" stays quiet: the viewport is too wide for
// a useful city guess (globe / state scale).
const MIN_FOLLOW_VIEWPORT_ZOOM = 10;
// URL `lat`/`lng` farther than this from the slug city's catalog center is treated
// as leftover from a previous city (picker switched the slug but not the camera).
const CITY_SLUG_VIEWPORT_MAX_KM = 80;

function approxDistanceKm(lat1, lng1, lat2, lng2) {
  const midLatRad = ((lat1 + lat2) / 2) * (Math.PI / 180);
  const dLat = lat1 - lat2;
  const dLng = (lng1 - lng2) * Math.cos(midLatRad);
  return Math.hypot(dLat, dLng) * 111.32;
}

/** Comparison dialogs that can be opened from the URL (`?comparativo=`). */
const RANKING_URL_KEYS = ['pnb', 'prefeitura', 'osm'];

export class App extends Component {
  geoJson;
  _storage = null;
  osmController = OSMController;
  currentOSMRequest = null;
  // Tracks which area's GeoJSON is currently loaded/in-flight, so ensureCityDataLoaded()
  // can avoid redundant Firestore/Overpass hits when data is deferred (see updateData()).
  _geoJsonLoadedArea = null;
  _geoJsonLoadingArea = null;
  // Areas we already re-fetched from OSM once this session because the cached GeoJSON
  // had no usable city outline (see updateData()).
  _boundaryRefetchAttemptedAreas = new Set();
  // Layer names present in the PMTiles archive (null until metadata is read).
  pmtilesAvailableLayerNames = null;
  deferredCityFocus = null;
  // Fly-to target from the `?flyto=lat,lng[,zoom]` URL param; consumed when the map mounts.
  pendingFlyToTarget = null;
  lastResolvedCitySlug = null;
  lastNotifiedCitySlugError = null;
  lastSelectedParallelDedupeEngine = null;
  initialBareRootEntry = false;
  _welcomeMapBootScheduled = false;
  _unmounted = false;
  /** Mobile directions panel open state (kept off React state to avoid App-wide re-renders). */
  _isDirectionsPanelOpen = false;
  // Monotonic id so a slow viewport reverse-geocode can't act on a stale panel state.
  _viewportAreaSyncId = 0;
  // Set by setArea({ source }), consumed once by the switch_city analytics event.
  _pendingAreaChangeSource = null;

  getStorage() {
    if (!this._storage) {
      this._storage = new Storage();
    }
    return this._storage;
  }

  constructor(props) {
    super(props);
    this.updateData = this.updateData.bind(this);
    this.ensureCityDataLoaded = this.ensureCityDataLoaded.bind(this);
    this.onMapStyleChange = this.onMapStyleChange.bind(this);
    this.onMapShowSatelliteChanged = this.onMapShowSatelliteChanged.bind(this);
    this.onMapMoved = this.onMapMoved.bind(this);
    this.onMapPositionChange = this.onMapPositionChange.bind(this);
    this.needsCityGeoJsonContext = this.needsCityGeoJsonContext.bind(this);
    this.shouldShowCityBoundary = this.shouldShowCityBoundary.bind(this);
    this.getMapViewport = this.getMapViewport.bind(this);
    this.onLayersChange = this.onLayersChange.bind(this);
    this.onLayersVersionChange = this.onLayersVersionChange.bind(this);
    this.downloadData = this.downloadData.bind(this);
    this.forceUpdate = this.forceUpdate.bind(this);
    this.cancelDataLoad = this.cancelDataLoad.bind(this);
    this.toggleSidebar = this.toggleSidebar.bind(this);
    this.openAboutModal = this.openAboutModal.bind(this);
    this.closeAboutModal = this.closeAboutModal.bind(this);
    this.openCityPicker = this.openCityPicker.bind(this);
    this.openLayersLegendModal = this.openLayersLegendModal.bind(this);
    this.closeLayersLegendModal = this.closeLayersLegendModal.bind(this);
    this.openPrivacyPolicyModal = this.openPrivacyPolicyModal.bind(this);
    this.closePrivacyPolicyModal = this.closePrivacyPolicyModal.bind(this);
    this.syncPrivacyPolicyFromRoute = this.syncPrivacyPolicyFromRoute.bind(this);
    this.onChangeStrategy = this.onChangeStrategy.bind(this);
    this.onChangeParallelDedupeEngine = this.onChangeParallelDedupeEngine.bind(this);
    this.togglePreviousParallelDedupeEngine = this.togglePreviousParallelDedupeEngine.bind(this);
    this.onGlobalKeyDown = this.onGlobalKeyDown.bind(this);
    this.setMapRef = this.setMapRef.bind(this);
    this.setMapComponentRef = this.setMapComponentRef.bind(this);
    this.triggerGeolocate = this.triggerGeolocate.bind(this);
    this.toggleTheme = this.toggleTheme.bind(this);
    this.toggleMapperMode = this.toggleMapperMode.bind(this);
    this.forceMapReinitialization = this.forceMapReinitialization.bind(this);
    this.setDirectionsPanelRef = this.setDirectionsPanelRef.bind(this);
    this.onDirectionsPanelToggle = this.onDirectionsPanelToggle.bind(this);
    this.toggleDirectionsPanel = this.toggleDirectionsPanel.bind(this);
    this.setArea = this.setArea.bind(this);
    this.setFollowViewportCity = this.setFollowViewportCity.bind(this);
    this.maybeFollowViewportCity = this.maybeFollowViewportCity.bind(this);
    this.debouncedUpdateURL = debounce(this.updateURL, 300);
    this.debouncedFollowViewportCity = debounce(this.maybeFollowViewportCity, 800);

    // If user lands on "/" with no URL params and no city slug in route,
    // we treat this as the generic entrypoint and keep the URL clean.
    // (We still allow area to be inferred from the map center, but we won't
    // auto-append the city slug since that would flip the About modal to city mode.)
    const initialPath = typeof window !== 'undefined' ? window.location.pathname : '';
    const initialSearch = typeof window !== 'undefined' ? window.location.search : '';
    const initialCitySlug = props?.router?.params?.city;
    const initialHasCitySlug = Boolean(initialCitySlug && initialCitySlug !== 'routes');
    this.initialBareRootEntry =
      (initialPath === '/' || initialPath === '') &&
      (!initialSearch || initialSearch === '') &&
      !initialHasCitySlug;

    this.state = this.buildInitialState();
  }

  isTypingInFormField(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    return Boolean(target.isContentEditable);
  }

  togglePreviousParallelDedupeEngine() {
    const current = this.state.parallelDedupeEngine;
    const previous = this.lastSelectedParallelDedupeEngine || DEFAULT_PARALLEL_DEDUPE_ENGINE;

    // Swap: after toggling, "previous" becomes whatever we were on.
    this.lastSelectedParallelDedupeEngine = current;
    this.setState({ parallelDedupeEngine: previous });
  }

  onGlobalKeyDown(e) {
    // Shortcut: press "m" to toggle current engine <-> previously selected engine.
    if (!e) return;
    if (this.isTypingInFormField(e.target)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (!this.state.debugMode && !this.state.mapperMode) return;

    const key = String(e.key || '').toLowerCase();
    if (key !== 'm') return;

    // Avoid repeat firing when user holds the key.
    if (e.repeat) return;

    e.preventDefault();
    this.togglePreviousParallelDedupeEngine();
  }

  buildInitialState() {
    const urlParams = this.getParamsFromURL();
    const prev = urlParams.embed ? {} : this.getStateFromLocalStorage();
    console.log('Previous saved state:', prev);

    const citySlug = this.getCitySlugFromRoute();
    const hasUrlViewport = this.hasExplicitViewportInURL();
    const hasExplicitLatLng = hasUrlViewport && this.urlViewportFitsRouteCity();
    const shouldStartFromGlobeView = Boolean(citySlug) && !hasUrlViewport;

    // Derive the initial area from the URL slug (for catalog cities) so that a page
    // load/refresh always reflects the slug rather than potentially stale localStorage.
    // For unknown cities, componentDidMount will resolve via Nominatim.
    let initialArea = prev.area || '';
    let slugStatic = null;
    if (citySlug) {
      const normalizedSlug = decodeURIComponent(citySlug).trim().toLowerCase();
      const canonicalSlug = getCanonicalCitySlug(normalizedSlug) || normalizedSlug;
      slugStatic = getPredefinedCityStaticLocation(canonicalSlug);
      if (slugStatic?.areaLabel) {
        initialArea = slugStatic.areaLabel;
      }
    }

    const urlFlagEnabled = (raw) =>
      Boolean(raw) && String(raw).toLowerCase() !== 'false' && String(raw) !== '0';

    // On mobile, always use system theme preference since toggle isn't available
    // On desktop, use saved preference if available, otherwise fallback to system theme preference
    // ?dark=true in the URL always takes precedence over everything else
    const isDarkMode = urlFlagEnabled(urlParams.dark)
      ? true
      : IS_MOBILE
        ? getSystemThemePreference()
        : prev.isDarkMode !== undefined
          ? prev.isDarkMode
          : getSystemThemePreference();
    console.log(
      'Theme preference:',
      isDarkMode ? 'dark' : 'light',
      IS_MOBILE
        ? '(mobile - system preference)'
        : prev.isDarkMode !== undefined
          ? '(saved preference)'
          : '(system preference)'
    );

    // Parse route data from URL
    let fromPoint = null;
    let toPoint = null;

    if (urlParams.from) {
      const [lng, lat] = urlParams.from.split(',').map(Number);
      if (!isNaN(lng) && !isNaN(lat)) {
        fromPoint = {
          result: {
            center: [lng, lat],
            place_name: 'Origem carregada da URL',
          },
        };
      }
    }

    if (urlParams.to) {
      const [lng, lat] = urlParams.to.split(',').map(Number);
      if (!isNaN(lng) && !isNaN(lat)) {
        toPoint = {
          result: {
            center: [lng, lat],
            place_name: 'Destino carregado da URL',
          },
        };
      }
    }

    // `flyto=lat,lng[,zoom]` triggers a Mapbox flyTo animation from the initial
    // viewport to this target as soon as the map is ready. The optional third
    // value animates zoom too (if omitted, current zoom is preserved).
    // Internally we convert to Mapbox's `[lng, lat]` center order.
    if (urlParams.flyto) {
      const [lat, lng, zoom] = urlParams.flyto.split(',').map(Number);
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        this.pendingFlyToTarget = {
          center: [lng, lat],
          zoom: Number.isFinite(zoom) ? zoom : null,
        };
      }
    }

    const embedMode = urlFlagEnabled(urlParams.embed);

    // Avoid first-paint flicker: decide welcome modal state before initial render.
    const shouldAutoOpenWelcomeModal = shouldAutoOpenWelcomeAboutModal({
      fromMount: true,
      embedMode,
    });
    const deferMapBootForWelcome = shouldDeferMapBootUntilAfterPaint({
      fromMount: true,
      embedMode,
    });

    const isPrivacyPolicyRoute =
      typeof window !== 'undefined' && isPrivacyPolicyLocation(window.location.pathname);

    const isDebugMode = urlParams.debug || false;
    const mapperMode = Boolean(prev.mapperMode) && !embedMode;
    const layersVersion = resolveLayersVersion(urlParams.layers || prev.layersVersion);
    const isSidebarOpen = urlParams.metricas
      ? urlParams.metricas === 'aberto'
      : prev.isSidebarOpen !== undefined
        ? prev.isSidebarOpen
        : DEFAULT_SIDEBAR_OPEN;

    return {
      area: initialArea,
      showSatellite: ENABLE_SATELLITE_TOGGLE
        ? prev.showSatellite !== undefined
          ? prev.showSatellite
          : false
        : false,
      zoom: shouldStartFromGlobeView
        ? 1.8
        : hasExplicitLatLng && Number.isFinite(parseFloat(urlParams.z))
          ? parseFloat(urlParams.z)
          : prev.zoom || DEFAULT_ZOOM,
      lat: shouldStartFromGlobeView
        ? 0
        : hasExplicitLatLng && Number.isFinite(parseFloat(urlParams.lat))
          ? parseFloat(urlParams.lat)
          : slugStatic?.lat || prev.lat || DEFAULT_LAT,
      lng: shouldStartFromGlobeView
        ? 0
        : hasExplicitLatLng && Number.isFinite(parseFloat(urlParams.lng))
          ? parseFloat(urlParams.lng)
          : slugStatic?.lng || prev.lng || DEFAULT_LNG,
      geoJson: null,
      debugMode: isDebugMode,
      mapperMode,
      loading: false,
      mapStyle: isDarkMode ? MAP_STYLES.DARK : MAP_STYLES.LIGHT,
      layers: this.initLayers(
        prev.layersStates,
        isDarkMode,
        isDebugMode,
        layersVersion,
        mapperMode,
        isSidebarOpen,
        initialArea
      ),
      layersVersion,
      lengths: {},
      isTrackingUserLocation: IS_MOBILE && prev.isTrackingUserLocation === true ? true : false,
      embedMode,
      isSidebarOpen,
      rankingKey: RANKING_URL_KEYS.includes(urlParams.comparativo) ? urlParams.comparativo : null,
      hideUI: shouldAutoOpenWelcomeModal || isPrivacyPolicyRoute,
      hideUIFromUrl: urlFlagEnabled(urlParams.hideui),
      aboutModal: shouldAutoOpenWelcomeModal && !isPrivacyPolicyRoute,
      privacyPolicyModal: isPrivacyPolicyRoute,
      mapBootReady: !deferMapBootForWelcome,
      cleanMode: urlFlagEnabled(urlParams.clean),
      darkModeFromUrl: urlFlagEnabled(urlParams.dark),
      layersLegendModal: false,
      layersLegendScrollToSection: null,
      lengthCalculationStrategy: DEFAULT_LENGTH_CALCULATE_STRATEGIES,
      parallelDedupeEngine: DEFAULT_PARALLEL_DEDUPE_ENGINE,
      followViewportCity: Boolean(prev.followViewportCity) && !embedMode,
      map: null,
      isDarkMode: isDarkMode,
      mapKey: 0,
      fromPoint: fromPoint,
      toPoint: toPoint,
      airtableMetadataRecords: null,
      airtableCityFields: null,
      globalSearchPin: null,
      favorites: readFavorites(),
    };
  }

  handleFavoritesChanged = (favorites) => {
    this.setState({ favorites });
  };

  loadAirtableMetadata = async () => {
    try {
      const db = new AirtableDatabase();
      const records = await db.getMetadata();
      const list = Array.isArray(records) ? records : [];
      this.setState({ airtableMetadataRecords: list }, () => this.syncAirtableCityFields());
    } catch (e) {
      console.warn('Failed to load Airtable city metadata', e);
      this.setState({ airtableMetadataRecords: [] }, () => this.syncAirtableCityFields());
    }
  };

  syncAirtableCityFields = () => {
    const { airtableMetadataRecords, area } = this.state;
    if (!Array.isArray(airtableMetadataRecords)) return;
    const db = new AirtableDatabase();
    const fields = db.matchCityMetadataFields(airtableMetadataRecords, area);
    this.setState({ airtableCityFields: fields });
  };

  onChangeStrategy(strategy) {
    this.setState({ lengthCalculationStrategy: strategy });
  }

  onChangeParallelDedupeEngine(engineId) {
    const current = this.state.parallelDedupeEngine;
    if (engineId !== current) {
      this.lastSelectedParallelDedupeEngine = current;
    }
    this.setState({ parallelDedupeEngine: engineId });
  }

  toggleTheme(newIsDark) {
    const currentIsDark = this.state.isDarkMode;

    if (newIsDark !== undefined && newIsDark === currentIsDark) {
      return;
    }

    if (newIsDark === undefined) {
      newIsDark = !currentIsDark;
    }

    // Apply theme class to body
    document.body.className = newIsDark ? 'theme-dark' : 'theme-light';
    document.body.classList.toggle('mapper-mode', this.state.mapperMode);

    // // Update map style if default style is selected (not satellite)
    // if (!this.state.showSatellite) {
    //     const newMapStyle = newIsDark
    //         ? MAP_STYLES.DARK
    //         : MAP_STYLES.LIGHT;
    //     this.setState({ mapStyle: newMapStyle });
    // }

    this.setState(
      {
        layers: this.initLayers(
          this.state.layers,
          newIsDark,
          this.state.debugMode,
          this.state.layersVersion,
          this.state.mapperMode
        ),
        isDarkMode: newIsDark,
      },
      () => {
        // TEMP while we don't update everything dynamically
        // window.location.reload();
        this.forceMapReinitialization();
        // Save preference to localStorage
        this.saveStateToLocalStorage();
      }
    );
  }

  toggleSidebar(state) {
    this.setState(
      (prev) => ({
        isSidebarOpen: state,
        layers: this.withMapperGeoJsonAvailability(prev.layers, { isSidebarOpen: state }),
      }),
      () => {
        if (state) {
          this.syncAreaWithViewportThenLoadCityData();
        } else {
          this.debouncedFollowViewportCity?.cancel?.();
        }
        // Boundary visibility follows the same Analytics/Routing gate as GeoJSON loading.
        this.mapComponent?.initBoundaryLayer?.();
      }
    );
  }

  setFollowViewportCity(enabled) {
    const next = Boolean(enabled);
    this.setState({ followViewportCity: next }, () => {
      this.saveStateToLocalStorage();
      if (!next) {
        this._followViewportSyncId = (this._followViewportSyncId || 0) + 1;
        this.debouncedFollowViewportCity?.cancel?.();
        return;
      }
      if (!IS_MOBILE && this.state.isSidebarOpen && this.isViewportCityFollowActive()) {
        this.syncAreaWithViewportThenLoadCityData({ fromFollow: true });
      }
    });
  }

  setRankingKey(key) {
    this.setState({ rankingKey: key || null });
  }

  openAboutModal() {
    this.setState({ aboutModal: true, hideUI: true }, () => {
      this.ensureCityDataLoaded();
    });
  }

  closeAboutModal() {
    this.setState(
      {
        aboutModal: false,
        hideUI: false,
      },
      () => {
        this.mapComponent?.initBoundaryLayer?.();
      }
    );
  }

  openCityPicker() {
    this.setState({ aboutModal: false, hideUI: false });
    this.props.router.navigate({
      search: searchWithCityPicker(window.location.search, true),
    });
  }

  openLayersLegendModal(scrollToSection = null) {
    const sectionId =
      typeof scrollToSection === 'string' || typeof scrollToSection === 'number'
        ? scrollToSection
        : null;
    this.setState({
      layersLegendModal: true,
      layersLegendScrollToSection: sectionId,
    });
  }

  closeLayersLegendModal() {
    this.setState({
      layersLegendModal: false,
      layersLegendScrollToSection: null,
    });
  }

  openPrivacyPolicyModal() {
    const navigate = this.props.router?.navigate;
    if (typeof navigate === 'function') {
      navigate(PRIVACY_POLICY_PATH);
      return;
    }
    this.setState({ privacyPolicyModal: true, hideUI: true });
  }

  closePrivacyPolicyModal() {
    const navigate = this.props.router?.navigate;
    const onPrivacyRoute = isPrivacyPolicyLocation(this.props.location?.pathname);

    if (onPrivacyRoute && typeof navigate === 'function') {
      if (window.history.length > 1) {
        navigate(-1);
      } else {
        const citySlug = this.getCanonicalRouteCitySlug();
        navigate(citySlug ? `/${citySlug}` : '/');
      }
    }

    this.setState((prev) => ({
      privacyPolicyModal: false,
      hideUI: prev.aboutModal,
    }));
  }

  syncPrivacyPolicyFromRoute() {
    const onPrivacyRoute = isPrivacyPolicyLocation(this.props.location?.pathname);
    if (onPrivacyRoute === this.state.privacyPolicyModal) return;

    this.setState((prev) => ({
      privacyPolicyModal: onPrivacyRoute,
      hideUI: onPrivacyRoute || prev.aboutModal,
      aboutModal: onPrivacyRoute ? false : prev.aboutModal,
    }));

    if (onPrivacyRoute) {
      document.title = 'Aviso de Privacidade — CicloMapa';
    } else {
      updateDocumentMeta(this.state.area, this.getPreferredCanonicalSlugForMeta(this.state.area));
    }
  }

  toggleMapperMode() {
    if (this.state.embedMode) return;
    const next = !this.state.mapperMode;
    const viewport = this.getCurrentViewport();
    document.body.classList.toggle('mapper-mode', next);
    this.setState(
      {
        mapperMode: next,
        lat: viewport.lat,
        lng: viewport.lng,
        zoom: viewport.zoom,
        layers: this.initLayers(
          this.state.layers,
          this.state.isDarkMode,
          this.state.debugMode,
          this.state.layersVersion,
          next
        ),
        mapKey: this.state.mapKey + 1,
      },
      () => {
        this.saveStateToLocalStorage();
        if (!next) {
          this.debouncedFollowViewportCity?.cancel?.();
          return;
        }
        // City file already in memory (cached lengths, no refetch). Stamp the
        // pair tags anyway, including the ones the new rule dropped.
        if (this._geoJsonLoadedArea === this.state.area && this.state.geoJson?.features?.length) {
          this.restampMapperPairs();
        } else if (this.shouldLoadCityGeoJson()) {
          this.ensureCityDataLoaded();
        }
        if (!IS_MOBILE && !this.state.isSidebarOpen) {
          this.toggleSidebar(true);
        }
      }
    );
  }

  mapperGeoJsonLayersAreLive(overrides = {}) {
    const isSidebarOpen =
      overrides.isSidebarOpen ?? this.state?.isSidebarOpen ?? DEFAULT_SIDEBAR_OPEN;
    // Pairing tags are stamped in calculateLayersLengths, which only runs on
    // desktop once city GeoJSON is in play (Analytics sidebar).
    return !IS_MOBILE && Boolean(isSidebarOpen);
  }

  withMapperGeoJsonAvailability(layers, overrides) {
    const live = this.mapperGeoJsonLayersAreLive(overrides);
    let changed = false;
    const next = layers.map((l) => {
      if (!mapperLayerNeedsCityGeoJson(l)) return l;
      if (l.isAvailable === live) return l;
      changed = true;
      return { ...l, isAvailable: live };
    });
    return changed ? next : layers;
  }

  initLayers(prevLayersStates, isDarkMode, isDebugMode, layersVersion, mapperMode, isSidebarOpen) {
    const layers = OSMController.getLayers(
      isDarkMode,
      isDebugMode,
      layersVersion ?? this.state?.layersVersion,
      mapperMode ?? this.state?.mapperMode
    );

    let savedActive = prevLayersStates;
    if (Array.isArray(prevLayersStates)) {
      savedActive = {};
      prevLayersStates.forEach((l) => {
        if (l?.id != null) savedActive[l.id] = l.isActive;
      });
    }

    if (savedActive && Object.keys(savedActive).length > 0) {
      layers.forEach((l) => {
        if (savedActive[l.id] === undefined) return;
        l.isActive = savedActive[l.id];
      });
    }

    // Layers missing from the tiles can't render anywhere: hide their toggle and keep
    // them off even if an old localStorage state had them on. Until the archive
    // metadata has been read we go with the fallback list.
    const pairingLive = this.mapperGeoJsonLayersAreLive({ isSidebarOpen });
    const availableNames = this.pmtilesAvailableLayerNames;
    layers.forEach((l) => {
      if (l.onlyDebug) {
        l.isAvailable = mapperLayerNeedsCityGeoJson(l) ? pairingLive : true;
        return;
      }
      if (!l.filters) return; // e.g. comments: not sourced from the tiles at all
      l.isAvailable = availableNames
        ? availableNames.has(l.name)
        : !PMTILES_FALLBACK_MISSING_LAYER_NAMES.has(l.name);
      if (!l.isAvailable) l.isActive = false;
    });

    return layers;
  }

  // generate-pmtiles.js writes `{ ciclomapa: { layers: [...] } }` into the archive's
  // metadata description. Reading it costs two small range requests (header + metadata).
  async loadPmtilesAvailableLayers() {
    const baseUrl = process.env.REACT_APP_PMTILES_URL;
    if (!USE_PMTILES_SOURCE || !baseUrl) return;

    try {
      const { PMTiles } = await import('pmtiles');
      const metadata = await new PMTiles(baseUrl + PMTILES_FILENAME).getMetadata();
      const names = JSON.parse(metadata.description).ciclomapa.layers;
      if (!Array.isArray(names)) throw new Error('no layer list');
      this.pmtilesAvailableLayerNames = new Set(names);
      console.debug('PMTiles layers:', names);
    } catch (e) {
      console.debug('PMTiles metadata has no CicloMapa layer list, using fallback.', e.message);
      return;
    }

    this.setState((prev) => ({
      layers: prev.layers.map((l) => {
        if (mapperLayerNeedsCityGeoJson(l)) {
          return { ...l, isAvailable: this.mapperGeoJsonLayersAreLive() };
        }
        if (l.onlyDebug) {
          return { ...l, isAvailable: true };
        }
        if (!l.filters) return l;
        const isAvailable = this.pmtilesAvailableLayerNames.has(l.name);
        return { ...l, isAvailable, isActive: isAvailable && l.isActive };
      }),
    }));
  }

  getStateFromLocalStorage() {
    const savedState = JSON.parse(window.localStorage.getItem('appstate'));
    console.debug('Retrived saved state from local storage:', savedState);
    return savedState || {};
  }

  saveStateToLocalStorage() {
    // requestAnimationFrame( () => {
    let layersStates = {};
    this.state.layers.forEach((l) => {
      layersStates[l.id] = l.isActive;
    });

    const viewport = this.getCurrentViewport();
    const state = {
      area: this.state.area,
      showSatellite: this.state.showSatellite,
      zoom: viewport.zoom,
      lng: viewport.lng,
      lat: viewport.lat,
      isSidebarOpen: this.state.isSidebarOpen,
      layersStates: layersStates,
      isDarkMode: this.state.isDarkMode,
      isTrackingUserLocation: this.state.isTrackingUserLocation,
      layersVersion: this.state.layersVersion,
      mapperMode: this.state.mapperMode,
      followViewportCity: this.state.followViewportCity,
    };

    let str = JSON.stringify(state);
    window.localStorage.setItem('appstate', str);
    // });
  }

  getParamsFromURL() {
    const possibleParams = [
      'z',
      'lat',
      'lng',
      'embed',
      'debug',
      'from',
      'to',
      'clean',
      'hideui',
      'metricas',
      'comparativo',
      'dark',
      'flyto',
      'layers',
    ];
    const urlParams = new URLSearchParams(this.props.location.search);
    let paramsObj = {};

    possibleParams.forEach((p) => {
      let value = urlParams.get(p);
      if (value) {
        paramsObj[p] = value;
      }
    });

    console.debug('url params obj:', paramsObj);

    return paramsObj;
  }

  hasExplicitViewportInURL() {
    const params = new URLSearchParams(this.props?.location?.search || window.location.search);
    return params.has('lat') || params.has('lng') || params.has('z');
  }

  urlViewportFitsRouteCity() {
    const params = new URLSearchParams(this.props?.location?.search || window.location.search);
    const lat = parseFloat(params.get('lat'));
    const lng = parseFloat(params.get('lng'));
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return true;
    const citySlug = this.getCitySlugFromRoute();
    if (!citySlug) return true;
    const canonicalSlug = getCanonicalCitySlug(citySlug) || citySlug;
    const staticLocation = getPredefinedCityStaticLocation(canonicalSlug);
    if (!staticLocation) return true;
    return (
      approxDistanceKm(lat, lng, staticLocation.lat, staticLocation.lng) <=
      CITY_SLUG_VIEWPORT_MAX_KM
    );
  }

  getCitySlugFromRoute() {
    const city = this.props?.router?.params?.city;
    if (!city || city === 'routes') {
      return null;
    }
    return city;
  }

  getNormalizedRouteCitySlug() {
    const citySlug = this.getCitySlugFromRoute();
    if (!citySlug) return null;
    return decodeURIComponent(citySlug).trim().toLowerCase();
  }

  getCanonicalRouteCitySlug() {
    const normalizedSlug = this.getNormalizedRouteCitySlug();
    if (!normalizedSlug) return null;
    const definition = getPredefinedCitySlugDefinition(normalizedSlug);
    if (!definition) return null;
    return getCanonicalCitySlug(normalizedSlug);
  }

  getCitySlugFromArea(area) {
    if (!area || typeof area !== 'string') return null;
    const primaryLabel = area.split(',')[0]?.trim();
    if (!primaryLabel) return null;
    const normalizedSlug = this.slugifyCityLabel(primaryLabel);
    if (!normalizedSlug) return null;

    const definition = getPredefinedCitySlugDefinition(normalizedSlug);
    if (!definition) return normalizedSlug;
    return definition.canonicalSlug || normalizedSlug;
  }

  // Canonical slug for `area` ONLY if it's in the pre-seeded catalog, else null. A null
  // here means "not pre-seeded", never "not a supported city" (see docs/cities.md).
  getCatalogCanonicalSlugFromArea(area) {
    if (!area || typeof area !== 'string') return null;
    const primaryLabel = area.split(',')[0]?.trim();
    if (!primaryLabel) return null;
    const normalizedSlug = this.slugifyCityLabel(primaryLabel);
    if (!normalizedSlug) return null;
    const definition = getPredefinedCitySlugDefinition(normalizedSlug);
    if (!definition) return null;
    return definition.canonicalSlug || normalizedSlug;
  }

  getPreferredCanonicalSlugForMeta(area) {
    return this.getCatalogCanonicalSlugFromArea(area) || this.getCanonicalRouteCitySlug();
  }

  /** Single document title for sr-only h1 (matches route, not only geocoder area). */
  getSrOnlyDocumentTitle() {
    const slug = this.getCanonicalRouteCitySlug();
    if (!slug) return 'CicloMapa';
    const loc = getPredefinedCityStaticLocation(slug);
    const primary = loc?.areaLabel?.split(',')[0]?.trim();
    return primary ? `${primary} — CicloMapa` : 'CicloMapa';
  }

  // Stable slug + label for catalog cities (storage keys, canonical URLs, display).
  // Returns null for every other city; callers must treat that as "use the area as-is".
  getCanonicalCityIdentity(area) {
    const canonicalSlug = this.getCatalogCanonicalSlugFromArea(area);
    if (!canonicalSlug) return null;

    const staticLocation = getPredefinedCityStaticLocation(canonicalSlug);
    const canonicalAreaLabel = staticLocation?.areaLabel || null;
    return { canonicalSlug, canonicalAreaLabel };
  }

  getStorageKeyForArea(area) {
    const identity = this.getCanonicalCityIdentity(area);
    // Prefer a stable “full name” key when we have it, so storage keys stay consistent
    // with the old format (city + region + country) while remaining locale-independent
    // within our app (it always comes from the catalog, not from geocoder language).
    if (identity?.canonicalAreaLabel) return identity.canonicalAreaLabel;
    if (identity?.canonicalSlug) return identity.canonicalSlug;

    // Fallback to the full `area` string.
    return area;
  }

  normalizeAreaLabelForDisplay(area) {
    if (!area || typeof area !== 'string') return area;
    const identity = this.getCanonicalCityIdentity(area);
    return identity?.canonicalAreaLabel || area;
  }

  slugifyCityLabel(label) {
    if (!label || typeof label !== 'string') return null;
    return label
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  normalizeCitySlugRouteIfNeeded() {
    const normalizedSlug = this.getNormalizedRouteCitySlug();
    if (!normalizedSlug) return false;

    const definition = getPredefinedCitySlugDefinition(normalizedSlug);
    const navigate = this.props.router?.navigate;
    if (!definition) return false;

    const canonicalSlug = getCanonicalCitySlug(normalizedSlug);
    if (canonicalSlug === normalizedSlug) return false;

    const isRoutesPath = /\/routes\/?$/.test(window.location.pathname);
    const canonicalPath = isRoutesPath ? `/${canonicalSlug}/routes` : `/${canonicalSlug}`;
    const newUrl = `${canonicalPath}${window.location.search || ''}`;

    if (typeof navigate === 'function') {
      navigate(newUrl, { replace: true });
    } else {
      window.history.replaceState(null, '', newUrl);
    }
    return true;
  }

  syncRouteSlugWithArea(area) {
    if (isPrivacyPolicyLocation(this.props.location?.pathname) || this.state.privacyPolicyModal) {
      return;
    }

    // Only suppress slug generation for bare-root visitors while the welcome modal is
    // still open. Adding a slug while the modal is showing would silently flip it to
    // "city mode". Once the user has dismissed the modal the URL should update freely.
    if (this.initialBareRootEntry && !this.getCanonicalRouteCitySlug() && this.state.aboutModal) {
      return;
    }

    const areaSlug = this.getCitySlugFromArea(area);
    if (!areaSlug) return;

    const routeSlug = this.getCanonicalRouteCitySlug();
    if (routeSlug === areaSlug) return;

    const hasRouteParams = this.state.fromPoint && this.state.toPoint;
    const nextPath = hasRouteParams ? `/${areaSlug}/routes` : `/${areaSlug}`;

    // A picker or URL switch must not freeze the previous city's camera into the new
    // slug. Viewport-driven switches already have the camera over the new city, so
    // those keep lat/lng and the slug change does not fly back to the city centre.
    const params = new URLSearchParams(window.location.search);
    params.delete(CITY_PICKER_QUERY_PARAM);
    const stampCurrentCamera = () => {
      const viewport = this.getCurrentViewport();
      if (Number.isFinite(viewport.lat) && Number.isFinite(viewport.lng)) {
        params.set('lat', viewport.lat.toFixed(7));
        params.set('lng', viewport.lng.toFixed(7));
        params.set('z', viewport.zoom.toFixed(2));
      }
    };
    if (this._pendingAreaChangeSource && this._pendingAreaChangeSource !== 'viewport') {
      params.delete('lat');
      params.delete('lng');
      params.delete('z');
    } else {
      stampCurrentCamera();
    }
    const nextUrl = `${nextPath}${params.toString() ? '?' + params.toString() : ''}`;

    const navigate = this.props.router?.navigate;
    if (typeof navigate === 'function') {
      // Use replace so that continuous map panning across city boundaries does not
      // flood the browser history stack with intermediate-city entries.
      navigate(nextUrl, { replace: true });
    } else {
      window.history.replaceState(null, '', nextUrl);
    }
  }

  recordRecentlyVisitedCity(area) {
    if (!area) return;
    try {
      const slug = this.getCatalogCanonicalSlugFromArea(area) || this.getCitySlugFromArea(area);
      if (!slug) return;

      const raw = window.localStorage.getItem(RECENT_CITIES_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(parsed) ? parsed : [];

      const next = [
        { slug, areaLabel: area, visitedAt: Date.now() },
        ...list.filter((item) => item && item.slug && item.slug !== slug),
      ].slice(0, MAX_RECENT_CITIES);

      window.localStorage.setItem(RECENT_CITIES_STORAGE_KEY, JSON.stringify(next));
    } catch (e) {
      // Non-critical UX: don't break city switching if storage isn't available.
      console.debug('[recent-cities] failed to record recently visited city:', e);
    }
  }

  resolveCitySlugToAreaAndViewport = async (citySlug) => {
    if (!citySlug) return;
    if (this.lastResolvedCitySlug === citySlug) return;

    this.lastResolvedCitySlug = citySlug;

    try {
      const normalizedSlug = decodeURIComponent(citySlug).trim().toLowerCase();
      const predefined = getPredefinedCitySlugDefinition(normalizedSlug);
      const staticLocation = getPredefinedCityStaticLocation(normalizedSlug);
      console.debug('[slug-resolution] start', {
        citySlug,
        normalizedSlug,
        hasPredefinedDefinition: Boolean(predefined),
        hasStaticLocation: Boolean(staticLocation),
      });

      if (staticLocation) {
        console.debug('[slug-resolution] using static location', {
          citySlug: normalizedSlug,
          areaLabel: staticLocation.areaLabel,
          lat: staticLocation.lat,
          lng: staticLocation.lng,
        });
        this.setState(
          (prevState) => ({
            area: this.normalizeAreaLabelForDisplay(staticLocation.areaLabel || prevState.area),
            lat: staticLocation.lat,
            lng: staticLocation.lng,
            zoom: DEFAULT_ZOOM,
          }),
          () => {
            this.lastNotifiedCitySlugError = null;
            this.deferOrApplyCityFocus({
              lat: staticLocation.lat,
              lng: staticLocation.lng,
              placeName: staticLocation.areaLabel,
            });
          }
        );
        return;
      }

      const query = predefined?.query || normalizedSlug.replace(/[-_]+/g, ' ').trim();
      const countrycodes = predefined?.countrycodes;
      console.debug('[slug-resolution] falling back to Nominatim', {
        citySlug: normalizedSlug,
        query,
        countrycodes,
      });
      const baseOptions = {
        limit: 5,
        addressdetails: 1,
        layer: 'address',
        acceptLanguage: 'pt-BR,pt,en',
        countrycodes,
      };
      const strictOptions = {
        ...baseOptions,
        featureType: 'city',
      };
      const compatibilityOptions = {
        ...baseOptions,
        featureType: 'settlement',
      };

      let data = await OSMController.searchNominatim(query, strictOptions);
      if (!Array.isArray(data) || data.length === 0) {
        data = await OSMController.searchNominatim(query, compatibilityOptions);
      }

      if (!Array.isArray(data) || data.length === 0) {
        console.error('City slug resolution failed: empty Nominatim response after retries', {
          citySlug,
          query,
          strictOptions,
          compatibilityOptions,
          predefinedSlug: predefined,
        });
        if (this.lastNotifiedCitySlugError !== citySlug) {
          this.lastNotifiedCitySlugError = citySlug;
          appNotification.error({
            title: 'Nao foi possivel localizar a cidade',
            description:
              'Nao encontramos a cidade informada na URL. Verifique o nome e tente novamente.',
            duration: 5,
          });
        }
        this.lastResolvedCitySlug = null;
        return;
      }

      const best = data[0];
      const lat = parseFloat(best.lat);
      const lng = parseFloat(best.lon);
      const area = OSMController.normalizeAreaNameFromNominatimResult(best);
      const resolvedLat = Number.isFinite(lat) ? lat : null;
      const resolvedLng = Number.isFinite(lng) ? lng : null;

      console.debug('[slug-resolution] Nominatim resolved', {
        citySlug: normalizedSlug,
        query,
        area,
        lat,
        lng,
      });

      this.setState(
        (prevState) => ({
          area: this.normalizeAreaLabelForDisplay(area || prevState.area),
          lat: resolvedLat !== null ? resolvedLat : prevState.lat,
          lng: resolvedLng !== null ? resolvedLng : prevState.lng,
          zoom: DEFAULT_ZOOM,
        }),
        () => {
          this.lastNotifiedCitySlugError = null;
          const fallbackViewport = this.getCurrentViewport();
          const latUse = resolvedLat !== null ? resolvedLat : fallbackViewport.lat;
          const lngUse = resolvedLng !== null ? resolvedLng : fallbackViewport.lng;
          this.deferOrApplyCityFocus({ lat: latUse, lng: lngUse, placeName: area });
        }
      );
    } catch (e) {
      console.error('City slug resolution error:', e);
      if (this.lastNotifiedCitySlugError !== citySlug) {
        this.lastNotifiedCitySlugError = citySlug;
        appNotification.error({
          title: 'Erro ao buscar a cidade',
          description:
            'Houve um problema ao consultar o servico de localizacao. Tente novamente em instantes.',
          duration: 5,
        });
      }
      this.lastResolvedCitySlug = null;
    }
  };

  // Slug / URL resolution can run before the map exists (state.map is set after Map mounts).
  // We stash one target and fly once applyDeferredCityFocus runs from componentDidUpdate.
  deferOrApplyCityFocus({ lat, lng, placeName }) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

    if (this.state.map) {
      try {
        flyMapToCityFocus(this.state.map, [lng, lat], placeName);
      } catch (e) {
        console.error('Failed to move map to city focus:', e);
      }
      this.deferredCityFocus = null;
      return;
    }

    this.deferredCityFocus = { lat, lng, placeName };
  }

  applyDeferredCityFocus() {
    if (!this.deferredCityFocus || !this.state.map) return;
    const { lat, lng, placeName } = this.deferredCityFocus;
    try {
      flyMapToCityFocus(this.state.map, [lng, lat], placeName);
    } catch (e) {
      console.error('Failed to apply deferred city focus:', e);
    }
    this.deferredCityFocus = null;
  }

  // Applies the `?flyto=lat,lng[,zoom]` URL param by animating the camera
  // from the current map center to the target with Mapbox's flyTo. We wait
  // for the map's first `load` event and then add a short pause so the user
  // perceives the origin before the camera starts moving.
  //
  // The URL param is intentionally NOT stripped, so refreshing the page
  // replays the animation. To keep the replay faithful, `updateURL` freezes
  // `lat`/`lng`/`z` writes while `flyto` is present (otherwise post-animation
  // map moves would overwrite the origin with the destination, leaving
  // nothing to fly from on the next load).
  applyPendingFlyTo() {
    if (!this.pendingFlyToTarget || !this.state.map) return;
    const map = this.state.map;
    const target = this.pendingFlyToTarget;
    this.pendingFlyToTarget = null;

    const doFly = () => {
      try {
        const flyOptions = {
          center: target.center,
          duration: 3000,
        };
        if (target.zoom !== null) {
          flyOptions.zoom = target.zoom;
        }
        flyMapToCinematic(map, flyOptions);
      } catch (e) {
        console.error('Failed to apply pending flyto:', e);
      }
    };

    const FLYTO_INITIAL_PAUSE_MS = 700;
    const scheduleFly = () => setTimeout(doFly, FLYTO_INITIAL_PAUSE_MS);

    if (map.loaded()) {
      scheduleFly();
    } else {
      map.once('load', scheduleFly);
    }
  }

  async reverseGeocodeURLPoints() {
    // Reverse geocode URL-loaded points to get proper place names
    if (
      this.state.fromPoint &&
      this.state.fromPoint.result.place_name === 'Origem carregada da URL'
    ) {
      try {
        trackCall({
          api: API_TYPES.MAPBOX_GEOCODING,
          details: `${this.state.fromPoint.result.center[1].toFixed(4)}, ${this.state.fromPoint.result.center[0].toFixed(4)}`,
        });
        const response = await fetch(
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${this.state.fromPoint.result.center[0]},${this.state.fromPoint.result.center[1]}.json?access_token=${MAPBOX_ACCESS_TOKEN}&language=pt-BR`
        );
        const data = await response.json();
        if (data.features && data.features.length > 0) {
          const placeName = data.features[0].place_name;
          this.setState({
            fromPoint: {
              ...this.state.fromPoint,
              result: {
                ...this.state.fromPoint.result,
                place_name: placeName,
              },
            },
          });
        }
      } catch (error) {
        console.error('Error reverse geocoding from point:', error);
      }
    }

    if (this.state.toPoint && this.state.toPoint.result.place_name === 'Destino carregado da URL') {
      try {
        trackCall({
          api: API_TYPES.MAPBOX_GEOCODING,
          details: `${this.state.toPoint.result.center[1].toFixed(4)}, ${this.state.toPoint.result.center[0].toFixed(4)}`,
        });
        const response = await fetch(
          `https://api.mapbox.com/geocoding/v5/mapbox.places/${this.state.toPoint.result.center[0]},${this.state.toPoint.result.center[1]}.json?access_token=${MAPBOX_ACCESS_TOKEN}&language=pt-BR`
        );
        const data = await response.json();
        if (data.features && data.features.length > 0) {
          const placeName = data.features[0].place_name;
          this.setState({
            toPoint: {
              ...this.state.toPoint,
              result: {
                ...this.state.toPoint.result,
                place_name: placeName,
              },
            },
          });
        }
      } catch (error) {
        console.error('Error reverse geocoding to point:', error);
      }
    }
  }

  updateURL() {
    const currentParams = new URLSearchParams(window.location.search);

    // While `flyto` is present, keep `lat`/`lng`/`z` frozen at the original
    // values so refreshing the page replays the animation from the same origin.
    // Map moves (including the flyTo itself and user pans/zooms afterwards)
    // won't be reflected in the URL until `flyto` is removed.
    const hasFlytoParam = currentParams.has('flyto');

    if (!hasFlytoParam) {
      const viewport = this.getCurrentViewport();
      currentParams.set('lat', viewport.lat.toFixed(7));
      currentParams.set('lng', viewport.lng.toFixed(7));
      currentParams.set('z', viewport.zoom.toFixed(2));
    }

    if (this.state.debugMode) {
      currentParams.set('debug', 'true');
    } else {
      currentParams.delete('debug');
    }

    if (this.state.embedMode) {
      currentParams.set('embed', 'true');
    } else {
      currentParams.delete('embed');
    }

    if (this.state.cleanMode) {
      currentParams.set('clean', 'true');
    } else {
      currentParams.delete('clean');
    }

    if (this.state.darkModeFromUrl) {
      currentParams.set('dark', 'true');
    } else {
      currentParams.delete('dark');
    }

    if (this.state.hideUIFromUrl) {
      currentParams.set('hideui', 'true');
    } else {
      currentParams.delete('hideui');
    }

    if (this.state.isSidebarOpen !== DEFAULT_SIDEBAR_OPEN) {
      currentParams.set('metricas', this.state.isSidebarOpen ? 'aberto' : 'fechado');
    } else {
      currentParams.delete('metricas');
    }

    if (this.state.rankingKey) {
      currentParams.set('comparativo', this.state.rankingKey);
    } else {
      currentParams.delete('comparativo');
    }

    if (this.state.layersVersion && this.state.layersVersion !== DEFAULT_LAYERS_VERSION) {
      currentParams.set('layers', this.state.layersVersion);
    } else {
      currentParams.delete('layers');
    }

    if (this.state.fromPoint && this.state.toPoint) {
      currentParams.set(
        'from',
        `${this.state.fromPoint.result.center[0]},${this.state.fromPoint.result.center[1]}`
      );
      currentParams.set(
        'to',
        `${this.state.toPoint.result.center[0]},${this.state.toPoint.result.center[1]}`
      );
    } else {
      currentParams.delete('from');
      currentParams.delete('to');
    }

    const newSearch = currentParams.toString();

    // Determine the base path - use /routes/ when there are route parameters, otherwise keep current path
    let basePath = window.location.pathname;
    const hasRouteParams = this.state.fromPoint && this.state.toPoint;

    if (hasRouteParams) {
      if (!basePath.endsWith('/routes/') && !basePath.endsWith('/routes')) {
        basePath = basePath.endsWith('/') ? `${basePath}routes/` : `${basePath}/routes/`;
      }
    } else {
      basePath = basePath.replace(/\/routes\/?$/, '') || '/';
    }

    const newUrl = `${basePath}${newSearch ? '?' + newSearch : ''}`;

    // Use browser history API directly for reliable URL updates
    window.history.replaceState(null, '', newUrl);
  }

  isDataFresh(lastUpdatedAt) {
    const now = new Date();
    const dataLastUpdate = new Date(lastUpdatedAt);
    const ageInDays = Math.round((now - dataLastUpdate) / (24 * 60 * 60 * 1000));
    const isFresh = ageInDays < OSM_DATA_MAX_AGE_DAYS;

    if (isFresh) {
      console.debug(`Database data is fresh (${ageInDays} days old).`);
    } else {
      console.debug(
        `Database data is stale (${ageInDays} days old), fetching fresh data from OSM...`
      );
    }

    return isFresh;
  }

  forceUpdate() {
    Analytics.event('force_update', {
      city_name: this.state.area,
    });
    this.updateData(true);
  }

  abortCurrentOSMRequest() {
    if (!this.currentOSMRequest) {
      return;
    }
    this.currentOSMRequest.abort();
    this.currentOSMRequest = null;
  }

  cancelDataLoad() {
    this.abortCurrentOSMRequest();
    this.setState({ loading: false });
    appNotification.destroy();
  }

  geoJsonDiff(oldData, newData) {
    console.debug('oldData', oldData);
    console.debug('newData', newData);

    if (!(oldData && oldData.features && newData && newData.features)) {
      return;
    }

    let a = new Set(oldData.features.map((i) => i.id));
    let b = new Set(newData.features.map((i) => i.id));

    // @todo compare full data, not only IDs
    // let a = new Set(oldData.features.map(i => JSON.stringify(i)));
    // let b = new Set(newData.features.map(i => JSON.stringify(i)));

    let a_minus_b = new Set([...a].filter((x) => !b.has(x)));
    let b_minus_a = new Set([...b].filter((x) => !a.has(x)));

    // a_minus_b = [...a_minus_b].map(i => JSON.parse(i));
    // b_minus_a = [...b_minus_a].map(i => JSON.parse(i));

    a_minus_b = [...a_minus_b];
    b_minus_a = [...b_minus_a];

    // console.debug('Removed:', a_minus_b);
    // console.debug('Added:', b_minus_a);

    appNotification.success({
      title: 'Dados atualizados com sucesso',
      description:
        a_minus_b.length === 0 && b_minus_a.length === 0 ? (
          <div>Não houve alterações no mapa cicloviários desde a última atualização.</div>
        ) : (
          <div>
            <div>
              <IconAdd className="inline" /> <b>{b_minus_a.length}</b> adicionados
            </div>
            <div>
              <IconRemove className="inline" /> <b>{a_minus_b.length}</b> removidos
            </div>
          </div>
        ),
    });
  }

  // Sometimes some Overpass servers return empty results instead of an error state
  isOSMDataHealthy(oldData, newData) {
    let isHealthy, before, after;

    if (DISABLE_DATA_HEALTY_TEST) {
      isHealthy = true;
    }

    if (!oldData || !oldData.features) {
      isHealthy = true;
    } else {
      before = oldData && oldData.features.length;
      after = newData && newData.features.length;

      console.debug('before', before);
      console.debug('after', after);
      console.debug('diff', after - before);

      isHealthy = !(after === 0 || after < before * THRESHOLD_NEW_VS_OLD_DATA_TOLERANCE);
    }

    Analytics.event('get_from_osm', {
      city_name: this.state.area,
      is_healthy: isHealthy,
      new_features: after - before,
    });

    return isHealthy;
  }

  getDataFromOSM(options = {}) {
    const { areaName = this.state.area, forceUpdate, backgroundUpdate, boundaryOnly } = options;

    // Cancel any existing OSM request. A boundary-only backfill must not abort
    // a full refresh the user already started (Atualizar / stale cache refetch).
    if (this.currentOSMRequest) {
      if (boundaryOnly && this._currentOSMRequestIsFull) {
        console.debug('Skipping boundary-only OSM request; a full refresh is already in flight');
        return Promise.resolve();
      }
      console.debug('Cancelling previous OSM request');
      // notification.warning({
      //     message: 'OSM Request Cancelled',
      //     description: 'Previous OSM request was cancelled to start a new one.',
      //     duration: 2
      // });
      this.abortCurrentOSMRequest();
    }

    if (!boundaryOnly) {
      this.setState({ loading: true });
    }

    // const parts = areaName.split(',');
    // const city = parts[0];

    // notification.info({
    //     message: 'OSM Request Started',
    //     description: `Starting OSM data request for ${city}`,
    //     duration: 2
    // });

    // notification.info({
    //     message: `Carregando mapa cicloviário de ${city}`,
    //     description: 'Baixando dados atualizados do OpenStreetMap. Dependendo do tamanho da cidade, isso pode levar alguns segundos ou até mais de um minuto.',
    //     duration: 0
    // });

    const osmLoadToken = startDataLoad(
      'geojson-osm',
      boundaryOnly ? 'GeoJSON (Overpass boundary)' : 'GeoJSON (Overpass)',
      {
        area: areaName,
        backgroundUpdate: !!backgroundUpdate,
        boundaryOnly: !!boundaryOnly,
      }
    );

    const request = OSMController.getData({ area: areaName, boundaryOnly: !!boundaryOnly });
    this.currentOSMRequest = request;
    this._currentOSMRequestIsFull = !boundaryOnly;
    return request
      .then((newData) => {
        // User already switched city while this was in flight (we abort on city change,
        // but be defensive): don't let the old city's data land on the new one.
        if (areaName !== this.state.area) {
          console.debug(`Ignoring OSM result for ${areaName}, current area is ${this.state.area}`);
          if (this.currentOSMRequest === request) {
            this.currentOSMRequest = null;
          }
          finishDataLoad('geojson-osm', {
            token: osmLoadToken,
            status: 'aborted',
            meta: { area: areaName },
          });
          return;
        }

        if (boundaryOnly) {
          if (this.currentOSMRequest === request) {
            this.currentOSMRequest = null;
          }
          finishDataLoad('geojson-osm', {
            token: osmLoadToken,
            meta: { area: areaName, features: newData?.geoJson?.features?.length ?? 0 },
          });
          const existing = this.state.geoJson;
          if (!existing?.features) {
            this.setState({ loading: false });
            return;
          }

          const incoming = newData.geoJson?.features || [];
          const boundaryFeatures = incoming.filter(
            (f) => f.properties?.boundary === 'administrative'
          );
          if (boundaryFeatures.length === 0) {
            this.setState({ loading: false });
            return;
          }
          const withoutOldBoundary = existing.features.filter(
            (f) => f.properties?.boundary !== 'administrative'
          );
          const merged = {
            ...existing,
            features: [...withoutOldBoundary, ...boundaryFeatures],
          };

          this.setState({ geoJson: merged, loading: false });

          if (SAVE_TO_FIREBASE) {
            const storageKey = this.getStorageKeyForArea(areaName);
            const storage = this.getStorage();
            const loadedAt = this.state.dataUpdatedAt;
            // `merged` carries the roads we loaded earlier. If another client wrote the city
            // while this request was in flight, saving now would overwrite its newer roads.
            // If we can't read the stored timestamp, skip the write too.
            storage
              .getStoredUpdatedAt(storageKey)
              .then((storedAt) => {
                if (storedAt && loadedAt && storedAt.getTime() !== loadedAt.getTime()) {
                  console.debug('Skipping boundary save: stored roads changed since load');
                  return;
                }
                return storage.save(
                  areaName,
                  merged,
                  {},
                  {
                    storageKey,
                    updatedAt: loadedAt,
                    queryAreaId: AREA_ID_OVERRIDES[areaName],
                  }
                );
              })
              .catch((e) => {
                console.debug('Could not persist city boundary:', e);
              });
          }
          return;
        }

        // All Overpass mirrors failed or came back empty. OSMController resolves
        // `{ geoJson: null }` instead of rejecting (avoids Sentry noise), so this
        // is the actual load-failed path for the spinner / debug overlay.
        if (!newData?.geoJson) {
          throw new Error(`Overpass returned no data for "${areaName}"`);
        }

        this.geoJsonDiff(this.state.geoJson, newData.geoJson);

        if (forceUpdate && !this.isOSMDataHealthy(this.state.geoJson, newData.geoJson)) {
          throw new Error('New data is not healthy.');
        } else {
          // Since this is a heavy operation we only do it when syncing with new OSM data
          const computedLengths = calculateLayersLengths(
            newData.geoJson,
            this.state.layers,
            this.state.lengthCalculationStrategy,
            false,
            this.state.parallelDedupeEngine
          );
          const dropRetainedLengths = this._invalidateLengthsOnSave === areaName;
          if (dropRetainedLengths) {
            this._invalidateLengthsOnSave = null;
          }
          let lengths =
            dropRetainedLengths || Object.keys(computedLengths).length > 0
              ? computedLengths
              : this.state.lengths || computedLengths;
          // Mobile skips way lengths, so count POIs for the open About modal.
          // The save below still uses the full result and does not overwrite stats.
          if (Object.keys(computedLengths).length === 0 && newData.geoJson?.features?.length) {
            const poiLengths = calculateLayersLengths(
              newData.geoJson,
              this.state.layers,
              this.state.lengthCalculationStrategy,
              true
            );
            if (Object.keys(poiLengths).length > 0) {
              lengths = { ...(lengths || {}), ...poiLengths };
            }
          }

          if (SAVE_TO_FIREBASE) {
            const storageKey = this.getStorageKeyForArea(areaName);
            this.getStorage()
              .save(areaName, newData.geoJson, computedLengths, {
                storageKey,
                queryAreaId: AREA_ID_OVERRIDES[areaName],
                invalidateLengths: dropRetainedLengths,
                classificationVersion: CLASSIFICATION_RULES_VERSION,
              })
              .then(() => {
                if (!IS_PROD) {
                  appNotification.success({
                    title: 'Banco de dados atualizado',
                    description:
                      'O banco do CicloMapa foi atualizado com a versão mais recente dos dados desta cidade.',
                  });
                }
              })
              .catch((e) => {
                console.error('Error saving lengths to database:', e);
                if (!IS_PROD) {
                  appNotification.error({
                    title: 'Erro ao atualizar banco de dados',
                    description:
                      'Por alguma razão não conseguimos atualizar o banco de dados com esta versão dos dados. Por favor tente novamente ou contate os desenvolvedores.',
                  });
                }
              });
          }

          this.setState({
            geoJson: newData.geoJson,
            dataUpdatedAt: new Date(),
            loading: false,
            lengths: lengths,
          });

          this._geoJsonLoadedArea = areaName;
          if (this._geoJsonLoadingArea === areaName) {
            this._geoJsonLoadingArea = null;
          }
          if (this.currentOSMRequest === request) {
            this.currentOSMRequest = null;
          }
          finishDataLoad('geojson-osm', {
            token: osmLoadToken,
            meta: { area: areaName, features: newData.geoJson?.features?.length ?? 0 },
          });

          appNotification.destroy();
        }
      })
      .catch((e) => {
        if (e.message !== 'Request aborted') {
          console.error(e);
        }

        if (this._geoJsonLoadingArea === areaName) {
          this._geoJsonLoadingArea = null;
        }

        // Only the request that is still current owns `loading` and the request ref.
        // If we were aborted (city switch, forced refresh, cancel) a newer load has
        // already taken over, or cancelDataLoad() reset things itself.
        const isCurrentRequest = this.currentOSMRequest === request;
        if (isCurrentRequest) {
          this.currentOSMRequest = null;
          if (areaName === this.state.area) {
            this.setState({ loading: false });
          }
        }

        if (e.message === 'Request aborted') {
          console.debug('OSM request was cancelled due to a new request');
          finishDataLoad('geojson-osm', {
            token: osmLoadToken,
            status: 'aborted',
            meta: { area: areaName },
          });
        } else {
          finishDataLoad('geojson-osm', {
            token: osmLoadToken,
            error: e,
            meta: { area: areaName },
          });
          appNotification.destroy();
          appNotification.error({
            title: 'Ops',
            description:
              'O OSM está mal humorado neste momento e não conseguimos acessar os dados. Tente novamente mais tarde.',
          });
        }
      });
  }

  updateData(forceUpdate) {
    if (!this.state.area) {
      this.setState({ loading: false });
      return;
    }

    if (forceUpdate) {
      this.getDataFromOSM({ forceUpdate: true });
      return;
    }

    // Try to retrieve this area's geojson data from the database. This can't be
    // aborted, so every completion below first checks the user hasn't moved to
    // another city in the meantime.
    const area = this.state.area;
    const storageKey = this.getStorageKeyForArea(area);
    const cacheLoadToken = startDataLoad('geojson-cache', 'GeoJSON (cache)', { area });
    this.setState({ loading: true });
    this.getStorage()
      .load(area, { storageKey })
      .then((data) => {
        if (area !== this.state.area) {
          console.debug(`Ignoring cached data for ${area}, current area is ${this.state.area}`);
          finishDataLoad('geojson-cache', {
            token: cacheLoadToken,
            status: 'aborted',
            meta: { area },
          });
          return;
        }

        if (!data) {
          console.debug(`Couldn't find previously saved data for area ${area}, hitting OSM...`);
          finishDataLoad('geojson-cache', {
            token: cacheLoadToken,
            status: 'empty',
            meta: { area, features: 0 },
          });
          this.setState({ geoJson: null, lengths: {} });
          this.getDataFromOSM({ areaName: area });
          return;
        }

        finishDataLoad('geojson-cache', {
          token: cacheLoadToken,
          meta: { area, features: data.geoJson?.features?.length ?? 0 },
        });

        // Re-fetch when stale. If the cache is fresh but missing the city outline
        // (or it still has a pile of inner admin polygons, like Brasília RAs),
        // only pull the area's own relation. Once per city per session.
        const isFresh = this.isDataFresh(data.updatedAt);
        const cityAdminLevels = new Set(['4', '6', '7', '8']);
        const cityBoundaryCount = (data.geoJson?.features || []).filter(
          (f) =>
            f.properties?.boundary === 'administrative' &&
            cityAdminLevels.has(String(f.properties?.admin_level || ''))
        ).length;
        const hasCityBoundary =
          !ENABLE_BOUNDARY_LAYER || (cityBoundaryCount >= 1 && cityBoundaryCount <= 2);
        const shouldRefetchForBoundary =
          !hasCityBoundary && !this._boundaryRefetchAttemptedAreas.has(area);
        const expectedQueryAreaId = AREA_ID_OVERRIDES[area];
        const queryAreaMismatch =
          expectedQueryAreaId != null && data.queryAreaId !== expectedQueryAreaId;
        const needsFullRefetch = !isFresh || queryAreaMismatch;
        const needsBoundaryBackfill = isFresh && !queryAreaMismatch && shouldRefetchForBoundary;

        // Saved features keep the `type` they got under older rules. Clear it so the
        // calculation below classifies them again.
        const savedLengths =
          data.lengths && typeof data.lengths === 'object' ? { ...data.lengths } : null;
        const classificationStale = data.classificationVersion !== CLASSIFICATION_RULES_VERSION;
        if (classificationStale && data.geoJson?.features) {
          data.geoJson.features.forEach((feature) => {
            delete feature.properties.type;
          });
          data.lengths = null;
        }

        // Way lengths are skipped on mobile, so a file with no saved lengths
        // comes back empty and would skip the POI recount below.
        let fullLengths = null;
        // Mapper/debug needs the pair tags on the extract. A cached city with
        // saved km would otherwise skip this and "Pares que saíram" stays empty.
        if (
          !data.lengths ||
          FORCE_RECALCULATE_LENGTHS_ALWAYS ||
          this.state.parallelDedupeEngine !== DEFAULT_PARALLEL_DEDUPE_ENGINE ||
          this.state.mapperMode ||
          this.state.debugMode
        ) {
          console.debug('Recalculating lengths...');
          const computedLengths = calculateLayersLengths(
            data.geoJson,
            this.state.layers,
            this.state.lengthCalculationStrategy,
            false,
            this.state.parallelDedupeEngine
          );
          if (Object.keys(computedLengths).length > 0) {
            data.lengths = computedLengths;
            fullLengths = computedLengths;
          } else if (savedLengths) {
            // A phone skips way lengths, so this comes back empty. Keep the saved
            // kilometres instead of publishing zeros to the About modal.
            data.lengths = savedLengths;
          }
        }
        if (!fullLengths && data.geoJson?.features?.length) {
          // Keep the saved via km. POI counts in that object are often 0 even
          // though the points are in the file, so count those from the GeoJSON.
          const poiLengths = calculateLayersLengths(
            data.geoJson,
            this.state.layers,
            this.state.lengthCalculationStrategy,
            true
          );
          if (Object.keys(poiLengths).length > 0) {
            data.lengths = { ...(data.lengths || {}), ...poiLengths };
          }
        }

        // Only a full calculation is saved. POI-only counts would overwrite the stats doc.
        if (classificationStale && fullLengths && SAVE_TO_FIREBASE) {
          const storageKey = this.getStorageKeyForArea(area);
          const storage = this.getStorage();
          const loadedAt = new Date(data.updatedAt);
          storage
            .getStoredUpdatedAt(storageKey)
            .then((storedAt) => {
              if (storedAt && storedAt.getTime() !== loadedAt.getTime()) return;
              return storage.save(area, data.geoJson, fullLengths, {
                storageKey,
                updatedAt: loadedAt,
                queryAreaId: data.queryAreaId,
                classificationVersion: CLASSIFICATION_RULES_VERSION,
              });
            })
            .catch((e) => console.debug('Could not save reclassified city:', e));
        }

        this.setState({
          geoJson: data.geoJson,
          lengths: data.lengths,
          dataUpdatedAt: new Date(data.updatedAt),
          loading: needsFullRefetch,
        });

        this._geoJsonLoadedArea = area;
        if (this._geoJsonLoadingArea === area) {
          this._geoJsonLoadingArea = null;
        }

        if (needsFullRefetch) {
          if (queryAreaMismatch) {
            this._invalidateLengthsOnSave = area;
          }
          if (shouldRefetchForBoundary) {
            this._boundaryRefetchAttemptedAreas.add(area);
          }
          this.getDataFromOSM({ areaName: area, backgroundUpdate: true });
        } else if (needsBoundaryBackfill) {
          this._boundaryRefetchAttemptedAreas.add(area);
          this.getDataFromOSM({ areaName: area, backgroundUpdate: true, boundaryOnly: true });
        }
      })
      .catch((e) => {
        console.error(e);
        finishDataLoad('geojson-cache', { token: cacheLoadToken, error: e, meta: { area } });

        if (this._geoJsonLoadingArea === area) {
          this._geoJsonLoadingArea = null;
        }
        if (area === this.state.area && !this.currentOSMRequest) {
          this.setState({ loading: false });
        }
      });
  }

  // Map rendering is PMTiles by default. Per-city GeoJSON is for routing coverage,
  // analytics/km stats, the city boundary outline, GeoJSON export, mapper overlays
  // that tag that extract, and painting the map from it while Analytics is open.
  // Call this right before any of those features are used instead of loading
  // eagerly on every city change.
  restampMapperPairs() {
    if (!this.state.geoJson?.features?.length) return;
    const clone = JSON.parse(JSON.stringify(this.state.geoJson));
    const computedLengths = calculateLayersLengths(
      clone,
      this.state.layers,
      this.state.lengthCalculationStrategy,
      false,
      this.state.parallelDedupeEngine
    );
    this.setState({
      geoJson: clone,
      ...(Object.keys(computedLengths).length > 0 ? { lengths: computedLengths } : {}),
    });
  }

  ensureCityDataLoaded() {
    const area = this.state.area;
    if (!area || this._geoJsonLoadedArea === area || this._geoJsonLoadingArea === area) {
      return;
    }
    this._geoJsonLoadingArea = area;
    this.updateData();
  }

  // The area doesn't follow the viewport while idly browsing (PMTiles render
  // everywhere), so by the time Analytics/Routing opens the user may be looking at a
  // different city than state.area. Guess the city from the viewport first; a real
  // area change then goes through componentDidUpdate, which reloads GeoJSON when a
  // panel that needs it is open. Falls back to the current area if geocoding fails.
  // Optional "cidade segue o mapa" in Analytics also calls this after pan/zoom.
  async syncAreaWithViewportThenLoadCityData(options = {}) {
    const fromFollow = Boolean(options.fromFollow);
    const requestId = (this._viewportAreaSyncId = (this._viewportAreaSyncId || 0) + 1);
    const followIdAtStart = this._followViewportSyncId || 0;
    const { lng, lat } = this.getCurrentViewport();
    const areaWhenStarted = this.state.area;

    let viewportArea = null;
    try {
      const rev = await guessPlaceFromViewport({ lng, lat }, this.state.map?.getBounds?.(), {
        currentArea: areaWhenStarted,
      });
      viewportArea = this.normalizeAreaLabelForDisplay(rev?.place_name?.trim());
    } catch (e) {
      console.debug('Viewport reverse geocode failed, keeping current area.', e?.message);
    }

    // Sidebar or route panel closed, another sync started, or the user picked a
    // city while we waited. About loads the city file on its own and must not
    // accept this switch.
    if (
      requestId !== this._viewportAreaSyncId ||
      !this.shouldShowCityBoundary() ||
      this.state.area !== areaWhenStarted
    ) {
      return;
    }
    if (
      fromFollow &&
      (followIdAtStart !== this._followViewportSyncId || !this.isViewportCityFollowActive())
    ) {
      return;
    }

    if (viewportArea && viewportArea !== this.state.area) {
      console.debug(`Viewport is over "${viewportArea}", switching from "${this.state.area}"`);
      this.setArea(viewportArea, { keepRoutePoints: true, source: 'viewport' });
      return; // componentDidUpdate's area branch triggers ensureCityDataLoaded()
    }
    this.ensureCityDataLoaded();
  }

  isViewportCityFollowActive() {
    return Boolean(
      this.state.followViewportCity && (this.state.mapperMode || this.state.debugMode)
    );
  }

  maybeFollowViewportCity() {
    if (
      !this.isViewportCityFollowActive() ||
      IS_MOBILE ||
      !this.state.isSidebarOpen ||
      this.state.embedMode
    ) {
      return;
    }
    if (this.getCurrentViewport().zoom < MIN_FOLLOW_VIEWPORT_ZOOM) return;
    this.syncAreaWithViewportThenLoadCityData({ fromFollow: true });
  }

  onMapStyleChange(newMapStyle) {
    this.setState({ mapStyle: newMapStyle });
  }

  onMapShowSatelliteChanged(showSatellite) {
    if (!ENABLE_SATELLITE_TOGGLE) {
      // Ensure satellite mode is never enabled when the flag is off.
      if (this.state.showSatellite !== false) {
        this.setState({ showSatellite: false });
      }
      return;
    }

    this.setState({ showSatellite: showSatellite });
  }

  onLayersChange(idOrChanges, newVal) {
    let newLayers = [...this.state.layers];

    // Handle batch updates (array of {id, isActive} objects)
    if (Array.isArray(idOrChanges)) {
      idOrChanges.forEach((change) => {
        const layerIndex = newLayers.findIndex((layer) => layer.id === change.id);
        if (layerIndex === -1) {
          console.warn(`onLayersChange: Layer with id ${change.id} not found`);
          return;
        }
        newLayers[layerIndex] = { ...newLayers[layerIndex], isActive: change.isActive };
      });
    } else {
      // Handle single layer update (backward compatibility)
      const layerIndex = newLayers.findIndex((layer) => layer.id === idOrChanges);
      if (layerIndex === -1) {
        console.warn(`onLayersChange: Layer with id ${idOrChanges} not found`);
        return;
      }
      newLayers[layerIndex] = { ...newLayers[layerIndex], isActive: newVal };
    }

    this.setState({ layers: newLayers }, () => {
      if (this.shouldLoadCityGeoJson()) this.ensureCityDataLoaded();
    });
  }

  onLayersVersionChange(version) {
    const resolved = resolveLayersVersion(version);
    if (resolved === this.state.layersVersion) return;
    const layers = this.initLayers(
      this.state.layers,
      this.state.isDarkMode,
      this.state.debugMode,
      resolved,
      this.state.mapperMode
    );
    this.setState({ layersVersion: resolved, layers });
  }

  downloadData() {
    if (!this.state.geoJson) {
      // Data is loaded on-demand (see ensureCityDataLoaded); if the user clicks
      // download before it's ready, kick off the load and ask them to retry shortly.
      this.ensureCityDataLoaded();
      appNotification.info({
        title: 'Só um momento',
        description: 'Ainda estamos carregando os dados desta cidade. Tente novamente em breve.',
      });
      return;
    }

    Analytics.event('purchase', {
      items: [
        {
          item_name: this.state.area,
          item_category: 'download',
          item_variant: 'geojson file',
        },
      ],
    });

    // Enable only layers of type "way" to download
    const layerWays = this.state.layers.filter((l) => l.type === 'way');

    // Deep object clone
    var data = JSON.parse(JSON.stringify(this.state.geoJson));

    computeTypologies(data, layerWays);
    cleanUpOSMTags(data);
    downloadObjectAsJson(data, `ciclomapa-${this.state.area}`);
  }

  componentDidUpdate(prevProps, prevState) {
    if (this.props.location !== prevProps.location) {
      this.onRouteChanged();
      this.syncPrivacyPolicyFromRoute();
    }

    const prevCityParam = prevProps.router?.params?.city;
    const prevCitySlug = prevCityParam && prevCityParam !== 'routes' ? prevCityParam : null;
    const currCitySlug = this.getCitySlugFromRoute();
    if (prevCitySlug !== currCitySlug) {
      this.lastResolvedCitySlug = null;
      if (currCitySlug) {
        const routeWasNormalized = this.normalizeCitySlugRouteIfNeeded();
        if (routeWasNormalized) return;
        updateDocumentMeta(this.state.area, this.getPreferredCanonicalSlugForMeta(this.state.area));
        if (!this.hasExplicitViewportInURL()) {
          this.resolveCitySlugToAreaAndViewport(currCitySlug);
        }
      }
    }

    if (this.state.map && this.state.map !== prevState.map) {
      this.applyDeferredCityFocus();
      this.applyPendingFlyTo();
    }

    if (this.state.area !== prevState.area) {
      updateDocumentMeta(this.state.area, this.getPreferredCanonicalSlugForMeta(this.state.area));
      this.syncRouteSlugWithArea(this.state.area);

      console.debug(`Changed area from ${prevState.area} to ${this.state.area}`);

      // 'picker' = the user chose a city (switcher, URL, search); 'viewport' = we
      // switched automatically to the city under the map when a panel needed data.
      Analytics.event('switch_city', {
        city_name: this.state.area,
        source: this._pendingAreaChangeSource || 'picker',
      });
      this._pendingAreaChangeSource = null;

      if (this._preserveRoutePointsOnAreaChange) {
        this._preserveRoutePointsOnAreaChange = false;
      } else {
        this.directionsPanel?.clearDirections();
      }

      this.recordRecentlyVisitedCity(this.state.area);

      // Map rendering is driven entirely by PMTiles, so per-city GeoJSON is no longer
      // fetched eagerly on every city change (see ensureCityDataLoaded). Just clear out
      // the previous city's data/in-flight tracking; Analytics/Routing/Export will
      // (re)request it on demand. If one of those panels is already open, though, it
      // needs data for the *new* city right away.
      this.abortCurrentOSMRequest();
      this._geoJsonLoadedArea = null;
      this._geoJsonLoadingArea = null;
      this.setState({
        geoJson: null,
        lengths: {},
        dataUpdatedAt: null,
        loading: false,
      });
      if (this.shouldLoadCityGeoJson()) {
        this.ensureCityDataLoaded();
      }

      if (Array.isArray(this.state.airtableMetadataRecords)) {
        this.syncAirtableCityFields();
      }

      if (this.state.area && String(this.state.area).trim()) {
        maybeAutoOpenWelcomeAboutModal({
          fromMount: false,
          embedMode: this.state.embedMode,
          openAboutModal: () => this.openAboutModal(),
        });
      }

      // Only redo the query if we need new data
      // if (!doesAContainsB(largestBoundsYet, newBounds)) {
      //     this.updateData();
      //     largestBoundsYet = newBounds;

      //     if (DEBUG_BOUNDS_OPTIMIZATION) {
      //         this.updateDebugPolygon(largestBoundsYet, 1);
      //     }
      // }
    }

    if (this.state.isDarkMode !== prevState.isDarkMode) {
      if (!this.state.showSatellite) {
        const newMapStyle = this.state.isDarkMode ? MAP_STYLES.DARK : MAP_STYLES.LIGHT;
        this.setState({ mapStyle: newMapStyle });
      }
    }

    if (this.state.geoJson !== prevState.geoJson) {
      if (
        !this.state.geoJson ||
        (this.state.geoJson.features && this.state.geoJson.features.length === 0)
      ) {
        // @todo link to our tutorials and invite the user to start mapping it
        // notification['warning']({
        //     message: 'Ops',
        //     description:
        //         'Não há dados cicloviários para esta cidade. Que tal colaborar no OpenStreetMap?',
        //     // action: <a href={getOsmUrl(this.state.lat, this.state.lng, this.state.zoom)} target="_blank" rel="noopener noreferrer">Editar no OSM</a> // not available in current Ant Design version
        // });
      } else {
        // @todo this seem to be being called every time!!!!
        // Retrocompatibility case where lengths weren't saved to database
        // if (!this.state.lengths) {
        //     console.debug('database didnt have lengths, computing...');
        //     this.calculateLengths();
        // }
      }
    }

    // Fires for state-driven viewport changes only (city switch, URL params, route points).
    // Pan/zoom bypasses state entirely and calls debouncedUpdateURL() via onMapPositionChange.
    if (
      this.state.zoom !== prevState.zoom ||
      this.state.lat !== prevState.lat ||
      this.state.lng !== prevState.lng ||
      this.state.fromPoint !== prevState.fromPoint ||
      this.state.toPoint !== prevState.toPoint
    ) {
      this.debouncedUpdateURL();
    }

    if (this.state.lengthCalculationStrategy !== prevState.lengthCalculationStrategy) {
      // @todo olha a gambiarra!
      // Deep clone geoJson data to force Mapbox to update the data layers
      const clone = JSON.parse(JSON.stringify(this.state.geoJson));
      const computedLengths = calculateLayersLengths(
        clone,
        this.state.layers,
        this.state.lengthCalculationStrategy,
        false,
        this.state.parallelDedupeEngine
      );
      this.setState({
        geoJson: clone,
        lengths:
          Object.keys(computedLengths).length === 0
            ? this.state.lengths || computedLengths
            : computedLengths,
      });
    }

    if (
      this.state.isSidebarOpen !== prevState.isSidebarOpen ||
      this.state.rankingKey !== prevState.rankingKey
    ) {
      this.debouncedUpdateURL();
    }

    if (this.state.layersVersion !== prevState.layersVersion) {
      this.debouncedUpdateURL();
      if (this.state.geoJson) {
        const clone = JSON.parse(JSON.stringify(this.state.geoJson));
        const computedVersionLengths = calculateLayersLengths(
          clone,
          this.state.layers,
          this.state.lengthCalculationStrategy,
          false,
          this.state.parallelDedupeEngine
        );
        this.setState({
          geoJson: clone,
          lengths:
            Object.keys(computedVersionLengths).length === 0
              ? this.state.lengths || computedVersionLengths
              : computedVersionLengths,
        });
      }
    }

    if (this.state.parallelDedupeEngine !== prevState.parallelDedupeEngine) {
      // Deep clone geoJson data to force Mapbox to update the data layers
      const clone = JSON.parse(JSON.stringify(this.state.geoJson));
      const computedDedupeLengths = calculateLayersLengths(
        clone,
        this.state.layers,
        this.state.lengthCalculationStrategy,
        false,
        this.state.parallelDedupeEngine
      );
      this.setState({
        geoJson: clone,
        lengths:
          Object.keys(computedDedupeLengths).length === 0
            ? this.state.lengths || computedDedupeLengths
            : computedDedupeLengths,
      });
    }

    // Persist UI state as soon as user-visible filters/preferences change.
    if (
      this.state.area !== prevState.area ||
      this.state.showSatellite !== prevState.showSatellite ||
      this.state.isSidebarOpen !== prevState.isSidebarOpen ||
      this.state.isDarkMode !== prevState.isDarkMode ||
      this.state.isTrackingUserLocation !== prevState.isTrackingUserLocation ||
      this.state.layers !== prevState.layers
    ) {
      this.saveStateToLocalStorage();
    }
  }

  calculateLengths() {
    const computedLengths = calculateLayersLengths(
      this.state.geoJson,
      this.state.layers,
      this.state.lengthCalculationStrategy,
      false,
      this.state.parallelDedupeEngine
    );
    if (Object.keys(computedLengths).length === 0) {
      return;
    }
    this.setState({ lengths: computedLengths });
  }

  updateLengths = () => {
    this.calculateLengths();
  };

  scheduleWelcomeMapBootAfterPaint() {
    if (this._welcomeMapBootScheduled || this.state.mapBootReady) return;
    this._welcomeMapBootScheduled = true;
    scheduleAfterFirstPaint(() => {
      if (this._unmounted) return;
      this.startDeferredMapBoot();
    });
  }

  startDeferredMapBoot() {
    if (this.state.mapBootReady) return;
    this.setState({ mapBootReady: true });
  }

  componentDidMount() {
    window.addEventListener('keydown', this.onGlobalKeyDown);

    if (!this.state.mapBootReady) {
      this.scheduleWelcomeMapBootAfterPaint();
    }

    this.loadPmtilesAvailableLayers();

    updateDocumentMeta(this.state.area, this.getPreferredCanonicalSlugForMeta(this.state.area));

    // Initialize theme
    document.body.className = this.state.isDarkMode ? 'theme-dark' : 'theme-light';
    document.body.classList.toggle('mapper-mode', this.state.mapperMode);

    // Listen for system theme changes
    if (window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleThemeChange = (e) => {
        const newTheme = e.matches;
        this.toggleTheme(newTheme);
      };
      mediaQuery.addEventListener('change', handleThemeChange);

      // Store the listener reference for cleanup
      this.themeChangeListener = handleThemeChange;
    }

    if (!this.state.aboutModal) {
      maybeAutoOpenWelcomeAboutModal({
        fromMount: true,
        embedMode: this.state.embedMode,
        openAboutModal: () => this.openAboutModal(),
      });
    }

    window.addEventListener('beforeunload', (e) => {
      this.saveStateToLocalStorage();
    });

    this.reverseGeocodeURLPoints();

    // Warm up the things the route panel's "fill origin with my location"
    // depends on. Geolocation only warms up if permission was already granted,
    // so we don't pop a surprise prompt before the user asks for it.
    userLocationCache.warmUpIfAlreadyGranted();

    const citySlug = this.getCitySlugFromRoute();
    if (citySlug) {
      const routeWasNormalized = this.normalizeCitySlugRouteIfNeeded();
      if (routeWasNormalized) return;
      if (!this.hasExplicitViewportInURL()) {
        this.resolveCitySlugToAreaAndViewport(citySlug);
      }
    }

    this.loadAirtableMetadata();
    this.syncPrivacyPolicyFromRoute();

    // Sidebar/routes open state can be restored from localStorage before any toggle
    // fires — kick off deferred GeoJSON (boundary, metrics, freshness) in that case.
    if (this.shouldLoadCityGeoJson()) {
      this.ensureCityDataLoaded();
    }

    // Safety net for the GTM `mapReady` trigger: the map normally signals readiness
    // on its first idle, but if the map never mounts or fails (WebGL error, very slow
    // device), we still let deferred analytics (PostHog) load so we don't lose tracking.
    this._mapReadyFallbackTimer = setTimeout(() => Analytics.signalMapReady(), 15000);
  }

  componentWillUnmount() {
    this._unmounted = true;
    window.removeEventListener('keydown', this.onGlobalKeyDown);

    // Clean up theme change listener
    if (this.themeChangeListener && window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      mediaQuery.removeEventListener('change', this.themeChangeListener);
    }

    // Cancel any pending OSM request
    if (this.currentOSMRequest) {
      console.debug('Cancelling OSM request on component unmount');
      // notification.info({
      //     message: 'OSM Request Cancelled',
      //     description: 'OSM request was cancelled due to component unmount.',
      //     duration: 2
      // });
      this.abortCurrentOSMRequest();
    }

    // Cancel any pending debounced URL updates
    if (this.debouncedUpdateURL) {
      this.debouncedUpdateURL.cancel();
    }
    this.debouncedFollowViewportCity?.cancel?.();

    if (this._mapReadyFallbackTimer) {
      clearTimeout(this._mapReadyFallbackTimer);
    }
  }

  onRouteChanged() {
    // @todo Fix infinite loop
    // this.setState(this.getParamsFromURL());
  }

  // High-frequency position updates from pan/zoom. Intentionally NOT setState:
  // position is only needed for the URL + persistence, not for rendering, and
  // updateURL reads the live position straight off the map (see getCurrentViewport),
  // so we just update the URL directly. This avoids the full App/Map re-render
  // that made panning janky.
  onMapPositionChange() {
    this.debouncedUpdateURL();
    if (this.isViewportCityFollowActive()) {
      this.debouncedFollowViewportCity();
    }
  }

  // Single source of truth for the current viewport. Prefers the live map (always
  // accurate), falling back to state before the map mounts.
  getCurrentViewport() {
    const map = this.state.map;
    if (map && typeof map.getCenter === 'function') {
      const c = map.getCenter();
      return { lat: c.lat, lng: c.lng, zoom: map.getZoom() };
    }
    // Map not mounted: state-driven viewport changes (city switch, URL params,
    // async slug resolution) are the only source of truth until then.
    return {
      lat: this.state.lat,
      lng: this.state.lng,
      zoom: this.state.zoom,
    };
  }

  // Exposed to render-time consumers (TopBar OSM link, EditModal, CitySwitcher) so
  // they read the live viewport without us having to re-render on every pan.
  getMapViewport() {
    return this.getCurrentViewport();
  }

  onMapMoved(newState) {
    // This does NOT control the map - the map manages its own position.
    // City/area is not inferred from every pan; it changes via the city picker,
    // URL slug, explicit setArea, or the opt-in "cidade segue o mapa" follow.
    requestAnimationFrame(() => {
      const nextState = { ...newState };
      if (typeof nextState.area === 'string' && nextState.area.trim()) {
        nextState.area = this.normalizeAreaLabelForDisplay(nextState.area);
      }
      this.setState(nextState);
    });
  }

  setMapRef(map) {
    this.setState({ map });
  }

  setMapComponentRef(mapComponent) {
    this.mapComponent = mapComponent;
  }

  triggerGeolocate() {
    this.mapComponent?.triggerGeolocate?.();
  }

  setDirectionsPanelRef(directionsPanel) {
    this.directionsPanel = directionsPanel;
  }

  onDirectionsPanelToggle(isOpen) {
    this._isDirectionsPanelOpen = isOpen;
    if (isOpen) {
      this.syncAreaWithViewportThenLoadCityData();
    }
    // Directions open state is kept off React state (avoids App-wide re-renders), so
    // poke Map directly — same gate as Analytics for boundary visibility.
    this.mapComponent?.initBoundaryLayer?.();
  }

  // Shared gate for anything that needs per-city GeoJSON: Analytics sidebar,
  // About modal stats, the routing panel, and the city boundary outline. Idle map
  // browsing stays on PMTiles only. City/area changes via the picker, URL, or the
  // opt-in follow.
  needsCityGeoJsonContext() {
    // isSidebarOpen is persisted, but the Analytics sidebar isn't rendered on mobile.
    return this.shouldShowCityBoundary() || this.state.aboutModal;
  }

  // The boundary mask is a map overlay for the sidebar and the route panel.
  // The About modal needs the same city file for its stats, but it should not
  // dim the map.
  shouldShowCityBoundary() {
    return (!IS_MOBILE && this.state.isSidebarOpen) || this._isDirectionsPanelOpen;
  }

  // OSM hall overlays paint from the city extract and tag names themselves, so they
  // should fetch GeoJSON even with Analytics closed. Boundary/stats still use
  // needsCityGeoJsonContext so closing the sidebar does not keep the city mask on.
  shouldLoadCityGeoJson() {
    if (this.needsCityGeoJsonContext()) return true;
    if (IS_MOBILE || this.state.embedMode) return false;
    if (!(this.state.mapperMode || this.state.debugMode)) return false;
    return Boolean(
      this.state.layers?.some(
        (l) =>
          l.isActive &&
          isHallMapperGroup(l.mapperGroup) &&
          hallGroupIsAvailable(l.mapperGroup, this.state.area)
      )
    );
  }

  toggleDirectionsPanel() {
    this.directionsPanel?.toggleCollapse?.();
  }

  setFromPoint = (point) => {
    this.setState({ fromPoint: point });
  };

  setToPoint = (point) => {
    this.setState({ toPoint: point });
  };

  clearRoutePoints = () => {
    this.setState({ fromPoint: null, toPoint: null });
  };

  setArea(newArea, options = {}) {
    const normalizedArea = this.normalizeAreaLabelForDisplay(newArea);
    if (normalizedArea && normalizedArea !== this.state.area) {
      // Transient flag consumed once in componentDidUpdate's area-change branch
      // so that programmatic area switches (e.g. auto-switching to match a
      // selected route point) don't wipe out the user's from/to points.
      this._preserveRoutePointsOnAreaChange = options.keepRoutePoints === true;
      this._pendingAreaChangeSource = options.source || 'picker';
      this.setState({ area: normalizedArea }, () => {
        if (options.source === 'viewport') return;
        const slug = this.getCitySlugFromArea(normalizedArea);
        if (!slug) return;
        this.lastResolvedCitySlug = null;
        this.resolveCitySlugToAreaAndViewport(slug);
      });
    }
  }

  clearGlobalSearchPin = () => {
    this.setState({ globalSearchPin: null });
  };

  handleGlobalSearchPlaceSelect = async ({
    lng,
    lat,
    areaContext,
    title,
    address,
    placeTypes,
    placeId,
  }) => {
    const types = Array.isArray(placeTypes) ? placeTypes : [];
    const isAreaBrowse = isAreaBrowsePlaceResult(types);
    const zoom = isAreaBrowse ? DEFAULT_ZOOM : 16;
    let rawArea = areaContext != null ? String(areaContext).trim() : '';
    if (!rawArea) {
      try {
        const rev = await reverseGeocodePlace({ lng, lat });
        rawArea = rev?.place_name ? String(rev.place_name).trim() : '';
      } catch (e) {
        console.debug('[global-search] reverse geocode for app area failed', e);
      }
    }
    if (!rawArea) {
      rawArea = this.state.area ? String(this.state.area).trim() : '';
    }
    const normalizedArea = this.normalizeAreaLabelForDisplay(rawArea);

    const nextState = {
      area: normalizedArea || this.state.area,
      lat,
      lng,
      zoom,
      globalSearchPin: null,
    };

    if (!isAreaBrowse) {
      nextState.globalSearchPin = {
        lng,
        lat,
        title: title || '',
        address: address || '',
        placeTypes: types,
        placeId: placeId != null ? String(placeId) : '',
        areaContext: rawArea || '',
      };
    }

    this.setState(nextState, () => {
      if (!this.state.map) return;
      if (isAreaBrowse) {
        const placeName = title || normalizedArea || rawArea || '';
        this.deferOrApplyCityFocus({ lat, lng, placeName });
        return;
      }
      flyMapTo(this.state.map, {
        center: [lng, lat],
        zoom,
      });
    });
  };

  forceMapReinitialization() {
    this.setState((prevState) => ({
      mapKey: prevState.mapKey + 1,
    }));
  }

  render() {
    const handlers = {
      downloadData: this.downloadData,
      onMapMoved: this.onMapMoved,
      onMapPositionChange: this.onMapPositionChange,
      needsCityGeoJsonContext: this.needsCityGeoJsonContext,
      shouldShowCityBoundary: this.shouldShowCityBoundary,
      getMapViewport: this.getMapViewport,
      forceUpdate: this.forceUpdate,
      cancelDataLoad: this.cancelDataLoad,
      toggleSidebar: this.toggleSidebar,
      openAboutModal: this.openAboutModal,
      toggleTheme: this.toggleTheme,
      toggleMapperMode: this.toggleMapperMode,
      updateLengths: this.updateLengths,
      setMapRef: this.setMapRef,
      setMapComponentRef: this.setMapComponentRef,
      triggerGeolocate: this.triggerGeolocate,
      onTrackingUserLocationChange: (isTracking) => {
        this.setState({ isTrackingUserLocation: isTracking });
        this.saveStateToLocalStorage();
      },
      onMapStyleChange: this.onMapStyleChange,
      onMapShowSatelliteChanged: this.onMapShowSatelliteChanged,
      onLayersChange: this.onLayersChange,
      onLayersVersionChange: this.onLayersVersionChange,
      onChangeStrategy: this.onChangeStrategy,
      setRankingKey: this.setRankingKey.bind(this),
      onChangeParallelDedupeEngine: this.onChangeParallelDedupeEngine,
      setFollowViewportCity: this.setFollowViewportCity,
      setDirectionsPanelRef: this.setDirectionsPanelRef,
      setFromPoint: this.setFromPoint,
      setToPoint: this.setToPoint,
      clearRoutePoints: this.clearRoutePoints,
      onDirectionsPanelToggle: this.onDirectionsPanelToggle,
      toggleDirectionsPanel: this.toggleDirectionsPanel,
      setArea: this.setArea,
      openLayersLegendModal: this.openLayersLegendModal,
      closeAboutModal: this.closeAboutModal,
      openCityPicker: this.openCityPicker,
      closeLayersLegendModal: this.closeLayersLegendModal,
      openPrivacyPolicyModal: this.openPrivacyPolicyModal,
      closePrivacyPolicyModal: this.closePrivacyPolicyModal,
      clearGlobalSearchPin: this.clearGlobalSearchPin,
      handleGlobalSearchPlaceSelect: this.handleGlobalSearchPlaceSelect,
      handleFavoritesChanged: this.handleFavoritesChanged,
    };
    return (
      <AntdAppShell isDarkMode={this.state.isDarkMode}>
        <PwaUpdateBanner isDarkMode={this.state.isDarkMode} />
        <DirectionsProvider>
          <AppLayout
            state={this.state}
            handlers={handlers}
            directionsPanelRef={this.directionsPanel}
            seoPageTitle={this.getSrOnlyDocumentTitle()}
            cityCanonicalSlug={this.getCanonicalRouteCitySlug() ?? undefined}
          />
        </DirectionsProvider>
      </AntdAppShell>
    );
  }
}

function withRouter(Component) {
  function ComponentWithRouterProp(props) {
    let location = useLocation();
    let navigate = useNavigate();
    let params = useParams();
    return <Component {...props} router={{ location, navigate, params }} location={location} />;
  }

  return ComponentWithRouterProp;
}

const withRouterAndRef = (Wrapped) => {
  const WithRouter = withRouter(({ forwardRef, ...otherProps }) => (
    <Wrapped ref={forwardRef} {...otherProps} />
  ));
  const WithRouterAndRef = React.forwardRef((props, ref) => (
    <WithRouter {...props} forwardRef={ref} />
  ));
  const name = Wrapped.displayName || Wrapped.name;
  WithRouterAndRef.displayName = `withRouterAndRef(${name})`;
  return WithRouterAndRef;
};

export default withRouterAndRef(App);
