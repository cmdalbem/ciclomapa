import React from 'react';
import { render, screen } from '@testing-library/react';

import EditModal from './EditModal.js';

describe('EditModal', () => {
  it('talks about the current area when opened from the menu', () => {
    render(
      <EditModal open lat={-30} lng={-51} z={12} onClose={() => {}} onCheckboxChange={() => {}} />
    );
    expect(screen.getByText(/O editor abre na área que você está vendo/)).toBeInTheDocument();
  });

  it('talks about the feature page when opened from a popup', () => {
    render(
      <EditModal
        open
        lat={-30}
        lng={-51}
        z={12}
        osmUrl="https://www.openstreetmap.org/way/1"
        onClose={() => {}}
        onCheckboxChange={() => {}}
      />
    );
    expect(screen.getByText(/A página deste local abre no OSM/)).toBeInTheDocument();
    expect(screen.queryByText(/O editor abre na área que você está vendo/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Editar no OSM/ })).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/way/1'
    );
  });
});
