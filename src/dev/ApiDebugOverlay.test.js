import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

import ApiDebugOverlay from './ApiDebugOverlay.jsx';

jest.mock('../features/map/mapboxGeocoding.js', () => ({
  getViewportSamplePoints: jest.fn(() => []),
  reverseGeocodePlace: jest.fn(),
}));

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname}</div>;
}

beforeEach(() => {
  window.localStorage.clear();
});

it('opens the icon review page from a header icon', () => {
  render(
    <MemoryRouter initialEntries={['/porto-alegre']}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <ApiDebugOverlay initiallyOpen />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );

  fireEvent.click(screen.getByRole('button', { name: 'Revisar ícones' }));
  expect(screen.getByTestId('location')).toHaveTextContent('/dev/place-type-icons');
});
