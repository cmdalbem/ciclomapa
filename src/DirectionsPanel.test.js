import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { DirectionsProvider } from './contexts/DirectionsContext';
import DirectionsPanel from './DirectionsPanel.js';
import DirectionsManager from './DirectionsManager.js';

jest.mock('mapbox-gl', () => ({ default: {} }));
jest.mock('./DirectionsManager.js', () => ({
  __esModule: true,
  default: {
    calculateDirections: jest.fn(),
  },
}));
jest.mock('./googlePlacesClient.js', () => {
  const actual = jest.requireActual('./googlePlacesClient.js');
  return {
    ...actual,
    getGooglePlacesGeocoder: jest.fn().mockReturnValue({
      search: jest.fn(),
      getPlaceDetails: jest.fn(),
      reverseGeocode: jest.fn(),
      loadGoogleMapsAPI: jest.fn(),
    }),
    ensureGooglePlacesReady: jest.fn().mockResolvedValue(undefined),
    resetPlacesAutocompleteSession: jest.fn(),
  };
});

const noop = () => {};

const defaultProps = {
  embedMode: false,
  map: null,
  geoJson: null,
  layers: [],
  area: 'Fortaleza, Ceará, Brasil',
  fromPoint: null,
  toPoint: null,
  onFromPointChange: noop,
  onToPointChange: noop,
  onClearRoutePoints: noop,
  onDirectionsPanelToggle: noop,
  isDarkMode: false,
  debugMode: false,
  onAreaChange: noop,
  openLayersLegendModal: noop,
};

function pointInCity(city, placeName) {
  return {
    result: {
      place_name: placeName,
      center: [-51.2, -30.0],
      properties: {
        address_components: [
          { long_name: city, short_name: city, types: ['locality', 'political'] },
        ],
      },
    },
  };
}

function renderPanel(props = {}) {
  return render(
    <DirectionsProvider>
      <DirectionsPanel {...defaultProps} {...props} />
    </DirectionsProvider>
  );
}

beforeEach(() => {
  DirectionsManager.calculateDirections.mockReset();
  DirectionsManager.calculateDirections.mockResolvedValue({ routes: [] });
});

it('renders DirectionsPanel with DirectionsProvider and shows key UI', () => {
  renderPanel();
  // Panel header "Rotas" or search inputs (Origem/Destino)
  const rotas = screen.queryByText(/Rotas/);
  const origemPlaceholder =
    document.querySelector('input[placeholder="Origem"]') ||
    document.querySelector('input[placeholder*="rigem"]');
  const destinoPlaceholder =
    document.querySelector('input[placeholder="Destino"]') ||
    document.querySelector('input[placeholder*="estino"]');
  expect(rotas || origemPlaceholder || destinoPlaceholder).toBeTruthy();
});

it('shows legend link in panel header', () => {
  renderPanel();
  expect(screen.getByTestId('directions-panel-legend-link')).toBeInTheDocument();
  expect(
    screen.getByRole('button', { name: /como interpretar o mapa e as rotas/i })
  ).toBeInTheDocument();
});

it('explains the same-city limit when origin and destination are in different cities', async () => {
  const fromPoint = pointInCity('Porto Alegre', 'Origem POA');
  const toPoint = pointInCity('Canoas', 'Destino Canoas');
  const { rerender } = renderPanel({ fromPoint, toPoint, geoJson: null });

  rerender(
    <DirectionsProvider>
      <DirectionsPanel
        {...defaultProps}
        fromPoint={fromPoint}
        toPoint={toPoint}
        geoJson={{ type: 'FeatureCollection', features: [] }}
      />
    </DirectionsProvider>
  );

  expect(screen.getByText(/Por enquanto, só calculamos rotas na mesma cidade/)).toBeInTheDocument();
  expect(screen.getByText('Porto Alegre').tagName).toBe('STRONG');
  expect(screen.getByText('Canoas').tagName).toBe('STRONG');
  expect(screen.queryByRole('list')).not.toBeInTheDocument();
  expect(screen.queryByText(/Escolha um destino/)).not.toBeInTheDocument();
  await waitFor(() => {
    expect(DirectionsManager.calculateDirections).not.toHaveBeenCalled();
  });
});

it('does not show the same-city warning when both points are in the same city', async () => {
  const fromPoint = pointInCity('Porto Alegre', 'Origem POA');
  const toPoint = pointInCity('Porto Alegre', 'Destino POA');
  const { rerender } = renderPanel({ fromPoint, toPoint, geoJson: null });

  rerender(
    <DirectionsProvider>
      <DirectionsPanel
        {...defaultProps}
        fromPoint={fromPoint}
        toPoint={toPoint}
        geoJson={{ type: 'FeatureCollection', features: [] }}
      />
    </DirectionsProvider>
  );

  expect(screen.queryByText(/só calculamos rotas na mesma cidade/)).not.toBeInTheDocument();
  await waitFor(() => {
    expect(DirectionsManager.calculateDirections).toHaveBeenCalled();
  });
});
