import React from 'react';
import { render, screen, act } from '@testing-library/react';

import PairingLayerOptions from './PairingLayerOptions.tsx';
import { HALL_GIS_KM_EVENT, setHallGisKmForGroup } from '../config/hallOverlays.js';

const group = {
  id: 'rio-hall',
  label: 'Rio 2026',
  description: 'd',
  sections: [{ id: 'official', label: 'Oficial' }],
};
const layers = [
  { id: 'cet-ciclovia', name: 'CET-Rio ciclovia', isActive: false, mapperGroupSection: 'official' },
  { id: 'cet-pista', name: 'CET-Rio pista', isActive: false, mapperGroupSection: 'official' },
];

it('shows the km of each official layer and updates when the GIS km event fires', () => {
  render(<PairingLayerOptions group={group} layers={layers} onLayersChange={() => {}} />);
  expect(screen.queryByText(/km$/)).not.toBeInTheDocument();

  setHallGisKmForGroup('rio-hall', { 'cet-ciclovia': 66.08, 'cet-pista': 125.2 });
  act(() => {
    window.dispatchEvent(new CustomEvent(HALL_GIS_KM_EVENT, { detail: { groupId: 'rio-hall' } }));
  });
  expect(screen.getByText('66.1 km')).toBeInTheDocument();
  expect(screen.getByText('125.2 km')).toBeInTheDocument();
});
