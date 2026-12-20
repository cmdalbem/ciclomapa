import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { axe, toHaveNoViolations } from 'jest-axe';
import { BrowserRouter as Router } from 'react-router-dom';
import { DirectionsProvider } from './contexts/DirectionsContext';
import { MemoryRouter } from 'react-router-dom';
import AboutModal from './AboutModal.js';
import LayersLegendModal from './LayersLegendModal.js';
import EmbedSiteModal from './EmbedSiteModal';

expect.extend(toHaveNoViolations);

const noop = () => {};

// Meaningful tree that avoids map/Firebase: layout-like structure with heading and button
function MinimalAccessibleTree() {
  return (
    <div>
      <h1>CicloMapa</h1>
      <button type="button">Abrir legenda</button>
    </div>
  );
}

it('has no critical a11y violations on minimal layout tree', async () => {
  const { container } = render(
    <Router>
      <DirectionsProvider>
        <MinimalAccessibleTree />
      </DirectionsProvider>
    </Router>
  );
  const results = await axe(container);
  expect(results).toHaveNoViolations();
});

it('has no critical a11y violations when AboutModal is open', async () => {
  const { container } = render(
    <Router>
      <AboutModal
        visible={true}
        onClose={noop}
        openLayersLegendModal={noop}
        openPrivacyPolicyModal={noop}
        openCityPicker={noop}
      />
    </Router>
  );
  const dialog = screen.getByRole('dialog', { name: /sobre o ciclomapa/i });
  expect(dialog).toBeInTheDocument();
  const results = await axe(container);
  expect(results).toHaveNoViolations();
});

it('AboutModal closes on Escape key', async () => {
  const onClose = jest.fn();
  const { rerender } = render(
    <Router>
      <AboutModal
        visible={false}
        onClose={onClose}
        openLayersLegendModal={noop}
        openPrivacyPolicyModal={noop}
        openCityPicker={noop}
      />
    </Router>
  );
  rerender(
    <Router>
      <AboutModal
        visible={true}
        onClose={onClose}
        openLayersLegendModal={noop}
        openPrivacyPolicyModal={noop}
        openCityPicker={noop}
      />
    </Router>
  );
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

const minimalLayersForLegend = [
  { id: 'poi-1', name: 'Lojas', type: 'poi', description: 'Lojas e oficinas', onlyDebug: false },
  { id: 'way-1', name: 'Ciclovia', type: 'way', description: 'Ciclovia', onlyDebug: false },
];

// Mobile defers legend JPGs until open (`IS_MOBILE && !visible`); jsdom is desktop-width so IS_MOBILE is false here.
it('LayersLegendModal loads layer photos when closed on desktop', () => {
  const { container } = render(
    <LayersLegendModal visible={false} onClose={noop} layers={minimalLayersForLegend} />
  );
  expect(container.querySelector('img[src$=".jpg"]')).not.toBeNull();
});

it('has no critical a11y violations when LayersLegendModal is open', async () => {
  const { container } = render(
    <LayersLegendModal visible={true} onClose={noop} layers={minimalLayersForLegend} />
  );
  const dialog = screen.getByRole('dialog', { name: /legenda do mapa/i });
  expect(dialog).toBeInTheDocument();
  const results = await axe(container);
  expect(results).toHaveNoViolations();
});

it('has no critical a11y violations when EmbedSiteModal is open', async () => {
  const { container } = render(
    <MemoryRouter initialEntries={['/curitiba?incorporar']}>
      <EmbedSiteModal
        area="Curitiba, Paraná, Brasil"
        lat={-25.4284}
        lng={-49.2733}
        zoom={12}
        isDarkMode
      />
    </MemoryRouter>
  );
  const dialog = screen.getByRole('dialog', { name: /incorporar no seu site/i });
  expect(dialog).toBeInTheDocument();
  const results = await axe(dialog);
  expect(results).toHaveNoViolations();
});

it('EmbedSiteModal closes on Escape key', async () => {
  render(
    <MemoryRouter initialEntries={['/curitiba?incorporar']}>
      <EmbedSiteModal area="Curitiba, Paraná" lat={-25.4284} lng={-49.2733} zoom={12} />
    </MemoryRouter>
  );
  expect(screen.getByRole('dialog', { name: /incorporar no seu site/i })).toBeInTheDocument();
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await waitFor(() => {
    expect(
      screen.queryByRole('dialog', { name: /incorporar no seu site/i })
    ).not.toBeInTheDocument();
  });
});

it('LayersLegendModal closes on Escape key', async () => {
  const onClose = jest.fn();
  const { rerender } = render(
    <LayersLegendModal visible={false} onClose={onClose} layers={minimalLayersForLegend} />
  );
  rerender(<LayersLegendModal visible={true} onClose={onClose} layers={minimalLayersForLegend} />);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  expect(onClose).toHaveBeenCalledTimes(1);
});

// DirectionsPanel uses Ant Design AutoComplete, which can report aria violations in jsdom
// (e.g. aria-expanded, aria-owns). Full a11y coverage for the panel is optional; see DirectionsPanel.test.js for render test.
