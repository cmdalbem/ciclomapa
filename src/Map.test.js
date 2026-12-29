import React from 'react';
import { render } from '@testing-library/react';
import { featureFilter } from 'mapbox-gl/dist/style-spec/index.cjs';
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

  it.each(['no', 'dismount'])(
    'filters prohibited sidewalks with bicycle=%s in Mapbox',
    (bicycle) => {
      const map = mountMap();
      const prohibited = layersDefinitions.find((layer) => layer.name === 'Proibido');

      expect(map.convertFilterToMapboxFilter(prohibited)).toEqual([
        'all',
        ['any', ['==', ['get', 'bicycle'], 'no'], ['==', ['get', 'bicycle'], 'dismount']],
        [
          '!',
          ['all', ['==', ['get', 'highway'], 'footway'], ['==', ['get', 'footway'], 'sidewalk']],
        ],
      ]);

      const { filter } = featureFilter(map.convertFilterToMapboxFilter(prohibited));
      const matches = (properties) => filter({ zoom: 16 }, { type: 2, properties });
      expect(matches({ bicycle, highway: 'footway', footway: 'sidewalk' })).toBe(false);
      expect(matches({ bicycle, highway: 'footway' })).toBe(true);
      expect(matches({ bicycle, footway: 'sidewalk' })).toBe(true);
      expect(matches({ bicycle, highway: 'footway', footway: 'crossing' })).toBe(true);
      expect(matches({ bicycle, highway: 'pedestrian', footway: 'sidewalk' })).toBe(true);
      expect(matches({ bicycle, highway: 'residential' })).toBe(true);
      expect(matches({ bicycle: 'yes', highway: 'residential' })).toBe(false);
    }
  );

  it('combines simple and compound exceptions with an optional geometry filter', () => {
    const map = mountMap();
    const geometryFilter = ['==', ['geometry-type'], 'LineString'];
    expect(
      map.convertFilterToMapboxFilter(
        {
          filters: [['bicycle', 'no']],
          except: [
            ['access', 'private'],
            [
              ['highway', 'footway'],
              ['footway', 'sidewalk'],
            ],
          ],
        },
        geometryFilter
      )
    ).toEqual([
      'all',
      [
        'all',
        ['any', ['==', ['get', 'bicycle'], 'no']],
        ['!=', ['get', 'access'], 'private'],
        [
          '!',
          ['all', ['==', ['get', 'highway'], 'footway'], ['==', ['get', 'footway'], 'sidewalk']],
        ],
      ],
      geometryFilter,
    ]);
  });

  it.each(['no', 'dismount'])(
    'hides restricted sidewalks from all way layers with bicycle=%s',
    (bicycle) => {
      const map = mountMap();
      const properties = {
        highway: 'footway',
        footway: 'sidewalk',
        bicycle,
        segregated: 'yes',
        cycleway: 'lane',
      };
      layersDefinitions
        .filter((l) => !l.onlyDebug && l.type !== 'poi')
        .forEach((layer) => {
          const { filter } = featureFilter(
            map.convertFilterToMapboxFilter({ ...layer, type: 'way' })
          );
          expect(filter({ zoom: 16 }, { type: 2, properties })).toBe(false);
        });
      const cycleway = { ...layersDefinitions.find((l) => l.name === 'Ciclovia'), type: 'way' };
      const { filter } = featureFilter(map.convertFilterToMapboxFilter(cycleway));
      for (const bicycle of ['designated', 'yes']) {
        expect(filter({ zoom: 16 }, { type: 2, properties: { ...properties, bicycle } })).toBe(
          true
        );
      }
    }
  );

  it.each([{ type: 'poi' }, { type: 'way', onlyDebug: true }])(
    'preserves restricted sidewalk matches for %j layers',
    (layer) => {
      const map = mountMap();
      const { filter } = featureFilter(
        map.convertFilterToMapboxFilter({ filters: [['bicycle', 'no']], ...layer })
      );
      expect(
        filter(
          { zoom: 16 },
          { type: 2, properties: { highway: 'footway', footway: 'sidewalk', bicycle: 'no' } }
        )
      ).toBe(true);
    }
  );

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
