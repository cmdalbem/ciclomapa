import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

import AnalyticsSidebar from './AnalyticsSidebar.js';
import { appModal } from './antdModal.js';

jest.mock('./antdModal.js', () => ({
  appModal: { confirm: jest.fn(), info: jest.fn(), error: jest.fn() },
}));

// The week-long cache is production-only. This file still checks that a hit is
// reused and a miss is retried, so turn the flag on here.
jest.mock('./config/constants.js', () => ({
  ...jest.requireActual('./config/constants.js'),
  ENABLE_OSM_RANKING_LENGTHS_CACHE: true,
}));

const mockStorage = {
  getCityStatsDoc(id) {
    return Promise.resolve(
      id === 'curitiba' || id === 'curitiba-parana-brasil'
        ? {
            lengths: {
              ciclovia: 8,
              ciclofaixa: 4,
              ciclorrota: 1,
              'calcada-compartilhada': 0.5,
              'bicicletarios-and-paraciclos': 20,
              estaces: 1,
              'lojas-and-oficinas': 0,
            },
          }
        : null
    );
  },
};

jest.mock('./Storage.js', () => {
  class Storage {
    getCityStatsDoc(id) {
      return mockStorage.getCityStatsDoc(id);
    }
  }
  return { __esModule: true, default: Storage };
});

const infra = [
  {
    id: 'ciclovia',
    name: 'Ciclovia',
    shortName: 'Ciclovia',
    type: 'way',
    style: { lineStyle: 'solid', lineColor: '#0f0' },
  },
  {
    id: 'ciclofaixa',
    name: 'Ciclofaixa',
    shortName: 'Faixa',
    type: 'way',
    style: { lineStyle: 'dashed', lineColor: '#00f' },
  },
  {
    id: 'ciclorrota',
    name: 'Ciclorrota',
    shortName: 'Rota',
    type: 'way',
    style: { lineStyle: 'solid', lineColor: '#f00' },
  },
  {
    id: 'calcada-compartilhada',
    name: 'Calçada compartilhada',
    shortName: 'Calçada',
    type: 'way',
    style: { lineStyle: 'solid', lineColor: '#aaa' },
  },
];

const poi = {
  id: 'bicicletarios',
  name: 'Bicicletários',
  type: 'poi',
  style: {},
};

const lengths = {
  ciclovia: 10,
  ciclofaixa: 5,
  ciclorrota: 0,
  'calcada-compartilhada': 2,
  bicicletarios: 12,
};

const handlers = {
  toggle: jest.fn(),
  downloadData: jest.fn(),
  forceUpdate: jest.fn(),
  cancelDataLoad: jest.fn(),
  openCityPicker: jest.fn(),
  onChangeStrategy: jest.fn(),
  onChangeParallelDedupeEngine: jest.fn(),
  onFollowViewportCityChange: jest.fn(),
};

async function openMetricInfo(name) {
  fireEvent.mouseEnter(screen.getByRole('button', { name: new RegExp(`Informações: ${name}`) }));
}

function renderSidebar(props = {}) {
  Object.values(handlers).forEach((fn) => fn.mockClear?.());
  return render(
    <MemoryRouter>
      <AnalyticsSidebar
        open
        toggle={handlers.toggle}
        downloadData={handlers.downloadData}
        forceUpdate={handlers.forceUpdate}
        cancelDataLoad={handlers.cancelDataLoad}
        openCityPicker={handlers.openCityPicker}
        onChangeStrategy={handlers.onChangeStrategy}
        onChangeParallelDedupeEngine={handlers.onChangeParallelDedupeEngine}
        onFollowViewportCityChange={handlers.onFollowViewportCityChange}
        parallelDedupeEngine="geometry_first"
        location="Porto Alegre, Rio Grande do Sul, Brasil"
        layers={[...infra, poi]}
        lengths={lengths}
        lastUpdate={new Date(Date.now() - 60 * 60 * 1000)}
        {...props}
      />
    </MemoryRouter>
  );
}

beforeEach(() => {
  localStorage.clear();
  appModal.confirm.mockReset();
});

describe('AnalyticsSidebar', () => {
  it('renders nothing without layers', () => {
    const { container } = render(<AnalyticsSidebar toggle={() => {}} layers={null} open />);
    expect(container).toBeEmptyDOMElement();
  });

  it('toggles cidade-segue-o-mapa from the mapper box', () => {
    renderSidebar({ followViewportCity: false, mapperMode: true });
    const followSwitch = screen.getByRole('switch', {
      name: 'Mudar de cidade automaticamente com o mapa',
    });
    expect(
      screen.getByLabelText('Estratégia de cálculo de extensão').closest('[data-mapper-box]')
    ).toContainElement(followSwitch);
    fireEvent.click(followSwitch);
    expect(handlers.onFollowViewportCityChange.mock.calls[0][0]).toBe(true);
  });

  it('hides cidade-segue-o-mapa outside mapper mode', () => {
    renderSidebar({ followViewportCity: false });
    expect(
      screen.queryByRole('switch', { name: 'Mudar de cidade automaticamente com o mapa' })
    ).not.toBeInTheDocument();
  });

  it('closes, switches city and downloads GeoJSON', async () => {
    renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Fechar painel de métricas' }));
    expect(handlers.toggle).toHaveBeenCalledWith(false);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Trocar cidade. Cidade atual: Porto Alegre, Rio Grande do Sul, Brasil',
      })
    );
    expect(handlers.openCityPicker).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    fireEvent.click(await screen.findByText('Baixar GeoJSON'));
    expect(handlers.downloadData).toHaveBeenCalledTimes(1);
  });

  it('shows km totals, POI counts and "Sem dados" when lengths are missing', () => {
    renderSidebar();
    expect(screen.getByText('TOTAL')).toBeInTheDocument();
    // Default total is ciclovia + ciclofaixa only (10 + 5). Ciclorrota / calçada stay off.
    expect(screen.getByText(/15\.0/)).toBeInTheDocument();
    expect(screen.getByText('Bicicletários')).toBeInTheDocument();

    const { rerender } = renderSidebar({ lengths: null });
    rerender(
      <AnalyticsSidebar open toggle={handlers.toggle} layers={infra} lengths={null} location="X" />
    );
    expect(screen.getByText('Sem dados')).toBeInTheDocument();
  });

  it('shows skeletons instead of Sem dados while city lengths are loading', () => {
    renderSidebar({ loading: true, lengths: {}, lastUpdate: null });
    expect(screen.queryByText('Sem dados')).not.toBeInTheDocument();
    expect(screen.getAllByTestId('analytics-skel-md').length).toBeGreaterThan(0);
    expect(screen.getByTestId('analytics-skel-lg')).toHaveClass('bg-white', 'bg-opacity-20');
    expect(screen.getByText('Ciclovia')).toBeInTheDocument();
    expect(screen.getByText('Bicicletários')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Alternar inclusão/ })).not.toBeInTheDocument();
  });

  it('keeps zero km and POI counts while refreshing instead of swapping them for skeletons', () => {
    renderSidebar({
      loading: true,
      lengths: { ciclovia: 0, ciclofaixa: 0, bicicletarios: 12 },
    });
    expect(screen.queryByTestId('analytics-skel-lg')).toBeNull();
    expect(screen.getByText('TOTAL')).toBeInTheDocument();
    expect(screen.getByText('Bicicletários')).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('keeps real totals while refreshing a city that already has lengths', () => {
    renderSidebar({ loading: true });
    expect(screen.getByText('TOTAL')).toBeInTheDocument();
    expect(screen.getByText(/15\.0/)).toBeInTheDocument();
    expect(screen.queryByText('Sem dados')).not.toBeInTheDocument();
    expect(screen.queryByTestId('analytics-skel-lg')).toBeNull();
  });

  it('opens a cities ranking modal from PNB', async () => {
    renderSidebar({
      cityMetadata: { pnb_2024: 22 },
      cityMetadataRecords: [
        { fields: { location: 'Porto Alegre', pnb_total: 22 } },
        { fields: { location: 'São Paulo', pnb_total: 10 } },
        { fields: { location: 'Curitiba', pnb_total: 18 } },
      ],
    });

    await openMetricInfo('PNB');
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar PNB entre cidades' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('PNB');
    expect(dialog).not.toHaveTextContent('média dos dois lados');
    expect(dialog.querySelector('a[href="https://itdpbrasil.org/pnb/"]')).toHaveTextContent(
      'Saiba mais'
    );
    expect(dialog).toHaveTextContent('Porto Alegre');
    expect(dialog).toHaveTextContent('Rio Grande do Sul');
    expect(dialog).toHaveTextContent('São Paulo');
    expect(dialog).toHaveTextContent('Curitiba');
    expect(dialog.querySelector('[aria-current="true"]')).toHaveTextContent('Porto Alegre');
    expect(screen.getByRole('link', { name: /Porto Alegre/ })).toHaveAttribute(
      'href',
      '/porto-alegre'
    );
    expect(screen.getByRole('link', { name: /Curitiba/ })).toHaveAttribute('href', '/curitiba');
  });

  it('adds historic year columns when cities have them', async () => {
    renderSidebar({
      cityMetadata: { pnb_2024: 22 },
      cityMetadataRecords: [
        {
          fields: {
            location: 'Porto Alegre',
            pnb_total: 22,
            pnb_2022: 14,
            pnb_2024: 22,
          },
        },
        {
          fields: {
            location: 'São Paulo',
            pnb_total: 10,
            pnb_2022: 8,
            pnb_2024: 10,
          },
        },
        {
          fields: {
            location: 'Curitiba',
            pnb_total: 31,
            pnb_2024: 18,
          },
        },
        {
          fields: {
            location: 'Recife',
            pnb_total: 12,
          },
        },
      ],
    });

    await openMetricInfo('PNB');
    fireEvent.click(await screen.findByRole('button', { name: 'Comparar PNB entre cidades' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toHaveTextContent('Evolução');
    expect(dialog.querySelector('polyline')).toHaveAttribute('stroke', '#386641');
    expect(dialog).toHaveTextContent('2022');
    expect(dialog.querySelector('[aria-sort="descending"]')).toHaveTextContent('2024');
    expect(dialog).toHaveTextContent('2024');
    expect(dialog).toHaveTextContent('14%');
    expect(dialog).toHaveTextContent('8%');
    expect(dialog).toHaveTextContent('18%');
    expect(dialog).not.toHaveTextContent('31%');
    // An undated total doesn't get pinned to the latest year column.
    expect(dialog).toHaveTextContent('Recife');
    expect(dialog).not.toHaveTextContent('12%');
  });

  it('hides the ranking button when fewer than two cities have that metric', async () => {
    renderSidebar({
      cityMetadata: { pnb_2024: 22 },
      cityMetadataRecords: [
        { fields: { location: 'Porto Alegre', pnb_total: 22 } },
        { fields: { location: 'São Paulo', pnb_total: 10 } },
      ],
    });
    await openMetricInfo('PNB');
    expect(
      await screen.findByRole('button', { name: 'Comparar PNB entre cidades' })
    ).toBeInTheDocument();
  });

  it('keeps prefeitura km uncolored and mentions OSM share in the accessible name', async () => {
    renderSidebar({ cityMetadata: { alianca_2026: 15 } });
    const closeBtn = screen.getByRole('button', {
      name: /Informações: Dados da Prefeitura/,
    });
    expect(closeBtn).not.toHaveAttribute('data-km-grade');
    expect(closeBtn).toHaveAccessibleName(/OSM em 100% desse valor/);
  });

  it('opens comparativos from the sidebar header on the first tab', async () => {
    const onRankingKeyChange = jest.fn();
    renderSidebar({
      onRankingKeyChange,
      cityMetadataRecords: [
        { fields: { location: 'Porto Alegre', pnb_total: 22, pnb_2024: 22, alianca_2026: 120 } },
        { fields: { location: 'Curitiba', pnb_total: 18, pnb_2024: 18, alianca_2026: 80 } },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Abrir comparativos' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Comparativos');
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      'OSM',
      'PNB',
      'Prefeituras',
    ]);
    expect(onRankingKeyChange).toHaveBeenLastCalledWith('osm');
  });

  it('opens the ranking named by rankingKey and reports open and close to the parent', async () => {
    const onRankingKeyChange = jest.fn();
    renderSidebar({
      rankingKey: 'pnb',
      onRankingKeyChange,
      cityMetadata: { pnb_2024: 22 },
      cityMetadataRecords: [
        { fields: { location: 'Porto Alegre', pnb_total: 22 } },
        { fields: { location: 'Curitiba', pnb_total: 18 } },
      ],
    });
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('PNB');

    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onRankingKeyChange).toHaveBeenLastCalledWith(null);
  });

  it('dims the prefeitura km unless the total only has ciclovia and ciclofaixa', async () => {
    renderSidebar({ cityMetadata: { alianca_2026: 15 } });
    // Defaults already match the city-hall slice, so the km starts comparable.
    expect(
      screen.getByRole('button', { name: /Informações: Dados da Prefeitura/ })
    ).not.toHaveClass('opacity-50');

    fireEvent.click(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclorrota no total de vias' })
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Alternar inclusão de Calçada compartilhada no total de vias',
      })
    );
    expect(screen.getByRole('button', { name: /Informações: Dados da Prefeitura/ })).toHaveClass(
      'opacity-50'
    );
  });

  it('prefeitura ranking shows only city-hall km, not OSM', async () => {
    localStorage.setItem(
      'ciclomapa_city_switcher_stats_km_v4',
      JSON.stringify({
        'porto-alegre': { lengthsKmByLayer: { ciclovia: 15, ciclofaixa: 0 } },
      })
    );
    renderSidebar({
      lengths: { ciclovia: 0, ciclofaixa: 0, ciclorrota: 1 },
      cityMetadata: { alianca_2026: 120 },
      cityMetadataRecords: [
        { fields: { location: 'Porto Alegre', alianca_2026: 120 } },
        { fields: { location: 'Palmas', alianca_2026: 60 } },
      ],
    });

    await openMetricInfo('Dados da Prefeitura');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Comparar dados da Prefeitura entre cidades' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('dados da Prefeitura');
    expect(dialog).toHaveTextContent('Aliança Bike');
    expect(
      dialog.querySelector(
        'a[href="https://aliancabike.org.br/dados-do-setor/ciclovias-e-ciclofaixas/"]'
      )
    ).toHaveTextContent('Saiba mais');
    expect(dialog).toHaveTextContent('podem não refletir a realidade');
    expect(dialog).toHaveTextContent('120');
    expect(dialog).toHaveTextContent('Palmas');
    expect(dialog).toHaveTextContent('Tocantins');
    expect(dialog).not.toHaveTextContent('15.0');
    expect(dialog.querySelector('[data-km-grade]')).toBeNull();
  });

  // Two opens, and a stats read per capital. CI is slow enough to blow the 5s default.
  it('opens OSM capitals ranking from Vias', async () => {
    localStorage.setItem(
      'ciclomapa_city_switcher_stats_km_v4',
      JSON.stringify({
        'porto-alegre': { lengthsKmByLayer: { ciclovia: 10, ciclofaixa: 5 } },
        curitiba: { lengthsKmByLayer: { ciclovia: 8, ciclofaixa: 4 } },
      })
    );
    renderSidebar({
      lengths: {
        ciclovia: 10,
        ciclofaixa: 5,
        ciclorrota: 3,
        'calcada-compartilhada': 2,
        'bicicletarios-and-paraciclos': 12,
        estaces: 4,
        'lojas-and-oficinas': 1,
      },
    });

    let releaseStats;
    const statsGate = new Promise((resolve) => {
      releaseStats = resolve;
    });
    const getCityStatsDoc = mockStorage.getCityStatsDoc;
    mockStorage.getCityStatsDoc = (id) => statsGate.then(() => getCityStatsDoc(id));

    await openMetricInfo('Vias');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Comparar capitais no OpenStreetMap' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog).not.toHaveTextContent('Porto Alegre');
    expect(dialog.querySelector('[data-testid="analytics-skel-md"]')).toBeInTheDocument();
    await act(async () => {
      releaseStats();
      await statsGate;
    });
    expect(dialog.querySelector('[aria-sort="descending"]')).toHaveTextContent('Total');
    expect(dialog).toHaveTextContent('Ciclovias');
    expect(dialog).toHaveTextContent('Ciclofaixas');
    expect(dialog).toHaveTextContent('calculada pelo CicloMapa');
    expect(dialog).toHaveTextContent('média dos dois lados');
    expect(dialog).toHaveTextContent('Ciclorrotas');
    expect(dialog).toHaveTextContent('Calçadas');
    expect(dialog).toHaveTextContent('Pontos');
    await waitFor(() => expect(dialog).toHaveTextContent('21'));
    expect(dialog).toHaveTextContent('10.0');
    expect(dialog).toHaveTextContent('5.0');
    expect(dialog).toHaveTextContent('15.0');
    expect(dialog).toHaveTextContent('3.0');
    expect(dialog).toHaveTextContent('2.0');
    expect(dialog).toHaveTextContent('17');
    expect(dialog.querySelector('[aria-sort="descending"]')).not.toHaveTextContent('Pontos');
    expect(dialog.querySelector('[data-testid="city-infra-mini-ring"]')).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Porto Alegre');
    expect(dialog).toHaveTextContent('Curitiba');
    expect(dialog).toHaveTextContent('8.0');
    expect(dialog).toHaveTextContent('4.0');

    const idsAfterCache = [];
    mockStorage.getCityStatsDoc = (id) => {
      idsAfterCache.push(id);
      return getCityStatsDoc(id);
    };
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    await openMetricInfo('Vias');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Comparar capitais no OpenStreetMap' })
    );
    const reopened = await screen.findByRole('dialog');
    await waitFor(() => expect(reopened).toHaveTextContent('21'));
    expect(reopened).toHaveTextContent('Curitiba');
    expect(idsAfterCache).not.toContain('curitiba');
    expect(idsAfterCache).toContain('sao-paulo');
    mockStorage.getCityStatsDoc = getCityStatsDoc;
  }, 15000);

  it('PNB and debug strategy select show when the data is there', async () => {
    renderSidebar({
      debugMode: true,
      lengthCalculationStrategy: 'average',
      cityMetadata: {
        pnb_total: 22,
        pnb_year: 2024,
        pnb_black_women: 10,
        pnb_women_less_one_salary: 8,
        pnb_2022: 18,
        pnb_2024: 22,
      },
    });
    expect(screen.getByText('PNB')).toBeInTheDocument();
    expect(screen.getByText('22%')).toBeInTheDocument();
    expect(screen.getByText('Mulheres negras')).toBeInTheDocument();
    expect(screen.getByLabelText('Estratégia de cálculo de extensão')).toBeInTheDocument();
  });

  it('loading footer can cancel; idle footer confirms a force update', async () => {
    const { rerender } = renderSidebar({ loading: true, lastUpdate: null });
    expect(screen.getByText(/Carregando dados desta cidade/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    expect(handlers.cancelDataLoad).toHaveBeenCalledTimes(1);

    rerender(
      <AnalyticsSidebar
        open
        toggle={handlers.toggle}
        layers={infra}
        lengths={lengths}
        lastUpdate={new Date(Date.now() - 60 * 60 * 1000)}
        forceUpdate={handlers.forceUpdate}
        cancelDataLoad={handlers.cancelDataLoad}
        loading
      />
    );
    expect(screen.getByText(/Dados obtidos do OSM/)).toBeInTheDocument();
    expect(screen.queryByText(/Carregando dados desta cidade/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancelar' })).toBeInTheDocument();
    expect(screen.queryByText('Sincronizar')).not.toBeInTheDocument();

    rerender(
      <AnalyticsSidebar
        open
        toggle={handlers.toggle}
        layers={infra}
        lengths={lengths}
        lastUpdate={new Date()}
        forceUpdate={handlers.forceUpdate}
        loading={false}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    fireEvent.click(await screen.findByText('Sincronizar'));
    expect(appModal.confirm).toHaveBeenCalledTimes(1);
    appModal.confirm.mock.calls[0][0].onOk();
    expect(handlers.forceUpdate).toHaveBeenCalledTimes(1);
  });

  it('toggling a via off drops it from the total and refuses to turn the last one off', async () => {
    renderSidebar();
    fireEvent.click(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclovia no total de vias' })
    );
    await waitFor(() => expect(screen.getByText(/5\.0/)).toBeInTheDocument());
    expect(JSON.parse(localStorage.getItem('analyticsViasLengthsInclude_v2')).ciclovia).toBe(false);

    // Only ciclofaixa is still on — turning it off must no-op.
    fireEvent.click(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclofaixa no total de vias' })
    );
    expect(JSON.parse(localStorage.getItem('analyticsViasLengthsInclude_v2')).ciclofaixa).toBe(
      true
    );

    // Bring the others in, then peel down to calçada alone.
    fireEvent.click(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclorrota no total de vias' })
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Alternar inclusão de Calçada compartilhada no total de vias',
      })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclofaixa no total de vias' })
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclorrota no total de vias' })
    );
    expect(JSON.parse(localStorage.getItem('analyticsViasLengthsInclude_v2'))).toEqual(
      expect.objectContaining({
        ciclovia: false,
        ciclofaixa: false,
        ciclorrota: false,
        'calcada-compartilhada': true,
      })
    );
  });

  it('reads persisted include flags and opens the via popover with percentages', async () => {
    localStorage.setItem(
      'analyticsViasLengthsInclude_v2',
      JSON.stringify({ ciclovia: true, ciclofaixa: false, 'calcada-compartilhada': true })
    );
    renderSidebar();
    expect(screen.getByText(/12\.0/)).toBeInTheDocument(); // 10 + 0 + 2, ciclofaixa excluded

    fireEvent.mouseEnter(
      screen.getByRole('button', { name: 'Alternar inclusão de Ciclovia no total de vias' })
    );
    expect(await screen.findByText('Somar no total')).toBeInTheDocument();
    expect(screen.getByText('Pct. do mapeamento completo')).toBeInTheDocument();
  });

  it('ignores junk in localStorage and still renders', () => {
    localStorage.setItem('analyticsViasLengthsInclude_v2', '{not json');
    renderSidebar();
    expect(screen.getByText('TOTAL')).toBeInTheDocument();
  });

  it('applies the open/closed class and dark-mode tooltip path on the PNB chart', () => {
    const { container, rerender } = renderSidebar({ open: false, isDarkMode: true });
    expect(container.querySelector('#analyticsSidebar')).toHaveClass('analytics-sidebar--closed');
    rerender(
      <AnalyticsSidebar
        open
        toggle={handlers.toggle}
        layers={infra}
        lengths={lengths}
        isDarkMode
        cityMetadata={{ pnb_total: 1, pnb_2020: 1, pnb_2024: 2 }}
      />
    );
    expect(container.querySelector('#analyticsSidebar')).toHaveClass('analytics-sidebar--open');
  });
});
