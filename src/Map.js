import React, { Component } from 'react';
import { useDirections } from './contexts/DirectionsContext';

import mapboxgl from 'mapbox-gl';
import turfBbox from '@turf/bbox';
import turfCircle from '@turf/circle';
import turfLength from '@turf/length';
import 'mapbox-gl/dist/mapbox-gl.css';

import { layerMatchExpression } from './config/layersCatalog.js';
import {
  HALL_CITY_NEEDLE,
  HALL_GIS_DEBUG_SOURCE,
  HALL_GIS_KM_EVENT,
  HALL_GIS_SOURCE_ID,
  hallGisQueryUrl,
  hallGroupIsAvailable,
  hallOverlayPaintsAtLocation,
  setHallGisKmForGroup,
  tagHallGisDiff,
} from './config/hallOverlays.js';
import { tagHallInventories } from './utils/geojsonUtils.js';
import OpticalOverlap from './components/OpticalOverlap.js';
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
  PMTILES_FILENAME,
  PMTILES_SOURCE_ID,
  PMTILES_SOURCE_LAYER,
  LOW_ZOOM_WIDTH_DIVISOR,
  ROUTES_ACTIVE_LOW_ZOOM_WIDTH_DIVISOR,
  ROUTES_ACTIVE_HIGH_ZOOM_WIDTH_MULTIPLIER,
  DEFAULT_ZOOM,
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

function ringSignedArea(ring) {
  let sum = 0;
  for (let i = 0, n = ring.length - 1; i < n; i++) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return sum;
}

function isClosedRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  const first = ring[0];
  const last = ring[ring.length - 1];
  return (
    Array.isArray(first) && Array.isArray(last) && first[0] === last[0] && first[1] === last[1]
  );
}

export function closedOuterRingsFromGeometry(geometry) {
  let rawRings = [];
  if (geometry?.type === 'Polygon') {
    rawRings = [geometry.coordinates?.[0]];
  } else if (geometry?.type === 'MultiPolygon') {
    rawRings = (geometry.coordinates || []).map((poly) => poly?.[0]);
  }
  return rawRings.filter(isClosedRing);
}

const CITY_ADMIN_LEVELS = new Set(['4', '6', '7', '8']);

function featureOuterArea(feature) {
  const rings = closedOuterRingsFromGeometry(feature.geometry);
  if (!rings.length) return 0;
  return rings.reduce((sum, ring) => sum + Math.abs(ringSignedArea(ring)), 0);
}

/** Prefer a municipality/state polygon (largest if several), not a random inner RA. */
export function pickCityBoundaryFeature(features) {
  const admin = (features || []).filter((f) => f?.properties?.boundary === 'administrative');
  const preferred = admin.filter((f) =>
    CITY_ADMIN_LEVELS.has(String(f.properties?.admin_level || ''))
  );
  const pool = preferred.length ? preferred : admin;
  let best = null;
  let bestArea = -1;
  for (const f of pool) {
    const area = featureOuterArea(f);
    if (area > bestArea) {
      bestArea = area;
      best = f;
    }
  }
  return best;
}

/** RFC 7946 holes are clockwise. OSM outers are usually CCW; using those as holes paints the mask over the whole map. */
export function ringsAsPolygonHoles(rings) {
  return rings.map((ring) => (ringSignedArea(ring) > 0 ? ring.slice().reverse() : ring.slice()));
}

/** GeoJSON source holding endpoint circles used alongside route-mode POI `within` filters */
const ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID = 'route-endpoint-poi-zones';

/** Suffix on every app data layer id built from the PMTiles source (e.g. `ciclovia--pmtiles`). */
const PMTILES_LAYER_SUFFIX = '--pmtiles';
/** Same layers, painted from the per-city Overpass GeoJSON (what analytics counts). */
export const GEOJSON_LAYER_SUFFIX = '--geojson';
export const OSM_GEOJSON_SOURCE_ID = 'osm-geojson';

/** Debug-panel overlap halo: fat translucent stroke under cycle lanes. */
export const OVERLAP_XRAY_EVENT = 'ciclomapa:overlap-xray';
export const OVERLAP_XRAY_STORAGE_KEY = 'ciclomapa-debug-overlap-xray';
const OVERLAP_HALO_INFIX = '--halo';
const overlapXrayOriginals = new WeakMap();

export function readOverlapXrayEnabled() {
  try {
    return window.localStorage.getItem(OVERLAP_XRAY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function dataLayerSuffix(layerId) {
  if (layerId.endsWith(GEOJSON_LAYER_SUFFIX)) return GEOJSON_LAYER_SUFFIX;
  if (layerId.endsWith(PMTILES_LAYER_SUFFIX)) return PMTILES_LAYER_SUFFIX;
  return '';
}

function overlapHaloLayerId(baseLayerId) {
  const suffix = dataLayerSuffix(baseLayerId);
  if (!suffix) return `${baseLayerId}${OVERLAP_HALO_INFIX}`;
  return `${baseLayerId.slice(0, -suffix.length)}${OVERLAP_HALO_INFIX}${suffix}`;
}

function isOverlapHaloLayer(layer) {
  const id = layer?.id || '';
  return (
    layer?.type === 'line' &&
    (id.includes(`${OVERLAP_HALO_INFIX}${PMTILES_LAYER_SUFFIX}`) ||
      id.includes(`${OVERLAP_HALO_INFIX}${GEOJSON_LAYER_SUFFIX}`))
  );
}

function isOverlapXrayCoreLayer(layer) {
  if (!layer || layer.type !== 'line') return false;
  const id = layer.id || '';
  if (!dataLayerSuffix(id)) return false;
  if (
    id.includes('--interactive') ||
    id.includes('--routes-active') ||
    id.includes(OVERLAP_HALO_INFIX)
  ) {
    return false;
  }
  return true;
}

function mapboxSourceFields(sourceId, sourceLayer) {
  return sourceLayer ? { source: sourceId, 'source-layer': sourceLayer } : { source: sourceId };
}

/** Show a wide translucent halo under cycle lanes so stacked ways look brighter. */
export function applyOverlapXray(map, enabled) {
  if (!map || typeof map.getStyle !== 'function') return;
  let style;
  try {
    style = map.getStyle();
  } catch {
    return;
  }
  const layers = style?.layers;
  if (!Array.isArray(layers)) return;

  for (const layer of layers) {
    if (!isOverlapHaloLayer(layer)) continue;
    const baseId = layer.id.replace(OVERLAP_HALO_INFIX, '');
    const baseVisible =
      typeof map.getLayer === 'function' &&
      map.getLayer(baseId) &&
      (typeof map.getLayoutProperty !== 'function' ||
        map.getLayoutProperty(baseId, 'visibility') !== 'none');
    map.setLayoutProperty(layer.id, 'visibility', enabled && baseVisible ? 'visible' : 'none');
  }

  const cores = layers.filter(isOverlapXrayCoreLayer);
  if (enabled) {
    let snap = overlapXrayOriginals.get(map);
    if (!snap) {
      snap = {};
      overlapXrayOriginals.set(map, snap);
    }
    for (const layer of cores) {
      if (!snap[layer.id]) {
        snap[layer.id] = {
          opacity:
            typeof map.getPaintProperty === 'function'
              ? map.getPaintProperty(layer.id, 'line-opacity')
              : undefined,
        };
      }
      map.setPaintProperty(layer.id, 'line-opacity', 0.75);
    }
    return;
  }

  const snap = overlapXrayOriginals.get(map);
  if (!snap) return;
  for (const layer of cores) {
    const orig = snap[layer.id];
    if (!orig) continue;
    map.setPaintProperty(layer.id, 'line-opacity', orig.opacity ?? 1);
  }
  overlapXrayOriginals.delete(map);
}

/** Debug-only GeoJSON overlay for pairing tags (`ciclomapa:*`). Not used in production. */
const DEDUPE_DEBUG_SOURCE_ID = 'dedupe-debug';

const EMPTY_GEOJSON = { type: 'FeatureCollection', features: [] };

const MISSING_BASEMAP_IMAGES = new Set([
  'turning-circle-outline',
  'turning-circle',
  'oneway-small',
  'oneway-large',
]);

/** Geo sources for app data layers; basemap (e.g. composite) is everything else. */
const CICLOMAPA_DATA_SOURCES = new Set([
  PMTILES_SOURCE_ID,
  OSM_GEOJSON_SOURCE_ID,
  DEDUPE_DEBUG_SOURCE_ID,
  HALL_GIS_SOURCE_ID,
  'commentsSrc',
  'favoritesSrc',
  'route-selected',
  'routes-unselected',
  'overlapping-cyclepaths-selected',
  'overlapping-cyclepaths-unselected',
  'boundaryLineSrc',
  ROUTE_ENDPOINT_POI_ZONES_SOURCE_ID,
]);

function isE2EMode() {
  return typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('e2e');
}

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
    this._onOverlapXray = (e) => {
      applyOverlapXray(this.map, !!e.detail?.enabled);
      this.setOpticalOverlap(!!e.detail?.enabled);
    };
    window.addEventListener(OVERLAP_XRAY_EVENT, this._onOverlapXray);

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
    if (l.mapboxFilter) return l.mapboxFilter;
    return layerMatchExpression(l);
  }

  osmFilterLayerIds(layer) {
    const suffixes = [PMTILES_LAYER_SUFFIX, GEOJSON_LAYER_SUFFIX];
    if (layer.type === 'poi') {
      return suffixes.flatMap((suffix) => {
        const baseLayerId = layer.id + suffix;
        return [baseLayerId + 'circles', baseLayerId, baseLayerId + 'polygon'];
      });
    }
    return suffixes.flatMap((suffix) => {
      const baseLayerId = layer.id + suffix;
      return [
        baseLayerId,
        layer.id + '--interactive' + suffix,
        layer.id + '--routes-active' + suffix,
        overlapHaloLayerId(baseLayerId),
        baseLayerId + '--arrows',
      ];
    });
  }

  applyOsmFiltersForLayer(layer) {
    const map = this.map;
    if (!map || (!layer?.filters && !layer?.mapboxFilter)) return;
    const filters = this.convertFilterToMapboxFilter(layer);
    this.osmFilterLayerIds(layer).forEach((id) => {
      if (map.getLayer(id)) {
        map.setFilter(id, filters);
      }
    });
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

  initPOILayerForSource(
    l,
    sourceId,
    sourceLayer = PMTILES_SOURCE_LAYER,
    layerSuffix = PMTILES_LAYER_SUFFIX
  ) {
    if (!this.map.getSource(sourceId)) return;

    const filters = this.convertFilterToMapboxFilter(l);
    const sourceFields = mapboxSourceFields(sourceId, sourceLayer);
    const layerId = l.id + layerSuffix;
    const featureStateTarget = (id) =>
      sourceLayer ? { source: sourceId, sourceLayer, id } : { source: sourceId, id };
    const startHidden = layerSuffix === GEOJSON_LAYER_SUFFIX;

    const layerUnderneathName = this.getLayerUnderneathName(this.map);

    // Circles (lower zoom levels)
    this.map.addLayer(
      {
        id: layerId + 'circles',
        name: l.name,
        ...sourceFields,
        filter: filters,
        description: l.description,
        type: 'circle',
        maxzoom: l.zoomThreshold,
        ...(startHidden ? { layout: { visibility: 'none' } } : {}),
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
          'circle-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.7, 1.0],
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
      ...sourceFields,
      filter: filters,
      description: l.description,
      type: 'fill',
      paint: {
        'fill-color': adjustColorBrightness(l.style.textColor, this.props.isDarkMode ? -0.1 : 0.2),
        'fill-opacity': 0.2,
      },
      ...(startHidden ? { layout: { visibility: 'none' } } : {}),
      // }, layerUnderneathName); // This one should be on TOP of the rest!
    });

    // Icons (higher zoom levels)
    this.map.addLayer({
      id: layerId,
      name: l.name,
      type: 'symbol',
      ...sourceFields,
      filter: filters,
      description: l.description,
      minzoom: l.zoomThreshold,
      layout: {
        'text-field': l.name !== 'Estações' ? ['get', 'name'] : '',
        'text-font': ['IBM Plex Sans Medium'],
        'text-letter-spacing': 0.05,
        'text-max-width': 8,
        'icon-size': 0.5,
        // 'icon-size': [
        //     "interpolate",
        //         ["exponential", 1.5],
        //         ["zoom"],
        //         10, 0.2,
        //         15, 0.5
        // ],
        'text-size': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 10, 18, 14],
        // 'text-variable-anchor': ['left'],
        'text-variable-anchor': ['top'],
        'icon-padding': 0,
        'icon-offset': [0, -14],
        'text-offset': [0, 0.5],
        'icon-allow-overlap': true,
        'icon-image': this.props.isDarkMode ? `${l.icon}` : `${l.icon}--light`,
        ...(startHidden ? { visibility: 'none' } : {}),
      },
      paint: {
        'icon-occlusion-opacity': 1,
        'text-occlusion-opacity': 1,
        'text-color': l.style.textColor || 'white',
        'text-halo-width': 1,
        'text-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.7, 1.0],
        'icon-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.7, 1.0],
        'text-halo-color': this.props.isDarkMode ? MAP_COLORS.DARK.HALO : MAP_COLORS.LIGHT.HALO,
      },
      // }, layerUnderneathName); // This one should be on TOP of the rest!
    });

    // Interactions
    const self = this;

    // Helper function to handle POI interactions
    const handlePOIInteraction = (e, interactionType) => {
      if (e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD) {
        return;
      }

      if (self.props.isInRouteMode) {
        e.originalEvent.preventDefault();
        return;
      }

      const clearHoveredPoi = () => {
        if (self.hoveredPOI == null) return;
        self.map.setFeatureState(featureStateTarget(self.hoveredPOI), { hover: false });
      };

      if (interactionType === 'mouseenter' && e.features.length > 0) {
        const feature = e.features[0];
        const featureId = feature.id ?? feature.properties?.id ?? feature.properties?.['@id'];
        if (featureId == null) return;

        self.map.getCanvas().style.cursor = 'pointer';
        clearHoveredPoi();
        self.hoveredPOI = featureId;
        self.map.setFeatureState(featureStateTarget(featureId), { hover: true });
      } else if (interactionType === 'mouseleave') {
        if (self.hoveredPOI != null) {
          self.map.getCanvas().style.cursor = '';
          clearHoveredPoi();
        }
        self.hoveredPOI = null;
      } else if (interactionType === 'click') {
        if (e.features.length > 0 && !e.originalEvent.defaultPrevented) {
          clearHoveredPoi();
          self.hoveredPOI = null;
          self.popups.showPOIPopup(e, iconsMap[l.icon + '-2x'], l.icon);
          self.focusFeatureOnMobile(e.features[0]);
        }
      }

      e.originalEvent.preventDefault();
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

  tearDownBoundaryLayer() {
    if (!this.map) return;
    if (this.map.getLayer('boundary-mask')) this.map.removeLayer('boundary-mask');
    if (this.map.getSource('boundaryMaskSrc')) this.map.removeSource('boundaryMaskSrc');
    if (this.map.getLayer('boundary-layer-halo')) this.map.removeLayer('boundary-layer-halo');
    if (this.map.getLayer('boundary-layer')) this.map.removeLayer('boundary-layer');
    if (this.map.getSource('boundaryLineSrc')) this.map.removeSource('boundaryLineSrc');
  }

  scheduleBoundaryLayerRetry(retryId) {
    if (!this.map) return;
    const retry = () => {
      if (retryId !== this._boundaryRetryId) return;
      this.map.off('idle', retry);
      this.map.off('styledata', retry);
      this.initBoundaryLayer();
    };
    this.map.once('idle', retry);
    this.map.once('styledata', retry);
  }

  initBoundaryLayer() {
    if (!this.map) return;
    this._boundaryRetryId = (this._boundaryRetryId || 0) + 1;
    const retryId = this._boundaryRetryId;

    // About modal loads the same city file for its stats, but the mask is only
    // for the analytics sidebar and the route panel.
    const showBoundary = this.props.shouldShowCityBoundary
      ? this.props.shouldShowCityBoundary()
      : this.props.needsCityGeoJsonContext?.();
    const shouldShow = ENABLE_BOUNDARY_LAYER && Boolean(showBoundary);

    // Closing Analytics swaps PMTiles back in and isStyleLoaded() is often
    // false during that. Still tear down so the mask doesn't stick.
    if (!shouldShow) {
      try {
        this.tearDownBoundaryLayer();
      } catch {
        // Style may be mid-swap; skip this pass.
      }
      return;
    }

    // Reopening happens in the same style-not-loaded window. Don't add yet,
    // and don't tear down a mask we are about to put back: wait until idle.
    if (!this.map.isStyleLoaded()) {
      this.scheduleBoundaryLayerRetry(retryId);
      return;
    }

    try {
      this.tearDownBoundaryLayer();
    } catch {
      this.scheduleBoundaryLayerRetry(retryId);
      return;
    }

    const isDarkMode = this.props.isDarkMode;
    const boundaryLineColor = isDarkMode ? MAP_COLORS.DARK.BOUNDARY : MAP_COLORS.LIGHT.BOUNDARY;

    const boundary = pickCityBoundaryFeature(this.props.data?.features);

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
    const outerRings = closedOuterRingsFromGeometry(boundary.geometry);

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
              ...ringsAsPolygonHoles(outerRings),
            ],
          },
        },
      ],
    };

    try {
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
            'fill-opacity': [
              'interpolate',
              ['linear'],
              ['zoom'],
              9,
              0.15,
              13,
              isDarkMode ? 0.5 : 0.3,
            ],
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
    } catch {
      this.scheduleBoundaryLayerRetry(retryId);
    }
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

  initCyclepathLayerForSource(
    l,
    sourceId,
    sourceLayer = PMTILES_SOURCE_LAYER,
    layerSuffix = PMTILES_LAYER_SUFFIX
  ) {
    if (!this.map.getSource(sourceId)) return;

    const filters = this.convertFilterToMapboxFilter(l);

    const layerUnderneathName = this.getLayerUnderneathName(this.map);
    const self = this;

    const sourceFields = mapboxSourceFields(sourceId, sourceLayer);
    const featureStateTarget = (id) =>
      sourceLayer ? { source: sourceId, sourceLayer, id } : { source: sourceId, id };
    const isDebugGeoJsonOverlay = !sourceLayer && l.onlyDebug;
    const startHidden = layerSuffix === GEOJSON_LAYER_SUFFIX;
    const interactiveLayerId = l.id + '--interactive' + layerSuffix;
    const normalLayerId = l.id + layerSuffix;
    const haloLayerId = overlapHaloLayerId(normalLayerId);
    const routesActiveLayerId = l.id + '--routes-active' + layerSuffix;

    const lineOffset = [
      'interpolate',
      ['exponential', 1.5],
      ['zoom'],
      10,
      [
        'case',
        ['==', ['get', 'cycleway:right'], 'lane'],
        Math.max(1, l.style.lineWidth / 4),
        ['==', ['get', 'cycleway:left'], 'lane'],
        Math.min(-1, -l.style.lineWidth / 4),
        0,
      ],
      18,
      [
        'case',
        ['==', ['get', 'cycleway:right'], 'lane'],
        l.style.lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER,
        ['==', ['get', 'cycleway:left'], 'lane'],
        -l.style.lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER,
        0,
      ],
    ];

    // Interactive layer is wider than the actual layer to improve usability
    this.map.addLayer(
      {
        id: interactiveLayerId,
        type: 'line',
        ...sourceFields,
        filter: filters,
        paint: {
          'line-opacity': [
            'case',
            ['boolean', ['feature-state', 'selected'], false],
            1, // Selected
            0,
          ],
          'line-offset': lineOffset,
          'line-color': adjustColorBrightness(
            l.style.lineColor,
            this.props.isDarkMode ? -0.7 : 0.7
          ),
          'line-width': 20,
        },
        layout: {
          'line-elevation-reference': 'ground',
          ...(startHidden ? { visibility: 'none' } : {}),
        },
      },
      layerUnderneathName
    );

    this.map.addLayer(
      {
        id: normalLayerId,
        type: 'line',
        ...sourceFields,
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
          'line-offset': lineOffset,
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            10,
            Math.max(1, l.style.lineWidth / LOW_ZOOM_WIDTH_DIVISOR),
            18,
            l.style.lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER,
          ],
          ...(l.style.lineStyle === 'dashed' && { 'line-dasharray': [1, 1] }),
        },
        layout: {
          'line-elevation-reference': 'ground',
          ...(l.style.lineStyle === 'dashed' ? {} : { 'line-join': 'round', 'line-cap': 'round' }),
          ...(startHidden ? { visibility: 'none' } : {}),
        },
      },
      layerUnderneathName
    );

    this.map.addLayer(
      {
        id: haloLayerId,
        type: 'line',
        ...sourceFields,
        filter: filters,
        paint: {
          'line-color': adjustColorBrightness(
            l.style.lineColor,
            this.props.isDarkMode ? 0.15 : -0.05,
            'hsl'
          ),
          'line-opacity': 0.28,
          'line-offset': lineOffset,
          'line-width': [
            'interpolate',
            ['exponential', 1.5],
            ['zoom'],
            10,
            Math.max(4, (l.style.lineWidth / LOW_ZOOM_WIDTH_DIVISOR) * 3),
            18,
            l.style.lineWidth * DEFAULT_LINE_WIDTH_MULTIPLIER * 2.8,
          ],
        },
        layout: {
          'line-elevation-reference': 'ground',
          'line-join': 'round',
          'line-cap': 'round',
          visibility: 'none',
        },
      },
      normalLayerId
    );

    if (isDebugGeoJsonOverlay) {
      this.map.on('click', interactiveLayerId, (e) => {
        if (e.target.getZoom() < INTERACTIVE_LAYERS_ZOOM_THRESHOLD) {
          return;
        }
        if (e && e.features && e.features.length > 0 && !e.originalEvent.defaultPrevented) {
          if (self.props.isInRouteMode) {
            e.originalEvent.preventDefault();
            return;
          }

          if (self.selectedCycleway) {
            try {
              self.map.setFeatureState(featureStateTarget(self.selectedCycleway), {
                selected: false,
              });
            } catch (err) {}
          }
          self.selectedCycleway = e.features[0].id;

          // Copy clicked lane OSM id to clipboard for pairing debug.
          try {
            const clickedFeature = e.features[0];
            const featureId =
              clickedFeature?.properties?.id ?? clickedFeature?.properties?.['@id'] ?? null;

            let osmFullId = null;
            if (typeof featureId === 'string' && /^(node|way|relation)\/\d+$/.test(featureId)) {
              osmFullId = featureId;
            } else if (typeof featureId === 'number') {
              osmFullId = `way/${featureId}`;
            } else if (typeof featureId === 'string' && /^\d+$/.test(featureId)) {
              osmFullId = `way/${featureId}`;
            }

            if (osmFullId && navigator?.clipboard?.writeText) {
              navigator.clipboard.writeText(String(osmFullId)).catch(() => {});
            }
          } catch (err) {}

          try {
            self.map.setFeatureState(featureStateTarget(self.selectedCycleway), {
              selected: true,
            });
          } catch (err) {}

          const layer = self.props.layers.find(
            (ly) => ly.id === e.features[0].layer.id.split('--')[0]
          );
          self.popups.showCyclewayPopup(e, layer);
          e.originalEvent.preventDefault();
        }
      });
      return;
    }

    if (!l.onlyDebug) {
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
          ...sourceFields,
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
            'icon-offset': [
              'case',
              ['==', ['get', 'cycleway:right'], 'lane'],
              [0, 44],
              ['==', ['get', 'cycleway:left'], 'lane'],
              [0, -44],
              [0, 0],
            ],
            ...(startHidden ? { visibility: 'none' } : {}),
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
    }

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
        ...sourceFields,
        name: l.name + ' (Routes Active)',
        description: l.description,
        filter: filters,
        paint: {
          'line-occlusion-opacity': 1,
          'line-color': adjustColorBrightness(
            this.props.layers.find((layer) => layer.name === 'Ciclovia')?.style.lineColor ||
              l.style.lineColor,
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
          ...(l.style.lineStyle === 'dashed' && { 'line-dasharray': [1, 1] }),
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
      if (e && e.features && e.features.length > 0 && !e.originalEvent.defaultPrevented) {
        // Disable cyclepath clicks when in route mode
        if (self.props.isInRouteMode) {
          e.originalEvent.preventDefault();
          return;
        }

        if (self.selectedCycleway) {
          try {
            self.map.setFeatureState(featureStateTarget(self.selectedCycleway), {
              selected: false,
            });
          } catch (err) {}
        }
        self.selectedCycleway = e.features[0].id;

        // DO NOT SHIP THIS CODE! ONLY FOR DEVELOPMENT PURPOSES!
        // Copy clicked lane OSM id to clipboard for quick debugging.
        // Mapbox/osmtogeojson feature ids usually come as "way/<osm_id>" (or "relation/<osm_id>").
        // Copy the full "way/<number>" string for quick debugging.
        try {
          const clickedFeature = e.features[0];
          const featureId =
            clickedFeature?.properties?.id ?? clickedFeature?.properties?.['@id'] ?? null;

          let osmFullId = null;
          if (typeof featureId === 'string' && /^(node|way|relation)\/\d+$/.test(featureId)) {
            osmFullId = featureId;
          } else if (typeof featureId === 'number') {
            osmFullId = `way/${featureId}`;
          } else if (typeof featureId === 'string' && /^\d+$/.test(featureId)) {
            osmFullId = `way/${featureId}`;
          }

          if (osmFullId) {
            const text = String(osmFullId);
            const fallbackCopy = (value) => {
              const ta = document.createElement('textarea');
              ta.value = value;
              ta.style.position = 'fixed';
              ta.style.left = '-1000px';
              ta.style.top = '-1000px';
              document.body.appendChild(ta);
              ta.focus();
              ta.select();
              try {
                document.execCommand('copy');
              } catch (err) {
                // ignore
              }
              document.body.removeChild(ta);
            };

            if (navigator?.clipboard?.writeText) {
              navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
            } else {
              fallbackCopy(text);
            }
          }
        } catch (err) {
          // Clipboard is a best-effort feature; don't break map interactions.
        }

        try {
          self.map.setFeatureState(featureStateTarget(self.selectedCycleway), {
            selected: true,
            ...(self.hoveredCycleway === self.selectedCycleway ? { hover: true } : {}),
          });
        } catch (err) {}

        const layer = self.props.layers.find((l) => l.id === e.features[0].layer.id.split('--')[0]);
        self.popups.showCyclewayPopup(e, layer);
        if (IS_MOBILE && e.features && e.features[0]) {
          const bb = turfBbox(e.features[0]); // [minX, minY, maxX, maxY]
          const bounds = new mapboxgl.LngLatBounds([bb[0], bb[1]], [bb[2], bb[3]]);
          self.map.fitBounds(bounds, {
            padding: { top: 150, bottom: 300, left: 100, right: 100 },
          });
        }
        e.originalEvent.preventDefault();
      }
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
          self.map.setFeatureState(featureStateTarget(self.hoveredCycleway), { hover: false });
        }

        self.hoveredCycleway = e.features[0].id;
        self.hoveredCyclewayLayerId = interactiveLayerId;
        self.map.setFeatureState(featureStateTarget(self.hoveredCycleway), { hover: true });
      }
    });

    this.map.on('mouseleave', interactiveLayerId, () => {
      console.debug('mouseleave', interactiveLayerId);
      if (self.hoveredCyclewayLayerId !== interactiveLayerId) return;
      if (self.hoveredCycleway) {
        self.map.setFeatureState(featureStateTarget(self.hoveredCycleway), { hover: false });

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
      commentsData = await this.airtableDatabase.getComments({
        fresh,
        all: this.showsMapperLayers(),
      });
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
          if (e && e.features && e.features.length > 0 && !e.originalEvent.defaultPrevented) {
            // Disable comment clicks when in route mode
            if (self.props.isInRouteMode) {
              e.originalEvent.preventDefault();
              return;
            }
            self.popups.showCommentPopup(e);
            self.focusFeatureOnMobile(e.features[0]);
            e.originalEvent.preventDefault();
          }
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

  async initializeDataSources() {
    await this.awaitStyleReady();

    if (USE_PMTILES_SOURCE) {
      const PMTILES_BASE_URL = process.env.REACT_APP_PMTILES_URL;
      const PMTILES_URL = PMTILES_BASE_URL + PMTILES_FILENAME;
      const pmtilesLoadToken = startDataLoad('pmtiles', 'PMTiles', { file: PMTILES_FILENAME });

      try {
        if (!PMTILES_BASE_URL) {
          throw new Error('REACT_APP_PMTILES_URL is not set; skipping PMTiles source.');
        }

        console.log('Loading PMTiles (native vector source):', PMTILES_URL);

        this.map.addSource(PMTILES_SOURCE_ID, {
          type: 'vector',
          url: PMTILES_URL,
          // osmtogeojson writes `properties.id` as "way/123"; use it as the feature id so
          // hover/selected feature-state and popups work across tiles.
          promoteId: 'id',
        });

        console.log('PMTiles source added successfully');
        this.pmtilesLoadedSuccessfully = true;

        // addSource() only registers the tile source — actual tiles are fetched lazily,
        // so we listen once for the first successful load or failure to report real status.
        const onSourceData = (e) => {
          if (e.sourceId === PMTILES_SOURCE_ID && e.isSourceLoaded) {
            this.map.off('sourcedata', onSourceData);
            this.map.off('error', onPmtilesError);
            finishDataLoad('pmtiles', {
              token: pmtilesLoadToken,
              meta: { file: PMTILES_FILENAME },
            });
          }
        };
        const onPmtilesError = (e) => {
          if (e.sourceId === PMTILES_SOURCE_ID) {
            this.map.off('sourcedata', onSourceData);
            this.map.off('error', onPmtilesError);
            finishDataLoad('pmtiles', {
              token: pmtilesLoadToken,
              error: e.error,
              meta: { file: PMTILES_FILENAME },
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
          meta: { file: PMTILES_FILENAME },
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

    if (!map.getSource(OSM_GEOJSON_SOURCE_ID)) {
      map.addSource(OSM_GEOJSON_SOURCE_ID, {
        type: 'geojson',
        data:
          this.props.data && this.props.data.type === 'FeatureCollection'
            ? this.props.data
            : EMPTY_GEOJSON,
        promoteId: 'id',
      });
    }

    if (this.showsMapperLayers() && !map.getSource(DEDUPE_DEBUG_SOURCE_ID)) {
      map.addSource(DEDUPE_DEBUG_SOURCE_ID, {
        type: 'geojson',
        data: EMPTY_GEOJSON,
        promoteId: 'id',
      });
    }

    if (this.showsMapperLayers() && !map.getSource(HALL_GIS_SOURCE_ID)) {
      map.addSource(HALL_GIS_SOURCE_ID, {
        type: 'geojson',
        data: EMPTY_GEOJSON,
      });
    }

    // Layer definitions are ordered from most to least important, but we
    //   want the most important ones to be on top so we add in reverse.
    // Slice is used here to don't destructively reverse the original array.
    if (this.pmtilesLoadedSuccessfully) {
      layers
        .slice()
        .reverse()
        .forEach((l) => {
          if (l.onlyDebug) {
            if (this.showsMapperLayers()) {
              if (l.debugSource === 'pmtiles') {
                this.initCyclepathLayerForSource(l, PMTILES_SOURCE_ID);
              } else if (l.debugSource === HALL_GIS_DEBUG_SOURCE) {
                this.initCyclepathLayerForSource(l, HALL_GIS_SOURCE_ID, null);
              } else {
                this.initCyclepathLayerForSource(l, DEDUPE_DEBUG_SOURCE_ID, null);
              }
            }
            return;
          }
          if (!l.type || l.type === 'way') {
            this.initCyclepathLayerForSource(l, PMTILES_SOURCE_ID);
            this.initCyclepathLayerForSource(l, OSM_GEOJSON_SOURCE_ID, null, GEOJSON_LAYER_SUFFIX);
          } else if (l.type === 'poi' && l.filters) {
            this.initPOILayerForSource(l, PMTILES_SOURCE_ID);
            this.initPOILayerForSource(l, OSM_GEOJSON_SOURCE_ID, null, GEOJSON_LAYER_SUFFIX);
          }
        });
      this.layersInitialized = true;
      this.setCityGeoJsonData(this.props.data);
      this.setDedupeDebugData(this.props.data);
      this.loadHallGis();
      this.updateLayerVisibility();
      if (readOverlapXrayEnabled()) applyOverlapXray(map, true);
      this.setOpticalOverlap(readOverlapXrayEnabled());
    }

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

    // 1. Padding layer
    map.addLayer(
      {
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
      },
      layerUnderneathName
    );

    // 3. Main route layer
    map.addLayer(
      {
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
          'line-color':
            layerType === 'top'
              ? this.props.isDarkMode
                ? ROUTE_COLORS.DARK.SELECTED
                : ROUTE_COLORS.LIGHT.SELECTED
              : this.props.isDarkMode
                ? ROUTE_COLORS.DARK.UNSELECTED
                : ROUTE_COLORS.LIGHT.UNSELECTED,
          'line-width': ROUTE_LINE_WIDTH,
        },
        filter: ['==', '$type', 'LineString'],
      },
      layerUnderneathName
    );

    // 2. Border layer
    map.addLayer(
      {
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
          'line-color':
            layerType === 'top'
              ? this.props.isDarkMode
                ? MAP_COLORS.DARK.ROUTE_BORDER
                : MAP_COLORS.LIGHT.ROUTE_BORDER
              : this.props.isDarkMode
                ? MAP_COLORS.DARK.ROUTE_BORDER
                : MAP_COLORS.LIGHT.ROUTE_BORDER,
          // : [
          //     'case',
          //     ['boolean', ['feature-state', 'hover'], false],
          //         this.props.isDarkMode ? '#ffffff' : '#1a1a1a', // On hover
          //         this.props.isDarkMode ? '#ffffff' : '#000000', // Default
          // ],
          // Improve contrast for unselected alternative routes on the light basemap:
          // enable a visible outline only for the unselected layer in light mode.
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
      },
      layerUnderneathName
    );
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

    // Set up click handlers for both top and bottom layers
    ['route-selected', 'routes-unselected'].forEach((layerId) => {
      map.on('click', layerId, (e) => {
        if (e.features && e.features.length > 0) {
          const routeIndex = e.features[0].properties.routeIndex;
          if (self.props.onRouteSelected) {
            self.props.onRouteSelected(routeIndex);
          }
        }
      });
    });

    // Track currently hovered route
    this.currentHoveredRoute = null;

    // Set up hover handlers for both top and bottom layers
    ['route-selected', 'routes-unselected'].forEach((layerId) => {
      map.on('mouseenter', layerId, (e) => {
        map.getCanvas().style.cursor = 'pointer';

        // if (e.features && e.features.length > 0) {
        //     const routeIndex = e.features[0].properties.routeIndex;
        //     this.currentHoveredRoute = routeIndex;

        //     // Determine which source this layer belongs to
        //     const sourceId = layerId === 'route-selected' ? 'route-selected' : 'routes-unselected';
        //     map.setFeatureState(
        //         { source: sourceId, id: routeIndex },
        //         { hover: true }
        //     );

        //     if (self.props.onRouteHovered) {
        //         self.props.onRouteHovered(routeIndex);
        //     }
        // }
      });

      map.on('mouseleave', layerId, (e) => {
        map.getCanvas().style.cursor = '';

        // if (this.currentHoveredRoute !== null) {
        //     // Determine which source this layer belongs to
        //     const sourceId = layerId === 'route-selected' ? 'route-selected' : 'routes-unselected';
        //     map.setFeatureState(
        //         { source: sourceId, id: this.currentHoveredRoute },
        //         { hover: false }
        //     );
        //     this.currentHoveredRoute = null;
        // }

        // if (self.props.onRouteUnhovered) {
        //     self.props.onRouteUnhovered();
        // }
      });
    });
  }

  initRoutesLayers() {
    const map = this.map;
    if (!map || map.getSource('route-selected')) return;

    const emptySource = {
      type: 'geojson',
      data: {
        type: 'FeatureCollection',
        features: [],
      },
    };

    map.addSource('route-selected', emptySource);
    map.addSource('routes-unselected', emptySource);
    map.addSource('overlapping-cyclepaths-selected', emptySource);
    map.addSource('overlapping-cyclepaths-unselected', emptySource);

    // Order here is important for layer stacking
    this.createRouteLayerSet(map, 'routes-unselected', 'bottom');
    this.createCyclepathLayerSet(map, 'overlapping-cyclepaths-unselected', 'bottom');
    this.createRouteLayerSet(map, 'route-selected', 'top');
    this.createCyclepathLayerSet(map, 'overlapping-cyclepaths-selected', 'top');

    this.setupRouteEventHandlers(map);
  }

  componentDidUpdate(prevProps) {
    const map = this.map;

    if (
      this.opticalOverlap?.enabled &&
      (prevProps.data !== this.props.data || prevProps.layers !== this.props.layers)
    ) {
      this.opticalOverlap.refresh();
    }

    if (!map) {
      return;
    }

    if (this.props.data !== prevProps.data) {
      // Don't wipe originalRouteEndpointPoiFilters here. City GeoJSON typically
      // arrives *after* the route panel opens; resetting those stored filters
      // would leave the route-endpoint `within` filter stuck when the route is cleared.
      this.initBoundaryLayer();
      this.setCityGeoJsonData(this.props.data);
      this.setDedupeDebugData(this.props.data);
    }

    if (this.props.location !== prevProps.location) {
      if (this.popups) this.popups.setSelectedAreaLabel(this.props.location);
      this.setDedupeDebugData(this.props.data);
      this.loadHallGis();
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

    if (this.props.layersVersion !== prevProps.layersVersion) {
      this.originalRouteEndpointPoiFilters = null;
      this.props.layers.forEach((layer) => this.applyOsmFiltersForLayer(layer));
      this.updateLayerVisibility();
    }

    const layersChanged = this.props.layers.some((layer, index) => {
      const prevLayer = prevProps.layers[index];
      return (
        !prevLayer ||
        layer.isActive !== prevLayer.isActive ||
        layer.isAvailable !== prevLayer.isAvailable
      );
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
      this.updateRoutesLayer(this.props.routes);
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

    if (this.props.globalSearchPin !== prevProps.globalSearchPin) {
      this.applyGlobalSearchPin(this.props.globalSearchPin);
    }

    if (this.props.favorites !== prevProps.favorites) {
      this.applyFavoriteMarkers(this.props.favorites);
    }

    if (this.props.cleanMode !== prevProps.cleanMode) {
      this.applyCleanModeBasemapLabels();
      this.updateLayerVisibility();
    }

    if (this.props.isSidebarOpen !== prevProps.isSidebarOpen) {
      this.initBoundaryLayer();
      this.updateLayerVisibility();
    }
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

  updateRoutesLayer(routes) {
    const map = this.map;
    if (!map) return;

    // Check if routes sources exist (they might not be initialized yet)
    if (!map.getSource('route-selected') || !map.getSource('routes-unselected')) {
      console.warn('Routes sources not yet initialized, skipping update');
      return;
    }

    if (routes && routes.routes && routes.routes.length > 0) {
      // Create GeoJSON features for all routes
      const routeFeatures = routes.routes
        .slice()
        .reverse()
        .map((route) => ({
          type: 'Feature',
          id: route.sortedIndex, // Add explicit ID for feature state
          properties: {
            routeIndex: route.sortedIndex,
            distance: route.distance,
            duration: route.duration,
          },
          geometry: route.geometry,
        }));

      // Distribute routes between top and bottom layers based on current selection
      this.distributeRoutesBetweenLayers(routeFeatures);

      // Update overlapping cyclepaths with unified data
      this.updateOverlappingCyclepathsFromUnifiedData(routes);

      if (routes.bbox) {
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

    let allOverlappingCyclepaths = [];
    let featureId = 0;

    if (routes && routes.routes && routes.routes.length > 0) {
      // Process unified routes data
      routes.routes.forEach((route, routeIndex) => {
        if (route && route.overlappingCyclepaths && route.overlappingCyclepaths.length > 0) {
          route.overlappingCyclepaths.forEach((segment) => {
            allOverlappingCyclepaths.push({
              type: 'Feature',
              id: featureId++,
              properties: {
                ...segment.properties,
                routeIndex: route.sortedIndex, // Use sortedIndex for consistency
                // Use debug_cyclepath_type for styling since these are overlap segments
                type: segment.properties.debug_cyclepath_type || 'Unknown',
              },
              geometry: segment.geometry,
            });
          });
        }
      });
    }

    // Distribute cyclepaths between top and bottom layers based on current selection
    this.distributeCyclepathsBetweenLayers(allOverlappingCyclepaths);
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
    // We need to reconstruct the route features from the original routes data
    if (this.props.routes && this.props.routes.routes) {
      const routeFeatures = this.props.routes.routes
        .slice()
        .reverse()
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
      this.distributeRoutesBetweenLayers(routeFeatures);

      // Also redistribute cyclepaths when route selection changes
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

        if (!this.originalRouteEndpointPoiFilters) {
          this.originalRouteEndpointPoiFilters = {};
        }

        this.osmFilterLayerIds(layer).forEach((id) => {
          if (!map.getLayer(id)) return;
          if (!this.originalRouteEndpointPoiFilters[id]) {
            this.originalRouteEndpointPoiFilters[id] = originalFilter;
          }
          try {
            map.setFilter(id, endpointWithinFilter);
          } catch (e) {
            console.warn('Error setting within filter for', id, e);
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
          this.osmFilterLayerIds(layer).forEach((id) => {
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

  showsMapperLayers() {
    return Boolean(this.props.mapperMode || this.props.debugMode);
  }

  setDedupeDebugData(data) {
    if (!this.map || !this.showsMapperLayers()) return;
    const source = this.map.getSource(DEDUPE_DEBUG_SOURCE_ID);
    if (!source) return;
    if (data && data.type === 'FeatureCollection') {
      tagHallInventories(data, this.props.location);
      this.applyHallGisDiff(data, this._hallGisData);
      source.setData(data);
      return;
    }
    source.setData(EMPTY_GEOJSON);
  }

  setOpticalOverlap(enabled) {
    if (!this.map) return;
    if (!this.opticalOverlap) {
      if (!enabled) return;
      this.opticalOverlap = new OpticalOverlap(this.map, () => this.opticalOverlapLines());
    }
    this.opticalOverlap.setEnabled(enabled);
  }

  /** Lines of every active way layer (OSM city data) and official GIS layer, for the optical overlap. */
  opticalOverlapLines() {
    const active = (layer) => layer.isActive && layer.isAvailable !== false && layer.filters;
    const osmLayers = (this.props.layers || []).filter(
      (layer) => active(layer) && !layer.onlyDebug && layer.type !== 'poi'
    );
    const gisLayers = (this.props.layers || []).filter(
      (layer) => active(layer) && layer.debugSource === HALL_GIS_DEBUG_SOURCE
    );
    const matches = (layer, props) =>
      layer.filters.some((pair) =>
        typeof pair[0] === 'string'
          ? props[pair[0]] === pair[1]
          : pair.every(([key, value]) => props[key] === value)
      ) && !(layer.except || []).some(([key, value]) => props[key] === value);

    const lines = [];
    const addLine = (coords) => {
      const bbox = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [lng, lat] of coords) {
        bbox[0] = Math.min(bbox[0], lng);
        bbox[1] = Math.min(bbox[1], lat);
        bbox[2] = Math.max(bbox[2], lng);
        bbox[3] = Math.max(bbox[3], lat);
      }
      lines.push({ coords, bbox });
    };
    const collect = (collection, layers) => {
      if (collection?.type !== 'FeatureCollection' || !layers.length) return;
      for (const feature of collection.features) {
        const props = feature.properties || {};
        if (!layers.some((layer) => matches(layer, props))) continue;
        const geometry = feature.geometry;
        if (geometry?.type === 'LineString') addLine(geometry.coordinates);
        else if (geometry?.type === 'MultiLineString') geometry.coordinates.forEach(addLine);
      }
    };
    collect(this.props.data, osmLayers);
    collect(this._hallGisData, gisLayers);
    return lines;
  }

  applyHallGisDiff(osmGeoJson = this.props.data, gisGeoJson = this._hallGisData) {
    if (!this.map || !this.showsMapperLayers()) return;
    const osm = osmGeoJson?.type === 'FeatureCollection' ? osmGeoJson : EMPTY_GEOJSON;
    const gis = gisGeoJson?.type === 'FeatureCollection' ? gisGeoJson : EMPTY_GEOJSON;
    tagHallGisDiff(osm, gis, this.props.location);
    const gisSource = this.map.getSource(HALL_GIS_SOURCE_ID);
    if (gisSource) gisSource.setData(gis);
    // Mapbox copies GeoJSON on setData. Tagging this.props.data in place does
    // not repaint OSM extras unless we push the tagged copy back.
    const osmSource = this.map.getSource(OSM_GEOJSON_SOURCE_ID);
    const expectingGis = Boolean(hallGisQueryUrl(this.props.location));
    if (
      osmSource &&
      osmGeoJson?.type === 'FeatureCollection' &&
      (!expectingGis || gis.features?.length)
    ) {
      osmSource.setData(osm);
    }
    this.opticalOverlap?.refresh();
  }

  /** Km of each official layer in the GIS we just loaded. The popover shows these next to the layer. */
  publishHallGisKm(gis) {
    const groupId = Object.keys(HALL_CITY_NEEDLE).find((id) =>
      hallGroupIsAvailable(id, this.props.location)
    );
    if (!groupId) return;
    const kmByLayerId = {};
    this.props.layers
      .filter(
        (layer) => layer.mapperGroup === groupId && layer.debugSource === HALL_GIS_DEBUG_SOURCE
      )
      .forEach((layer) => {
        kmByLayerId[layer.id] = (gis.features || []).reduce((sum, feature) => {
          const props = feature.properties || {};
          const matches = layer.filters.some((pair) => props[pair[0]] === pair[1]);
          return matches ? sum + turfLength(feature) : sum;
        }, 0);
      });
    setHallGisKmForGroup(groupId, kmByLayerId);
    window.dispatchEvent(new CustomEvent(HALL_GIS_KM_EVENT, { detail: { groupId } }));
  }

  async loadHallGis() {
    if (!this.map || !this.showsMapperLayers()) return;
    const source = this.map.getSource(HALL_GIS_SOURCE_ID);
    if (!source) return;
    const url = hallGisQueryUrl(this.props.location);
    const seq = (this._hallGisSeq = (this._hallGisSeq || 0) + 1);
    if (!url) {
      this._hallGisData = EMPTY_GEOJSON;
      source.setData(EMPTY_GEOJSON);
      this.applyHallGisDiff(this.props.data, EMPTY_GEOJSON);
      return;
    }
    try {
      const response = await fetch(url, { credentials: 'omit' });
      const data = await response.json();
      if (seq !== this._hallGisSeq) return;
      const gis = data?.type === 'FeatureCollection' ? data : EMPTY_GEOJSON;
      this._hallGisData = gis;
      this.publishHallGisKm(gis);
      this.applyHallGisDiff(this.props.data, gis);
      if (!this.map.getSource(HALL_GIS_SOURCE_ID)) return;
      source.setData(gis);
    } catch (err) {
      if (seq !== this._hallGisSeq) return;
      console.debug('Hall GIS overlay failed', err);
      this._hallGisData = EMPTY_GEOJSON;
      this.publishHallGisKm(EMPTY_GEOJSON);
      source.setData(EMPTY_GEOJSON);
      this.applyHallGisDiff(this.props.data, EMPTY_GEOJSON);
    }
  }

  setCityGeoJsonData(data) {
    if (!this.map) return;
    const source = this.map.getSource(OSM_GEOJSON_SOURCE_ID);
    if (!source) return;
    source.setData(data && data.type === 'FeatureCollection' ? data : EMPTY_GEOJSON);
  }

  updateLayerVisibility() {
    const map = this.map;
    if (!map) return;

    const hasRoutes = this.props.routes?.routes?.length > 0;
    const fromCoords = this.props.fromPoint?.result?.center;
    const toCoords = this.props.toPoint?.result?.center;

    this.updateRouteEndpointPoiFilters(hasRoutes, fromCoords, toCoords);

    const analyticsWantsGeoJson =
      Boolean(this.props.isSidebarOpen) && !IS_MOBILE && !this.props.embedMode;

    // Update layer visibility
    this.props.layers.forEach((layer) => {
      const hasCityGeoJsonCopy = Boolean(map.getLayer(layer.id + GEOJSON_LAYER_SUFFIX));
      const useCityGeoJson = analyticsWantsGeoJson && hasCityGeoJsonCopy;
      const layerOn =
        layer.isActive &&
        layer.isAvailable !== false &&
        hallOverlayPaintsAtLocation(layer, this.props.location);

      if (layer.type === 'way' || !layer.type) {
        const applyWayVisibility = (suffix, sourceLive) => {
          const baseLayerId = layer.id + suffix;
          const interactiveLayerId = layer.id + '--interactive' + suffix;
          const routesActiveLayerId = layer.id + '--routes-active' + suffix;
          const haloLayerId = overlapHaloLayerId(baseLayerId);
          const arrowLayerId = baseLayerId + '--arrows';

          // Swap between normal and routes-active variants:
          //   - routesActiveLayerId (idx 1): visible only WITH routes (muted background)
          //   - baseLayerId & interactiveLayerId (idx 0, 2): visible only WITHOUT routes
          [baseLayerId, routesActiveLayerId, interactiveLayerId].forEach((id, idx) => {
            if (!map.getLayer(id)) return;
            const isRoutesActiveLayer = idx === 1;
            const status = isRoutesActiveLayer
              ? layerOn && hasRoutes && sourceLive
                ? 'visible'
                : 'none'
              : layerOn && !hasRoutes && sourceLive
                ? 'visible'
                : 'none';
            map.setLayoutProperty(id, 'visibility', status);
          });

          if (map.getLayer(haloLayerId)) {
            const showHalo = layerOn && !hasRoutes && sourceLive && readOverlapXrayEnabled();
            map.setLayoutProperty(haloLayerId, 'visibility', showHalo ? 'visible' : 'none');
          }

          if (map.getLayer(arrowLayerId)) {
            const status = layerOn && !hasRoutes && sourceLive ? 'visible' : 'none';
            map.setLayoutProperty(arrowLayerId, 'visibility', status);
          }
        };

        applyWayVisibility(PMTILES_LAYER_SUFFIX, !useCityGeoJson);
        applyWayVisibility(GEOJSON_LAYER_SUFFIX, useCityGeoJson);
      } else if (layer.type === 'poi') {
        const isRouteEndpointPoiIcon = ROUTE_ENDPOINT_VISIBLE_POI_ICONS.includes(layer.icon);
        const activeStatus = !hasRoutes
          ? layerOn
            ? 'visible'
            : 'none'
          : isRouteEndpointPoiIcon && (fromCoords || toCoords) && layerOn
            ? 'visible'
            : 'none';

        const applyPoiVisibility = (suffix, sourceLive) => {
          const status = sourceLive && activeStatus === 'visible' ? 'visible' : 'none';
          const layerId = layer.id + suffix;
          [layerId + 'circles', layerId, layerId + 'polygon'].forEach((id) => {
            if (map.getLayer(id)) {
              map.setLayoutProperty(id, 'visibility', status);
            }
          });
        };

        applyPoiVisibility(PMTILES_LAYER_SUFFIX, !useCityGeoJson);
        applyPoiVisibility(GEOJSON_LAYER_SUFFIX, useCityGeoJson);
      }
    });

    if (map.getLayer('comentarios')) {
      const showComments = !hasRoutes && !this.props.cleanMode;
      map.setLayoutProperty('comentarios', 'visibility', showComments ? 'visible' : 'none');
    }
  }

  updateRouteTooltips() {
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
      this.props.mapperMode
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
        if (!e.features || e.features.length === 0) return;
        e.originalEvent.preventDefault();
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

  async initLayers() {
    // The order in which layers are initialized will define their paint order
    await this.initGeojsonLayers(this.props.layers);

    this.initRoutesLayers();

    if (ENABLE_COMMENTS) {
      this.initCommentsLayer();
    }

    this.initFavoritesLayer();

    // Restore current routes if they exist
    if (this.props.routes) {
      this.updateRoutesLayer(this.props.routes);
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
    this.opticalOverlap?.setEnabled(false);
    if (this.resizeObserver) {
      try {
        this.resizeObserver.disconnect();
      } catch {
        // ignore
      }
      this.resizeObserver = null;
    }

    if (this.popups) {
      this.popups.searchResultPopup?.off?.('close', this._onSearchResultPopupClosed);
      this.popups.destroy();
      this.popups = null;
    }
    document.removeEventListener('newComment', this.newComment);
    document.removeEventListener('ciclomapa-comment-at', this.openCommentAtCoordinates);
    window.removeEventListener(OVERLAP_XRAY_EVENT, this._onOverlapXray);

    if (this.globalSearchMarker) {
      try {
        this.globalSearchMarker.remove();
      } catch (e) {
        /* ignore */
      }
      this.globalSearchMarker = null;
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

  return (
    <Map
      ref={ref}
      {...props}
      routes={directionsContext.directions}
      selectedRouteIndex={directionsContext.selectedRouteIndex}
      hoveredRouteIndex={directionsContext.hoveredRouteIndex}
      onRouteSelected={directionsContext.selectRoute}
      onRouteHovered={directionsContext.hoverRoute}
      isInRouteMode={directionsContext.isInRouteMode}
    />
  );
});

export default MapWrapper;
