import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';

import LayersPanel from './LayersPanel.js';

let mockIsMobile = false;
jest.mock('./config/constants.js', () => {
  const actual = jest.requireActual('./config/constants.js');
  return {
    ...actual,
    get IS_MOBILE() {
      return mockIsMobile;
    },
  };
});

const way = (name, isActive, extra = {}) => ({
  id: name.toLowerCase().replace(/\s/g, '-'),
  name,
  type: 'way',
  isActive,
  description: `${name} desc`,
  style: { lineColor: '#0f0', lineStyle: 'solid' },
  ...extra,
});

const layers = [
  way('Ciclovia', true, { protectionLevel: 'Alta' }),
  way('Ciclofaixa', false, {
    displayName: 'Ciclofaixa!',
    style: { lineColor: '#f00', lineStyle: 'dashed' },
  }),
  way('Baixa velocidade', true),
  way('Trilha', true, { isAvailable: false }),
  {
    id: 'bicicletarios',
    name: 'Bicicletários',
    type: 'poi',
    icon: 'poi-bikeparking',
    isActive: true,
    description: 'p',
    style: { textColor: '#2F904A' },
  },
];

function renderPanel(props = {}) {
  const onLayersChange = jest.fn();
  const openLayersLegendModal = jest.fn();
  const utils = render(
    <LayersPanel
      layers={layers}
      onLayersChange={onLayersChange}
      openLayersLegendModal={openLayersLegendModal}
      {...props}
    />
  );
  return { ...utils, onLayersChange, openLayersLegendModal };
}

afterEach(() => {
  mockIsMobile = false;
});

describe('LayersPanel (desktop)', () => {
  it('renders nothing without layers', () => {
    const { container } = render(<LayersPanel layers={null} onLayersChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('lists every available layer, dimming inactive ones, and hides unavailable ones', () => {
    renderPanel();
    expect(screen.getByText('Ciclovia')).toBeInTheDocument();
    expect(screen.getByText('Ciclofaixa!')).toBeInTheDocument();
    expect(screen.getByText('Baixa velocidade')).toBeInTheDocument();
    expect(screen.getByText('Bicicletários')).toBeInTheDocument();
    expect(screen.queryByText('Trilha')).not.toBeInTheDocument();

    const row = (text) => screen.getByText(text).closest('[style*="opacity"]');
    expect(row('Ciclovia')).toHaveStyle({ opacity: 1 });
    expect(row('Ciclofaixa!')).toHaveStyle({ opacity: 0.5 });
  });

  it('clicking a row toggles it', () => {
    const { onLayersChange } = renderPanel();
    fireEvent.click(screen.getByText('Ciclovia'));
    expect(onLayersChange).toHaveBeenCalledWith('ciclovia', false);
    fireEvent.click(screen.getByText('Ciclofaixa!'));
    expect(onLayersChange).toHaveBeenCalledWith('ciclofaixa', true);
  });

  it('keeps the embed legend visible on a narrow frame', () => {
    mockIsMobile = true;
    renderPanel({ embedMode: true });
    expect(screen.getByText('Ciclovia')).toBeInTheDocument();
    expect(document.getElementById('layersPanel').className).not.toContain('hidden');
    expect(document.getElementById('layersPanel').className).not.toContain('bg-black');
    mockIsMobile = false;
  });

  it('lists embed legend lanes before POIs', () => {
    render(
      <LayersPanel
        layers={[
          {
            id: 'bicicletarios',
            name: 'Bicicletários',
            type: 'poi',
            icon: 'poi-bikeparking',
            isActive: true,
            description: 'p',
            style: { textColor: '#2F904A' },
          },
          way('Ciclovia', true),
          way('Ciclofaixa', true),
        ]}
        onLayersChange={() => {}}
        embedMode
      />
    );
    const names = [...document.querySelectorAll('#layersPanel .layer-panel-name')].map(
      (el) => el.textContent
    );
    expect(names).toEqual(['Ciclovia', 'Ciclofaixa', 'Bicicletários']);
  });

  it('embed mode shows only active layers and blocks interaction', () => {
    renderPanel({ embedMode: true });
    expect(screen.getByText('Ciclovia')).toBeInTheDocument();
    expect(screen.queryByText('Ciclofaixa!')).not.toBeInTheDocument();
    expect(document.getElementById('layersPanel').className).toContain('pointer-events-none');
    expect(document.getElementById('layersPanel').className).toContain('left-2');
    expect(document.getElementById('layersPanel').className).not.toContain('sm:left-6');
    expect(document.getElementById('layersPanel').className).toContain('top-3');
    expect(document.getElementById('layersPanel').className).not.toContain('bottom-2');
    expect(document.getElementById('layersPanel').className).toContain('p-0');
    expect(document.querySelector('#layersPanel img')).toBeNull();
    expect(
      screen.getByText('Bicicletários').closest('.layer-panel-name').querySelector('.rounded-full')
    ).toBeTruthy();
  });

  it('hover popover shows the description, protection badge and "Leia mais" pointing at the legend section', async () => {
    const { openLayersLegendModal } = renderPanel();
    fireEvent.mouseEnter(screen.getByText('Ciclovia'));
    expect(await screen.findByText('Ciclovia desc')).toBeInTheDocument();
    expect(screen.getByText(/Alta proteção/)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('layers-panel-popover-full-legend'));
    expect(openLayersLegendModal).toHaveBeenCalledWith('vias-ciclaveis-section');
  });

  it('maps POI layers to their legend section and leaves "outras vias" without "Leia mais"', async () => {
    const { openLayersLegendModal } = renderPanel();
    fireEvent.mouseEnter(screen.getByText('Bicicletários'));
    fireEvent.click(await screen.findByTestId('layers-panel-popover-full-legend'));
    expect(openLayersLegendModal).toHaveBeenLastCalledWith('pontos-section');

    // The popover title repeats the layer name, so target the row span.
    fireEvent.mouseLeave(
      screen.getByText('Bicicletários', { selector: '.layer-panel-name .font-semibold' })
    );
    fireEvent.mouseEnter(
      screen.getByText('Baixa velocidade', { selector: '.layer-panel-name .font-semibold' })
    );
    const baixaDesc = await screen.findByText('Baixa velocidade desc');
    // The legend's outras-vias section is commented out, so there is no target to link to.
    expect(
      baixaDesc.closest('.gap-3').querySelector('[data-testid="layers-panel-popover-full-legend"]')
    ).toBeNull();
  });

  it('omits "Leia mais" in embed mode or without a legend handler', async () => {
    renderPanel({ embedMode: true, openLayersLegendModal: undefined });
    fireEvent.mouseEnter(screen.getByText('Ciclovia'));
    await screen.findByText('Ciclovia desc');
    expect(screen.queryByTestId('layers-panel-popover-full-legend')).not.toBeInTheDocument();
  });

  it('toggleMobileCollapse flips collapsed state', () => {
    const ref = React.createRef();
    render(<LayersPanel ref={ref} layers={layers} onLayersChange={() => {}} />);
    expect(ref.current.state.collapsed).toBe(false);
    act(() => ref.current.toggleMobileCollapse());
    expect(ref.current.state.collapsed).toBe(true);
  });
});
