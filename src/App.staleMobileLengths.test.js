import React from 'react';
import { render, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

import App from './App.js';
import { CLASSIFICATION_RULES_VERSION } from './config/constants.js';

jest.mock('./config/constants.js', () => ({
  ...jest.requireActual('./config/constants.js'),
  IS_MOBILE: true,
}));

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

function mountApp() {
  const ref = React.createRef();
  render(
    <MemoryRouter initialEntries={['/sao-paulo']}>
      <Routes>
        <Route path="/:city" element={<App ref={ref} />} />
      </Routes>
    </MemoryRouter>
  );
  return ref;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('ciclomapa_welcomeSeen:v3', '1');
  process.env.REACT_APP_PMTILES_URL = 'https://tiles.example/';
  jest.spyOn(console, 'debug').mockImplementation(() => {});
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
});

it('keeps saved way lengths on mobile when a rules bump cannot be recalculated', async () => {
  const app = mountApp().current;
  const cycleway = {
    type: 'Feature',
    properties: { id: 'way/9', highway: 'cycleway' },
    geometry: {
      type: 'LineString',
      coordinates: [
        [-47, -15],
        [-47.1, -15.1],
      ],
    },
  };
  jest.spyOn(app.getStorage(), 'load').mockResolvedValue({
    geoJson: { type: 'FeatureCollection', features: [cycleway] },
    lengths: { ciclovia: 12.5, ciclofaixa: 4 },
    updatedAt: new Date(),
    classificationVersion: CLASSIFICATION_RULES_VERSION - 1,
  });
  jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});

  await act(async () => {
    app.updateData();
  });

  await waitFor(() => {
    expect(app.state.lengths.ciclovia).toBe(12.5);
    expect(app.state.lengths.ciclofaixa).toBe(4);
  });
});

it.each(['no', 'dismount'])(
  'reclassifies cached prohibited sidewalks with bicycle=%s',
  async (bicycle) => {
    const app = mountApp().current;
    const features = ['sidewalk', 'crossing'].map((footway, index) => ({
      type: 'Feature',
      properties: {
        id: `way/${index}`,
        highway: 'footway',
        footway,
        bicycle,
        segregated: 'yes',
        type: 'Proibido',
      },
      geometry: {
        type: 'LineString',
        coordinates: [
          [-47, -15],
          [-47.1, -15.1],
        ],
      },
    }));
    features.push({
      ...features[0],
      properties: {
        ...features[0].properties,
        id: 'way/allowed',
        bicycle: 'designated',
        type: 'Ciclovia',
      },
    });
    jest.spyOn(app.getStorage(), 'load').mockResolvedValue({
      geoJson: { type: 'FeatureCollection', features },
      lengths: { ciclovia: 12.5 },
      updatedAt: new Date(),
      classificationVersion: 2, // Before the sidewalk exception.
    });
    jest.spyOn(app, 'getDataFromOSM').mockImplementation(() => {});

    await act(async () => {
      app.updateData();
    });

    await waitFor(() => {
      expect(app.state.geoJson?.features).toBe(features);
      expect(features[0].properties.type).toBeUndefined();
      expect(features[1].properties.type).toBe('Proibido');
      expect(features[2].properties.type).toBe('Ciclovia');
      expect(app.state.lengths.ciclovia).toBe(12.5);
    });
  }
);
