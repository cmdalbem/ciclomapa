import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

import EmbedSiteModal, {
  buildEmbedSnippet,
  normalizeEmbedHeight,
  normalizeEmbedWidth,
  parseEmbedLat,
  parseEmbedLng,
  parseEmbedZoom,
  viewportFromEmbedSearch,
} from './EmbedSiteModal';

// Ant Select schedules open/close with MessageChannel, which this jsdom setup lacks.
if (typeof global.MessageChannel === 'undefined') {
  class FakePort {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    other: FakePort | null = null;
    postMessage(data: unknown) {
      queueMicrotask(() => this.other?.onmessage?.({ data }));
    }
    close() {}
    start() {}
  }
  // @ts-expect-error test polyfill
  global.MessageChannel = class {
    port1 = new FakePort();
    port2 = new FakePort();
    constructor() {
      this.port1.other = this.port2;
      this.port2.other = this.port1;
    }
  };
}

const viewport = { lat: -25.4284, lng: -49.2733, zoom: 12 };

function openCustomize() {
  fireEvent.click(screen.getByRole('button', { name: 'Personalizar' }));
}

function renderModal(entry = '/curitiba?incorporar&lat=-25.4&lng=-49.2&z=12') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <EmbedSiteModal
        area="Curitiba, Paraná, Brasil"
        lat={viewport.lat}
        lng={viewport.lng}
        zoom={viewport.zoom}
      />
    </MemoryRouter>
  );
}

describe('embed snippet helpers', () => {
  it('accepts percent and pixel sizes', () => {
    expect(normalizeEmbedWidth('100%')).toBe('100%');
    expect(normalizeEmbedWidth('640px')).toBe('640');
    expect(normalizeEmbedWidth('80')).toBeNull();
    expect(normalizeEmbedHeight('600 px')).toBe('600');
    expect(normalizeEmbedHeight('10')).toBeNull();
    expect(parseEmbedLat('-25,4284')).toBeCloseTo(-25.4284);
    expect(parseEmbedLat('91')).toBeNull();
    expect(parseEmbedLng('-49.2733')).toBeCloseTo(-49.2733);
    expect(parseEmbedLng('181')).toBeNull();
    expect(parseEmbedZoom('12.5')).toBe(12.5);
    expect(parseEmbedZoom('23')).toBeNull();
  });

  it('builds a production iframe for the captured view', () => {
    const snippet = buildEmbedSnippet({
      pathname: '/curitiba',
      area: 'Curitiba, Paraná, Brasil',
      viewport,
      width: '100%',
      height: '600',
    });
    expect(snippet).toContain('src="https://ciclomapa.app/curitiba?embed=true');
    expect(snippet).toContain('lat=-25.4284000');
    expect(snippet).toContain('lng=-49.2733000');
    expect(snippet).toContain('z=12.00');
    expect(snippet).toContain('width="100%"');
    expect(snippet).toContain('height="600"');
    expect(snippet).toContain('max-width:100%');
    expect(snippet).toContain('title="Mapa cicloviário de Curitiba, Paraná"');
    expect(snippet).not.toContain('incorporar');
    expect(snippet).not.toContain('preview=');
    expect(snippet).toContain('theme=system');
    expect(snippet).not.toContain('dark=');
  });
});

describe('embed camera', () => {
  it('reads the camera back out of an embed URL', () => {
    expect(viewportFromEmbedSearch('?embed=true&lat=-25.4&lng=-49.2&z=11.5')).toEqual({
      lat: -25.4,
      lng: -49.2,
      zoom: 11.5,
    });
    expect(viewportFromEmbedSearch('?embed=true')).toBeNull();
  });
});

describe('EmbedSiteModal', () => {
  // The first modal render is slow on CI, and the default 5s limit flakes.
  jest.setTimeout(15000);

  it('stays closed without the query flag', () => {
    renderModal('/curitiba');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('shows the current camera, preview and snippet', () => {
    renderModal();
    expect(screen.getByRole('dialog', { name: 'Incorporar no seu site' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Personalizar' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Latitude')).toBeNull();
    openCustomize();
    expect(screen.getByLabelText('Latitude')).toHaveValue('-25.4284000');
    expect(screen.getByLabelText('Longitude')).toHaveValue('-49.2733000');
    expect(screen.getByLabelText('Zoom')).toHaveValue('10.00');
    expect(screen.getByLabelText('Latitude')).toBeEnabled();
    expect(
      screen.queryByText('Para mudar, feche e mova o mapa para outra área.')
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(
        'Leve o mapa cicloviário da sua cidade para o seu site! Ajuste a posição do mapa e o zoom, e aí é só copiar código abaixo e colar no seu site para exibir um mapa interativo e sempre atualizado de ciclovias, bicicletários e muito mais.'
      )
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Largura')).toHaveValue('100%');
    expect(screen.getByLabelText('Altura')).toHaveValue('320');
    expect(screen.getByRole('combobox', { name: 'Tema' })).toBeInTheDocument();
    expect(screen.getByTitle('Automático')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Legenda' })).toBeInTheDocument();
    expect(screen.getByTitle('Mostrar')).toBeInTheDocument();
    expect(screen.queryByText('Prévia')).not.toBeInTheDocument();
    expect(screen.queryByText('Código para copiar')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Fechar' })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Copiar código' }).length).toBeGreaterThan(0);

    expect(screen.getByText('seusite.com.br/mapa')).toBeInTheDocument();
    expect(screen.queryByText('Como chegar de bike')).not.toBeInTheDocument();
    const preview = screen.getByTitle('Prévia do mapa incorporado');
    expect(preview).toHaveAttribute('height', '320');
    expect(preview).toHaveAttribute('src', expect.stringContaining('embed=true'));
    expect(preview.getAttribute('src')).toContain('/curitiba?');
    expect(preview.getAttribute('src')).toContain('preview=true');
    expect(preview.getAttribute('src')).not.toContain('incorporar');

    const snippet = screen.getByTestId('embed-snippet');
    return waitFor(() => {
      expect(snippet).toHaveTextContent('https://ciclomapa.app/curitiba?embed=true');
      expect(snippet).toHaveTextContent('width="100%"');
      expect(snippet).toHaveTextContent('height="320"');
    });
  });

  it('updates the snippet when width and height change', async () => {
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('embed=true')
    );
    openCustomize();
    fireEvent.change(screen.getByLabelText('Largura'), { target: { value: '480' } });
    fireEvent.change(screen.getByLabelText('Altura'), { target: { value: '420' } });
    const snippet = screen.getByTestId('embed-snippet');
    expect(snippet).toHaveTextContent('width="480"');
    expect(snippet).toHaveTextContent('height="420"');
    expect(screen.getByTitle('Prévia do mapa incorporado')).toHaveAttribute('height', '420');
    expect(screen.getByRole('dialog')).toHaveStyle({ width: '640px' });

    fireEvent.change(screen.getByLabelText('Largura'), { target: { value: '900' } });
    expect(screen.getByTitle('Prévia do mapa incorporado')).toHaveAttribute('width', '100%');
    expect(screen.getByRole('dialog')).toHaveStyle({ width: '948px' });
  });

  it('puts the chosen theme in the preview and snippet', async () => {
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('theme=system')
    );
    openCustomize();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Tema' }));
    fireEvent.click(await screen.findByTitle('Escuro'));
    expect(screen.getByTitle('Prévia do mapa incorporado').getAttribute('src')).toContain(
      'theme=dark'
    );
    expect(screen.getByTestId('embed-snippet')).toHaveTextContent('theme=dark');
  });

  it('puts legend=false in the preview and snippet when the legend is off', async () => {
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('embed=true')
    );
    expect(screen.getByTestId('embed-snippet')).not.toHaveTextContent('legend=false');
    openCustomize();
    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Legenda' }));
    fireEvent.click(await screen.findByTitle('Esconder'));
    expect(screen.getByTitle('Prévia do mapa incorporado').getAttribute('src')).toContain(
      'legend=false'
    );
    expect(screen.getByTestId('embed-snippet')).toHaveTextContent('legend=false');
  });

  it('updates the snippet and preview when the camera inputs change', async () => {
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('embed=true')
    );
    const preview = screen.getByTitle('Prévia do mapa incorporado');
    const srcBefore = preview.getAttribute('src') || '';
    openCustomize();
    fireEvent.change(screen.getByLabelText('Latitude'), { target: { value: '-25.5' } });
    fireEvent.change(screen.getByLabelText('Zoom'), { target: { value: '11' } });
    const snippet = screen.getByTestId('embed-snippet');
    expect(snippet).toHaveTextContent('lat=-25.5000000');
    expect(snippet).toHaveTextContent('z=11.00');
    expect(preview.getAttribute('src')).not.toBe(srcBefore);
    expect(preview.getAttribute('src')).toContain('lat=-25.5000000');
    expect(preview.getAttribute('src')).toContain('z=11.00');
  });

  it('starts the preview on the map center at zoom 10', () => {
    render(
      <MemoryRouter initialEntries={['/curitiba?incorporar&lat=-25.4&lng=-49.2&z=15']}>
        <EmbedSiteModal
          area="Curitiba, Paraná, Brasil"
          lat={viewport.lat}
          lng={viewport.lng}
          zoom={15}
        />
      </MemoryRouter>
    );
    const preview = screen.getByTitle('Prévia do mapa incorporado');
    expect(preview.getAttribute('src')).toContain('lat=-25.4284000');
    expect(preview.getAttribute('src')).toContain('lng=-49.2733000');
    expect(preview.getAttribute('src')).toContain('z=10.00');
    expect(screen.getByTestId('embed-snippet')).toHaveTextContent('z=10.00');
  });

  it('updates the snippet from preview camera moves without reloading the iframe', async () => {
    renderModal();
    await waitFor(() => {
      const snippet = screen.getByTestId('embed-snippet').textContent || '';
      expect(snippet).toContain('lat=-25.4284000');
    });
    const preview = screen.getByTitle('Prévia do mapa incorporado') as HTMLIFrameElement;
    const srcBefore = preview.getAttribute('src') || '';
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: new URL(srcBefore, window.location.origin).search },
    });
    await new Promise((resolve) => setTimeout(resolve, 350));
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: '?embed=true&lat=-25.1000000&lng=-49.1000000&z=13.50' },
    });
    await waitFor(() => {
      const snippet = screen.getByTestId('embed-snippet').textContent || '';
      expect(snippet).toContain('lat=-25.1000000');
      expect(snippet).toContain('lng=-49.1000000');
      expect(snippet).toContain('z=13.50');
    });
    openCustomize();
    await waitFor(() => {
      expect(screen.getByLabelText('Latitude')).toHaveValue('-25.1000000');
      expect(screen.getByLabelText('Longitude')).toHaveValue('-49.1000000');
      expect(screen.getByLabelText('Zoom')).toHaveValue('13.50');
    });
    expect(preview.getAttribute('src')).toBe(srcBefore);

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Legenda' }));
    fireEvent.click(await screen.findByTitle('Esconder'));
    const srcAfterLegend = preview.getAttribute('src') || '';
    expect(srcAfterLegend).toContain('legend=false');
    expect(srcAfterLegend).toContain('lat=-25.1000000');
    expect(srcAfterLegend).toContain('z=13.50');
    expect(screen.queryByLabelText('Atualizando o código')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Altura'), { target: { value: '420' } });
    const snippet = screen.getByTestId('embed-snippet').textContent || '';
    expect(snippet).toContain('height="420"');
    expect(snippet).toContain('lat=-25.1000000');
    expect(snippet).toContain('z=13.50');
    expect(preview.getAttribute('src')).toBe(srcAfterLegend);
  });

  it('keeps the preview mounted while the height draft is invalid', async () => {
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('lat=-25.4284000')
    );
    const preview = screen.getByTitle('Prévia do mapa incorporado') as HTMLIFrameElement;
    const srcBefore = preview.getAttribute('src') || '';
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: new URL(srcBefore, window.location.origin).search },
    });
    await new Promise((resolve) => setTimeout(resolve, 350));
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: '?embed=true&lat=-25.1000000&lng=-49.1000000&z=13.50' },
    });
    await waitFor(() => {
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('lat=-25.1000000');
    });

    openCustomize();
    fireEvent.change(screen.getByLabelText('Altura'), { target: { value: '' } });
    expect(screen.getByTitle('Prévia do mapa incorporado')).toBe(preview);
    expect(preview.getAttribute('height')).toBe('320');
    expect(screen.getByTestId('embed-snippet')).toHaveTextContent('');

    fireEvent.change(screen.getByLabelText('Altura'), { target: { value: '420' } });
    expect(screen.getByTitle('Prévia do mapa incorporado')).toBe(preview);
    expect(screen.getByTestId('embed-snippet')).toHaveTextContent('lat=-25.1000000');
    expect(screen.getByTestId('embed-snippet')).toHaveTextContent('height="420"');
  });

  it('accepts a preview move back to the camera it first loaded', async () => {
    renderModal();
    const preview = screen.getByTitle('Prévia do mapa incorporado') as HTMLIFrameElement;
    await waitFor(() => {
      expect(preview.getAttribute('src')).toContain('lat=-25.4284000');
    });
    const asked = new URL(preview.getAttribute('src') || '', window.location.origin).search;
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: asked },
    });
    await new Promise((resolve) => setTimeout(resolve, 350));
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: '?embed=true&lat=-25.1000000&lng=-49.1000000&z=13.50' },
    });
    openCustomize();
    await waitFor(() => {
      expect(screen.getByLabelText('Latitude')).toHaveValue('-25.1000000');
    });
    Object.defineProperty(preview.contentWindow, 'location', {
      configurable: true,
      value: { search: asked },
    });
    await waitFor(() => {
      expect(screen.getByLabelText('Latitude')).toHaveValue('-25.4284000');
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('lat=-25.4284000');
    });
  });

  it('copies the snippet', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('embed=true')
    );
    fireEvent.click(screen.getByTestId('embed-snippet'));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toContain('https://ciclomapa.app/curitiba?embed=true');
    expect(await screen.findAllByRole('button', { name: 'Copiado' })).not.toHaveLength(0);
  });

  it('copies from the footer button and closes with Fechar', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    renderModal();
    await waitFor(() =>
      expect(screen.getByTestId('embed-snippet')).toHaveTextContent('embed=true')
    );
    const footer = screen.getByRole('dialog').querySelector('.ant-modal-footer') as HTMLElement;
    fireEvent.click(within(footer).getByRole('button', { name: 'Copiar código' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    fireEvent.click(within(footer).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Incorporar no seu site' })
      ).not.toBeInTheDocument();
    });
  });

  it('does not open inside an embed', () => {
    render(
      <MemoryRouter initialEntries={['/curitiba?incorporar&embed=true']}>
        <EmbedSiteModal
          area="Curitiba"
          lat={viewport.lat}
          lng={viewport.lng}
          zoom={viewport.zoom}
          embedMode
        />
      </MemoryRouter>
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
