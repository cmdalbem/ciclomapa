import React from 'react';
import { render, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import App from './App.js';
import OSMController from './OSMController.js';
import {
  AREA_ID_OVERRIDES,
  CLASSIFICATION_RULES_VERSION,
  PMTILES_FALLBACK_MISSING_LAYER_NAMES,
} from './config/constants.js';
import { guessPlaceFromViewport, reverseGeocodePlace } from './features/map/mapboxGeocoding.js';
import { appNotification } from './antdNotification';
import Analytics from './Analytics.js';

jest.mock('./AppLayout.js', () => (props) => <div data-testid="layout">{props.seoPageTitle}</div>);
jest.mock('./PwaUpdateBanner.jsx', () => () => null);
jest.mock('./Analytics.js', () => ({ event: jest.fn() }));
jest.mock('./Storage.js', () => {
  class Storage {
    load() {
      return Promise.resolve(null);
    }
    save() {
      return Promise.resolve();
    }
    getStoredUpdatedAt() {
      return Promise.resolve(null);
    }
  }
  return { __esModule: true, default: Storage };
});
jest.mock('./AirtableDatabase.js', () => {
  class AirtableDatabase {
    getMetadata() {
      return Promise.resolve([]);
    }
    matchCityMetadataFields() {
      return null;
    }
  }
  return { __esModule: true, default: AirtableDatabase };
});
jest.mock('./features/map/mapboxGeocoding.js', () => ({
  guessPlaceFromViewport: jest.fn(),
  reverseGeocodePlace: jest.fn(),
}));
jest.mock('./features/geolocation/userLocationCache.js', () => ({
  __esModule: true,
  default: { warmUpIfAlreadyGranted: jest.fn() },
}));
jest.mock(
  './components/AntdAppShell.jsx',
  () =>
    ({ children }) =>
      children
);
jest.mock('./antdNotification', () => ({
  appNotification: {
    info: jest.fn(),
    error: jest.fn(),
    success: jest.fn(),
    warning: jest.fn(),
    destroy: jest.fn(),
  },
  bindAntdNotification: jest.fn(),
}));
jest.mock('./utils/documentMeta.js', () => ({ updateDocumentMeta: jest.fn() }));
jest.mock('./utils/utils.js', () => {
  const actual = jest.requireActual('./utils/utils.js');
  return { ...actual, downloadObjectAsJson: jest.fn() };
});

const mockGetMetadata = jest.fn();
jest.mock('pmtiles', () => ({
  PMTiles: jest.fn().mockImplementation(() => ({ getMetadata: mockGetMetadata })),
}));

function mountApp(entry = '/sao-paulo') {
  const ref = React.createRef();
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/:city" element={<App ref={ref} />} />
        <Route path="/" element={<App ref={ref} />} />
      </Routes>
    </MemoryRouter>
  );
  return ref;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('ciclomapa_welcomeSeen:v3', '1');
  process.env.REACT_APP_PMTILES_URL = 'https://tiles.example/';
  mockGetMetadata.mockReset();
  guessPlaceFromViewport.mockReset();
  reverseGeocodePlace.mockReset();
  appNotification.info.mockClear();
  Analytics.event.mockClear();
  jest.spyOn(console, 'debug').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('App city / slug helpers', () => {
  it('uses city About only for the first-visit welcome, then the generic modal', () => {
    localStorage.removeItem('ciclomapa_welcomeSeen:v3');
    const app = mountApp('/sao-paulo').current;
    expect(app.state.aboutModal).toBe(true);
    expect(app.state.aboutModalCityContext).toBe(true);

    act(() => app.closeAboutModal());
    act(() => app.openAboutModal());
    expect(app.state.aboutModal).toBe(true);
    expect(app.state.aboutModalCityContext).toBe(false);
  });

  it('slugifies labels and only treats catalog cities as canonical', () => {
    const app = mountApp().current;
    expect(app.slugifyCityLabel('São Paulo')).toBe('sao-paulo');
    expect(app.slugifyCityLabel('')).toBeNull();

    expect(app.getCitySlugFromArea('São Paulo, São Paulo, Brasil')).toBe('sao-paulo');
    expect(app.getCitySlugFromArea('Pelotas, Rio Grande do Sul, Brasil')).toBe('pelotas');
    expect(app.getCitySlugFromArea(null)).toBeNull();

    expect(app.getCatalogCanonicalSlugFromArea('São Paulo, São Paulo, Brasil')).toBe('sao-paulo');
    expect(app.getCatalogCanonicalSlugFromArea('Pelotas, RS')).toBeNull();

    expect(app.getCanonicalCityIdentity('São Paulo')).toEqual({
      canonicalSlug: 'sao-paulo',
      canonicalAreaLabel: 'São Paulo, São Paulo, Brasil',
    });
    expect(app.getCanonicalCityIdentity('Pelotas')).toBeNull();

    expect(app.getStorageKeyForArea('São Paulo')).toBe('São Paulo, São Paulo, Brasil');
    expect(app.getStorageKeyForArea('Pelotas, RS')).toBe('Pelotas, RS');
    expect(app.normalizeAreaLabelForDisplay('São Paulo')).toBe('São Paulo, São Paulo, Brasil');
    expect(app.normalizeAreaLabelForDisplay('Pelotas, RS')).toBe('Pelotas, RS');
    expect(app.normalizeAreaLabelForDisplay(null)).toBeNull();
  });

  it('reads the route slug and canonicalizes aliases', () => {
    const app = mountApp('/sao-paulo').current;
    expect(app.getCitySlugFromRoute()).toBe('sao-paulo');
    expect(app.getCanonicalRouteCitySlug()).toBe('sao-paulo');
    expect(app.getSrOnlyDocumentTitle()).toBe('São Paulo — CicloMapa');
    expect(app.getPreferredCanonicalSlugForMeta('Pelotas')).toBe('sao-paulo');
  });

  it('ignores a URL camera that belongs to another city than the slug', () => {
    const app = mountApp('/salvador?lat=-25.4469028&lng=-49.2580746&z=12.27').current;
    expect(app.state.area).toBe('Salvador, Bahia, Brasil');
    expect(app.urlViewportFitsRouteCity()).toBe(false);
    expect(app.state.lat).toBeCloseTo(-12.9822499);
    expect(app.state.lng).toBeCloseTo(-38.4812772);
  });

  it('keeps an embed camera even when it is outside the slug city', () => {
    const app = mountApp('/salvador?embed=true&lat=-25.4469028&lng=-49.2580746&z=12.27').current;
    expect(app.urlViewportFitsRouteCity()).toBe(false);
    expect(app.state.lat).toBeCloseTo(-25.4469028);
    expect(app.state.lng).toBeCloseTo(-49.2580746);
    expect(app.state.zoom).toBeCloseTo(12.27);
  });

  it('keeps a URL camera that is still in the slug city', () => {
    const app = mountApp('/salvador?lat=-13.0100000&lng=-38.5100000&z=14').current;
    expect(app.hasExplicitViewportInURL()).toBe(true);
    expect(app.state.lat).toBeCloseTo(-13.01);
    expect(app.state.lng).toBeCloseTo(-38.51);
  });

  it('picker city change resolves the new city instead of keeping the old camera', () => {
    const app = mountApp('/curitiba?lat=-25.4295963&lng=-49.2712724&z=12').current;
    const spy = jest.spyOn(app, 'resolveCitySlugToAreaAndViewport').mockImplementation(() => {});
    act(() => app.setArea('Salvador, Bahia, Brasil', { source: 'picker' }));
    expect(spy).toHaveBeenCalledWith('salvador');
  });
});

describe('App GeoJSON gate and area sync', () => {
  it('needsCityGeoJsonContext is true for desktop analytics or an open route panel', () => {
    const app = mountApp().current;
    app._isDirectionsPanelOpen = false;
    act(() => app.setState({ isSidebarOpen: false }));
    expect(app.needsCityGeoJsonContext()).toBe(false);
    act(() => app.setState({ isSidebarOpen: true }));
    expect(app.needsCityGeoJsonContext()).toBe(true);
    act(() => app.setState({ isSidebarOpen: false }));
    app._isDirectionsPanelOpen = true;
    expect(app.needsCityGeoJsonContext()).toBe(true);
    app._isDirectionsPanelOpen = false;
    act(() => app.setState({ aboutModal: true, aboutModalCityContext: false }));
    expect(app.needsCityGeoJsonContext()).toBe(false);
    act(() => app.setState({ aboutModal: true, aboutModalCityContext: true }));
    expect(app.needsCityGeoJsonContext()).toBe(true);
    expect(app.shouldShowCityBoundary()).toBe(false);
  });

  it('setArea normalizes catalog labels and tags the analytics source', () => {
    const app = mountApp('/porto-alegre').current;
    Analytics.event.mockClear();
    act(() => app.setArea('São Paulo', { source: 'viewport', keepRoutePoints: true }));
    expect(app.state.area).toBe('São Paulo, São Paulo, Brasil');
    expect(Analytics.event).toHaveBeenCalledWith('switch_city', {
      city_name: 'São Paulo, São Paulo, Brasil',
      source: 'viewport',
    });
    expect(app._pendingAreaChangeSource).toBeNull();
    act(() => app.setArea('São Paulo, São Paulo, Brasil'));
    expect(Analytics.event).toHaveBeenCalledTimes(1);
  });

  it('ensureCityDataLoaded skips if already loaded/in-flight and otherwise calls updateData', () => {
    const app = mountApp().current;
    const spy = jest.spyOn(app, 'updateData').mockImplementation(() => {});
    app._geoJsonLoadedArea = app.state.area;
    app.ensureCityDataLoaded();
    expect(spy).not.toHaveBeenCalled();
    app._geoJsonLoadedArea = null;
    app._geoJsonLoadingArea = app.state.area;
    app.ensureCityDataLoaded();
    expect(spy).not.toHaveBeenCalled();
    app._geoJsonLoadingArea = null;
    app.ensureCityDataLoaded();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(app._geoJsonLoadingArea).toBe(app.state.area);
  });

  it('syncAreaWithViewportThenLoadCityData switches area when the viewport city differs', async () => {
    const app = mountApp().current;
    app._isDirectionsPanelOpen = true;
    jest.spyOn(app, 'getCurrentViewport').mockReturnValue({ lat: -30, lng: -51, zoom: 12 });
    guessPlaceFromViewport.mockResolvedValue({
      place_name: 'Porto Alegre, Rio Grande do Sul, Brasil',
    });
    await act(async () => {
      await app.syncAreaWithViewportThenLoadCityData();
    });
    expect(app.state.area).toBe('Porto Alegre, Rio Grande do Sul, Brasil');
    expect(Analytics.event).toHaveBeenCalledWith('switch_city', {
      city_name: 'Porto Alegre, Rio Grande do Sul, Brasil',
      source: 'viewport',
    });
  });

  it('keeps the current area and loads GeoJSON when geocoding fails', async () => {
    const app = mountApp().current;
    app._isDirectionsPanelOpen = true;
    const area = app.state.area;
    const spy = jest.spyOn(app, 'updateData').mockImplementation(() => {});
    guessPlaceFromViewport.mockRejectedValue(new Error('down'));
    await act(async () => {
      await app.syncAreaWithViewportThenLoadCityData();
    });
    expect(app.state.area).toBe(area);
    expect(spy).toHaveBeenCalled();
  });

  it('drops a stale viewport sync when About opens after the panel closes', async () => {
    const app = mountApp().current;
    app._isDirectionsPanelOpen = true;
    let resolve;
    guessPlaceFromViewport.mockImplementation(() => new Promise((r) => (resolve = r)));
    const p = app.syncAreaWithViewportThenLoadCityData();
    app._isDirectionsPanelOpen = false;
    act(() => app.setState({ aboutModal: true }));
    resolve({ place_name: 'Porto Alegre, Rio Grande do Sul, Brasil' });
    await p;
    expect(app.state.aboutModal).toBe(true);
    expect(app.state.area).not.toBe('Porto Alegre, Rio Grande do Sul, Brasil');
  });

  it('drops a stale viewport sync after the panel closes', async () => {
    const app = mountApp().current;
    app._isDirectionsPanelOpen = true;
    let resolve;
    guessPlaceFromViewport.mockImplementation(() => new Promise((r) => (resolve = r)));
    const p = app.syncAreaWithViewportThenLoadCityData();
    app._isDirectionsPanelOpen = false;
    resolve({ place_name: 'Porto Alegre, Rio Grande do Sul, Brasil' });
    await p;
    expect(app.state.area).not.toBe('Porto Alegre, Rio Grande do Sul, Brasil');
  });

  it('drops a stale viewport sync if the area changed while geocoding', async () => {
    const app = mountApp().current;
    app._isDirectionsPanelOpen = true;
    let resolve;
    guessPlaceFromViewport.mockImplementation(() => new Promise((r) => (resolve = r)));
    const p = app.syncAreaWithViewportThenLoadCityData();
    act(() => {
      app.setArea('Curitiba, Paraná, Brasil', { source: 'picker' });
    });
    resolve({ place_name: 'Porto Alegre, Rio Grande do Sul, Brasil' });
    await p;
    expect(app.state.area).toBe('Curitiba, Paraná, Brasil');
  });
});

describe('App updateData Overpass backfill', () => {
  const wayFeature = {
    type: 'Feature',
    id: 'way/1',
    properties: { highway: 'cycleway' },
    geometry: {
      type: 'LineString',
      coordinates: [
        [-47, -15],
        [-47.1, -15.1],
      ],
    },
  };
  const wayOnlyGeoJson = {
    type: 'FeatureCollection',
    features: [wayFeature],
  };
  const withBoundaryGeoJson = {
    type: 'FeatureCollection',
    features: [
      wayFeature,
      {
        type: 'Feature',
        id: 'relation/1',
        properties: { boundary: 'administrative', admin_level: '8' },
        geometry: { type: 'Polygon', coordinates: [] },
      },
    ],
  };

  function mockCache(app, geoJson, updatedAt, extra = {}) {
    jest.spyOn(app.getStorage(), 'load').mockResolvedValue({
      geoJson: JSON.parse(JSON.stringify(geoJson)),
      lengths: { ciclovia: 10 },
      updatedAt,
      ...extra,
    });
  }

  it('classifies cached features again when they were saved under older rules', async () => {
    const app = mountApp().current;
    const cycleway = {
      type: 'Feature',
      id: 'way/9',
      properties: { highway: 'cycleway', segregated: 'no', type: 'Ciclovia' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-47, -15],
          [-47.1, -15.1],
        ],
      },
    };
    mockCache(app, { type: 'FeatureCollection', features: [cycleway] }, new Date());
    jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(app.state.geoJson?.features?.[0]?.properties?.type).toBe('Calçada compartilhada');
    });
  });

  it('keeps saved classifications when the cache is on the current rules', async () => {
    const app = mountApp().current;
    const cycleway = {
      type: 'Feature',
      id: 'way/9',
      properties: { highway: 'cycleway', segregated: 'no', type: 'Ciclovia' },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-47, -15],
          [-47.1, -15.1],
        ],
      },
    };
    mockCache(app, { type: 'FeatureCollection', features: [cycleway] }, new Date(), {
      classificationVersion: CLASSIFICATION_RULES_VERSION,
    });
    jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(app.state.geoJson?.features?.[0]?.properties?.type).toBe('Ciclovia');
    });
  });

  it('fetches only the admin boundary when cached GeoJSON is fresh but has none', async () => {
    const app = mountApp().current;
    mockCache(app, wayOnlyGeoJson, new Date());
    const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(osm).toHaveBeenCalledWith(
        expect.objectContaining({
          backgroundUpdate: true,
          boundaryOnly: true,
        })
      );
    });
    expect(osm).toHaveBeenCalledTimes(1);
  });

  it('does not hit Overpass when cached GeoJSON is fresh and already has a boundary', async () => {
    const app = mountApp().current;
    mockCache(app, withBoundaryGeoJson, new Date());
    const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(app.state.geoJson?.features?.length).toBe(2);
    });
    expect(osm).not.toHaveBeenCalled();
  });

  it('backfills the city outline when the cache still has a pile of inner admin polygons', async () => {
    const app = mountApp().current;
    const closed = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ];
    const manyAdmins = {
      type: 'FeatureCollection',
      features: [1, 2, 3].map((n) => ({
        type: 'Feature',
        id: `relation/${n}`,
        properties: { boundary: 'administrative', admin_level: '9' },
        geometry: { type: 'Polygon', coordinates: [closed] },
      })),
    };
    mockCache(app, manyAdmins, new Date());
    const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(osm).toHaveBeenCalledWith(expect.objectContaining({ boundaryOnly: true }));
    });
  });

  it('does a full Overpass refetch when cached GeoJSON is stale', async () => {
    const app = mountApp().current;
    const stale = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    mockCache(app, wayOnlyGeoJson, stale);
    const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(osm).toHaveBeenCalledTimes(1);
    });
    expect(osm.mock.calls[0][0].boundaryOnly).toBeFalsy();
    expect(osm.mock.calls[0][0].backgroundUpdate).toBe(true);
  });

  it('merges admin boundary features into cached GeoJSON without replacing ways', async () => {
    const app = mountApp().current;
    const area = app.state.area;
    const boundary = {
      type: 'Feature',
      id: 'relation/1',
      properties: { boundary: 'administrative', admin_level: '8' },
      geometry: { type: 'Polygon', coordinates: [] },
    };
    act(() => {
      app.setState({
        geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
        lengths: { ciclovia: 10 },
        loading: false,
      });
    });
    jest.spyOn(OSMController, 'getData').mockResolvedValue({
      geoJson: { type: 'FeatureCollection', features: [boundary] },
    });
    const save = jest.spyOn(app.getStorage(), 'save').mockResolvedValue();
    jest.spyOn(app.getStorage(), 'getStoredUpdatedAt').mockResolvedValue(null);

    await act(async () => {
      await app.getDataFromOSM({
        areaName: area,
        backgroundUpdate: true,
        boundaryOnly: true,
      });
    });

    expect(app.state.geoJson.features.map((f) => f.id)).toEqual(['way/1', 'relation/1']);
    expect(app.state.lengths).toEqual({ ciclovia: 10 });
    expect(app.state.loading).toBe(false);
    await waitFor(() => {
      expect(save).toHaveBeenCalledWith(area, app.state.geoJson, {}, expect.any(Object));
    });
  });

  it('skips the boundary save when the stored roads changed since this client loaded them', async () => {
    const app = mountApp().current;
    const area = app.state.area;
    const loadedAt = new Date('2026-11-01T10:00:00Z');
    const storedAt = new Date('2026-11-22T09:00:00Z');
    const boundary = {
      type: 'Feature',
      id: 'relation/1',
      properties: { boundary: 'administrative', admin_level: '8' },
      geometry: { type: 'Polygon', coordinates: [] },
    };
    act(() => {
      app.setState({
        geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
        dataUpdatedAt: loadedAt,
        lengths: { ciclovia: 10 },
        loading: false,
      });
    });
    jest.spyOn(OSMController, 'getData').mockResolvedValue({
      geoJson: { type: 'FeatureCollection', features: [boundary] },
    });
    const save = jest.spyOn(app.getStorage(), 'save').mockResolvedValue();
    jest.spyOn(app.getStorage(), 'getStoredUpdatedAt').mockResolvedValue(storedAt);

    await act(async () => {
      await app.getDataFromOSM({
        areaName: area,
        backgroundUpdate: true,
        boundaryOnly: true,
      });
    });

    expect(app.state.geoJson.features.map((f) => f.id)).toEqual(['way/1', 'relation/1']);
    await waitFor(() => {
      expect(app.getStorage().getStoredUpdatedAt).toHaveBeenCalled();
    });
    expect(save).not.toHaveBeenCalled();
  });

  it('keeps the cached outline when a boundary-only Overpass repair returns nothing', async () => {
    const app = mountApp().current;
    const area = app.state.area;
    act(() => {
      app.setState({
        geoJson: JSON.parse(JSON.stringify(withBoundaryGeoJson)),
        lengths: { ciclovia: 10 },
        loading: true,
      });
    });
    jest.spyOn(OSMController, 'getData').mockResolvedValue({ geoJson: null });
    const save = jest.spyOn(app.getStorage(), 'save').mockResolvedValue();

    await act(async () => {
      await app.getDataFromOSM({
        areaName: area,
        backgroundUpdate: true,
        boundaryOnly: true,
      });
    });

    expect(app.state.geoJson.features.map((f) => f.id)).toEqual(['way/1', 'relation/1']);
    expect(app.state.loading).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });

  it('stops loading when every Overpass server fails', async () => {
    const app = mountApp().current;
    const area = app.state.area;
    act(() => {
      app.setState({ loading: true, geoJson: null });
    });
    jest.spyOn(OSMController, 'getData').mockResolvedValue({ geoJson: null });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    appNotification.error.mockClear();

    await act(async () => {
      await app.getDataFromOSM({ areaName: area });
    });

    expect(app.state.loading).toBe(false);
    expect(app.state.geoJson).toBeNull();
    expect(appNotification.error).toHaveBeenCalled();
  });

  it('does a full Overpass refetch when the cache was built with a different query area', async () => {
    const app = mountApp().current;
    const area = Object.keys(AREA_ID_OVERRIDES)[0];
    act(() => {
      app.setState({ area });
    });
    mockCache(app, withBoundaryGeoJson, new Date());
    const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(osm).toHaveBeenCalledTimes(1);
    });
    expect(osm.mock.calls[0][0].boundaryOnly).toBeFalsy();
    expect(osm.mock.calls[0][0].backgroundUpdate).toBe(true);
    expect(app._invalidateLengthsOnSave).toBe(area);
  });

  it('does not keep old-area km when saving after a query-area change', async () => {
    const app = mountApp().current;
    const area = Object.keys(AREA_ID_OVERRIDES)[0];
    act(() => {
      app.setState({
        area,
        geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
        lengths: { ciclovia: 999 },
        loading: true,
      });
    });
    app._invalidateLengthsOnSave = area;
    jest.spyOn(OSMController, 'getData').mockResolvedValue({
      geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
    });
    const save = jest.spyOn(app.getStorage(), 'save').mockResolvedValue();

    await act(async () => {
      await app.getDataFromOSM({ areaName: area, backgroundUpdate: true });
    });

    expect(app.state.lengths).not.toEqual({ ciclovia: 999 });
    expect(save).toHaveBeenCalledWith(
      area,
      expect.any(Object),
      expect.any(Object),
      expect.objectContaining({
        invalidateLengths: true,
        queryAreaId: AREA_ID_OVERRIDES[area],
      })
    );
  });

  it('still backfills only the outline when the cached query area already matches', async () => {
    const app = mountApp().current;
    const area = Object.keys(AREA_ID_OVERRIDES)[0];
    act(() => {
      app.setState({ area });
    });
    jest.spyOn(app.getStorage(), 'load').mockResolvedValue({
      geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
      lengths: { ciclovia: 10 },
      updatedAt: new Date(),
      queryAreaId: AREA_ID_OVERRIDES[area],
    });
    const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
    await act(async () => {
      app.updateData();
    });
    await waitFor(() => {
      expect(osm).toHaveBeenCalledWith(expect.objectContaining({ boundaryOnly: true }));
    });
    expect(osm).toHaveBeenCalledTimes(1);
  });

  describe('cancelling a city data load', () => {
    function deferred() {
      let resolve;
      const promise = new Promise((r) => {
        resolve = r;
      });
      return { promise, resolve };
    }

    it('ignores cached data that resolves after the user cancels', async () => {
      const app = mountApp().current;
      const area = app.state.area;
      const pending = deferred();
      jest.spyOn(app.getStorage(), 'load').mockReturnValue(pending.promise);
      const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
      app._geoJsonLoadingArea = area;

      act(() => {
        app.updateData();
      });
      expect(app.state.loading).toBe(true);

      act(() => {
        app.cancelDataLoad();
        app.cancelDataLoad();
      });
      expect(app.state.loading).toBe(false);
      expect(app._geoJsonLoadingArea).toBeNull();

      await act(async () => {
        pending.resolve({
          geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
          lengths: { ciclovia: 10 },
          updatedAt: new Date(),
        });
        await pending.promise;
      });

      expect(app.state.geoJson).toBeNull();
      expect(app.state.lengths).toEqual({});
      expect(app.state.loading).toBe(false);
      expect(osm).not.toHaveBeenCalled();
    });

    it('aborts an in-flight Overpass request and ignores its late response', async () => {
      const app = mountApp().current;
      const area = app.state.area;
      const pending = deferred();
      pending.promise.abort = jest.fn();
      jest.spyOn(OSMController, 'getData').mockReturnValue(pending.promise);
      const save = jest.spyOn(app.getStorage(), 'save').mockResolvedValue();
      appNotification.error.mockClear();
      app._geoJsonLoadingArea = area;

      act(() => {
        app.getDataFromOSM({ areaName: area });
      });
      expect(app.state.loading).toBe(true);

      act(() => {
        app.cancelDataLoad();
        app.cancelDataLoad();
      });
      expect(pending.promise.abort).toHaveBeenCalledTimes(1);
      expect(app.state.loading).toBe(false);
      expect(app._geoJsonLoadingArea).toBeNull();

      await act(async () => {
        pending.resolve({ geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)) });
        await pending.promise;
      });

      expect(app.state.geoJson).toBeNull();
      expect(app.state.lengths).toEqual({});
      expect(app.state.loading).toBe(false);
      expect(save).not.toHaveBeenCalled();
      expect(appNotification.error).not.toHaveBeenCalled();
    });

    it('does not report an error when the cancelled request rejects as aborted', async () => {
      const app = mountApp().current;
      const area = app.state.area;
      let rejectRequest;
      const request = new Promise((_, reject) => {
        rejectRequest = reject;
      });
      request.abort = jest.fn(() => rejectRequest(new Error('Request aborted')));
      jest.spyOn(OSMController, 'getData').mockReturnValue(request);
      appNotification.error.mockClear();

      act(() => {
        app.getDataFromOSM({ areaName: area });
      });
      expect(app.state.loading).toBe(true);

      act(() => {
        app.cancelDataLoad();
      });
      await act(async () => {
        await request.catch(() => {});
      });

      expect(request.abort).toHaveBeenCalledTimes(1);
      expect(app.state.loading).toBe(false);
      expect(appNotification.error).not.toHaveBeenCalled();
    });

    it('keeps previously loaded data when a refresh is cancelled', async () => {
      const app = mountApp().current;
      const existing = JSON.parse(JSON.stringify(withBoundaryGeoJson));
      act(() => {
        app.setState({ geoJson: existing, lengths: { ciclovia: 10 }, loading: false });
      });
      const pending = deferred();
      pending.promise.abort = jest.fn();
      jest.spyOn(OSMController, 'getData').mockReturnValue(pending.promise);

      act(() => {
        app.getDataFromOSM({ areaName: app.state.area, forceUpdate: true });
      });
      act(() => {
        app.cancelDataLoad();
      });
      await act(async () => {
        pending.resolve({ geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)) });
        await pending.promise;
      });

      expect(app.state.geoJson).toEqual(existing);
      expect(app.state.lengths).toEqual({ ciclovia: 10 });
      expect(app.state.loading).toBe(false);
    });

    it('applies a retry started after cancel and ignores the cancelled load', async () => {
      const app = mountApp().current;
      const area = app.state.area;
      const first = deferred();
      const second = deferred();
      jest
        .spyOn(app.getStorage(), 'load')
        .mockImplementationOnce(() => first.promise)
        .mockImplementationOnce(() => second.promise);
      const osm = jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});
      app._geoJsonLoadingArea = area;

      act(() => {
        app.updateData();
      });
      act(() => {
        app.cancelDataLoad();
      });
      act(() => {
        app.updateData();
      });
      expect(app.state.loading).toBe(true);

      await act(async () => {
        second.resolve({
          geoJson: JSON.parse(JSON.stringify(withBoundaryGeoJson)),
          lengths: { ciclovia: 10 },
          updatedAt: new Date(),
        });
        await second.promise;
      });
      expect(app.state.geoJson?.features?.length).toBe(2);
      expect(app.state.loading).toBe(false);
      expect(osm).not.toHaveBeenCalled();
      const lengthsAfterRetry = app.state.lengths;

      await act(async () => {
        first.resolve({
          geoJson: JSON.parse(JSON.stringify(wayOnlyGeoJson)),
          lengths: { ciclovia: 99 },
          updatedAt: new Date(),
        });
        await first.promise;
      });

      expect(app.state.geoJson?.features?.length).toBe(2);
      expect(app.state.lengths).toEqual(lengthsAfterRetry);
      expect(app.state.lengths.ciclovia).not.toBe(99);
      expect(app.state.loading).toBe(false);
    });
  });
});

describe('App layers and PMTiles metadata', () => {
  it('initLayers marks fallback-missing layers unavailable until metadata is known', () => {
    const app = mountApp().current;
    const layers = app.initLayers({ ciclovia: false }, false, false);
    const ciclovia = layers.find((l) => l.name === 'Ciclovia');
    expect(ciclovia.isActive).toBe(false); // saved state
    expect(ciclovia.isAvailable).toBe(true);
    const baixa = layers.find((l) => PMTILES_FALLBACK_MISSING_LAYER_NAMES.has(l.name));
    expect(baixa.isAvailable).toBe(false);
    expect(baixa.isActive).toBe(false);
    const comments = layers.find((l) => !l.filters);
    if (comments) expect(comments.isAvailable).toBeUndefined();
  });

  it('initLayers uses the archive layer set once metadata is known', () => {
    const app = mountApp().current;
    app.pmtilesAvailableLayerNames = new Set(['Ciclovia']);
    const layers = app.initLayers({}, false, false);
    expect(layers.find((l) => l.name === 'Ciclovia').isAvailable).toBe(true);
    expect(layers.find((l) => l.name === 'Ciclofaixa').isAvailable).toBe(false);
    expect(layers.find((l) => l.name === 'Ciclofaixa').isActive).toBe(false);
  });

  it('keeps debug pairing layers available even when they are not in the PMTiles archive', () => {
    const app = mountApp().current;
    app.pmtilesAvailableLayerNames = new Set(['Ciclovia']);
    const layers = app.initLayers({}, false, true);
    const debugLayers = layers.filter((l) => l.onlyDebug);
    expect(debugLayers.length).toBeGreaterThan(0);
    expect(debugLayers.every((l) => l.isAvailable)).toBe(true);
  });

  it('loadPmtilesAvailableLayers no-ops without a tiles URL', async () => {
    const prev = process.env.REACT_APP_PMTILES_URL;
    delete process.env.REACT_APP_PMTILES_URL;
    const app = mountApp().current;
    await act(async () => {
      await app.loadPmtilesAvailableLayers();
    });
    expect(app.pmtilesAvailableLayerNames).toBeNull();
    process.env.REACT_APP_PMTILES_URL = prev;
  });

  it('ignores archives without a layer list', async () => {
    mockGetMetadata.mockResolvedValue({ description: 'not json' });
    const app = mountApp().current;
    await act(async () => {
      await app.loadPmtilesAvailableLayers();
    });
    expect(app.pmtilesAvailableLayerNames).toBeNull();
  });

  it('onLayersChange updates one layer or a batch', () => {
    const app = mountApp().current;
    const id = app.state.layers.find((l) => l.name === 'Ciclovia').id;
    act(() => app.onLayersChange(id, false));
    expect(app.state.layers.find((l) => l.id === id).isActive).toBe(false);
    act(() => app.onLayersChange([{ id, isActive: true }]));
    expect(app.state.layers.find((l) => l.id === id).isActive).toBe(true);
    act(() => app.onLayersChange('no-such-layer', true));
    act(() => app.onLayersChange([{ id: 'missing', isActive: true }]));
  });
});

describe('App UI handlers', () => {
  it('sets theme preference, sidebar, about, legend and privacy', () => {
    const app = mountApp().current;
    expect(app.state.themePreference).toBe('system');
    act(() => app.setThemePreference('dark'));
    expect(app.state.themePreference).toBe('dark');
    expect(app.state.isDarkMode).toBe(true);
    act(() => app.setThemePreference('dark')); // no-op
    act(() => app.setThemePreference('light'));
    expect(app.state.themePreference).toBe('light');
    expect(app.state.isDarkMode).toBe(false);
    act(() => app.setThemePreference('system'));
    expect(app.state.themePreference).toBe('system');
    expect(app.state.isDarkMode).toBe(false);
    expect(JSON.parse(window.localStorage.getItem('appstate')).themePreference).toBe('system');

    const originalMatchMedia = window.matchMedia;
    window.matchMedia = (query) => ({
      ...originalMatchMedia(query),
      matches: String(query).includes('max-width') || originalMatchMedia(query).matches,
      media: query,
    });
    try {
      act(() => app.setThemePreference('dark'));
      expect(JSON.parse(window.localStorage.getItem('appstate')).themePreference).toBe('dark');
    } finally {
      window.matchMedia = originalMatchMedia;
    }

    act(() => app.openAboutModal());
    expect(app.state.aboutModal).toBe(true);
    expect(app.state.aboutModalCityContext).toBe(false);
    act(() => app.closeAboutModal());
    expect(app.state.aboutModal).toBe(false);

    act(() => app.openLayersLegendModal('vias-ciclaveis-section'));
    expect(app.state.layersLegendModal).toBe(true);
    expect(app.state.layersLegendScrollToSection).toBe('vias-ciclaveis-section');
    expect(window.location.search).toContain('legenda=vias');
    act(() => app.closeLayersLegendModal());
    expect(app.state.layersLegendModal).toBe(false);

    act(() => app.openPrivacyPolicyModal());
    act(() => app.closePrivacyPolicyModal());
  });

  it('opens the legend from the URL', () => {
    const app = mountApp('/sao-paulo?legenda=rotas').current;
    expect(app.state.layersLegendModal).toBe(true);
    expect(app.state.layersLegendScrollToSection).toBe('routes-section');
  });

  it('lets an embed theme override the saved preference', () => {
    window.localStorage.setItem('appstate', JSON.stringify({ themePreference: 'dark' }));
    const light = mountApp('/sao-paulo?embed=true&theme=light').current;
    expect(light.state.themeFromUrl).toBe('light');
    expect(light.state.isDarkMode).toBe(false);

    const system = mountApp('/sao-paulo?embed=true&theme=system').current;
    expect(system.state.themeFromUrl).toBe('system');
    expect(system.state.isDarkMode).toBe(false);
  });

  it('keeps the dialog preview flag in the embed URL', () => {
    const app = mountApp('/sao-paulo?embed=true&preview=true').current;
    expect(app.state.embedPreview).toBe(true);
    act(() => app.updateURL());
    expect(window.location.search).toContain('preview=true');
  });

  it('pushes the legend into history and closes it on back', async () => {
    window.history.replaceState(null, '', '/sao-paulo');
    const app = mountApp('/sao-paulo').current;
    const before = window.location.href;
    act(() => app.openLayersLegendModal());
    expect(app.state.layersLegendModal).toBe(true);
    expect(window.location.search).toContain('legenda=true');

    act(() => {
      window.history.back();
    });
    await waitFor(() => {
      expect(window.location.href).toBe(before);
      expect(app.state.layersLegendModal).toBe(false);
    });
  });

  it('downloadData notifies when GeoJSON is not ready, otherwise tracks a purchase', () => {
    const app = mountApp().current;
    jest.spyOn(app, 'updateData').mockImplementation(() => {});
    app.downloadData();
    expect(appNotification.info).toHaveBeenCalled();
    expect(Analytics.event).not.toHaveBeenCalled();

    act(() =>
      app.setState({
        geoJson: { type: 'FeatureCollection', features: [] },
        layers: [{ type: 'way', isActive: true, id: 'ciclovia' }],
      })
    );
    app.downloadData();
    expect(Analytics.event).toHaveBeenCalledWith('purchase', expect.any(Object));
  });

  it('getCurrentViewport prefers the live map', () => {
    const app = mountApp().current;
    expect(app.getMapViewport()).toEqual(
      expect.objectContaining({ lat: expect.any(Number), lng: expect.any(Number) })
    );
    act(() =>
      app.setState({
        map: {
          getCenter: () => ({ lat: 1, lng: 2 }),
          getZoom: () => 9,
        },
      })
    );
    expect(app.getCurrentViewport()).toEqual({ lat: 1, lng: 2, zoom: 9 });
  });

  it('onDirectionsPanelToggle and toggleSidebar kick off viewport city sync', async () => {
    const app = mountApp().current;
    const spy = jest.spyOn(app, 'syncAreaWithViewportThenLoadCityData').mockResolvedValue();
    app.mapComponent = { initBoundaryLayer: jest.fn() };
    app.onDirectionsPanelToggle(true);
    expect(app._isDirectionsPanelOpen).toBe(true);
    expect(spy).toHaveBeenCalled();
    expect(app.mapComponent.initBoundaryLayer).toHaveBeenCalled();

    await act(async () => {
      app.toggleSidebar(true);
    });
    expect(app.state.isSidebarOpen).toBe(true);
    expect(spy).toHaveBeenCalledTimes(2);
  });
});
