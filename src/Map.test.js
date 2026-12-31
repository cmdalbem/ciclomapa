import React from 'react';
import { render } from '@testing-library/react';
import { DirectionsProvider } from './contexts/DirectionsContext';
import MapWrapper, { flyMapToCityFocus } from './Map.js';
import { DEFAULT_ZOOM, PMTILES_SOURCE_ID } from './config/constants.js';
import layersDefinitions from './config/layers.json';

const mockFlyMapTo = jest.fn();
jest.mock('./features/map/mapCamera.js', () => ({
  flyMapTo: (...args) => mockFlyMapTo(...args),
}));
jest.mock('mapbox-gl', () => ({
  default: {
    Map: jest.fn(),
    NavigationControl: jest.fn(),
    GeolocateControl: jest.fn(),
    Marker: jest.fn(),
    Popup: jest.fn(),
    accessToken: '',
  },
}));
jest.mock('./AirtableDatabase.js', () =>
  jest.fn().mockImplementation(() => ({ getComments: jest.fn() }))
);
jest.mock('./MapPopups.js', () => jest.fn().mockImplementation(() => ({})));
jest.mock('./CommentModal.js', () => () => null);
jest.mock('./NewCommentCursor.js', () => () => null);
jest.mock('./Analytics.js', () => ({ event: jest.fn() }));
jest.mock('./dev/dataLoadTracker.js', () => ({
  startDataLoad: jest.fn(() => 1),
  finishDataLoad: jest.fn(),
}));
jest.mock('./features/geolocation/userLocationCache.js', () => ({
  __esModule: true,
  default: { warmUpIfAlreadyGranted: jest.fn() },
}));
jest.mock('@turf/circle', () => ({
  __esModule: true,
  default: () => ({
    type: 'Feature',
    geometry: { type: 'Polygon', coordinates: [[[0, 0]]] },
  }),
}));

beforeEach(() => {
  window.history.replaceState({}, '', '/?e2e=1');
});

const defaultProps = {
  data: null,
  layers: [],
  style: 'mapbox://styles/mapbox/dark-v11',
  zoom: 12,
  lat: -30,
  lng: -51,
  showSatellite: false,
  location: 'Porto Alegre',
  onMapMoved: jest.fn(),
  onMapPositionChange: jest.fn(),
  needsCityGeoJsonContext: () => false,
  updateLengths: jest.fn(),
  embedMode: false,
  debugMode: false,
  isDarkMode: true,
  setMapRef: jest.fn(),
  directionsPanelRef: { current: null },
  toPoint: null,
  isTrackingUserLocation: false,
  onTrackingUserLocationChange: jest.fn(),
  globalSearchPin: null,
  onGlobalSearchPinDismiss: jest.fn(),
  favorites: [],
  onFavoritesChanged: jest.fn(),
  cleanMode: false,
};

function fakeMapbox(extra = {}) {
  const base = {
    off: jest.fn(),
    on: jest.fn(),
    once: jest.fn(),
    remove: jest.fn(),
    removeLayer: jest.fn(),
    removeSource: jest.fn(),
    getStyle: () => ({ layers: [] }),
    getLayer: () => false,
    getSource: () => null,
    addSource: jest.fn(),
    setLayoutProperty: jest.fn(),
    setFilter: jest.fn(),
    getCenter: () => ({ lat: 1, lng: 2 }),
    getZoom: () => 11,
    getCanvas: () => ({ style: {} }),
    loaded: () => true,
    ...extra,
  };
  return new Proxy(base, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (typeof prop === 'symbol') return undefined;
      const fn = jest.fn();
      target[prop] = fn;
      return fn;
    },
  });
}
function mountMap(props = {}) {
  const ref = React.createRef();
  render(
    <DirectionsProvider>
      <MapWrapper ref={ref} {...defaultProps} {...props} />
    </DirectionsProvider>
  );
  const inst = ref.current;
  inst.map = inst.map || fakeMapbox();
  return inst;
}

describe('flyMapToCityFocus', () => {
  beforeEach(() => mockFlyMapTo.mockClear());

  it('no-ops on bad input', () => {
    flyMapToCityFocus(null, [-51, -30]);
    flyMapToCityFocus({}, null);
    flyMapToCityFocus({}, [NaN, 1]);
    expect(mockFlyMapTo).not.toHaveBeenCalled();
  });

  it('flies to the given center, with a Vitória override', () => {
    const map = {};
    flyMapToCityFocus(map, [-51.2, -30.0], 'Porto Alegre');
    expect(mockFlyMapTo).toHaveBeenCalledWith(map, { center: [-51.2, -30.0], zoom: DEFAULT_ZOOM });
    mockFlyMapTo.mockClear();
    flyMapToCityFocus(map, [0, 0], 'Vitória, Espírito Santo, Brasil');
    expect(mockFlyMapTo.mock.calls[0][1].center).toEqual([-40.3144, -20.2944]);
  });
});

describe('Map helpers', () => {
  it('renders the e2e container without creating a Mapbox map', () => {
    const { getByTestId } = render(
      <DirectionsProvider>
        <MapWrapper {...defaultProps} />
      </DirectionsProvider>
    );
    expect(getByTestId('map-container')).toBeInTheDocument();
  });

  it('convertFilterToMapboxFilter expands single and compound OSM filters', () => {
    const map = mountMap();
    expect(
      map.convertFilterToMapboxFilter({
        filters: [
          ['highway', 'cycleway'],
          [
            ['highway', 'track'],
            ['bicycle', 'yes'],
          ],
        ],
      })
    ).toEqual([
      'any',
      ['==', ['get', 'highway'], 'cycleway'],
      ['all', ['==', ['get', 'highway'], 'track'], ['==', ['get', 'bicycle'], 'yes']],
    ]);
  });

  it('PMTiles low-speed filter only renders local street highways with low maxspeed', () => {
    const map = mountMap();
    const lowSpeed = layersDefinitions.find((l) => l.name === 'Baixa velocidade');
    const filter = map.convertFilterToMapboxFilter(lowSpeed);
    const matches = (properties, expression) => {
      const [operator, ...args] = expression;
      if (operator === 'any') return args.some((arg) => matches(properties, arg));
      if (operator === 'all') return args.every((arg) => matches(properties, arg));
      if (operator === '==') return properties[args[0][1]] === args[1];
      throw new Error(`Unsupported filter operator: ${operator}`);
    };

    expect(matches({ railway: 'rail', maxspeed: '30' }, filter)).toBe(false);
    expect(matches({ highway: 'motorway', maxspeed: '30' }, filter)).toBe(false);
    expect(matches({ highway: 'primary', maxspeed: '30' }, filter)).toBe(false);
    expect(matches({ highway: 'track', maxspeed: '30' }, filter)).toBe(false);
    expect(matches({ highway: 'residential', maxspeed: '30' }, filter)).toBe(true);
    expect(matches({ highway: 'residential', maxspeed: '20' }, filter)).toBe(true);
    expect(matches({ highway: 'living_street', maxspeed: '30' }, filter)).toBe(true);
    expect(matches({ highway: 'service', maxspeed: '20' }, filter)).toBe(true);
    expect(matches({ highway: 'unclassified', maxspeed: '30' }, filter)).toBe(true);
    expect(matches({ highway: 'living_street', bicycle: 'yes' }, filter)).toBe(true);
    expect(matches({ highway: 'cycleway', maxspeed: '30' }, filter)).toBe(false);
  });

  it('getLayerUnderneathName prefers road-label-small', () => {
    const map = mountMap();
    expect(map.getLayerUnderneathName({ getLayer: () => false })).toBe('');
    expect(map.getLayerUnderneathName({ getLayer: (id) => id === 'road-label' })).toBe(
      'road-label'
    );
    expect(map.getLayerUnderneathName({ getLayer: () => true })).toBe('road-label-small');
  });

  it('applyCleanModeBasemapLabels hides basemap text and leaves CicloMapa sources alone', () => {
    const map = mountMap({ cleanMode: true });
    const setLayoutProperty = jest.fn();
    map.map = fakeMapbox({
      getStyle: () => ({
        layers: [
          {
            id: 'place-label',
            type: 'symbol',
            source: 'composite',
            layout: { 'text-field': '{name}', visibility: 'visible' },
          },
          {
            id: 'poi-label',
            type: 'symbol',
            source: PMTILES_SOURCE_ID,
            layout: { 'text-field': '{name}' },
          },
          { id: 'roads', type: 'line', source: 'composite', layout: {} },
        ],
      }),
      getLayer: (id) => id === 'place-label',
      setLayoutProperty,
    });
    map.applyCleanModeBasemapLabels();
    expect(setLayoutProperty).toHaveBeenCalledWith('place-label', 'visibility', 'none');
    expect(setLayoutProperty).not.toHaveBeenCalledWith(
      'poi-label',
      expect.anything(),
      expect.anything()
    );

    map.props = { ...map.props, cleanMode: false };
    map.applyCleanModeBasemapLabels();
    expect(setLayoutProperty).toHaveBeenCalledWith('place-label', 'visibility', 'visible');
  });

  it('hides basemap text in the embed preview and leaves a normal embed alone', () => {
    const map = mountMap({ embedMode: true, embedPreview: true });
    const setLayoutProperty = jest.fn();
    map.map = fakeMapbox({
      getStyle: () => ({
        layers: [
          {
            id: 'place-label',
            type: 'symbol',
            source: 'composite',
            layout: { 'text-field': '{name}', visibility: 'visible' },
          },
        ],
      }),
      getLayer: (id) => id === 'place-label',
      setLayoutProperty,
    });
    map.applyCleanModeBasemapLabels();
    expect(setLayoutProperty).toHaveBeenCalledWith('place-label', 'visibility', 'none');

    map.props = { ...map.props, embedPreview: false };
    map.applyCleanModeBasemapLabels();
    expect(setLayoutProperty).toHaveBeenCalledWith('place-label', 'visibility', 'visible');
  });

  it('updateRouteEndpointPoiFilters applies a within filter and restores it when routes clear', () => {
    const poiLayer = {
      id: 'estacoes',
      type: 'poi',
      icon: 'poi-rental',
      filters: [['amenity', 'bicycle_rental']],
    };
    const map = mountMap({ layers: [poiLayer] });
    const setFilter = jest.fn();
    const setData = jest.fn();
    const sources = {};
    map.map = fakeMapbox({
      getSource: (id) => sources[id],
      addSource: (id, spec) => {
        sources[id] = { ...spec, setData };
      },
      getLayer: () => true,
      setFilter,
    });

    const filterFor = (id) => setFilter.mock.calls.find(([layerId]) => layerId === id)?.[1];

    const attrFilter = map.convertFilterToMapboxFilter(poiLayer);
    const isPoint = ['==', ['geometry-type'], 'Point'];
    const notPoint = ['!=', ['geometry-type'], 'Point'];

    map.updateRouteEndpointPoiFilters(true, [-51, -30], [-51.1, -30.1]);
    // Every sublayer gets the same spatial restriction on top of its own filter.
    const spatial = filterFor('estacoes--pmtiles')[2];
    expect(filterFor('estacoes--pmtiles')).toEqual(['all', attrFilter, spatial]);
    expect(filterFor('estacoes--pmtilescircles')).toEqual([
      'all',
      ['all', attrFilter, isPoint],
      spatial,
    ]);
    expect(filterFor('estacoes--pmtilespolygon-dots')).toEqual([
      'all',
      ['all', attrFilter, notPoint],
      spatial,
    ]);
    expect(spatial).not.toEqual(attrFilter);

    setFilter.mockClear();
    map.updateRouteEndpointPoiFilters(false);
    // Clearing routes puts back each sublayer's exact original filter.
    expect(filterFor('estacoes--pmtiles')).toEqual(attrFilter);
    expect(filterFor('estacoes--pmtilescircles')).toEqual(['all', attrFilter, isPoint]);
    expect(filterFor('estacoes--pmtilespolygon-dots')).toEqual(['all', attrFilter, notPoint]);
  });

  it('syncMapState prefers onMapPositionChange', () => {
    const onMapPositionChange = jest.fn();
    const onMapMoved = jest.fn();
    const map = mountMap({ onMapPositionChange, onMapMoved });
    map.map = fakeMapbox({
      getCenter: () => ({ lat: 1, lng: 2 }),
      getZoom: () => 11,
    });
    map.syncMapState();
    expect(onMapPositionChange).toHaveBeenCalledWith({ lat: 1, lng: 2, zoom: 11 });
    expect(onMapMoved).not.toHaveBeenCalled();
  });
});
