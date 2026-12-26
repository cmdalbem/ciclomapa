import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';

import TopBar from './TopBar.js';

// Desktop by default, non-prod, comments on: exercises the widest set of controls.
let mockIsMobile = false;
jest.mock('./config/constants.js', () => {
  const actual = jest.requireActual('./config/constants.js');
  return {
    ...actual,
    get IS_MOBILE() {
      return mockIsMobile;
    },
    IS_PROD: false,
    ENABLE_COMMENTS: true,
  };
});

// The real EditModal is an antd Modal whose Tailwind `hover:` classes trip jsdom's
// selector parser during focus handling. We only care about TopBar's open/close/
// checkbox wiring here.
jest.mock('./EditModal.js', () => {
  const React = require('react');
  return function EditModalStub({ open, onClose, onCheckboxChange, lat, lng, z }) {
    if (!open) return null;
    return (
      <div data-testid="edit-modal" data-lat={lat} data-lng={lng} data-z={z}>
        <input type="checkbox" aria-label="dismiss" onChange={onCheckboxChange} />
        <button type="button" onClick={onClose}>
          Cancelar
        </button>
      </div>
    );
  };
});

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="location">{loc.pathname + loc.search}</div>;
}

const baseProps = {
  title: 'Porto Alegre, Rio Grande do Sul, Brasil',
  setThemePreference: jest.fn(),
  openAboutModal: jest.fn(),
  openLayersLegendModal: jest.fn(),
  toggleSidebar: jest.fn(),
  toggleDirectionsPanel: jest.fn(),
  triggerGeolocate: jest.fn(),
  lat: -30.03,
  lng: -51.23,
  z: 12,
};

function renderTopBar(props = {}) {
  return render(
    <MemoryRouter initialEntries={['/porto-alegre']}>
      <Routes>
        <Route
          path="*"
          element={
            <>
              <TopBar {...baseProps} {...props} />
              <LocationProbe />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  Object.values(baseProps).forEach((v) => typeof v === 'function' && v.mockClear?.());
});

describe('TopBar (desktop)', () => {
  it('renders logo, search with the current city and the map action buttons', () => {
    renderTopBar();
    expect(screen.getByRole('link', { name: /ciclomapa/i })).toHaveAttribute('href', '/');
    expect(screen.getByText('Beta')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Buscar. Cidade atual: Porto Alegre, Rio Grande do Sul' })
    ).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Mostrar minha localização' }));
    expect(baseProps.triggerGeolocate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Planejar rota de bicicleta' }));
    expect(baseProps.toggleDirectionsPanel).toHaveBeenCalledTimes(1);
  });

  it('falls back to a generic search label without a title', () => {
    renderTopBar({ title: '' });
    expect(screen.getByRole('button', { name: 'Buscar cidade ou endereço' })).toBeInTheDocument();
  });

  it('opens the city picker via the ?buscar query', () => {
    renderTopBar();
    fireEvent.click(screen.getByRole('button', { name: /Buscar\./ }));
    expect(screen.getByTestId('location')).toHaveTextContent('/porto-alegre?buscar');
  });

  it('keeps Colaborar and Métricas on the bar, and hides the old theme/Sobre buttons', () => {
    renderTopBar();
    expect(screen.getByRole('button', { name: /Colaborar/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Métricas' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mais opções' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sobre' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Usar tema claro' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Usar tema escuro' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Métricas' }));
    expect(baseProps.toggleSidebar).toHaveBeenCalledWith(true);
  });

  it('hides Métricas while the sidebar is open', () => {
    renderTopBar({ isSidebarOpen: true });
    expect(screen.queryByRole('button', { name: 'Métricas' })).not.toBeInTheDocument();
  });

  it('Colaborar > Tutoriais is an external link', async () => {
    renderTopBar();
    fireEvent.mouseEnter(screen.getByRole('button', { name: /Colaborar/ }));
    const link = await screen.findByRole('link', { name: /Tutoriais OSM/ });
    expect(link).toHaveAttribute('href', 'https://www.uniaodeciclistas.org.br/atuacao/ciclomapa/');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('Colaborar > Adicionar comentário dispatches the newComment event', async () => {
    const listener = jest.fn();
    document.addEventListener('newComment', listener);
    renderTopBar();
    fireEvent.mouseEnter(screen.getByRole('button', { name: /Colaborar/ }));
    const item = await screen.findByText('Adicionar comentário');
    fireEvent.click(item);
    expect(listener).toHaveBeenCalledTimes(1);
    document.removeEventListener('newComment', listener);
  });

  it('Colaborar > Editar mapa opens the EditModal first, then OSM directly once dismissed', async () => {
    const open = jest.spyOn(window, 'open').mockImplementation(() => null);
    const getViewport = jest.fn(() => ({ lat: -30.1, lng: -51.1, zoom: 14 }));
    renderTopBar({ getViewport });

    fireEvent.mouseEnter(screen.getByRole('button', { name: /Colaborar/ }));
    fireEvent.click(await screen.findByText('Editar mapa'));
    const modal = await screen.findByTestId('edit-modal');
    // Modal gets the live viewport, not the stale lat/lng props.
    expect(modal).toHaveAttribute('data-lat', '-30.1');
    expect(modal).toHaveAttribute('data-z', '14');
    expect(open).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('checkbox', { name: 'dismiss' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    await waitFor(() => expect(screen.queryByTestId('edit-modal')).not.toBeInTheDocument());

    // Hidden antd popups keep stale content until they reopen, so close + reopen the
    // hover dropdown before clicking again.
    const collaborate = screen.getByRole('button', { name: /Colaborar/ });
    fireEvent.mouseLeave(collaborate);
    await act(() => new Promise((r) => setTimeout(r, 200)));
    fireEvent.mouseEnter(collaborate);
    await act(() => new Promise((r) => setTimeout(r, 200)));
    fireEvent.click(screen.getByText('Editar mapa'));
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('edit-modal')).not.toBeInTheDocument();
    // getOsmUrl zooms one level in; what matters is the live viewport coords are used.
    expect(open.mock.calls[0][0]).toMatch(/openstreetmap\.org\/edit#map=\d+\/-30\.1\/-51\.1/);
    expect(open.mock.calls[0][1]).toBe('_blank');
    open.mockRestore();
  });

  it('overflow menu routes Sobre, Legenda do mapa and theme choices', async () => {
    renderTopBar({ themePreference: 'system' });
    const more = screen.getByRole('button', { name: 'Mais opções' });

    const clickEntry = async (label) => {
      fireEvent.mouseEnter(more);
      const entries = await screen.findAllByText(label);
      const inMenu = entries.find((el) => el.closest('.topbar-nav-overflow-menu'));
      fireEvent.click(inMenu);
    };

    fireEvent.mouseEnter(more);
    const menuItems = await screen.findAllByRole('menuitem');
    const overflowLabels = menuItems
      .filter((el) => el.closest('.topbar-nav-overflow-menu'))
      .map((el) => el.textContent);
    expect(overflowLabels[0]).toContain('Claro');
    expect(overflowLabels[1]).toContain('Métricas');
    expect(overflowLabels[2]).toContain('Colaborar');
    expect(overflowLabels[3]).toContain('Sobre');
    expect(overflowLabels[4]).toContain('Legenda do mapa');
    expect(overflowLabels[5]).toContain('Incorporar no seu site');
    expect(overflowLabels[6]).toContain('Aviso de Privacidade');
    expect(overflowLabels[7]).toContain('Comunidade no Telegram');
    expect(
      screen.getByRole('menuitem', { name: 'Aviso de Privacidade' }).querySelector('.react-icon')
    ).toBeNull();
    expect(
      screen
        .getByRole('menuitem', { name: /Comunidade no Telegram/ })
        .querySelector('.ant-dropdown-menu-item-icon')
    ).toBeNull();
    expect(
      screen.getByRole('link', { name: /Comunidade no Telegram/ }).querySelector('.react-icon')
    ).not.toBeNull();
    expect(screen.getByRole('radiogroup', { name: 'Tema' })).toBeInTheDocument();
    fireEvent.mouseLeave(more);

    await clickEntry('Sobre');
    expect(baseProps.openAboutModal).toHaveBeenCalledTimes(1);

    await clickEntry('Legenda do mapa');
    expect(baseProps.openLayersLegendModal).toHaveBeenCalledTimes(1);

    await clickEntry('Incorporar no seu site');
    expect(screen.getByTestId('location')).toHaveTextContent('/porto-alegre?incorporar');

    fireEvent.mouseEnter(more);
    fireEvent.click(await screen.findByRole('link', { name: 'Aviso de Privacidade' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/privacidade');

    fireEvent.mouseEnter(more);
    fireEvent.click(await screen.findByRole('radio', { name: 'Escuro' }));
    expect(baseProps.setThemePreference).toHaveBeenCalledWith('dark');
  });

  it('overflow menu links to the Telegram community in a new tab', async () => {
    renderTopBar();
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Mais opções' }));
    const link = await screen.findByRole('link', { name: /Comunidade no Telegram/ });
    expect(link).toHaveAttribute('href', 'https://t.me/+HS3ZDXjlI8FDSagW');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('overflow menu groups theme as one control', async () => {
    renderTopBar({ themePreference: 'dark' });
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Mais opções' }));
    expect(await screen.findByRole('radio', { name: 'Claro' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Escuro' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Automático' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: 'Claro' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Automático' }));
    expect(baseProps.setThemePreference).toHaveBeenCalledWith('system');
  });
});

describe('TopBar (mobile)', () => {
  beforeEach(() => {
    mockIsMobile = true;
  });
  afterEach(() => {
    mockIsMobile = false;
  });

  it('keeps the overflow menu on the narrow layout at the search field height', () => {
    renderTopBar();
    const more = screen.getByRole('button', { name: 'Mais opções' });
    expect(more.closest('.hidden')).toBeNull();
    expect(more).toHaveClass('ant-btn-lg');
  });

  it('opens the menu as a drawer and keeps it open after the tap', async () => {
    renderTopBar({ themePreference: 'system' });
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    expect(await screen.findByRole('dialog', { name: 'Mais opções' })).toBeInTheDocument();
    expect(screen.getByRole('radiogroup', { name: 'Tema' })).toBeInTheDocument();
    expect(screen.getByText('Legenda do mapa')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Comunidade no Telegram/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Aviso de Privacidade' })).toBeInTheDocument();
    const menu = screen.getByRole('dialog', { name: 'Mais opções' });
    const telegram = screen.getByRole('link', { name: /Comunidade no Telegram/ });
    const theme = screen.getByRole('radiogroup', { name: 'Tema' });
    expect(telegram.compareDocumentPosition(theme) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(menu).toContainElement(theme);
    expect(document.querySelector('.topbar-nav-overflow-menu')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Escuro' }));
    expect(baseProps.setThemePreference).toHaveBeenCalledWith('dark');
    expect(screen.getByRole('dialog', { name: 'Mais opções' })).toBeInTheDocument();
  });

  it('leaves out Colaborar and Métricas, which the mobile layout does not offer', async () => {
    renderTopBar();
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    const menu = await screen.findByRole('dialog', { name: 'Mais opções' });
    expect(menu).toHaveTextContent('Legenda do mapa');
    expect(menu).not.toHaveTextContent('Colaborar');
    expect(menu).not.toHaveTextContent('Métricas');
  });

  it('opens the embed dialog from the mobile drawer', async () => {
    renderTopBar();
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Incorporar no seu site' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/porto-alegre?incorporar');
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Mais opções' })).not.toBeInTheDocument()
    );
  });

  it('closes the drawer after Sobre or Legenda do mapa', async () => {
    renderTopBar();
    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Sobre' }));
    expect(baseProps.openAboutModal).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Mais opções' })).not.toBeInTheDocument()
    );

    fireEvent.click(screen.getByRole('button', { name: 'Mais opções' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Legenda do mapa' }));
    expect(baseProps.openLayersLegendModal).toHaveBeenCalledTimes(1);
  });
});

describe('TopBar (embed mode)', () => {
  it('drops the search and nav and links to the full map', () => {
    renderTopBar({ embedMode: true });
    expect(screen.queryByRole('button', { name: /Buscar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sobre' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /ciclomapa/i })).not.toBeInTheDocument();
    const full = screen.getByRole('link', { name: /Ver mapa completo/ });
    expect(full).toHaveAttribute('target', '_blank');
    expect(full.getAttribute('href')).not.toContain('embed=true');
  });

  it('opens the normal map, without embed params', () => {
    const previous = window.location.href;
    window.history.replaceState(
      null,
      '',
      '/fortaleza?embed=true&lat=-3.7000000&lng=-38.5000000&z=9.50&theme=system&legend=false'
    );
    renderTopBar({ embedMode: true });
    const href = screen.getByRole('link', { name: /Ver mapa completo/ }).getAttribute('href') || '';
    window.history.replaceState(null, '', previous);
    expect(href).toContain('/fortaleza?');
    expect(href).toContain('lat=-3.7000000');
    expect(href).toContain('lng=-38.5000000');
    expect(href).toContain('z=9.50');
    expect(href).not.toContain('embed=');
    expect(href).not.toContain('theme=');
    expect(href).not.toContain('legend=');
  });

  it('hides the full map link in the dialog preview', () => {
    renderTopBar({ embedMode: true, embedPreview: true });
    expect(screen.queryByRole('link', { name: /Ver mapa completo/ })).not.toBeInTheDocument();
  });
});
