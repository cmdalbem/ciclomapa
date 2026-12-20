import React, { Component } from 'react';
import { useDirections } from './contexts/DirectionsContext';

import mapboxgl from 'mapbox-gl';
import turfBbox from '@turf/bbox';
import turfCircle from '@turf/circle';
import 'mapbox-gl/dist/mapbox-gl.css';

import { startDataLoad, finishDataLoad } from './dev/dataLoadTracker.js';
import {
  MAPBOX_ACCESS_TOKEN,
  USE_PMTILES_SOURCE,
  INTERACTIVE_LAYERS_ZOOM_THRESHOLD,
  ENABLE_COMMENTS,
  ENABLE_BOUNDARY_LAYER,
  IS_MOBILE,
  DEFAULT_LINE_WIDTH_MULTIPLIER,
  COMMENTS_ZOOM_THRESHOLD,
  MAP_AUTOCHANGE_AREA_ZOOM_THRESHOLD,
  ROUTE_COLORS,
  MAP_COLORS,
  ROUTE_LINE_WIDTH,
  ROUTE_LINE_PADDING_GAP_WIDTH,
  ROUTE_LINE_GAP_WIDTH,
  ROUTE_LINE_BORDER_WIDTH,
  ROUTE_LINE_BORDER_OPACITY,
  ROUTE_LINE_PADDING_WIDTH,
  ROUTE_UNSELECTED_LIGHT_BORDER_WIDTH,
  ROUTE_UNSELECTED_LIGHT_BORDER_OPACITY,
  NEAR_ROUTE_ENDPOINT_POI_RADIUS_KM,
  ROUTE_ENDPOINT_VISIBLE_POI_ICONS,
  PMTILES_SOURCE_ID,
  PMTILES_SOURCE_LAYER,
  filenameForMapPmtilesKind,
  PMTILES_COMPARE_KIND,
  MAP_PMTILES_COMPARE_KINDS,
  PMTILES_POC_REGION,
  filenamesForPmtilesPocRegion,
  pmtilesSourceIdForKind,
  pmtilesLayerSuffixForKind,
  LOW_ZOOM_WIDTH_DIVISOR,
  ROUTES_ACTIVE_LOW_ZOOM_WIDTH_DIVISOR,
  ROUTES_ACTIVE_HIGH_ZOOM_WIDTH_MULTIPLIER,
  DEFAULT_ZOOM,
  ENABLE_BICING_LIVE,
} from './config/constants.js';

import Analytics from './Analytics.js';
import AirtableDatabase from './AirtableDatabase.js';
import CommentModal from './CommentModal.js';
import NewCommentCursor from './NewCommentCursor.js';
import MapPopups from './MapPopups.js';
import { readFavorites, removeFavorite, toggleFavorite } from './favoritesStore';
import { adjustColorBrightness } from './utils/utils.js';
import debounce from 'lodash.debounce';
import { getCurrentSunPosition } from './sunPositionUtils';
import { arrowIconsByLayer, arrowIcons, arrowSdf, iconsMap } from './features/map/icons';
import { flyMapTo } from './features/map/mapCamera.js';
import userLocationCache from './features/geolocation/userLocationCache.js';
import {
  BICING_SOURCE_ID,
  circleOpacityWithBicing,
  createBicingMapController,
  isOsmFeatureSuppressedForBicing,
  symbolOpacityWithBicing,
} from './features/bicing/bicingMap.js';

import './Map.css';

/**
 * Single camera behavior for focusing the map on a city (slug navigation, city picker).
 * @param {mapboxgl.Map} map
 * @param {[number, number]} centerLngLat [lng, lat]
 * @param {string | null | undefined} placeName Used for rare center overrides (e.g. Vitória).
 */
export function flyMapToCityFocus(map, centerLngLat, placeName) {
  const VITORIA_GEOCODER_PLACE_NAME = 'Vitória, Espírito Santo, Brasil';
  const VITORIA_FOCUS_CENTER_LNG_LAT = [-40.3144, -20.2944];

  if (!map || !Array.isArray(centerLngLat) || centerLngLat.length !== 2) return;
  const [lng, lat] = centerLngLat;
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

  const center =
    placeName === VITORIA_GEOCODER_PLACE_NAME ? VITORIA_FOCUS_CENTER_LNG_LAT : [lng, lat];
  if (!center || !Number.isFinite(center[0]) || !Number.isFinite(center[1])) return;

  flyMapTo(map, {
    center,
    zoom: DEFAULT_ZOOM,
  });
}

/** GeoJSON source holding endpoint circles used alongside route-mode POI `within` filters */
const ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID = 'route-endpoint-poi-zones';

/**
 * Legacy bare suffix; compare builds use `pmtilesLayerSuffixForKind(kind)` instead
 * (`--pmtiles--zg` / `--pmtiles--z13` / `--pmtiles--analysis`).
 */
const PMTILES_LAYER_SUFFIX = '--pmtiles';

/**
 * OSM roadside cycleway=* values that live on the highway centerline and need a
 * line-offset. Excludes `no` / `separate` (separate geometries already sit correctly).
 */
const ROADSIDE_CYCLEWAY_VALUES = [
  'lane',
  'opposite_lane',
  'track',
  'opposite_track',
  'shared_lane',
  'buffered_lane',
  'share_busway',
  'opposite_share_busway',
  'sidepath',
];

function isRoadsideCyclewayExpr(key) {
  return ['in', ['get', key], ['literal', ROADSIDE_CYCLEWAY_VALUES]];
}

/** Mapbox paint expression: nudge cycleway:left/right infra off the carriageway centerline. */
function buildLaneSideLineOffset(lineWidth) {
  return [
    'interpolate',
    ['exponential', 1.5],
    ['zoom'],
    10,
    [
      'case',
      isRoadsideCyclewayExpr('cycleway:right'),
      Math.max(1, lineWidth / 4),
      isRoadsideCyclewayExpr('cycleway:left'),
      Math.min(-1, -lineWidth / 4),
      0,
    ],
    18,
    [
      'case',
      isRoadsideCyclewayExpr('cycleway:right'),
      lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER,
      isRoadsideCyclewayExpr('cycleway:left'),
      -lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER,
      0,
    ],
  ];
}

/** Mapbox layout expression: keep oneway arrows centered on the offset lane line. */
function buildLaneSideIconOffset() {
  return [
    'case',
    isRoadsideCyclewayExpr('cycleway:right'),
    [0, 44],
    isRoadsideCyclewayExpr('cycleway:left'),
    [0, -44],
    [0, 0],
  ];
}

const MISSING_BASEMAP_IMAGES = new Set([
  'turning-circle-outline',
  'turning-circle',
  'oneway-small',
  'oneway-large',
]);

/** Geo sources for app data layers; basemap (e.g. composite) is everything else. */
const CICLOMAPA_DATA_SOURCES = new Set([
  PMTILES_SOURCE_ID,
  ...MAP_PMTILES_COMPARE_KINDS.map((kind) => pmtilesSourceIdForKind(kind)),
  'commentsSrc',
  'favoritesSrc',
  BICING_SOURCE_ID,
  'route-selected',
  'routes-unselected',
  'overlapping-cyclepaths-selected',
  'overlapping-cyclepaths-unselected',
  'route-calculating',
  'boundaryLineSrc',
  ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID,
]);

/** Solid orange selected line (hidden when that route is drawn as typology segments). */
const SELECTED_SOLID_ROUTE_LAYER_IDS = [
  'route-padding-selected',
  'route-selected',
  'route--border-selected',
];

/** Solid unselected alternatives — always a single color, never typology. */
const UNSELECTED_SOLID_ROUTE_LAYER_IDS = [
  'routes-unselected--interactive',
  'route-paddings-unselected',
  'route--borders-unselected',
  'routes-unselected',
];

const ROUTE_HOVER_LAYER_IDS = [...UNSELECTED_SOLID_ROUTE_LAYER_IDS, 'route-selected'];

const SOLID_ROUTE_LAYER_IDS = [
  ...SELECTED_SOLID_ROUTE_LAYER_IDS,
  ...UNSELECTED_SOLID_ROUTE_LAYER_IDS,
];

/** Typed coverage / segmented paint on the selected route only. */
const SELECTED_SEGMENT_LAYER_IDS = [
  'overlapping-cyclepath-selected',
  'overlapping-cyclepath-selected--border',
];

const UNSELECTED_SEGMENT_LAYER_IDS = [
  'overlapping-cyclepaths-unselected',
  'overlapping-cyclepaths-unselected--border',
];

const ROUTE_SEGMENT_LAYER_IDS = [...SELECTED_SEGMENT_LAYER_IDS, ...UNSELECTED_SEGMENT_LAYER_IDS];

/** Layers drawn for calculated routes + coverage highlights (A/B markers stay). */
const ROUTE_OVERLAY_LAYER_IDS = [...SOLID_ROUTE_LAYER_IDS, ...ROUTE_SEGMENT_LAYER_IDS];

function isE2EMode() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');
}

/** Slight quadratic arc between A and B so the calculating hint isn't a ruler. */
export function curvedLineBetween(from, to, steps = 24) {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const dist = Math.hypot(dx, dy) || 1;
  // Perpendicular offset ~8% of the span, capped so mega hops don't balloon.
  const mag = Math.min(0.08 * dist, 0.35);
  // Always bulge north (or east if the chord is vertical) so a westbound
  // A→B doesn't sag south, which reads as the long way around.
  let nx = -dy / dist;
  let ny = dx / dist;
  if (ny < 0 || (ny === 0 && nx < 0)) {
    nx = -nx;
    ny = -ny;
  }
  const cx = (from[0] + to[0]) / 2 + nx * mag;
  const cy = (from[1] + to[1]) / 2 + ny * mag;
  const coords = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    coords.push([
      u * u * from[0] + 2 * u * t * cx + t * t * to[0],
      u * u * from[1] + 2 * u * t * cy + t * t * to[1],
    ]);
  }
  return coords;
}

export function parseRoutePointCenter(value) {
  if (Array.isArray(value) && value.length >= 2) {
    const lng = Number(value[0]);
    const lat = Number(value[1]);
    return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
  }
  const lng = Number(value?.lng);
  const lat = Number(value?.lat);
  return Number.isFinite(lng) && Number.isFinite(lat) ? [lng, lat] : null;
}

export function routeCalculatingLineColor(isDarkMode) {
  return isDarkMode ? 'rgba(255,255,255,0.92)' : 'rgba(28,28,28,0.82)';
}

const ROUTE_CALCULATING_LINE_ID = 'route-calculating-line';
const ROUTE_CALCULATING_SOURCE_ID = 'route-calculating';
const ROUTE_CALCULATING_DASH = [1.4, 2.2];

/** Built-in `Map`; the React component class name `Map` shadows `window.Map` inside methods. */
const JsMap = window.Map;

class Map extends Component {
  map;
  popups;

  selectedCycleway;
  hoveredCycleway;
  hoveredCyclewayLayerId;
  hoveredComment;
  hoveredPOI;

  airtableDatabase;
  comments;
  originalRouteEndpointPoiFilters; // POI layer filters before route-mode `within` is applied; restored when routes clear
  geolocateControl; // Reference to Mapbox GeolocateControl
  resizeObserver;

  /** Basemap symbol layers with text: id → visibility from the loaded style (`none` or `visible`). Reset when the style changes. */
  basemapTextLayerDefaultVisibility;

  constructor(props) {
    super(props);

    // Bind functions that'll be used as callbacks with Mapbox
    this.onMapMoveEnded = this.onMapMoveEnded.bind(this);
    this.debouncedOnMapMoveEnded = debounce(this.onMapMoveEnded, 600);
    this.newComment = this.newComment.bind(this);
    this.initCommentsLayer = this.initCommentsLayer.bind(this);
    this.afterCommentCreate = this.afterCommentCreate.bind(this);
    this.showCommentModal = this.showCommentModal.bind(this);
    this.hideCommentModal = this.hideCommentModal.bind(this);
    this.openCommentAtCoordinates = this.openCommentAtCoordinates.bind(this);
    this._onSearchResultPopupClosed = this._onSearchResultPopupClosed.bind(this);
    document.addEventListener('newComment', this.newComment);
    document.addEventListener('ciclomapa-comment-at', this.openCommentAtCoordinates);

    if (ENABLE_COMMENTS) {
      this.airtableDatabase = new AirtableDatabase();
    }

    this.state = {
      showCommentModal: false,
      showCommentCursor: false,
      tagsList: [],
      comments: [],
      webglError: false,
    };

    this.layersInitialized = false;
  }

  _onSearchResultPopupClosed() {
    this.props.onGlobalSearchPinDismiss?.();
  }

  openCommentAtCoordinates(e) {
    if (!ENABLE_COMMENTS) return;
    const d = e && e.detail;
    if (!d || typeof d.lng !== 'number' || typeof d.lat !== 'number') return;
    this.newCommentCoords = { lng: d.lng, lat: d.lat };
    if (this.popups) {
      this.popups.searchResultPopup.off('close', this._onSearchResultPopupClosed);
      this.popups.closeAllPopups();
    }
    this.showCommentModal();
  }

  showCommentModal() {
    this.setState({
      showCommentModal: true,
      showCommentCursor: false,
    });
  }

  hideCommentModal() {
    this.setState({
      showCommentModal: false,
    });
  }

  afterCommentCreate() {
    Analytics.event('new_comment');

    this.hideCommentModal();
    // Bypass the CDN cache so the poster sees their own comment immediately.
    this.initCommentsLayer({ fresh: true });
  }

  onMapMoveEnded() {
    this.syncMapState();
    this.bicing?.syncOsm();
  }

  syncMapState() {
    const center = this.map.getCenter();
    const ret = {
      lat: center.lat,
      lng: center.lng,
      zoom: this.map.getZoom(),
    };

    // Position-only sync (pan/zoom) is high-frequency. Route it through a
    // dedicated callback that updates the URL WITHOUT triggering a React
    // re-render of the heavy map subtree (see App.onMapPositionChange).
    if (this.props.onMapPositionChange) {
      this.props.onMapPositionChange(ret);
    } else {
      this.props.onMapMoved(ret);
    }
  }

  convertFilterToMapboxFilter(l) {
    const anyMatch = [
      'any',
      ...l.filters.map((f) =>
        typeof f[0] === 'string'
          ? ['==', ['get', f[0]], f[1]]
          : ['all', ...f.map((f2) => ['==', ['get', f2[0]], f2[1]])]
      ),
    ];
    if (!l.except?.length) return anyMatch;
    return ['all', anyMatch, ...l.except.map((pair) => ['!=', ['get', pair[0]], pair[1]])];
  }

  getLayerUnderneathName(map) {
    return map.getLayer('road-label-small')
      ? 'road-label-small'
      : map.getLayer('road-label')
        ? 'road-label'
        : '';
  }

  /**
   * Clean mode: hide map-supplied symbol layers that render text (streets, places, POIs, etc.), not CicloMapa data.
   * When clean mode is off, restore each layer’s original visibility from the style.
   */
  applyCleanModeBasemapLabels() {
    const map = this.map;
    if (!map?.getStyle) return;
    const style = map.getStyle();
    const styleLayers = style?.layers;
    if (!styleLayers) return;

    if (!this.basemapTextLayerDefaultVisibility) {
      const defaults = new JsMap();
      for (const layer of styleLayers) {
        if (layer.type !== 'symbol') continue;
        if (CICLOMAPA_DATA_SOURCES.has(layer.source)) continue;
        const textField = layer.layout && layer.layout['text-field'];
        if (textField === undefined || textField === '' || textField === false) continue;
        const v = layer.layout && layer.layout.visibility;
        defaults.set(layer.id, v === 'none' ? 'none' : 'visible');
      }
      this.basemapTextLayerDefaultVisibility = defaults;
    }

    const hide = Boolean(this.props.cleanMode);
    for (const layer of styleLayers) {
      if (layer.type !== 'symbol') continue;
      if (CICLOMAPA_DATA_SOURCES.has(layer.source)) continue;
      const textField = layer.layout && layer.layout['text-field'];
      if (textField === undefined || textField === '' || textField === false) continue;
      if (!map.getLayer(layer.id)) continue;
      const target = hide
        ? 'none'
        : (this.basemapTextLayerDefaultVisibility.get(layer.id) ?? 'visible');
      try {
        map.setLayoutProperty(layer.id, 'visibility', target);
      } catch {
        // ignore
      }
    }
  }

  initPOILayerForSource(l, sourceId, layerSuffix = PMTILES_LAYER_SUFFIX) {
    if (!this.map.getSource(sourceId)) return;

    const filters = this.convertFilterToMapboxFilter(l);

    const sourceLayer = PMTILES_SOURCE_LAYER;
    const layerId = l.id + layerSuffix;
    if (this.map.getLayer(layerId) || this.map.getLayer(layerId + 'circles')) return;

    const layerUnderneathName = this.getLayerUnderneathName(this.map);
    const bicingOsmMode = ENABLE_BICING_LIVE && l.name === 'Estações';
    const withCircleOpacity = (expr) => (bicingOsmMode ? circleOpacityWithBicing(expr) : expr);
    const withSymbolOpacity = (expr) => (bicingOsmMode ? symbolOpacityWithBicing(expr) : expr);

    // Circles (lower zoom levels)
    this.map.addLayer(
      {
        id: layerId + 'circles',
        name: l.name,
        source: sourceId,
        'source-layer': sourceLayer,
        filter: filters,
        description: l.description,
        type: 'circle',
        maxzoom: l.zoomThreshold,
        paint: {
          'circle-radius': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            12,
            IS_MOBILE ? 1 : 2,
            15,
            4,
          ],
          'circle-color': adjustColorBrightness(
            l.style.textColor,
            this.props.isDarkMode ? 0.2 : 0.2
          ),
          'circle-stroke-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, 0.5, 15, 2],
          'circle-opacity': withCircleOpacity([
            'case',
            ['boolean', ['feature-state', 'hover'], false],
            0.7,
            1.0,
          ]),
          'circle-stroke-opacity': withCircleOpacity(1),
          'circle-stroke-color': this.props.isDarkMode
            ? MAP_COLORS.DARK.STROKE
            : MAP_COLORS.LIGHT.STROKE,
        },
      },
      layerUnderneathName
    );

    // Polygons for area POIs (e.g. bike parkings)
    this.map.addLayer({
      id: layerId + 'polygon',
      name: l.name,
      source: sourceId,
      'source-layer': sourceLayer,
      filter: filters,
      description: l.description,
      type: 'fill',
      paint: {
        'fill-color': adjustColorBrightness(l.style.textColor, this.props.isDarkMode ? -0.1 : 0.2),
        'fill-opacity': withSymbolOpacity(0.2),
      },
      // }, layerUnderneathName); // This one should be on TOP of the rest!
    });

    // Icons (higher zoom levels)
    this.map.addLayer({
      id: layerId,
      name: l.name,
      type: 'symbol',
      source: sourceId,
      'source-layer': sourceLayer,
      filter: filters,
      description: l.description,
      minzoom: l.zoomThreshold,
      layout: {
        'text-field': l.name !== 'Estações' ? ['get', 'name'] : '',
        'text-font': ['IBM Plex Sans Medium'],
        'text-letter-spacing': 0.05,
        'text-max-width': 8,
        'icon-size': 0.5,
        'text-size': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 10, 18, 14],
        'text-variable-anchor': ['top'],
        'icon-padding': 0,
        'icon-offset': [0, -14],
        'text-offset': [0, 0.5],
        'icon-allow-overlap': true,
        'icon-image': this.props.isDarkMode ? `${l.icon}` : `${l.icon}--light`,
      },
      paint: {
        'icon-occlusion-opacity': 1,
        'text-occlusion-opacity': 1,
        'text-color': l.style.textColor || 'white',
        'text-halo-width': 1,
        'text-opacity': withSymbolOpacity([
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          0.7,
          1.0,
        ]),
        'icon-opacity': withSymbolOpacity([
          'case',
          ['boolean', ['feature-state', 'hover'], false],
          0.7,
          1.0,
        ]),
        'text-halo-color': this.props.isDarkMode ? MAP_COLORS.DARK.HALO : MAP_COLORS.LIGHT.HALO,
      },
      // }, layerUnderneathName); // This one should be on TOP of the rest!
    });

    // Interactions
    const self = this;

    const isSuppressed = (feature) =>
      bicingOsmMode &&
      isOsmFeatureSuppressedForBicing(self.map, feature, {
        sourceId,
        sourceLayer,
        zoomThreshold: l.zoomThreshold,
      });

    // Helper function to handle POI interactions
    const handlePOIInteraction = (e, interactionType) => {
      if (e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD) {
        return;
      }

      if (self.props.isInRouteMode) {
        return;
      }

      const clearHoveredPoi = () => {
        if (self.hoveredPOI == null) return;
        self.map.setFeatureState(
          {
            source: sourceId,
            sourceLayer: sourceLayer,
            id: self.hoveredPOI,
          },
          { hover: false }
        );
      };

      if (interactionType === 'mouseenter' && e.features.length > 0) {
        const feature = e.features.find((f) => !isSuppressed(f));
        if (!feature) return;
        const featureId = feature.id ?? feature.properties?.id ?? feature.properties?.['@id'];
        if (featureId == null) return;

        self.map.getCanvas().style.cursor = 'pointer';
        clearHoveredPoi();
        self.hoveredPOI = featureId;
        self.map.setFeatureState(
          {
            source: sourceId,
            sourceLayer: sourceLayer,
            id: featureId,
          },
          { hover: true }
        );
      } else if (interactionType === 'mouseleave') {
        if (self.hoveredPOI != null) {
          self.map.getCanvas().style.cursor = '';
          clearHoveredPoi();
        }
        self.hoveredPOI = null;
      } else if (interactionType === 'click') {
        if (!e.features.length) return;
        const feature = e.features.find((f) => !isSuppressed(f));
        if (!feature) return;
        clearHoveredPoi();
        self.hoveredPOI = null;
        const clickEvent = { ...e, features: [feature], lngLat: e.lngLat };
        self.popups.showPOIPopup(clickEvent, iconsMap[l.icon + '-2x'], l.icon);
        self.focusFeatureOnMobile(feature);
      }
    };

    // Add interactions for circles layer (lower zoom levels)
    this.map.on('mouseenter', layerId + 'circles', (e) => handlePOIInteraction(e, 'mouseenter'));
    this.map.on('mouseleave', layerId + 'circles', (e) => handlePOIInteraction(e, 'mouseleave'));
    this.map.on('click', layerId + 'circles', (e) => handlePOIInteraction(e, 'click'));

    // Add interactions for symbols layer (higher zoom levels)
    this.map.on('mouseenter', layerId, (e) => handlePOIInteraction(e, 'mouseenter'));
    this.map.on('mouseleave', layerId, (e) => handlePOIInteraction(e, 'mouseleave'));
    this.map.on('click', layerId, (e) => handlePOIInteraction(e, 'click'));
  }

  initBoundaryLayer() {
    // Deferred GeoJSON can resolve before the style is ready, and addSource() would
    // throw. initLayers() calls this again once the map is loaded.
    if (!this.map || !this.map.isStyleLoaded()) {
      return;
    }

    if (this.map.getLayer('boundary-mask')) this.map.removeLayer('boundary-mask');
    if (this.map.getSource('boundaryMaskSrc')) this.map.removeSource('boundaryMaskSrc');
    if (this.map.getLayer('boundary-layer-halo')) this.map.removeLayer('boundary-layer-halo');
    if (this.map.getLayer('boundary-layer')) this.map.removeLayer('boundary-layer');
    if (this.map.getSource('boundaryLineSrc')) this.map.removeSource('boundaryLineSrc');

    // About modal loads the same city file for its stats, but the mask is only
    // for the analytics sidebar. Also skip in route mode: metro ODs aren't tied
    // to one municipality, so the city vignette is misleading.
    const showBoundary = this.props.shouldShowCityBoundary
      ? this.props.shouldShowCityBoundary()
      : this.props.needsCityGeoJsonContext?.();
    if (!ENABLE_BOUNDARY_LAYER || !showBoundary || this.props.isInRouteMode) {
      return;
    }

    const isDarkMode = this.props.isDarkMode;
    const boundaryLineColor = isDarkMode ? MAP_COLORS.DARK.BOUNDARY : MAP_COLORS.LIGHT.BOUNDARY;

    const boundaryFeatures = (this.props.data?.features || []).filter(
      (f) => f.properties?.boundary === 'administrative'
    );

    let boundary;
    for (const adminLevel of ['8', '7', '9', '10', '6']) {
      boundary = boundaryFeatures.find(
        (f) => String(f.properties?.admin_level || '') === adminLevel
      );
      if (boundary) break;
    }
    if (!boundary) {
      boundary = boundaryFeatures[0];
    }

    if (!boundary) {
      if (this.map.getLayer('boundary-layer')) this.map.removeLayer('boundary-layer');
      if (this.map.getSource('boundaryLineSrc')) this.map.removeSource('boundaryLineSrc');
      return;
    }

    // Outer ring(s) of the boundary polygon, reused below both for the dashed line and
    // as holes cut into a world-covering mask. OSM boundary relations are assembled
    // from ways and can come back broken (open ring, missing segment) when the
    // Overpass query is incomplete — an invalid hole isn't rejected by the fill
    // renderer, it's just skipped, which paints the mask across the *whole* map
    // instead of just outside the city. Treat anything but a proper closed ring
    // (4+ points, first === last) as "no boundary data" rather than risk that.
    let rawRings = [];
    if (boundary.geometry?.type === 'Polygon') {
      rawRings = [boundary.geometry.coordinates?.[0]];
    } else if (boundary.geometry?.type === 'MultiPolygon') {
      rawRings = (boundary.geometry.coordinates || []).map((poly) => poly?.[0]);
    }
    const outerRings = rawRings.filter((ring) => {
      if (!Array.isArray(ring) || ring.length < 4) return false;
      const first = ring[0];
      const last = ring[ring.length - 1];
      return (
        Array.isArray(first) && Array.isArray(last) && first[0] === last[0] && first[1] === last[1]
      );
    });

    if (outerRings.length === 0) {
      if (this.map.getLayer('boundary-layer')) this.map.removeLayer('boundary-layer');
      if (this.map.getSource('boundaryLineSrc')) this.map.removeSource('boundaryLineSrc');
      return;
    }

    const lineGeometry =
      outerRings.length === 1
        ? { type: 'LineString', coordinates: outerRings[0] }
        : { type: 'MultiLineString', coordinates: outerRings };

    const boundaryLineData = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: boundary.properties,
          geometry: lineGeometry,
        },
      ],
    };

    const beforeRouteLayer = this.map.getLayer('route-padding-selected')
      ? 'route-padding-selected'
      : this.map.getLayer('route-paddings-unselected')
        ? 'route-paddings-unselected'
        : undefined;

    // Dark mask: a world-covering polygon with the city boundary punched out as a
    // hole, so everything outside the city reads as dimmed rather than highlighted.
    const maskData = {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [-180, -90],
                [180, -90],
                [180, 90],
                [-180, 90],
                [-180, -90],
              ],
              ...outerRings,
            ],
          },
        },
      ],
    };

    this.map.addSource('boundaryMaskSrc', {
      type: 'geojson',
      data: maskData,
    });

    this.map.addLayer(
      {
        id: 'boundary-mask',
        type: 'fill',
        source: 'boundaryMaskSrc',
        paint: {
          'fill-color': '#000000',
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0, 12, isDarkMode ? 0.45 : 0.25],
        },
      },
      beforeRouteLayer
    );

    this.map.addSource('boundaryLineSrc', {
      type: 'geojson',
      data: boundaryLineData,
    });

    this.map.addLayer(
      {
        id: 'boundary-layer',
        type: 'line',
        source: 'boundaryLineSrc',
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
        },
        paint: {
          'line-color': boundaryLineColor,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 2, 14, 1],
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 9, 0.5, 15, 1],
          'line-dasharray': [1.5, 2.5],
        },
      },
      beforeRouteLayer
    );
  }

  // Boundary mask (disabled) — dims everything outside the city polygon.
  // updateBoundaryMask() {
  //   const removeBoundaryLayers = () => {
  //     if (this.map.getLayer('boundary-mask')) this.map.removeLayer('boundary-mask');
  //     if (this.map.getSource('boundaryMaskSrc')) this.map.removeSource('boundaryMaskSrc');
  //     if (this.map.getLayer('boundary-layer')) this.map.removeLayer('boundary-layer');
  //     if (this.map.getSource('boundaryLineSrc')) this.map.removeSource('boundaryLineSrc');
  //   };
  //
  //   if (!this.map || !this.props.data?.features?.length) {
  //     removeBoundaryLayers();
  //     return;
  //   }
  //
  //   const isStyleLoaded = this.map.isStyleLoaded();
  //   if (!isStyleLoaded) {
  //     const retryWhenReady = () => {
  //       if (this.map && this.map.isStyleLoaded() && this.props.data?.features?.length) {
  //         this.updateBoundaryMask();
  //       } else {
  //         removeBoundaryLayers();
  //       }
  //     };
  //     this.map.once('load', retryWhenReady);
  //     this.map.once('idle', retryWhenReady);
  //     return;
  //   }
  //
  //   const boundaryFeatures = this.props.data.features.filter(
  //     (f) => f.properties?.boundary === 'administrative'
  //   );
  //
  //   const boundary =
  //     boundaryFeatures.find((f) => {
  //       const adminLevel = String(f.properties?.admin_level || '');
  //       return ['6', '7', '8', '9', '10'].includes(adminLevel);
  //     }) || boundaryFeatures[0];
  //
  //   if (!boundary) {
  //     removeBoundaryLayers();
  //     return;
  //   }
  //
  //   this.initBoundaryLineLayer(boundary);
  //
  //   let innerRings = [];
  //   if (boundary.geometry.type === 'Polygon') {
  //     const outerRing = boundary.geometry.coordinates[0];
  //     if (outerRing && outerRing.length > 0) {
  //       innerRings.push(outerRing);
  //     }
  //   } else if (boundary.geometry.type === 'MultiPolygon') {
  //     for (const polygon of boundary.geometry.coordinates) {
  //       const outerRing = polygon?.[0];
  //       if (outerRing && outerRing.length > 0) {
  //         innerRings.push(outerRing);
  //       }
  //     }
  //   } else {
  //     removeBoundaryLayers();
  //     return;
  //   }
  //
  //   if (innerRings.length === 0) {
  //     removeBoundaryLayers();
  //     return;
  //   }
  //
  //   const maskData = {
  //     type: 'FeatureCollection',
  //     features: [
  //       {
  //         type: 'Feature',
  //         geometry: {
  //           type: 'Polygon',
  //           coordinates: [
  //             [
  //               [-180, -90],
  //               [180, -90],
  //               [180, 90],
  //               [-180, 90],
  //               [-180, -90],
  //             ],
  //             ...innerRings,
  //           ],
  //         },
  //       },
  //     ],
  //   };
  //
  //   if (!this.map.getSource('boundaryMaskSrc')) {
  //     this.map.addSource('boundaryMaskSrc', { type: 'geojson', data: maskData });
  //     this.map.addLayer({
  //       id: 'boundary-mask',
  //       type: 'fill',
  //       source: 'boundaryMaskSrc',
  //       paint: {
  //         'fill-color': '#000000',
  //         'fill-opacity': [
  //           'interpolate',
  //           ['linear'],
  //           ['zoom'],
  //           10,
  //           0,
  //           14,
  //           this.props.isDarkMode ? 0.3 : 0.15,
  //         ],
  //       },
  //     });
  //   } else {
  //     this.map.getSource('boundaryMaskSrc').setData(maskData);
  //   }
  // }
  //
  // initBoundaryLineLayer(boundary) {
  //   const boundaryLineData = {
  //     type: 'FeatureCollection',
  //     features: [boundary],
  //   };
  //
  //   if (!this.map.getSource('boundaryLineSrc')) {
  //     this.map.addSource('boundaryLineSrc', {
  //       type: 'geojson',
  //       data: boundaryLineData,
  //     });
  //
  //     this.map.addLayer({
  //       id: 'boundary-layer',
  //       type: 'line',
  //       source: 'boundaryLineSrc',
  //       paint: {
  //         'line-color': this.props.isDarkMode ? '#FFFFFF' : '#000000',
  //         'line-dasharray': [1, 1],
  //         'line-width': 1,
  //         'line-opacity': this.props.isDarkMode ? 0.5 : 0.1,
  //       },
  //     });
  //   } else {
  //     this.map.getSource('boundaryLineSrc').setData(boundaryLineData);
  //   }
  // }

  focusFeatureOnMobile(feature) {
    if (!IS_MOBILE || !this.map) {
      return;
    }

    const geom = feature?.geometry;
    if (geom?.type !== 'Point' || !Array.isArray(geom.coordinates)) {
      return;
    }

    const [lng, lat] = geom.coordinates;
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return;
    }

    this.map.easeTo({
      center: [lng, lat],
      zoom: 17,
      padding: { bottom: 50 },
    });
  }

  initCyclepathLayerForSource(l, sourceId, layerSuffix = PMTILES_LAYER_SUFFIX) {
    if (!this.map.getSource(sourceId)) return;

    const filters = this.convertFilterToMapboxFilter(l);

    const layerUnderneathName = this.getLayerUnderneathName(this.map);
    const self = this;

    const sourceLayer = PMTILES_SOURCE_LAYER;
    const interactiveLayerId = l.id + '--interactive' + layerSuffix;
    const normalLayerId = l.id + layerSuffix;
    const routesActiveLayerId = l.id + '--routes-active' + layerSuffix;
    if (this.map.getLayer(normalLayerId) || this.map.getLayer(interactiveLayerId)) return;

    const dashedLineStyle = { 'line-dasharray': [1, 1] };
    // const dashedLineStyle = {
    //     'line-dasharray': [
    //         "step",
    //         ["zoom"],
    //         ["literal", [0.5, 1]],
    //         15,
    //         ["literal", [1.75, 1]],
    //         16,
    //         ["literal", [1, 0.75]],
    //         17,
    //         ["literal", [1, 0.5]]
    //     ]
    // };

    // Interactive layer is wider than the actual layer to improve usability
    this.map.addLayer(
      {
        id: interactiveLayerId,
        type: 'line',
        source: sourceId,
        'source-layer': sourceLayer,
        filter: filters,
        paint: {
          'line-opacity': [
            'case',
            ['boolean', ['feature-state', 'selected'], false],
            1, // Selected
            0,
          ],
          'line-offset': this.props.laneSideOffsetEnabled
            ? buildLaneSideLineOffset(l.style.lineWidth)
            : 0,
          'line-color': adjustColorBrightness(
            l.style.lineColor,
            this.props.isDarkMode ? -0.7 : 0.7
          ),
          'line-width': 20,
        },
        layout: {
          'line-elevation-reference': 'ground',
        },
      },
      layerUnderneathName
    );

    this.map.addLayer(
      {
        id: normalLayerId,
        type: 'line',
        source: sourceId,
        'source-layer': sourceLayer,
        name: l.name,
        description: l.description,
        filter: filters,
        paint: {
          'line-occlusion-opacity': 1,
          'line-color': [
            'case',
            ['boolean', ['feature-state', 'selected'], false],
            adjustColorBrightness(l.style.lineColor, this.props.isDarkMode ? 0.1 : -0.1, 'hsl'), // Selected
            [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              adjustColorBrightness(l.style.lineColor, this.props.isDarkMode ? -0.3 : 0.3), // Hover
              adjustColorBrightness(l.style.lineColor, this.props.isDarkMode ? 0.0 : -0.1, 'hsl'), // Default
            ],
          ],
          'line-offset': this.props.laneSideOffsetEnabled
            ? buildLaneSideLineOffset(l.style.lineWidth)
            : 0,
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            10,
            Math.max(1, l.style.lineWidth / LOW_ZOOM_WIDTH_DIVISOR),
            18,
            l.style.lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER,
          ],
          ...(l.style.lineStyle === 'dashed' && dashedLineStyle),
        },
        layout: {
          'line-elevation-reference': 'ground',
          ...(l.style.lineStyle === 'dashed' ? {} : { 'line-join': 'round', 'line-cap': 'round' }),
        },
      },
      layerUnderneathName
    );

    const arrowLayerId = normalLayerId + '--arrows';
    const arrowBase = arrowIconsByLayer[l.name];
    const useSdf = !arrowBase;
    const arrowIconName = useSdf
      ? 'arrowSdf'
      : this.props.isDarkMode
        ? arrowBase
        : `${arrowBase}--light`;

    this.map.addLayer(
      {
        id: arrowLayerId,
        type: 'symbol',
        source: sourceId,
        'source-layer': sourceLayer,
        filter: filters,
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'symbol-spacing': ['interpolate', ['exponential', 1.5], ['zoom'], 12, 20, 16, 80],
          'icon-image': arrowIconName,
          'icon-size': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            10,
            (Math.max(1, l.style.lineWidth / LOW_ZOOM_WIDTH_DIVISOR) / 32) * (useSdf ? 1 : 0.5),
            18,
            ((l.style.lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER) / 24) * (useSdf ? 1 : 0.5),
          ],
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
          'icon-padding': 4,
          'icon-offset': this.props.laneSideOffsetEnabled ? buildLaneSideIconOffset() : [0, 0],
        },
        paint: {
          'icon-occlusion-opacity': 1,
          ...(useSdf && {
            'icon-color': adjustColorBrightness(
              l.style.lineColor,
              this.props.isDarkMode ? 0.0 : -0.1,
              'hsl'
            ),
            'icon-halo-width': 1,
            'icon-halo-blur': 0,
            'icon-halo-color': this.props.isDarkMode
              ? MAP_COLORS.DARK.HALO
              : MAP_COLORS.LIGHT.ICON_HALO,
          }),
          'icon-opacity': [
            'case',
            ['==', ['get', 'oneway:bicycle'], 'no'],
            0,
            ['==', ['get', 'oneway:bicycle'], 'yes'],
            ['case', ['boolean', ['feature-state', 'hover'], false], 0.7, 1],
            ['==', ['get', 'oneway'], 'no'],
            0,
            ['==', ['get', 'oneway'], 'yes'],
            ['case', ['boolean', ['feature-state', 'hover'], false], 0.7, 1],
            0,
          ],
        },
      },
      layerUnderneathName
    );

    // Muted duplicate of the cycling layer shown only while routes are displayed.
    // Differences from the normal layer above:
    //   - Single flat color (no hover/selected states) derived from the Ciclovia base color
    //   - Dimmed brightness so route lines remain the visual focus
    //   - Thinner at low zoom (ROUTES_ACTIVE_LOW_ZOOM_WIDTH_DIVISOR vs LOW_ZOOM_WIDTH_DIVISOR)
    //   - No line-offset for cycleway lanes
    //   - Starts hidden; toggled visible by updateLayerVisibility() when hasRoutes is true
    this.map.addLayer(
      {
        id: routesActiveLayerId,
        type: 'line',
        source: sourceId,
        'source-layer': sourceLayer,
        name: l.name + ' (Routes Active)',
        description: l.description,
        filter: filters,
        paint: {
          'line-occlusion-opacity': 1,
          'line-color': adjustColorBrightness(
            this.props.layers.find((layer) => layer.name === 'Ciclovia').style.lineColor,
            this.props.isDarkMode ? -0.6 : 0.5
          ),
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            10,
            Math.max(1, l.style.lineWidth / ROUTES_ACTIVE_LOW_ZOOM_WIDTH_DIVISOR),
            18,
            l.style.lineWidth * ROUTES_ACTIVE_HIGH_ZOOM_WIDTH_MULTIPLIER,
          ],
          ...(l.style.lineStyle === 'dashed' && dashedLineStyle),
        },
        layout: {
          'line-elevation-reference': 'ground',
          ...(l.style.lineStyle === 'dashed' ? {} : { 'line-join': 'round', 'line-cap': 'round' }),
          visibility: 'none',
        },
      },
      layerUnderneathName
    );

    this.map.on('click', interactiveLayerId, (e) => {
      if (e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD) {
        return;
      }
      if (!e.features?.length) return;

      // Disable cyclepath clicks when in route mode
      if (self.props.isInRouteMode) {
        return;
      }

      if (self.selectedCycleway) {
        try {
          self.map.setFeatureState(
            { source: sourceId, sourceLayer: sourceLayer, id: self.selectedCycleway },
            { selected: false }
          );
        } catch (err) {}
      }
      self.selectedCycleway = e.features[0].id;
      try {
        self.map.setFeatureState(
          { source: sourceId, sourceLayer: sourceLayer, id: self.selectedCycleway },
          {
            selected: true,
            ...(self.hoveredCycleway === self.selectedCycleway ? { hover: true } : {}),
          }
        );
      } catch (err) {}

      const layer = self.props.layers.find((l) => l.id === e.features[0].layer.id.split('--')[0]);
      // MapPopups reads the clicked feature's source; extra sourceId arg is ignored.
      self.popups.showCyclewayPopup(e, layer);
      if (IS_MOBILE && e.features && e.features[0]) {
        const bb = turfBbox(e.features[0]); // [minX, minY, maxX, maxY]
        const bounds = new mapboxgl.LngLatBounds([bb[0], bb[1]], [bb[2], bb[3]]);
        self.map.fitBounds(bounds, {
          padding: { top: 150, bottom: 300, left: 100, right: 100 },
        });
      }
      e.originalEvent.preventDefault();
    });

    // Since these structures are contiguous we need to use mousemove instead of mouseenter/mouseleave
    this.map.on('mousemove', interactiveLayerId, (e) => {
      if (e.features.length > 0) {
        if (
          e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD ||
          self.hoveredCycleway === e.features[0].id ||
          self.props.isInRouteMode
        ) {
          return;
        }

        self.map.getCanvas().style.cursor = 'pointer';

        if (self.hoveredCycleway) {
          self.map.setFeatureState(
            {
              source: sourceId,
              sourceLayer: sourceLayer,
              id: self.hoveredCycleway,
            },
            { hover: false }
          );
        }

        self.hoveredCycleway = e.features[0].id;
        self.hoveredCyclewayLayerId = interactiveLayerId;
        self.map.setFeatureState(
          {
            source: sourceId,
            sourceLayer: sourceLayer,
            id: self.hoveredCycleway,
          },
          { hover: true }
        );
      }
    });

    this.map.on('mouseleave', interactiveLayerId, () => {
      console.debug('mouseleave', interactiveLayerId);
      if (self.hoveredCyclewayLayerId !== interactiveLayerId) return;
      if (self.hoveredCycleway) {
        self.map.setFeatureState(
          {
            source: sourceId,
            sourceLayer: sourceLayer,
            id: self.hoveredCycleway,
          },
          { hover: false }
        );

        self.map.getCanvas().style.cursor = '';
      }
      self.hoveredCycleway = null;
      self.hoveredCyclewayLayerId = null;
    });
  }

  async initCommentsLayer({ fresh = false } = {}) {
    const self = this;

    let commentsData;
    try {
      commentsData = await this.airtableDatabase.getComments({ fresh });
    } catch (err) {
      console.warn('Failed to load comments', err);
      // Keep whatever is already on the map; a transient failure
      // after create/refresh should not blank the layer.
      return;
    }

    if (this.state.comments.length > 0) {
      this.state.comments.forEach((c) => {
        if (c.marker) {
          c.marker.remove();
        }
      });

      if (this.map.getLayer('comentarios')) {
        this.map.removeLayer('comentarios');
      }
    }

    this.setState(commentsData, () => {
      if (this.state.comments.length > 0) {
        this.map.getSource('commentsSrc').setData({
          type: 'FeatureCollection',
          features: this.state.comments.map((c) => {
            return {
              type: 'Feature',
              geometry: {
                type: 'Point',
                coordinates: c.fields.latlong.split(',').reverse(),
              },
              properties: c.fields,
            };
          }),
        });

        this.map.addLayer({
          id: 'comentarios',
          type: 'symbol',
          source: 'commentsSrc',
          minzoom: MAP_AUTOCHANGE_AREA_ZOOM_THRESHOLD,
          layout: {
            visibility: this.props.cleanMode ? 'none' : 'visible',
            'icon-image': this.props.isDarkMode ? 'commentIcon' : 'commentIcon--light',
            'icon-size': [
              'interpolate',
              ['exponential', 1.5],
              ['zoom'],
              8,
              0,
              COMMENTS_ZOOM_THRESHOLD,
              0.5,
            ],
            'icon-allow-overlap': ['step', ['zoom'], false, COMMENTS_ZOOM_THRESHOLD, true],
          },
          paint: {
            'icon-occlusion-opacity': 1,
            'icon-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.8, 1],
          },
        });

        // Interactions

        this.map.on('mouseenter', 'comentarios', (e) => {
          // if (e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD) {
          //   return;
          // }
          if (e.features.length > 0) {
            // Disable comment hover effects when in route mode
            if (self.props.isInRouteMode) {
              return;
            }
            self.map.getCanvas().style.cursor = 'pointer';

            if (self.hoveredComment) {
              self.map.setFeatureState(
                {
                  source: 'commentsSrc',
                  id: self.hoveredComment,
                },
                { hover: false }
              );
            }
            self.hoveredComment = e.features[0].id;
            self.map.setFeatureState(
              {
                source: 'commentsSrc',
                id: self.hoveredComment,
              },
              { hover: true }
            );
          }
        });

        this.map.on('mouseleave', 'comentarios', (e) => {
          if (self.hoveredComment) {
            // && !self.selectedCycleway) {
            self.map.getCanvas().style.cursor = '';

            self.map.setFeatureState(
              {
                source: 'commentsSrc',
                id: self.hoveredComment,
              },
              { hover: false }
            );
          }
          self.hoveredComment = null;
        });

        this.map.on('click', 'comentarios', (e) => {
          // if (e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD) {
          //   return;
          // }
          if (!e.features?.length) return;

          // Disable comment clicks when in route mode
          if (self.props.isInRouteMode) {
            return;
          }
          self.popups.showCommentPopup(e);
          self.focusFeatureOnMobile(e.features[0]);
        });

        self.updateLayerVisibility();
        self.applyCleanModeBasemapLabels();
      }
    });
  }

  // Resolves once the style can accept sources/layers — immediately if the style is
  // already loaded, otherwise on the next `styledata`. Shared by data-source setup
  // and post-style-load initialization so the isStyleLoaded()/styledata dance lives
  // in one place instead of being re-implemented per call site.
  awaitStyleReady() {
    return new Promise((resolve) => {
      if (this.map.isStyleLoaded()) {
        resolve();
      } else {
        this.map.once('styledata', resolve);
      }
    });
  }

  activePmtilesKind() {
    return this.props.mapPmtilesKind || PMTILES_COMPARE_KIND.z13;
  }

  activePmtilesPocRegion() {
    return this.props.mapPmtilesPocRegion || PMTILES_POC_REGION.off;
  }

  activePmtilesLayerSuffix() {
    return pmtilesLayerSuffixForKind(this.activePmtilesKind());
  }

  filenameForActivePmtilesKind(kind) {
    return filenameForMapPmtilesKind(kind, this.activePmtilesPocRegion());
  }

  removePmtilesCompareLayersForKind(kind) {
    if (!this.map || !Array.isArray(this.props.layers)) return;
    const suffix = pmtilesLayerSuffixForKind(kind);
    this.props.layers.forEach((layer) => {
      if (!layer?.id) return;
      const ids =
        layer.type === 'poi'
          ? [layer.id + suffix + 'circles', layer.id + suffix, layer.id + suffix + 'polygon']
          : [
              layer.id + '--interactive' + suffix,
              layer.id + suffix,
              layer.id + '--routes-active' + suffix,
              layer.id + suffix + '--arrows',
            ];
      ids.forEach((id) => {
        if (this.map.getLayer(id)) this.map.removeLayer(id);
      });
    });
  }

  async initializeDataSources() {
    await this.awaitStyleReady();

    if (USE_PMTILES_SOURCE) {
      const PMTILES_BASE_URL = process.env.REACT_APP_PMTILES_URL;
      const defaultKind = this.activePmtilesKind();
      const defaultFilename = this.filenameForActivePmtilesKind(defaultKind);
      const pmtilesLoadToken = startDataLoad('pmtiles', 'PMTiles', { file: defaultFilename });

      try {
        if (!PMTILES_BASE_URL) {
          throw new Error('REACT_APP_PMTILES_URL is not set; skipping PMTiles source.');
        }

        // Keep every compare archive as its own source so toggles only flip layer visibility.
        MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
          const sourceId = pmtilesSourceIdForKind(kind);
          if (this.map.getSource(sourceId)) return;
          const url = PMTILES_BASE_URL + this.filenameForActivePmtilesKind(kind);
          console.log('Loading PMTiles compare source:', kind, url);
          this.map.addSource(sourceId, {
            type: 'vector',
            url,
            // osmtogeojson writes `properties.id` as "way/123"; use it as the feature id so
            // hover/selected feature-state and popups work across tiles.
            promoteId: 'id',
          });
        });

        this.pmtilesLoadedSuccessfully = true;

        const defaultSourceId = pmtilesSourceIdForKind(defaultKind);
        const onSourceData = (e) => {
          if (e.sourceId === defaultSourceId && e.isSourceLoaded) {
            this.map.off('sourcedata', onSourceData);
            this.map.off('error', onPmtilesError);
            finishDataLoad('pmtiles', {
              token: pmtilesLoadToken,
              meta: { file: defaultFilename },
            });
          }
        };
        const onPmtilesError = (e) => {
          if (e.sourceId === defaultSourceId) {
            this.map.off('sourcedata', onSourceData);
            this.map.off('error', onPmtilesError);
            finishDataLoad('pmtiles', {
              token: pmtilesLoadToken,
              error: e.error,
              meta: { file: defaultFilename },
            });
          }
        };
        this.map.on('sourcedata', onSourceData);
        this.map.on('error', onPmtilesError);
      } catch (error) {
        console.error('Error setting up PMTiles source:', error);
        this.pmtilesLoadedSuccessfully = false;
        finishDataLoad('pmtiles', {
          token: pmtilesLoadToken,
          error,
          meta: { file: defaultFilename },
        });
      }
    }
  }

  // isPmtilesAvailable() {
  //     console.debug('pmtilesLoadedSuccessfully = ', this.pmtilesLoadedSuccessfully);
  //     if (this.pmtilesLoadedSuccessfully === undefined) {
  //         console.error('PmTiles loaded successfully status is undefined, this should not happen');
  //     }
  //     return this.pmtilesLoadedSuccessfully === true;
  // }

  // Layers need to be initialized in the paint order
  // Afterwards their data can be updated safely without messing up the order
  async initGeojsonLayers(layers) {
    const map = this.map;

    if (this.layersInitialized) {
      console.warn('Map layers already initialized.');
      return;
    }

    await this.initializeDataSources();

    if (!map.getSource('commentsSrc')) {
      map.addSource('commentsSrc', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
        generateId: true,
      });
    }

    if (!map.getSource('favoritesSrc')) {
      map.addSource('favoritesSrc', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }

    // layers.json is ordered from most to least important, but we
    //   want the most important ones to be on top so we add in reverse.
    // Slice is used here to don't destructively reverse the original array.
    if (this.pmtilesLoadedSuccessfully) {
      // One layer stack per compare archive; swapPmtilesArchive only toggles visibility.
      MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
        const sourceId = pmtilesSourceIdForKind(kind);
        const layerSuffix = pmtilesLayerSuffixForKind(kind);
        layers
          .slice()
          .reverse()
          .forEach((l) => {
            if (!l.type || l.type === 'way') {
              this.initCyclepathLayerForSource(l, sourceId, layerSuffix);
            } else if (l.type === 'poi' && l.filters) {
              this.initPOILayerForSource(l, sourceId, layerSuffix);
            }
          });
      });
      this.warmComparePmtilesArchives();
    }

    this.layersInitialized = true;

    if (map.getLayer('mapbox-satellite')) {
      map.setLayoutProperty(
        'mapbox-satellite',
        'visibility',
        this.props.showSatellite ? 'visible' : 'none'
      );
    }
  }

  createRouteLayerSet(map, sourceId, layerType) {
    const suffix = layerType === 'top' ? '-selected' : 's-unselected';

    const layerUnderneathName = this.getLayerUnderneathName(map);
    const isUnselected = layerType !== 'top';
    const isLightMode = !this.props.isDarkMode;

    const paddingLayer = {
      id: `route-padding${suffix}`,
      type: 'line',
      source: sourceId,
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
        'line-elevation-reference': 'ground',
      },
      paint: {
        'line-occlusion-opacity': 1,
        'line-color': this.props.isDarkMode
          ? MAP_COLORS.DARK.ROUTE_PADDING_LINE
          : MAP_COLORS.LIGHT.ROUTE_PADDING_LINE,
        'line-width': ROUTE_LINE_PADDING_WIDTH,
        'line-gap-width': ROUTE_LINE_PADDING_GAP_WIDTH,
      },
      filter: ['==', '$type', 'LineString'],
    };

    const unselectedColor = this.props.isDarkMode
      ? ROUTE_COLORS.DARK.UNSELECTED
      : ROUTE_COLORS.LIGHT.UNSELECTED;
    const unselectedHoverColor = adjustColorBrightness(
      unselectedColor,
      this.props.isDarkMode ? 0.3 : -0.3
    );

    const fillLayer = {
      id: `route${suffix}`,
      type: 'line',
      source: sourceId,
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
        'line-elevation-reference': 'ground',
      },
      paint: {
        'line-occlusion-opacity': 1,
        'line-color': isUnselected
          ? [
              'case',
              ['boolean', ['feature-state', 'hover'], false],
              unselectedHoverColor,
              unselectedColor,
            ]
          : this.props.isDarkMode
            ? ROUTE_COLORS.DARK.SELECTED
            : ROUTE_COLORS.LIGHT.SELECTED,
        'line-width': ROUTE_LINE_WIDTH,
        'line-color-transition': { duration: 120 },
      },
      filter: ['==', '$type', 'LineString'],
    };

    const hitLayer = isUnselected
      ? {
          id: 'routes-unselected--interactive',
          type: 'line',
          source: sourceId,
          layout: {
            'line-join': 'round',
            'line-cap': 'round',
            'line-elevation-reference': 'ground',
          },
          paint: {
            'line-color': unselectedColor,
            'line-width': 28,
            'line-opacity': 0,
          },
          filter: ['==', '$type', 'LineString'],
        }
      : null;

    const borderLayer = {
      id: `route--border${suffix}`,
      type: 'line',
      source: sourceId,
      layout: {
        'line-join': 'round',
        'line-cap': 'round',
        'line-elevation-reference': 'ground',
      },
      paint: {
        'line-occlusion-opacity': 1,
        'line-color': this.props.isDarkMode
          ? MAP_COLORS.DARK.ROUTE_BORDER
          : MAP_COLORS.LIGHT.ROUTE_BORDER,
        'line-width':
          isUnselected && isLightMode
            ? ROUTE_UNSELECTED_LIGHT_BORDER_WIDTH
            : ROUTE_LINE_BORDER_WIDTH,
        'line-opacity':
          isUnselected && isLightMode
            ? ROUTE_UNSELECTED_LIGHT_BORDER_OPACITY
            : ROUTE_LINE_BORDER_OPACITY,
        'line-gap-width': ROUTE_LINE_GAP_WIDTH,
      },
      filter: ['==', '$type', 'LineString'],
    };

    // Unselected: fat invisible hit target under casings/fills (same trick as
    // lanes). Casings under fills so overlapping alts merge. Selected outline on top.
    const stack = isUnselected
      ? [hitLayer, paddingLayer, borderLayer, fillLayer]
      : [paddingLayer, fillLayer, borderLayer];
    stack.forEach((layer) => map.addLayer(layer, layerUnderneathName));
  }

  createCyclepathLayerSet(map, sourceId, layerType) {
    const suffix = layerType === 'top' ? '-selected' : 's-unselected';

    const layerUnderneathName = this.getLayerUnderneathName(map);

    // Create mapping from cyclepath types to layer definitions
    const cyclepathTypeToLayer = {};
    this.props.layers.forEach((layer) => {
      if (
        layer.name === 'Ciclovia' ||
        layer.name === 'Ciclofaixa' ||
        layer.name === 'Ciclorrota' ||
        layer.name === 'Calçada compartilhada'
      ) {
        cyclepathTypeToLayer[layer.name] = layer;
      }
    });

    // Main cyclepath layer
    map.addLayer(
      {
        id: `overlapping-cyclepath${suffix}`,
        type: 'line',
        source: sourceId,
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          'line-elevation-reference': 'ground',
        },
        paint: {
          'line-occlusion-opacity': 1,
          'line-color':
            layerType === 'top'
              ? [
                  // Selected route - use original colors
                  'case',
                  ['==', ['get', 'type'], 'Ciclovia'],
                  this.props.isDarkMode
                    ? cyclepathTypeToLayer['Ciclovia'].style.lineColorDark
                    : cyclepathTypeToLayer['Ciclovia'].style.lineColor,
                  ['==', ['get', 'type'], 'Ciclofaixa'],
                  this.props.isDarkMode
                    ? cyclepathTypeToLayer['Ciclofaixa'].style.lineColorDark
                    : cyclepathTypeToLayer['Ciclofaixa'].style.lineColor,
                  ['==', ['get', 'type'], 'Ciclorrota'],
                  this.props.isDarkMode
                    ? cyclepathTypeToLayer['Ciclorrota'].style.lineColorDark
                    : cyclepathTypeToLayer['Ciclorrota'].style.lineColor,
                  ['==', ['get', 'type'], 'Calçada compartilhada'],
                  this.props.isDarkMode
                    ? cyclepathTypeToLayer['Calçada compartilhada'].style.lineColorDark
                    : cyclepathTypeToLayer['Calçada compartilhada'].style.lineColor,
                  ['==', ['get', 'type'], 'street'],
                  this.props.isDarkMode ? ROUTE_COLORS.DARK.SELECTED : ROUTE_COLORS.LIGHT.SELECTED,
                  MAP_COLORS.CYCLEPATH_FALLBACK, // Default fallback color
                ]
              : [
                  // Unselected route - use adjusted colors (brighter in light mode, darker in dark mode)
                  'case',
                  ['==', ['get', 'type'], 'Ciclovia'],
                  this.props.isDarkMode
                    ? adjustColorBrightness(
                        cyclepathTypeToLayer['Ciclovia'].style.lineColorDark,
                        -0.6
                      )
                    : adjustColorBrightness(cyclepathTypeToLayer['Ciclovia'].style.lineColor, 0.6),
                  ['==', ['get', 'type'], 'Ciclofaixa'],
                  this.props.isDarkMode
                    ? adjustColorBrightness(
                        cyclepathTypeToLayer['Ciclofaixa'].style.lineColorDark,
                        -0.6
                      )
                    : adjustColorBrightness(
                        cyclepathTypeToLayer['Ciclofaixa'].style.lineColor,
                        0.6
                      ),
                  ['==', ['get', 'type'], 'Ciclorrota'],
                  this.props.isDarkMode
                    ? adjustColorBrightness(
                        cyclepathTypeToLayer['Ciclorrota'].style.lineColorDark,
                        -0.6
                      )
                    : adjustColorBrightness(
                        cyclepathTypeToLayer['Ciclorrota'].style.lineColor,
                        0.6
                      ),
                  ['==', ['get', 'type'], 'Calçada compartilhada'],
                  this.props.isDarkMode
                    ? adjustColorBrightness(
                        cyclepathTypeToLayer['Calçada compartilhada'].style.lineColorDark,
                        -0.6
                      )
                    : adjustColorBrightness(
                        cyclepathTypeToLayer['Calçada compartilhada'].style.lineColor,
                        0.6
                      ),
                  ['==', ['get', 'type'], 'street'],
                  this.props.isDarkMode
                    ? ROUTE_COLORS.DARK.UNSELECTED
                    : ROUTE_COLORS.LIGHT.UNSELECTED,
                  MAP_COLORS.CYCLEPATH_FALLBACK, // Default fallback color
                ],
          'line-width': ROUTE_LINE_WIDTH,
          // 'line-dasharray': ['case',
          //     ['==', ['get', 'type'], 'Ciclovia'],
          //             cyclepathTypeToLayer['Ciclovia'].style.lineStyle === 'dashed' ? [1, 1] : [1, 0],
          //     ['==', ['get', 'type'], 'Ciclofaixa'],
          //             cyclepathTypeToLayer['Ciclofaixa'].style.lineStyle === 'dashed' ? [1, 1] : [1, 0],
          //     ['==', ['get', 'type'], 'Ciclorrota'],
          //             cyclepathTypeToLayer['Ciclorrota'].style.lineStyle === 'dashed' ? [1, 1] : [1, 0],
          //     ['==', ['get', 'type'], 'Calçada compartilhada'],
          //             cyclepathTypeToLayer['Calçada compartilhada'].style.lineStyle === 'dashed' ? [1, 1] : [1, 0],
          //     [1,0]
          // ],
          'line-opacity': 1.0,
        },
        filter: ['==', '$type', 'LineString'],
      },
      layerUnderneathName
    );

    // Border layer
    map.addLayer(
      {
        id: `overlapping-cyclepath${suffix}--border`,
        type: 'line',
        source: sourceId,
        layout: {
          'line-join': 'round',
          'line-elevation-reference': 'ground',
        },
        paint: {
          'line-occlusion-opacity': 1,
          'line-color': this.props.isDarkMode
            ? MAP_COLORS.DARK.ROUTE_BORDER
            : MAP_COLORS.LIGHT.ROUTE_BORDER,
          'line-width': ROUTE_LINE_BORDER_WIDTH,
          'line-opacity': ROUTE_LINE_BORDER_OPACITY,
          'line-gap-width': ROUTE_LINE_GAP_WIDTH,
        },
        filter: ['==', '$type', 'LineString'],
      },
      layerUnderneathName
    );
  }

  setupRouteEventHandlers(map) {
    const self = this;

    const hoverLayers = ROUTE_HOVER_LAYER_IDS.filter((layerId) => map.getLayer(layerId));

    hoverLayers.forEach((layerId) => {
      map.on('click', layerId, (e) => {
        const routeIndex = e.features?.[0]?.properties?.routeIndex;
        if (routeIndex == null) return;
        self.props.onRouteSelected?.(routeIndex);
      });
    });

    this.currentHoveredRoute = null;

    hoverLayers.forEach((layerId) => {
      map.on('mousemove', layerId, (e) => {
        map.getCanvas().style.cursor = 'pointer';
        const routeIndex = e.features?.[0]?.properties?.routeIndex;
        if (routeIndex == null || self.currentHoveredRoute === routeIndex) return;
        self.currentHoveredRoute = routeIndex;
        self.props.onRouteHovered?.(routeIndex);
      });

      map.on('mouseleave', layerId, (e) => {
        map.getCanvas().style.cursor = '';
        const point = e.point;
        requestAnimationFrame(() => {
          if (!self.map) return;
          const layers = hoverLayers.filter((id) => self.map.getLayer(id));
          const stillOnRoute =
            point && layers.length
              ? self.map.queryRenderedFeatures(point, { layers }).length > 0
              : false;
          if (stillOnRoute) return;
          self.currentHoveredRoute = null;
          self.props.onRouteHovered?.(null);
        });
      });
    });
  }

  initRoutesLayers() {
    const map = this.map;
    if (!map || map.getSource('route-selected')) return;

    const emptyCollection = { type: 'FeatureCollection', features: [] };

    map.addSource('route-selected', {
      type: 'geojson',
      promoteId: 'routeIndex',
      data: emptyCollection,
    });
    map.addSource('routes-unselected', {
      type: 'geojson',
      promoteId: 'routeIndex',
      data: emptyCollection,
    });
    map.addSource('overlapping-cyclepaths-selected', {
      type: 'geojson',
      data: emptyCollection,
    });
    map.addSource('overlapping-cyclepaths-unselected', {
      type: 'geojson',
      data: emptyCollection,
    });
    map.addSource(ROUTE_CALCULATING_SOURCE_ID, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    // Order here is important for layer stacking
    this.createRouteLayerSet(map, 'routes-unselected', 'bottom');
    this.createCyclepathLayerSet(map, 'overlapping-cyclepaths-unselected', 'bottom');
    this.createRouteLayerSet(map, 'route-selected', 'top');
    this.createCyclepathLayerSet(map, 'overlapping-cyclepaths-selected', 'top');

    // Soft curved hint while OD is set and a calc is in flight (above solid routes).
    // Dasharray stays static: animating it in GL JS keeps flickering.
    map.addLayer({
      id: ROUTE_CALCULATING_LINE_ID,
      type: 'line',
      source: ROUTE_CALCULATING_SOURCE_ID,
      layout: { 'line-cap': 'round', 'line-join': 'round', visibility: 'none' },
      paint: {
        'line-color': routeCalculatingLineColor(this.props.isDarkMode),
        'line-width': 3.5,
        'line-opacity': 0.7,
        'line-dasharray': ROUTE_CALCULATING_DASH,
        'line-opacity-transition': { duration: 0 },
      },
    });

    this.setupRouteEventHandlers(map);
    this.applyRouteCalculatingOverlay();
  }

  componentDidUpdate(prevProps) {
    const map = this.map;

    if (!map) {
      return;
    }

    if (
      this.props.data !== prevProps.data ||
      this.props.isInRouteMode !== prevProps.isInRouteMode
    ) {
      // Note: don't touch originalRouteEndpointPoiFilters here. GeoJSON isn't a map
      // source anymore, and it typically arrives *after* the route panel opens; wiping
      // the stored filters would leave the route-endpoint `within` filter stuck on the
      // POI layers when the route is cleared.
      this.initBoundaryLayer();
    }

    if (this.props.location !== prevProps.location && this.popups) {
      this.popups.setSelectedAreaLabel(this.props.location);
    }

    if (this.props.style !== prevProps.style) {
      console.debug('new style', this.props.style);
      this.basemapTextLayerDefaultVisibility = null;
      map.setStyle(this.props.style);
      map.once('style.load', () => {
        this.applyCleanModeBasemapLabels();
      });
    }

    if (this.props.showSatellite !== prevProps.showSatellite) {
      map.setLayoutProperty(
        'mapbox-satellite',
        'visibility',
        this.props.showSatellite ? 'visible' : 'none'
      );
    }

    if (this.props.isDarkMode !== prevProps.isDarkMode && ENABLE_BOUNDARY_LAYER) {
      if (map.getLayer('boundary-layer')) {
        map.setPaintProperty(
          'boundary-layer',
          'line-color',
          this.props.isDarkMode ? MAP_COLORS.DARK.BOUNDARY : MAP_COLORS.LIGHT.BOUNDARY
        );
      }
      if (map.getLayer('boundary-mask')) {
        map.setPaintProperty('boundary-mask', 'fill-opacity', [
          'interpolate',
          ['linear'],
          ['zoom'],
          9,
          0,
          12,
          this.props.isDarkMode ? 0.45 : 0.25,
        ]);
      }
    }

    const layersChanged = this.props.layers.some((layer, index) => {
      const prevLayer = prevProps.layers[index];
      return !prevLayer || layer.isActive !== prevLayer.isActive;
    });

    const routesChanged = this.props.routes !== prevProps.routes;
    const routesOrEndpointsChanged =
      routesChanged ||
      this.props.toPoint !== prevProps.toPoint ||
      this.props.fromPoint !== prevProps.fromPoint;

    // Single pass: layer toggles, route mode, and from/to endpoints all affect visibility.
    if (layersChanged || routesOrEndpointsChanged) {
      if (layersChanged) {
        console.debug('Layer visibility changed, updating...');
      }
      this.updateLayerVisibility();
    }

    const selectedRouteChanged = this.props.selectedRouteIndex !== prevProps.selectedRouteIndex;
    const hoveredRouteChanged = this.props.hoveredRouteIndex !== prevProps.hoveredRouteIndex;

    if (routesChanged) {
      // Cobertura toggles rewrite scores/overlaps but keep the same geometries + bbox.
      // Don't refit the camera in that case; it makes A/B compare miserable.
      const prevRoutes = prevProps.routes;
      const nextRoutes = this.props.routes;
      const sameRouteGeometry =
        prevRoutes?.bbox === nextRoutes?.bbox &&
        prevRoutes?.routes?.length === nextRoutes?.routes?.length &&
        Boolean(prevRoutes?.routes?.every((r, i) => r.geometry === nextRoutes.routes[i]?.geometry));
      this.updateRoutesLayer(nextRoutes, { fitBounds: !sameRouteGeometry });
      this.updateRouteTooltips();
    }

    // updateRoutesLayer already redistributes by selectedRouteIndex; skip duplicate work.
    if (selectedRouteChanged && !routesChanged) {
      this.updateSelectedRoute(this.props.selectedRouteIndex);
    }

    // Re-apply hover after route geometry refresh (new features) or index change.
    if (hoveredRouteChanged || routesChanged) {
      this.updateHoveredRoute(this.props.hoveredRouteIndex);
    }

    if (
      this.props.hideRouteOverlay !== prevProps.hideRouteOverlay ||
      this.props.segmentedRoutePaint !== prevProps.segmentedRoutePaint ||
      this.props.directionsLoading !== prevProps.directionsLoading ||
      routesChanged
    ) {
      if (this.props.segmentedRoutePaint !== prevProps.segmentedRoutePaint && !routesChanged) {
        this.updateRoutesLayer(this.props.routes, { fitBounds: false });
      }
      this.applyRouteOverlayVisibility();
    }

    if (this.props.mapPmtilesKind !== prevProps.mapPmtilesKind) {
      this.swapPmtilesArchive(this.props.mapPmtilesKind);
    }

    if (this.props.mapPmtilesPocRegion !== prevProps.mapPmtilesPocRegion) {
      this.reloadPmtilesPocRegion(this.props.mapPmtilesPocRegion);
    }

    if (this.props.laneSideOffsetEnabled !== prevProps.laneSideOffsetEnabled) {
      this.applyLaneSideOffset(this.props.laneSideOffsetEnabled);
    }

    if (this.props.globalSearchPin !== prevProps.globalSearchPin) {
      this.applyGlobalSearchPin(this.props.globalSearchPin);
    }

    if (this.props.elevationHoverLngLat !== prevProps.elevationHoverLngLat) {
      this.applyElevationHoverMarker(this.props.elevationHoverLngLat);
    }

    if (
      this.props.directionsLoading !== prevProps.directionsLoading ||
      this.props.fromPoint !== prevProps.fromPoint ||
      this.props.toPoint !== prevProps.toPoint ||
      this.props.isDarkMode !== prevProps.isDarkMode
    ) {
      this.applyRouteCalculatingOverlay({
        // Don't yank the camera when the user is just nudging A/B.
        fitBounds:
          this.props.directionsLoading &&
          !prevProps.directionsLoading &&
          !prevProps.routes?.routes?.length,
      });
    }

    if (this.props.favorites !== prevProps.favorites) {
      this.applyFavoriteMarkers(this.props.favorites);
    }

    if (this.props.cleanMode !== prevProps.cleanMode) {
      this.applyCleanModeBasemapLabels();
      this.updateLayerVisibility();
    }
  }

  applyRouteCalculatingOverlay({ fitBounds = false } = {}) {
    const map = this.map;
    if (!map?.getSource(ROUTE_CALCULATING_SOURCE_ID)) return;

    const from = parseRoutePointCenter(this.props.fromPoint?.result?.center);
    const to = parseRoutePointCenter(this.props.toPoint?.result?.center);
    const show = Boolean(this.props.directionsLoading && from && to);
    const hasLine = Boolean(map.getLayer(ROUTE_CALCULATING_LINE_ID));

    if (!show) {
      map.getSource(ROUTE_CALCULATING_SOURCE_ID).setData({
        type: 'FeatureCollection',
        features: [],
      });
      if (hasLine) {
        map.setLayoutProperty(ROUTE_CALCULATING_LINE_ID, 'visibility', 'none');
      }
      this.stopRouteCalculatingPulse();
      return;
    }

    if (hasLine) {
      map.setLayoutProperty(ROUTE_CALCULATING_LINE_ID, 'visibility', 'visible');
      map.setPaintProperty(
        ROUTE_CALCULATING_LINE_ID,
        'line-color',
        routeCalculatingLineColor(this.props.isDarkMode)
      );
      try {
        map.moveLayer(ROUTE_CALCULATING_LINE_ID);
      } catch (e) {
        /* already on top or style mid-reload */
      }
    }

    map.getSource(ROUTE_CALCULATING_SOURCE_ID).setData({
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: curvedLineBetween(from, to),
          },
        },
      ],
    });
    this.startRouteCalculatingPulse();

    if (fitBounds) {
      const padding = IS_MOBILE
        ? { top: 32, bottom: 250, left: 32, right: 32 }
        : { top: 100, bottom: 100, left: 500, right: 100 };
      try {
        map.fitBounds([from, to], {
          padding,
          duration: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 800,
          maxZoom: 14,
        });
      } catch (e) {
        console.debug('fitBounds for calculating overlay failed', e);
      }
    }
  }

  startRouteCalculatingPulse() {
    if (this._routeCalculatingDashRaf) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const tick = (now) => {
      if (!this.map?.getLayer(ROUTE_CALCULATING_LINE_ID)) {
        this._routeCalculatingDashRaf = null;
        return;
      }
      const opacity = 0.42 + 0.38 * (0.5 + 0.5 * Math.sin((now / 1100) * Math.PI * 2));
      try {
        this.map.setPaintProperty(ROUTE_CALCULATING_LINE_ID, 'line-opacity', opacity);
      } catch (e) {
        /* style may be mid-reload */
      }
      this._routeCalculatingDashRaf = requestAnimationFrame(tick);
    };
    this._routeCalculatingDashRaf = requestAnimationFrame(tick);
  }

  stopRouteCalculatingPulse() {
    if (this._routeCalculatingDashRaf) {
      cancelAnimationFrame(this._routeCalculatingDashRaf);
      this._routeCalculatingDashRaf = null;
    }
  }

  applyElevationHoverMarker(lngLat) {
    if (!this.map) return;

    if (!lngLat || !Number.isFinite(lngLat[0]) || !Number.isFinite(lngLat[1])) {
      if (this.elevationHoverMarker) {
        this.elevationHoverMarker.remove();
        this.elevationHoverMarker = null;
      }
      return;
    }

    if (this.elevationHoverMarker) {
      this.elevationHoverMarker.setLngLat(lngLat);
      return;
    }

    const el = document.createElement('div');
    el.className = 'elevation-hover-marker';
    el.setAttribute('aria-hidden', 'true');
    this.elevationHoverMarker = new mapboxgl.Marker({ element: el, draggable: false })
      .setLngLat(lngLat)
      .addTo(this.map);
  }

  applyGlobalSearchPin(pin) {
    if (!this.map || !this.popups) return;

    if (this.globalSearchMarker) {
      this.globalSearchMarker.remove();
      this.globalSearchMarker = null;
    }

    this.popups.searchResultPopup.off('close', this._onSearchResultPopupClosed);
    this.popups.hideSearchResultPopup();

    if (!pin || !Number.isFinite(pin.lng) || !Number.isFinite(pin.lat)) return;

    const el = document.createElement('div');
    el.className = 'global-search-marker';
    el.setAttribute('aria-hidden', 'true');

    this.globalSearchMarker = new mapboxgl.Marker({ element: el, draggable: false })
      .setLngLat([pin.lng, pin.lat])
      .addTo(this.map);

    this.popups.showSearchResultPopup({
      lng: pin.lng,
      lat: pin.lat,
      title: pin.title,
      address: pin.address,
      placeTypes: pin.placeTypes,
      placeId: pin.placeId,
      areaContext: pin.areaContext,
    });
    this.popups.searchResultPopup.on('close', this._onSearchResultPopupClosed);
  }

  applyFavoriteMarkers(favorites) {
    if (!this.map) return;

    const source = this.map.getSource('favoritesSrc');
    if (!source) return;

    const features = (favorites || [])
      .filter((f) => Number.isFinite(f.lng) && Number.isFinite(f.lat))
      .map((f, i) => ({
        type: 'Feature',
        id: i,
        geometry: { type: 'Point', coordinates: [f.lng, f.lat] },
        properties: {
          title: f.title || '',
          subtitle: f.subtitle || '',
          placeTypes: JSON.stringify(f.placeTypes || []),
          favoriteId: f.id || '',
          areaContext: f.areaContext || '',
          placeId: f.placeId || '',
        },
      }));

    source.setData({ type: 'FeatureCollection', features });
  }

  /** Solid line features. Unselected always; selected only when it isn't drawn as segments. */
  buildSolidRouteFeatures(routes) {
    const selectedRouteIndex = this.props.selectedRouteIndex;
    const segmented = Boolean(this.props.segmentedRoutePaint);
    return (routes?.routes || [])
      .slice()
      .reverse()
      .filter((route) => !segmented || route.sortedIndex !== selectedRouteIndex)
      .map((route) => ({
        type: 'Feature',
        id: route.sortedIndex,
        properties: {
          routeIndex: route.sortedIndex,
          distance: route.distance,
          duration: route.duration,
        },
        geometry: route.geometry,
      }));
  }

  /**
   * Segments fed to the colored line source.
   * Before: infra overlaps only (orange solid route still underneath).
   * After: contiguous street+infra partition only — never "full orange under
   * overlaps" (that was recreating the old double-draw).
   */
  buildRoutePaintFeatures(routes) {
    const segmented = Boolean(this.props.segmentedRoutePaint);
    const selectedRouteIndex = this.props.selectedRouteIndex;
    const features = [];
    let featureId = 0;

    (routes?.routes || []).forEach((route) => {
      // Colorize only the selected route; unselected stay on the solid layer.
      if (route.sortedIndex !== selectedRouteIndex) return;

      let segments;
      if (segmented) {
        // Prefer a real tag partition (even if Cobertura is still on Near/Tiles).
        // Important: active Near/Tiles sets routePaintSegments to [] which is
        // truthy, so we must check .length or we skip BR/GH and only paint
        // infra overlaps (white gaps where street should be).
        const taggedPaint = [
          route.routePaintSegments,
          route.coverageVariants?.brTags?.routePaintSegments,
          route.coverageVariants?.ghDetails?.routePaintSegments,
        ].find((segs) => segs?.length > 0);
        segments = taggedPaint || route.overlappingCyclepaths || [];
      } else {
        segments = route.overlappingCyclepaths || [];
      }

      segments.forEach((segment) => {
        if (!segment?.geometry?.coordinates || segment.geometry.coordinates.length < 2) return;
        const props = segment.properties || {};
        features.push({
          type: 'Feature',
          id: featureId++,
          properties: {
            ...props,
            routeIndex: route.sortedIndex,
            type: props.debug_cyclepath_type || props.type || 'Unknown',
          },
          geometry: segment.geometry,
        });
      });
    });

    return features;
  }

  updateRoutesLayer(routes, { fitBounds = true } = {}) {
    const map = this.map;
    if (!map) return;

    // Check if routes sources exist (they might not be initialized yet)
    if (!map.getSource('route-selected') || !map.getSource('routes-unselected')) {
      console.warn('Routes sources not yet initialized, skipping update');
      return;
    }

    if (routes && routes.routes && routes.routes.length > 0) {
      this.distributeRoutesBetweenLayers(this.buildSolidRouteFeatures(routes));
      this.updateOverlappingCyclepathsFromUnifiedData(routes);

      if (fitBounds && routes.bbox) {
        const padding = IS_MOBILE
          ? { top: 32, bottom: 250, left: 32, right: 32 }
          : { top: 100, bottom: 100, left: 500, right: 100 };
        map.fitBounds(routes.bbox, { padding: padding, duration: 2000 });
      }
    } else {
      // Clear both sources
      const emptyData = { type: 'FeatureCollection', features: [] };
      map.getSource('route-selected').setData(emptyData);
      map.getSource('routes-unselected').setData(emptyData);

      // Clear overlapping cyclepaths
      if (
        map.getSource('overlapping-cyclepaths-selected') &&
        map.getSource('overlapping-cyclepaths-unselected')
      ) {
        map.getSource('overlapping-cyclepaths-selected').setData(emptyData);
        map.getSource('overlapping-cyclepaths-unselected').setData(emptyData);
      }
    }
  }

  distributeRoutesBetweenLayers(routeFeatures) {
    const map = this.map;
    const selectedRouteIndex = this.props.selectedRouteIndex;

    // If there's a selected route, put it in top layer and others in bottom
    if (selectedRouteIndex !== null && selectedRouteIndex !== undefined) {
      const selectedRoute = routeFeatures.find(
        (f) => f.properties.routeIndex === selectedRouteIndex
      );
      const otherRoutes = routeFeatures.filter(
        (f) => f.properties.routeIndex !== selectedRouteIndex
      );

      map.getSource('route-selected').setData({
        type: 'FeatureCollection',
        features: selectedRoute ? [selectedRoute] : [],
      });

      map.getSource('routes-unselected').setData({
        type: 'FeatureCollection',
        features: otherRoutes,
      });
    } else {
      // No selection, put all routes in bottom layer
      map.getSource('route-selected').setData({
        type: 'FeatureCollection',
        features: [],
      });

      map.getSource('routes-unselected').setData({
        type: 'FeatureCollection',
        features: routeFeatures,
      });
    }
  }

  distributeCyclepathsBetweenLayers(cyclepathFeatures) {
    const map = this.map;
    const selectedRouteIndex = this.props.selectedRouteIndex;

    // If there's a selected route, put its cyclepaths in top layer and others in bottom
    if (selectedRouteIndex !== null && selectedRouteIndex !== undefined) {
      const selectedCyclepaths = cyclepathFeatures.filter(
        (f) => f.properties.routeIndex === selectedRouteIndex
      );
      const otherCyclepaths = cyclepathFeatures.filter(
        (f) => f.properties.routeIndex !== selectedRouteIndex
      );

      map.getSource('overlapping-cyclepaths-selected').setData({
        type: 'FeatureCollection',
        features: selectedCyclepaths,
      });

      map.getSource('overlapping-cyclepaths-unselected').setData({
        type: 'FeatureCollection',
        features: otherCyclepaths,
      });
    } else {
      // No selection, put all cyclepaths in bottom layer
      map.getSource('overlapping-cyclepaths-selected').setData({
        type: 'FeatureCollection',
        features: [],
      });

      map.getSource('overlapping-cyclepaths-unselected').setData({
        type: 'FeatureCollection',
        features: cyclepathFeatures,
      });
    }
  }

  progressivelyAddAllRoutes(routeFeatures, selectedRouteIndex) {
    const map = this.map;
    let selectedFeatures = [];
    let unselectedFeatures = [];

    // Separate selected and unselected routes
    const selectedRoute =
      selectedRouteIndex !== null && selectedRouteIndex !== undefined
        ? routeFeatures.find((f) => f.properties.routeIndex === selectedRouteIndex)
        : null;
    const unselectedRoutes = routeFeatures.filter(
      (f) => f.properties.routeIndex !== selectedRouteIndex
    );

    // Create ordered list: selected route first, then unselected routes
    const orderedRoutes = selectedRoute ? [selectedRoute, ...unselectedRoutes] : unselectedRoutes;
    let currentRouteIndex = 0;

    const addNextRoute = () => {
      if (currentRouteIndex >= orderedRoutes.length) return;

      const route = orderedRoutes[currentRouteIndex];
      const isSelected =
        selectedRouteIndex !== null &&
        selectedRouteIndex !== undefined &&
        route.properties.routeIndex === selectedRouteIndex;

      // Create progressive geometry for this route
      this.progressivelyAddRouteGeometry(
        route,
        isSelected,
        selectedFeatures,
        unselectedFeatures,
        map,
        () => {
          // When this route is complete, move to the next one
          currentRouteIndex++;
          setTimeout(addNextRoute, 0); // Small delay between routes
        }
      );
    };

    // Start with the first route (selected if available)
    addNextRoute();
  }

  progressivelyAddRouteGeometry(
    route,
    isSelected,
    selectedFeatures,
    unselectedFeatures,
    map,
    onComplete
  ) {
    const coordinates = route.geometry.coordinates;
    const chunkSize = 10;
    const targetFPS = 60; // Target 60 FPS
    const frameDelay = 1000 / targetFPS; // ~16.67ms per frame
    let currentCoordinates = [];
    let chunkIndex = 0;

    const addNextChunk = () => {
      const startIndex = chunkIndex * chunkSize;
      const endIndex = Math.min(startIndex + chunkSize, coordinates.length);

      // Add coordinates for this chunk
      for (let i = startIndex; i < endIndex; i++) {
        currentCoordinates.push(coordinates[i]);
      }

      // Create updated route with current coordinates
      const progressiveRoute = {
        ...route,
        geometry: {
          ...route.geometry,
          coordinates: [...currentCoordinates],
        },
      };

      // Update the appropriate layer
      if (isSelected) {
        selectedFeatures = [progressiveRoute];
        map.getSource('route-selected').setData({
          type: 'FeatureCollection',
          features: selectedFeatures,
        });
      } else {
        // Find and update the route in unselected features
        const existingIndex = unselectedFeatures.findIndex(
          (f) => f.properties.routeIndex === route.properties.routeIndex
        );
        if (existingIndex >= 0) {
          unselectedFeatures[existingIndex] = progressiveRoute;
        } else {
          unselectedFeatures.push(progressiveRoute);
        }
        map.getSource('routes-unselected').setData({
          type: 'FeatureCollection',
          features: unselectedFeatures,
        });
      }

      chunkIndex++;

      // Continue if there are more coordinates
      if (endIndex < coordinates.length) {
        setTimeout(addNextChunk, frameDelay);
      } else {
        // Route is complete, call the callback
        if (onComplete) onComplete();
      }
    };

    // Start the progressive addition
    addNextChunk();
  }

  progressivelyAddRoutes(routes, sourceName) {
    const map = this.map;
    let currentFeatures = [];

    routes.forEach((route, index) => {
      setTimeout(() => {
        currentFeatures.push(route);
        map.getSource(sourceName).setData({
          type: 'FeatureCollection',
          features: currentFeatures,
        });
      }, index * 50); // 50ms delay between each route
    });
  }

  updateOverlappingCyclepathsFromUnifiedData(routes) {
    const map = this.map;
    if (!map) return;

    // Check if overlapping cyclepaths sources exist (they might not be initialized yet)
    if (
      !map.getSource('overlapping-cyclepaths-selected') ||
      !map.getSource('overlapping-cyclepaths-unselected')
    ) {
      console.warn('Overlapping cyclepaths sources not yet initialized, skipping update');
      return;
    }

    this.distributeCyclepathsBetweenLayers(this.buildRoutePaintFeatures(routes));
  }

  updateSelectedRoute(selectedRouteIndex) {
    const map = this.map;
    if (!map || !map.getSource('route-selected') || !map.getSource('routes-unselected')) return;

    // Get all route features from both sources
    const topFeatures = map.querySourceFeatures('route-selected');
    const bottomFeatures = map.querySourceFeatures('routes-unselected');
    const allFeatures = [...topFeatures, ...bottomFeatures];

    // Clear all hover states (no more selected states needed)
    allFeatures.forEach((feature) => {
      const sourceId = topFeatures.includes(feature) ? 'route-selected' : 'routes-unselected';
      map.setFeatureState({ source: sourceId, id: feature.id }, { hover: false });
    });

    // Redistribute routes between layers based on new selection
    if (this.props.routes && this.props.routes.routes) {
      this.distributeRoutesBetweenLayers(this.buildSolidRouteFeatures(this.props.routes));
      this.updateOverlappingCyclepathsFromUnifiedData(this.props.routes);
    }

    // Update tooltip selected states
    this.updateTooltipSelectedState(selectedRouteIndex);
  }

  clearAllHoverStates() {
    const map = this.map;
    if (!map || !map.getSource('route-selected') || !map.getSource('routes-unselected')) return;

    // Clear all hover states from both sources
    const topFeatures = map.querySourceFeatures('route-selected');
    const bottomFeatures = map.querySourceFeatures('routes-unselected');
    const allFeatures = [...topFeatures, ...bottomFeatures];

    allFeatures.forEach((feature) => {
      const sourceId = topFeatures.includes(feature) ? 'route-selected' : 'routes-unselected';
      map.setFeatureState({ source: sourceId, id: feature.id }, { hover: false });
    });

    // Reset tracking variable
    this.currentHoveredRoute = null;
  }

  updateHoveredRoute(hoveredRouteIndex) {
    const map = this.map;
    if (!map || !map.getSource('route-selected') || !map.getSource('routes-unselected')) return;

    // Clear all hover states first
    const topFeatures = map.querySourceFeatures('route-selected');
    const bottomFeatures = map.querySourceFeatures('routes-unselected');
    const allFeatures = [...topFeatures, ...bottomFeatures];

    allFeatures.forEach((feature) => {
      const sourceId = topFeatures.includes(feature) ? 'route-selected' : 'routes-unselected';
      map.setFeatureState({ source: sourceId, id: feature.id }, { hover: false });
    });

    // Set hover state for the specified route
    if (hoveredRouteIndex !== null && hoveredRouteIndex !== undefined) {
      // Find which source contains the hovered route
      const hoveredFeature = allFeatures.find((f) => f.properties.routeIndex === hoveredRouteIndex);
      if (hoveredFeature) {
        const sourceId = topFeatures.includes(hoveredFeature)
          ? 'route-selected'
          : 'routes-unselected';
        map.setFeatureState({ source: sourceId, id: hoveredRouteIndex }, { hover: true });
      }
    }
  }

  /**
   * During route mode, restrict certain POI layers to features within a radius of each route endpoint
   * (Mapbox `within` on circle geometries around from / to).
   */
  updateRouteEndpointPoiFilters(hasRoutes, fromCoords, toCoords) {
    const map = this.map;
    if (!map) return;

    if (hasRoutes && (fromCoords || toCoords)) {
      const fromCircle = fromCoords
        ? turfCircle(fromCoords, NEAR_ROUTE_ENDPOINT_POI_RADIUS_KM, {
            units: 'kilometers',
          })
        : null;
      const toCircle = toCoords
        ? turfCircle(toCoords, NEAR_ROUTE_ENDPOINT_POI_RADIUS_KM, {
            units: 'kilometers',
          })
        : null;

      const spatialFilter =
        fromCircle && toCircle
          ? ['any', ['within', fromCircle.geometry], ['within', toCircle.geometry]]
          : ['within', (fromCircle || toCircle).geometry];

      const zonesGeoJson =
        fromCircle && toCircle
          ? { type: 'FeatureCollection', features: [fromCircle, toCircle] }
          : fromCircle || toCircle;

      if (!map.getSource(ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID)) {
        map.addSource(ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID, {
          type: 'geojson',
          data: zonesGeoJson,
        });
      } else {
        map.getSource(ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID).setData(zonesGeoJson);
      }

      const routeEndpointPoiLayers = this.props.layers.filter(
        (l) => l.type === 'poi' && ROUTE_ENDPOINT_VISIBLE_POI_ICONS.includes(l.icon)
      );

      routeEndpointPoiLayers.forEach((layer) => {
        const originalFilter = this.convertFilterToMapboxFilter(layer);
        const endpointWithinFilter = ['all', originalFilter, spatialFilter];

        // Only the active compare stack is interactive/visible for POIs.
        const layerId = layer.id + this.activePmtilesLayerSuffix();
        const circlesLayerId = layerId + 'circles';
        const polygonLayerId = layerId + 'polygon';

        // Store original filter if not already stored
        if (!this.originalRouteEndpointPoiFilters) {
          this.originalRouteEndpointPoiFilters = {};
        }
        if (!this.originalRouteEndpointPoiFilters[circlesLayerId]) {
          this.originalRouteEndpointPoiFilters[circlesLayerId] = originalFilter;
        }
        if (!this.originalRouteEndpointPoiFilters[layerId]) {
          this.originalRouteEndpointPoiFilters[layerId] = originalFilter;
        }
        if (!this.originalRouteEndpointPoiFilters[polygonLayerId]) {
          this.originalRouteEndpointPoiFilters[polygonLayerId] = originalFilter;
        }

        // Apply within filter to all three layer types (circles, symbols, polygons)
        [circlesLayerId, layerId, polygonLayerId].forEach((id) => {
          if (map.getLayer(id)) {
            try {
              map.setFilter(id, endpointWithinFilter);
            } catch (e) {
              console.warn('Error setting within filter for', id, e);
            }
          }
        });
      });
    } else {
      // Remove within filter and restore original filters when routes are cleared
      if (this.originalRouteEndpointPoiFilters) {
        const routeEndpointPoiLayers = this.props.layers.filter(
          (l) => l.type === 'poi' && ROUTE_ENDPOINT_VISIBLE_POI_ICONS.includes(l.icon)
        );

        routeEndpointPoiLayers.forEach((layer) => {
          const layerId = layer.id + this.activePmtilesLayerSuffix();
          const circlesLayerId = layerId + 'circles';
          const polygonLayerId = layerId + 'polygon';

          [circlesLayerId, layerId, polygonLayerId].forEach((id) => {
            if (map.getLayer(id) && this.originalRouteEndpointPoiFilters[id]) {
              try {
                map.setFilter(id, this.originalRouteEndpointPoiFilters[id]);
              } catch (e) {
                console.warn('Error restoring filter for', id, e);
              }
            }
          });
        });

        this.originalRouteEndpointPoiFilters = null;
      }

      if (map.getSource(ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID)) {
        map.removeSource(ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID);
      }
    }
  }

  updateLayerVisibility() {
    const map = this.map;
    if (!map) return;
    // Avoid clobbering the brief all-visible warm-up that prefetches compare tiles.
    if (this._compareArchivesWarming) return;

    const hasRoutes = this.props.routes?.routes?.length > 0;
    const fromCoords = this.props.fromPoint?.result?.center;
    const toCoords = this.props.toPoint?.result?.center;
    const activeKind = this.activePmtilesKind();

    this.updateRouteEndpointPoiFilters(hasRoutes, fromCoords, toCoords);

    // Update layer visibility across every compare archive stack.
    this.props.layers.forEach((layer) => {
      MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
        const suffix = pmtilesLayerSuffixForKind(kind);
        const kindActive = kind === activeKind;

        if (layer.type === 'way') {
          const baseLayerId = layer.id + suffix;
          const interactiveLayerId = layer.id + '--interactive' + suffix;
          const routesActiveLayerId = layer.id + '--routes-active' + suffix;
          const arrowLayerId = baseLayerId + '--arrows';

          // Swap between normal and routes-active variants:
          //   - routesActiveLayerId (idx 1): visible only WITH routes (muted background)
          //   - baseLayerId & interactiveLayerId (idx 0, 2): visible only WITHOUT routes
          [baseLayerId, routesActiveLayerId, interactiveLayerId].forEach((id, idx) => {
            if (!map.getLayer(id)) return;
            const isRoutesActiveLayer = idx === 1;
            const status =
              kindActive &&
              (isRoutesActiveLayer ? layer.isActive && hasRoutes : layer.isActive && !hasRoutes)
                ? 'visible'
                : 'none';
            map.setLayoutProperty(id, 'visibility', status);
          });

          if (map.getLayer(arrowLayerId)) {
            const status = kindActive && layer.isActive && !hasRoutes ? 'visible' : 'none';
            map.setLayoutProperty(arrowLayerId, 'visibility', status);
          }
        } else if (layer.type === 'poi') {
          const isRouteEndpointPoiIcon = ROUTE_ENDPOINT_VISIBLE_POI_ICONS.includes(layer.icon);
          const status =
            kindActive &&
            (!hasRoutes
              ? layer.isActive
              : isRouteEndpointPoiIcon && (fromCoords || toCoords) && layer.isActive)
              ? 'visible'
              : 'none';

          const layerId = layer.id + suffix;
          [layerId + 'circles', layerId, layerId + 'polygon'].forEach((id) => {
            if (map.getLayer(id)) {
              map.setLayoutProperty(id, 'visibility', status);
            }
          });
        }
      });
    });

    if (map.getLayer('comentarios')) {
      const showComments = !hasRoutes && !this.props.cleanMode;
      map.setLayoutProperty('comentarios', 'visibility', showComments ? 'visible' : 'none');
    }

    this.bicing?.updateVisibility();
    this.bicing?.syncOsm();
  }

  applyRouteOverlayVisibility() {
    if (!this.map) return;
    if (this.props.hideRouteOverlay || this.props.directionsLoading) {
      ROUTE_OVERLAY_LAYER_IDS.forEach((layerId) => {
        if (this.map.getLayer(layerId)) {
          this.map.setLayoutProperty(layerId, 'visibility', 'none');
        }
      });
      this.popups?.clearRouteTooltips?.();
      return;
    }

    const selectedSolidVisibility = this.props.segmentedRoutePaint ? 'none' : 'visible';
    SELECTED_SOLID_ROUTE_LAYER_IDS.forEach((layerId) => {
      if (this.map.getLayer(layerId)) {
        this.map.setLayoutProperty(layerId, 'visibility', selectedSolidVisibility);
      }
    });
    UNSELECTED_SOLID_ROUTE_LAYER_IDS.forEach((layerId) => {
      if (this.map.getLayer(layerId)) {
        this.map.setLayoutProperty(layerId, 'visibility', 'visible');
      }
    });
    SELECTED_SEGMENT_LAYER_IDS.forEach((layerId) => {
      if (this.map.getLayer(layerId)) {
        this.map.setLayoutProperty(layerId, 'visibility', 'visible');
      }
    });
    UNSELECTED_SEGMENT_LAYER_IDS.forEach((layerId) => {
      if (this.map.getLayer(layerId)) {
        this.map.setLayoutProperty(layerId, 'visibility', 'none');
      }
    });
    this.updateRouteTooltips();
  }

  /** Disposable compare aid: toggle cycleway lane roadside line-offset / arrow icon-offset. */
  applyLaneSideOffset(enabled = this.props.laneSideOffsetEnabled) {
    if (!this.map || !Array.isArray(this.props.layers)) return;

    this.props.layers.forEach((layer) => {
      if (!layer?.id || (layer.type && layer.type !== 'way')) return;
      const lineWidth = layer.style?.lineWidth;
      if (lineWidth == null) return;

      const lineOffset = enabled ? buildLaneSideLineOffset(lineWidth) : 0;
      const iconOffset = enabled ? buildLaneSideIconOffset() : [0, 0];

      MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
        const suffix = pmtilesLayerSuffixForKind(kind);
        const interactiveLayerId = layer.id + '--interactive' + suffix;
        const normalLayerId = layer.id + suffix;
        const arrowLayerId = normalLayerId + '--arrows';

        if (this.map.getLayer(interactiveLayerId)) {
          this.map.setPaintProperty(interactiveLayerId, 'line-offset', lineOffset);
        }
        if (this.map.getLayer(normalLayerId)) {
          this.map.setPaintProperty(normalLayerId, 'line-offset', lineOffset);
        }
        if (this.map.getLayer(arrowLayerId)) {
          this.map.setLayoutProperty(arrowLayerId, 'icon-offset', iconOffset);
        }
      });
    });
  }

  /**
   * Briefly show every compare stack so Mapbox fetches viewport tiles for all archives,
   * then restore normal visibility. Makes later toggles feel instant.
   */
  warmComparePmtilesArchives() {
    if (!this.map || !this.pmtilesLoadedSuccessfully || !Array.isArray(this.props.layers)) return;
    if (this._compareArchivesWarming) return;
    this._compareArchivesWarming = true;

    this.props.layers.forEach((layer) => {
      if (layer.type !== 'way' || !layer.isActive) return;
      MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
        const id = layer.id + pmtilesLayerSuffixForKind(kind);
        if (this.map.getLayer(id)) {
          this.map.setLayoutProperty(id, 'visibility', 'visible');
        }
      });
    });

    this.map.once('idle', () => {
      this._compareArchivesWarming = false;
      this.updateLayerVisibility();
      this.applyLaneSideOffset();
    });
  }

  /**
   * Disposable compare aid: flip which preloaded PMTiles stack is visible (no source reload).
   */
  swapPmtilesArchive(_kind = PMTILES_COMPARE_KIND.z13) {
    if (!this.map || !USE_PMTILES_SOURCE || !this.pmtilesLoadedSuccessfully) return;
    console.debug(
      'Showing PMTiles compare archive',
      _kind,
      this.filenameForActivePmtilesKind(_kind)
    );
    this.updateLayerVisibility();
    this.applyRouteOverlayVisibility();
  }

  /**
   * Disposable PoC: tear down zg/z13/analysis sources and rebuild them for SP or Spain.
   */
  reloadPmtilesPocRegion(regionId = this.activePmtilesPocRegion()) {
    if (!this.map || !USE_PMTILES_SOURCE || !this.layersInitialized) return;
    const PMTILES_BASE_URL = process.env.REACT_APP_PMTILES_URL;
    if (!PMTILES_BASE_URL) return;

    const files = filenamesForPmtilesPocRegion(regionId);
    console.debug('Reloading PMTiles PoC region', regionId, files);

    MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
      const sourceId = pmtilesSourceIdForKind(kind);
      this.removePmtilesCompareLayersForKind(kind);
      if (this.map.getSource(sourceId)) {
        this.map.removeSource(sourceId);
      }
      this.map.addSource(sourceId, {
        type: 'vector',
        url: PMTILES_BASE_URL + (files[kind] || files.z13),
        promoteId: 'id',
      });
    });

    const layers = this.props.layers || [];
    MAP_PMTILES_COMPARE_KINDS.forEach((kind) => {
      const sourceId = pmtilesSourceIdForKind(kind);
      const layerSuffix = pmtilesLayerSuffixForKind(kind);
      layers
        .slice()
        .reverse()
        .forEach((l) => {
          if (!l.type || l.type === 'way') {
            this.initCyclepathLayerForSource(l, sourceId, layerSuffix);
          } else if (l.type === 'poi' && l.filters) {
            this.initPOILayerForSource(l, sourceId, layerSuffix);
          }
        });
    });

    this.pmtilesLoadedSuccessfully = true;
    this.updateLayerVisibility();
    this.applyLaneSideOffset();
    this.warmComparePmtilesArchives();
  }

  updateRouteTooltips() {
    if (this.props.hideRouteOverlay) {
      this.popups?.clearRouteTooltips?.();
      return;
    }
    if (this.popups) {
      this.popups.updateRouteTooltips(
        this.props.routes,
        this.props.onRouteSelected,
        this.props.selectedRouteIndex
      );
    }
  }

  updateTooltipSelectedState(selectedRouteIndex) {
    if (this.popups) {
      this.popups.updateTooltipSelectedState(selectedRouteIndex);
    }
  }

  /**
   * Set map lighting based on real sun position
   */
  setRealisticLighting() {
    if (!this.map) return;

    // Calculate current sun position for map location
    const sunPosition = getCurrentSunPosition(this.props.lat, this.props.lng);

    if (sunPosition.isDaytime) {
      // Convert spherical coordinates to Cartesian coordinates
      // azimuthal: horizontal angle (0-360 degrees)
      // polar: vertical angle (0-90 degrees)
      const azimuthRad = (sunPosition.azimuthal * Math.PI) / 180;
      const polarRad = (sunPosition.polar * Math.PI) / 180;

      const x = Math.sin(polarRad) * Math.cos(azimuthRad);
      const y = Math.sin(polarRad) * Math.sin(azimuthRad);
      const z = Math.cos(polarRad);

      this.map.setLight({
        anchor: 'viewport',
        color: MAP_COLORS.LIGHT_COLOR,
        intensity: 1,
        position: [x, y, z],
      });
      console.debug(
        `Set realistic lighting: azimuthal=${sunPosition.azimuthal.toFixed(1)}°, polar=${sunPosition.polar.toFixed(1)}°`
      );
    }
  }

  componentDidMount() {
    if (isE2EMode()) {
      console.info('E2E mode enabled: skipping Mapbox GL initialization');
      return;
    }

    // Prevent multiple map initializations
    if (this.map) {
      console.warn('Map already initialized, skipping...');
      return;
    }

    mapboxgl.accessToken = MAPBOX_ACCESS_TOKEN;

    try {
      console.log('Creating Mapbox map...');
      this.map = new mapboxgl.Map({
        container: this.mapContainer,
        style: this.props.style,
        // projection: 'globe',
        preserveDrawingBuffer: true,
        // style: MAP_STYLES.LIGHT,
        // config: {
        //     basemap: {
        //         lightPreset: this.props.style === MAP_STYLES.DARK ? "night" : "daytime",
        //     }
        // },
        center: [this.props.lng, this.props.lat],
        zoom: this.props.zoom,
        attributionControl: false,
        // dragRotate: false,
        // pitchWithRotate: false
      }).addControl(
        new mapboxgl.AttributionControl({
          compact: false,
        })
      );
    } catch (error) {
      console.debug('Error creating Mapbox map:', error);
      // Don't crash the entire app if WebGL isn't available (common in headless browsers).
      this.setState({ webglError: true });
      return;
    }

    if (!this.map) {
      return;
    }

    this.map.on('styleimagemissing', ({ id }) => {
      if (MISSING_BASEMAP_IMAGES.has(id) && !this.map.hasImage(id)) {
        this.map.addImage(id, {
          width: 1,
          height: 1,
          data: new Uint8Array(4),
        });
      }
    });

    // Mapbox tracks window resize, but the map container can change size without one
    // (e.g. --viewport-height updates from visualViewport in index.js). ResizeObserver
    // keeps the canvas in sync in those cases.
    if (typeof ResizeObserver !== 'undefined' && this.mapContainer) {
      this.resizeObserver = new ResizeObserver(() => {
        if (this.map) this.map.resize();
      });
      this.resizeObserver.observe(this.mapContainer);
    }

    // Pass the map reference to the parent component
    if (this.props.setMapRef) {
      this.props.setMapRef(this.map);
    }

    // Once the map has finished its initial render and tile loading, tell GTM
    // (via dataLayer) that the map is ready. This is the trigger GTM uses to
    // load deferred tags like PostHog, keeping them off the boot critical path.
    this.map.once('idle', () => {
      Analytics.signalMapReady();
    });

    this.popups = new MapPopups(
      this.map,
      this.props.debugMode,
      this.props.isDarkMode,
      this.props.location,
      {
        getBicingStationForPoi: (opts) => this.bicing?.matchStationForPoi(opts) ?? null,
      }
    );

    // Set up global function for popup routing button
    window.setDestinationFromPopup = (coordinates) => {
      if (
        this.props.directionsPanelRef &&
        this.props.directionsPanelRef.setDestinationFromMapClick
      ) {
        this.props.directionsPanelRef.setDestinationFromMapClick(coordinates);
        // Close all popups after setting destination
        this.popups.closeAllPopups();
      }
    };

    window.toggleFavoriteFromPopup = (btn) => {
      if (!btn || !btn.dataset) return;
      const lng = Number(btn.dataset.favLng);
      const lat = Number(btn.dataset.favLat);
      const title = btn.dataset.favTitle != null ? String(btn.dataset.favTitle) : '';
      const favoriteId = btn.dataset.favId ? String(btn.dataset.favId) : undefined;

      let subtitle = '';
      let placeTypes;
      let placeId;
      let areaContext;
      if (btn.hasAttribute('data-fav-place-types')) {
        try {
          placeTypes = JSON.parse(btn.dataset.favPlaceTypes || '[]');
        } catch {
          placeTypes = undefined;
        }
        subtitle = btn.dataset.favSubtitle != null ? String(btn.dataset.favSubtitle) : '';
        if (btn.dataset.favPlaceId) placeId = String(btn.dataset.favPlaceId);
        if (btn.dataset.favAreaContext) areaContext = String(btn.dataset.favAreaContext);
      }

      let next;
      let added;
      if (favoriteId && readFavorites().some((f) => f.id === favoriteId)) {
        next = removeFavorite(favoriteId);
        added = false;
      } else {
        const r = toggleFavorite({
          lng,
          lat,
          title: title || '',
          subtitle,
          placeTypes,
          placeId,
          areaContext,
        });
        next = r.favorites;
        added = r.added;
      }
      if (this.props.onFavoritesChanged) {
        this.props.onFavoritesChanged(next);
      }
      this.applyFavoriteMarkers(next);

      const iconEl = btn.querySelector('.popup-fav-btn__icon');
      const labelEl = btn.querySelector('.popup-fav-btn__label');
      if (added) {
        btn.classList.add('popup-fav-btn--active');
        if (iconEl)
          iconEl.innerHTML =
            '<svg fill="currentColor" stroke="currentColor" stroke-width="0" viewBox="0 0 24 24" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="M11.645 20.91l-.007-.003-.022-.012a15.247 15.247 0 01-.383-.218 25.18 25.18 0 01-4.244-3.17C4.688 15.36 2.25 12.174 2.25 8.25 2.25 5.322 4.714 3 7.688 3A5.5 5.5 0 0112 5.052 5.5 5.5 0 0116.313 3c2.973 0 5.437 2.322 5.437 5.25 0 3.925-2.438 7.111-4.739 9.256a25.175 25.175 0 01-4.244 3.17l-.022.012-.007.004-.002.001h-.002L12 21.12l-1.645-.211z" clip-rule="evenodd"/></svg>';
        if (labelEl) labelEl.textContent = 'Favoritado';
      } else {
        btn.classList.remove('popup-fav-btn--active');
        if (iconEl)
          iconEl.innerHTML =
            '<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z"/></svg>';
        if (labelEl) labelEl.textContent = 'Favoritar';
      }
    };

    this.loadImages();

    // Initialize map after style is loaded
    this.initializeMapAfterStyleLoad();

    this.syncMapState();
  }

  initMapControls() {
    if (!this.props.embedMode) {
      const geolocate = new mapboxgl.GeolocateControl({
        positionOptions: {
          enableHighAccuracy: true,
        },
        trackUserLocation: IS_MOBILE ? true : false,
        showUserHeading: IS_MOBILE ? true : false,
        // Mapbox only runs _updateCamera when followUserLocation is true, including
        // one-shot desktop mode (trackUserLocation: false). followUserLocation: false
        // here made clicks succeed but the map never moved.
        followUserLocation: true,
      });

      // Store reference to geolocate control
      this.geolocateControl = geolocate;

      geolocate.on('geolocate', (result) => {
        console.debug('geolocate', result);
        userLocationCache.set(
          { lng: result.coords.longitude, lat: result.coords.latitude },
          { accuracy: result.coords.accuracy, source: 'mapbox-geolocate' }
        );
        // No reverse-geocode here: this event fires on every GPS fix while tracking is
        // active (potentially very frequently), and its result was unused (place_name
        // was never applied). syncMapState/setRealisticLighting don't need it either.
        this.syncMapState();
        this.setRealisticLighting();
      });

      // Listen to tracking events to sync state for persistence
      // The control handles all button clicks and tracking logic internally
      // We just sync the state to React for localStorage persistence
      if (IS_MOBILE && this.props.onTrackingUserLocationChange) {
        geolocate.on('trackuserlocationstart', () => {
          console.debug('Geolocation tracking started');
          this.props.onTrackingUserLocationChange(true);
        });

        geolocate.on('trackuserlocationend', () => {
          console.debug('Geolocation tracking ended (user moved map or stopped tracking)');
          this.props.onTrackingUserLocationChange(false);
        });

        // Handle errors (e.g., permission denied) - stop tracking state
        geolocate.on('error', (error) => {
          console.debug('Geolocation error:', error);
          if (this.props.isTrackingUserLocation) {
            this.props.onTrackingUserLocationChange(false);
          }
        });
      }

      this.map.addControl(geolocate, 'bottom-right');
      const geolocateButton = geolocate._container?.querySelector('button');
      if (geolocateButton) geolocateButton.setAttribute('aria-label', 'Mostrar minha localização');
      // Desktop: control stays mounted for trigger(), but the visible button lives in the topbar.
      if (!IS_MOBILE && geolocate._container) {
        geolocate._container.classList.add('mapboxgl-ctrl-geolocate-host--topbar');
      }

      // Restore tracking state if it was active before
      // Note: trigger() will start tracking if trackUserLocation is true
      // It may prompt for permission if not already granted
      if (
        IS_MOBILE &&
        this.props.isTrackingUserLocation &&
        this.props.onTrackingUserLocationChange
      ) {
        // Wait for the control to be fully initialized and added to the map
        // Use a longer timeout to ensure the control is ready
        setTimeout(() => {
          try {
            if (geolocate && typeof geolocate.trigger === 'function') {
              geolocate.trigger();
              console.debug('Restored geolocation tracking from localStorage');
            } else {
              console.debug('Geolocate control not ready for restoration');
            }
          } catch (error) {
            console.debug('Could not restore geolocation tracking:', error);
            // If restoration fails, update state to false to avoid stuck state
            this.props.onTrackingUserLocationChange(false);
          }
        }, 1000);
      }

      this.initCompassControl();

      // this.map.addControl(new mapboxgl.FullscreenControl({
      //     container: document.querySelector('body')
      // }), 'bottom-right');
    }
  }

  triggerGeolocate() {
    if (this.geolocateControl && typeof this.geolocateControl.trigger === 'function') {
      this.geolocateControl.trigger();
    }
  }

  initCompassControl() {
    const navigationControl = new mapboxgl.NavigationControl({
      showCompass: true,
      showZoom: false,
      visualizePitch: true,
    });
    this.map.addControl(navigationControl, 'right');

    const compassControlContainer = navigationControl._container;
    const compassButton = navigationControl._container?.querySelector('.mapboxgl-ctrl-compass');
    if (!compassControlContainer) return;
    compassControlContainer.classList.add('ciclomapa-compass-control');
    if (compassButton) compassButton.setAttribute('aria-label', 'Reorientar mapa ao norte');

    const rotationOrPitchThreshold = 0.1;
    const normalizeBearing = (bearing) => {
      const normalized = ((bearing % 360) + 360) % 360;
      return normalized > 180 ? normalized - 360 : normalized;
    };

    const updateCompassVisibility = () => {
      const hasRotation =
        Math.abs(normalizeBearing(this.map.getBearing())) > rotationOrPitchThreshold;
      const hasPitch = this.map.getPitch() > rotationOrPitchThreshold;
      const shouldShowCompass = hasRotation || hasPitch;
      compassControlContainer.classList.toggle('is-visible', shouldShowCompass);

      if (compassButton) {
        compassButton.setAttribute('aria-hidden', shouldShowCompass ? 'false' : 'true');
      }
    };

    updateCompassVisibility();
    this.map.on('rotate', updateCompassVisibility);
    this.map.on('pitch', updateCompassVisibility);
    this.map.on('rotateend', updateCompassVisibility);
    this.map.on('pitchend', updateCompassVisibility);
  }

  /**
   * Initialize map after style is fully loaded
   * Handles the complex Mapbox style loading lifecycle cleanly
   */
  initializeMapAfterStyleLoad() {
    const handleStyleReady = async () => {
      try {
        await this.initializeAfterStyleLoad();
      } catch (error) {
        console.error('Error initializing map after style load:', error);
      }
    };

    // If style is already loaded, initialize immediately
    if (this.map.isStyleLoaded()) {
      handleStyleReady();
      return;
    }

    // Otherwise, wait for style to load
    const styleLoadHandler = () => {
      console.debug('style.load');

      // Initialize as soon as the style data is ready (now or on next styledata).
      this.awaitStyleReady().then(handleStyleReady);

      // Clean up the style.load listener
      this.map.off('style.load', styleLoadHandler);
    };

    this.map.on('style.load', styleLoadHandler);
  }

  async initializeAfterStyleLoad() {
    await this.initLayers();
    this.initMapControls();
    this.setRealisticLighting();
    if (this.props.globalSearchPin) {
      this.applyGlobalSearchPin(this.props.globalSearchPin);
    }
  }

  loadImages() {
    // Load comment icons if not already loaded
    if (!this.map.hasImage('commentIcon')) {
      this.map.loadImage(iconsMap['poi-comment'], (error, image) => {
        if (error) throw error;
        this.map.addImage('commentIcon', image);
      });
    }
    if (!this.map.hasImage('commentIcon--light')) {
      this.map.loadImage(iconsMap['poi-comment--light'], (error, image) => {
        if (error) throw error;
        this.map.addImage('commentIcon--light', image);
      });
    }

    // Load all other icons if not already loaded
    Object.keys(iconsMap).forEach((key) => {
      if (!this.map.hasImage(key)) {
        this.map.loadImage(iconsMap[key], (error, image) => {
          if (error) throw error;
          this.map.addImage(key, image);
        });
      }
    });

    this.map.loadImage(arrowSdf, (error, image) => {
      if (error) throw error;
      this.map.addImage('arrowSdf', image, { sdf: true });
    });

    Object.entries(arrowIcons).forEach(([key, src]) => {
      this.map.loadImage(src, (error, image) => {
        if (error) throw error;
        this.map.addImage(key, image);
      });
    });
  }

  initFavoritesLayer() {
    const map = this.map;
    if (!map || !map.getSource('favoritesSrc')) return;

    if (!map.getLayer('favorites')) {
      map.addLayer({
        id: 'favorites',
        type: 'symbol',
        source: 'favoritesSrc',
        layout: {
          'icon-image': this.props.isDarkMode ? 'poi-favorite' : 'poi-favorite--light',
          'icon-size': 0.5,
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: {
          'icon-occlusion-opacity': 1,
          'icon-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.85, 1],
        },
      });

      const self = this;

      map.on('mouseenter', 'favorites', () => {
        map.getCanvas().style.cursor = 'pointer';
      });

      map.on('mouseleave', 'favorites', () => {
        map.getCanvas().style.cursor = '';
      });

      map.on('click', 'favorites', (e) => {
        if (!e.features?.length) return;
        const f = e.features[0];
        const [lng, lat] = f.geometry.coordinates;
        let placeTypes = [];
        try {
          placeTypes = JSON.parse(f.properties.placeTypes || '[]');
        } catch {}
        const favId =
          f.properties.favoriteId != null && f.properties.favoriteId !== ''
            ? String(f.properties.favoriteId)
            : undefined;
        const favPlaceId =
          f.properties.placeId != null && f.properties.placeId !== ''
            ? String(f.properties.placeId)
            : undefined;
        const areaCtx =
          f.properties.areaContext != null && f.properties.areaContext !== ''
            ? String(f.properties.areaContext)
            : undefined;
        self.popups.showSearchResultPopup({
          lng,
          lat,
          title: f.properties.title || '',
          address: f.properties.subtitle || '',
          placeTypes,
          favoriteId: favId,
          placeId: favPlaceId,
          areaContext: areaCtx,
        });
      });
    }

    this.applyFavoriteMarkers(this.props.favorites);
  }

  shouldShowBicingOverlay() {
    if (!ENABLE_BICING_LIVE) return false;
    const hasRoutes = !!(this.props.routes && this.props.routes.routes?.length > 0);
    if (hasRoutes) return false;
    const estacoes = (this.props.layers || []).find((l) => l.name === 'Estações');
    return !!(estacoes && estacoes.isActive);
  }

  async initBicing() {
    if (!ENABLE_BICING_LIVE || !this.map) return;
    this.bicing = createBicingMapController(this.map, {
      shouldShow: () => this.shouldShowBicingOverlay(),
      isInRouteMode: () => !!this.props.isInRouteMode,
      isDarkMode: () => !!this.props.isDarkMode,
      getSymbolMinZoom: () => {
        const estacoes = (this.props.layers || []).find((l) => l.name === 'Estações');
        return estacoes?.zoomThreshold ?? 15;
      },
      onStationClick: (station) => {
        this.popups?.showBicingStationPopup(station);
        this.focusFeatureOnMobile({
          geometry: { type: 'Point', coordinates: [station.lon, station.lat] },
        });
      },
    });
    await this.bicing.init();
  }

  async initLayers() {
    // The order in which layers are initialized will define their paint order
    await this.initGeojsonLayers(this.props.layers);

    this.initRoutesLayers();

    if (ENABLE_COMMENTS) {
      this.initCommentsLayer();
    }

    this.initFavoritesLayer();
    await this.initBicing();

    // Restore current routes if they exist
    if (this.props.routes) {
      this.updateRoutesLayer(this.props.routes);
      this.applyRouteOverlayVisibility();
      if (this.props.hoveredRouteIndex !== null && this.props.hoveredRouteIndex !== undefined) {
        this.updateHoveredRoute(this.props.hoveredRouteIndex);
      }
    }

    this.syncMapState();

    this.initBoundaryLayer();

    // Initial way/POI visibility for route mode (updateRoutesLayer already set sources).
    this.updateLayerVisibility();
    this.applyCleanModeBasemapLabels();

    this.map.on('moveend', this.debouncedOnMapMoveEnded);
  }

  componentWillUnmount() {
    this.bicing?.destroy();
    this.bicing = null;

    if (this.resizeObserver) {
      try {
        this.resizeObserver.disconnect();
      } catch {
        // ignore
      }
      this.resizeObserver = null;
    }

    if (this.popups) {
      this.popups.destroy();
    }
    document.removeEventListener('newComment', this.newComment);
    document.removeEventListener('ciclomapa-comment-at', this.openCommentAtCoordinates);

    if (this.globalSearchMarker) {
      try {
        this.globalSearchMarker.remove();
      } catch (e) {
        /* ignore */
      }
      this.globalSearchMarker = null;
    }
    if (this.elevationHoverMarker) {
      try {
        this.elevationHoverMarker.remove();
      } catch (e) {
        /* ignore */
      }
      this.elevationHoverMarker = null;
    }
    this.stopRouteCalculatingPulse();
    if (this.popups) {
      this.popups.searchResultPopup?.off?.('close', this._onSearchResultPopupClosed);
    }

    // Cancel any pending debounced calls
    if (this.debouncedOnMapMoveEnded) {
      this.debouncedOnMapMoveEnded.cancel();
    }

    if (this.map) {
      // Remove all event listeners to prevent memory leaks
      this.map.off();

      // Remove all layers
      const style = this.map.getStyle();
      if (style && style.layers) {
        style.layers.forEach((layer) => {
          if (this.map.getLayer(layer.id)) {
            this.map.removeLayer(layer.id);
          }
        });
      }

      // Remove all sources
      if (style && style.sources) {
        Object.keys(style.sources).forEach((sourceId) => {
          if (this.map.getSource(sourceId)) {
            this.map.removeSource(sourceId);
          }
        });
      }

      // Remove the map instance
      this.map.remove();
      this.map = null;
    }
  }

  newComment() {
    if (!ENABLE_COMMENTS) return;
    this.setState({ showCommentCursor: true }, () => {
      this.map.once('click', (e) => {
        this.newCommentCoords = e.lngLat;
        this.showCommentModal();
      });
    });
  }

  render() {
    return (
      <>
        {/* Thanks https://blog.mapbox.com/mapbox-gl-js-react-764da6cc074a */}
        <div
          data-testid="map-container"
          ref={(el) => (this.mapContainer = el)}
          className={
            isE2EMode() || this.state.webglError
              ? 'h-[var(--viewport-height,100vh)] min-h-[var(--viewport-height,100vh)] w-full'
              : undefined
          }
        >
          {this.state.webglError && (
            <div
              className="box-border flex h-full w-full flex-col items-center justify-center gap-2 p-6 text-center text-base leading-normal text-white"
              role="alert"
            >
              <p className="m-0 max-w-md">
                Não deu para desenhar o mapa. Seu navegador não tem suporte a WebGL, ou ele está
                desligado.
              </p>
              <p className="m-0 max-w-md">Tente outro navegador, ou recarregue a página.</p>
              <button
                type="button"
                className="mt-2 rounded-full border border-current bg-transparent px-4 py-2 text-inherit"
                onClick={() => window.location.reload()}
              >
                Recarregar
              </button>
            </div>
          )}
        </div>

        {ENABLE_COMMENTS && this.state.showCommentCursor && (
          <NewCommentCursor isDarkMode={this.props.isDarkMode} />
        )}

        {ENABLE_COMMENTS && (
          <CommentModal
            location={this.props.location}
            open={this.state.showCommentModal}
            tagsList={this.state.tagsList}
            coords={this.newCommentCoords}
            z={this.props.z}
            airtableDatabase={this.airtableDatabase}
            afterCreate={this.afterCommentCreate}
            onCancel={this.hideCommentModal}
          />
        )}
      </>
    );
  }
}

export { Map };

// Wrapper component to use the directions context with the class component
const MapWrapper = React.forwardRef((props, ref) => {
  const directionsContext = useDirections();
  const directions = directionsContext.directions;
  const visibleRouteIndices = directionsContext.visibleRouteIndices;
  const routesForMap = React.useMemo(() => {
    if (!directions?.routes?.length) return directions;
    if (!visibleRouteIndices) return directions;
    const keep = new Set(visibleRouteIndices);
    return {
      ...directions,
      routes: directions.routes.filter((_, index) => keep.has(index)),
    };
  }, [directions, visibleRouteIndices]);

  return (
    <Map
      ref={ref}
      {...props}
      routes={routesForMap}
      selectedRouteIndex={directionsContext.selectedRouteIndex}
      hoveredRouteIndex={directionsContext.hoveredRouteIndex}
      onRouteSelected={directionsContext.selectRoute}
      onRouteHovered={directionsContext.hoverRoute}
      isInRouteMode={directionsContext.isInRouteMode}
      elevationHoverLngLat={directionsContext.elevationHoverLngLat}
      directionsLoading={directionsContext.directionsLoading}
    />
  );
});

export default MapWrapper;
