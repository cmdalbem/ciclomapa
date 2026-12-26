import React, { useState, useCallback, useEffect, useRef } from 'react';
import PropTypes from 'prop-types';

import { Button, Dropdown, Segmented, Tooltip } from 'antd';
import { Drawer } from '@base-ui/react/drawer';

import {
  HiOutlineMap as IconMap,
  HiOutlineChevronDown as IconCaret,
  HiOutlinePencil as IconEdit,
  HiOutlineChatAlt as IconComment,
  HiOutlineSun as IconSun,
  HiOutlineMoon as IconMoon,
  HiOutlineDesktopComputer as IconSystemTheme,
  HiSearch as IconSearch,
  HiOutlineInformationCircle as IconAbout,
  HiOutlineMenu as IconMore,
  HiOutlineBookOpen as IconTutorials,
  HiOutlineExternalLink as IconExternal,
  HiOutlineCode as IconEmbed,
} from 'react-icons/hi';
import { HiOutlineUsers as IconCollaborate } from 'react-icons/hi2';
import { RiDonutChartLine as IconMetrics } from 'react-icons/ri';
import { IconContext } from 'react-icons';
import { LuBike } from 'react-icons/lu';
import { MdOutlineMyLocation } from 'react-icons/md';

import { Link, useNavigate } from 'react-router-dom';

import { getOsmUrl } from './utils/utils.js';
import {
  PRIVACY_POLICY_PATH,
  searchWithCityPicker,
  searchWithEmbedDialog,
} from './config/routes.js';

import {
  TOPBAR_HEIGHT,
  IS_MOBILE,
  ENABLE_COMMENTS,
  IS_PROD,
  TELEGRAM_COMMUNITY_URL,
} from './config/constants.js';

import EditModal from './EditModal.js';
import Logo from './components/Logo';
import { popupSheet } from './components/MobilePopupSheet.jsx';

import './TopBar.css';

function TopBar(props) {
  const {
    title,
    embedMode,
    embedPreview,
    themePreference,
    setThemePreference,
    lat,
    lng,
    z,
    getViewport,
    openAboutModal,
    openLayersLegendModal,
    isSidebarOpen,
    toggleSidebar,
    toggleDirectionsPanel,
    triggerGeolocate,
  } = props;

  const navigate = useNavigate();

  // Prefer the live viewport (read at render time) over the lat/lng/z props, which
  // App no longer updates on every pan. Falls back to props before the map mounts.
  const liveViewport = typeof getViewport === 'function' ? getViewport() : null;
  const currentLat = liveViewport && Number.isFinite(liveViewport.lat) ? liveViewport.lat : lat;
  const currentLng = liveViewport && Number.isFinite(liveViewport.lng) ? liveViewport.lng : lng;
  const currentZoom = liveViewport && Number.isFinite(liveViewport.zoom) ? liveViewport.zoom : z;

  const [editModal, setEditModal] = useState(false);
  const [hasDismissedEditModal, setHasDismissedEditModal] = useState(false);
  const [overflowOpen, setOverflowOpen] = useState(false);
  // Hover opens the menu, then the following click would toggle it shut.
  const overflowOpenedByHoverRef = useRef(false);
  const overflowHoverClickKeptOpenRef = useRef(false);
  const overflowIgnoreCloseRef = useRef(false);

  const openEditModal = useCallback(() => {
    // The mobile sheet sits above Ant's modal layer, so close it first.
    popupSheet.close();
    setEditModal(true);
  }, []);
  // Feature link from a popup, so the dialog's action opens that feature. Null from the menu.
  const [popupEditUrl, setPopupEditUrl] = useState(null);

  // Popups dispatch this from their "Editar" button. It goes through the same first-time
  // dialog as the menu item; after it's dismissed, the feature's OSM page opens directly.
  useEffect(() => {
    const onEditFromPopup = (e) => {
      if (hasDismissedEditModal) {
        window.open(e.detail, '_blank', 'noopener,noreferrer');
        return;
      }
      setPopupEditUrl(e.detail);
      openEditModal();
    };
    document.addEventListener('openEditMapFromPopup', onEditFromPopup);
    return () => document.removeEventListener('openEditMapFromPopup', onEditFromPopup);
  }, [hasDismissedEditModal, openEditModal]);
  const closeEditModal = useCallback(() => setEditModal(false), []);
  const onEditModalCheckboxChange = useCallback((e) => {
    setHasDismissedEditModal(e.target.checked);
  }, []);

  const showCityPicker = useCallback(() => {
    // Read the live address bar, not React Router's location.search. Pan/zoom
    // writes lat/lng via replaceState, so RR's search is often stale.
    navigate({ search: searchWithCityPicker(window.location.search, true) });
  }, [navigate]);

  const showEmbedDialog = useCallback(() => {
    navigate({ search: searchWithEmbedDialog(window.location.search, true) });
  }, [navigate]);

  const newComment = useCallback(() => {
    document.dispatchEvent(new Event('newComment'));
  }, []);

  const handleMenuClick = useCallback(
    (e) => {
      if (e.key === 'comment') {
        newComment();
      }
      if (e.key === 'edit') {
        if (hasDismissedEditModal) {
          // Read the viewport at click time so the OSM editor opens at the
          // current pan/zoom (TopBar doesn't re-render on pan, so render-time
          // values can be stale).
          const vp = typeof getViewport === 'function' ? getViewport() : null;
          const editLat = vp ? vp.lat : currentLat;
          const editLng = vp ? vp.lng : currentLng;
          const editZoom = vp ? vp.zoom : currentZoom;
          window.open(getOsmUrl(editLat, editLng, editZoom), '_blank', 'noopener,noreferrer');
        } else {
          setPopupEditUrl(null);
          openEditModal();
        }
      }
    },
    [
      hasDismissedEditModal,
      newComment,
      openEditModal,
      getViewport,
      currentLat,
      currentLng,
      currentZoom,
    ]
  );

  const currentCityLabel = (title || '')
    .split(',')
    .slice(0, 2)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
  const searchAriaLabel = currentCityLabel
    ? `Buscar. Cidade atual: ${currentCityLabel}`
    : 'Buscar cidade ou endereço';

  const collaborateMenu = {
    items: [
      ...(ENABLE_COMMENTS
        ? [
            {
              key: 'comment',
              icon: <IconComment />,
              label: 'Adicionar comentário',
            },
          ]
        : []),
      {
        key: 'edit',
        icon: <IconEdit />,
        label: 'Editar mapa',
      },
      {
        key: 'tutorials',
        icon: <IconTutorials />,
        label: (
          <a
            href="https://www.uniaodeciclistas.org.br/atuacao/ciclomapa/"
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-4 w-full text-inherit"
          >
            <span>Tutoriais OSM</span>
            <IconExternal aria-hidden />
          </a>
        ),
      },
    ],
    onClick: handleMenuClick,
  };

  const overflowMenu = {
    items: [
      {
        key: 'theme',
        className: 'topbar-theme-item',
        label: (
          <div
            onClick={(event) => event.stopPropagation()}
            onMouseDown={(event) => event.stopPropagation()}
          >
            <Segmented
              block
              aria-label="Tema"
              value={themePreference}
              onChange={setThemePreference}
              options={[
                {
                  value: 'light',
                  icon: <IconSun aria-hidden />,
                  label: <span className="sr-only">Claro</span>,
                  tooltip: 'Claro',
                },
                {
                  value: 'dark',
                  icon: <IconMoon aria-hidden />,
                  label: <span className="sr-only">Escuro</span>,
                  tooltip: 'Escuro',
                },
                {
                  value: 'system',
                  icon: <IconSystemTheme aria-hidden />,
                  label: <span className="sr-only">Automático</span>,
                  tooltip: 'Automático',
                },
              ]}
            />
          </div>
        ),
      },
      // Below 1100px the Colaborar and Métricas buttons leave the bar, so they live here too.
      // On mobile neither exists: the metrics panel isn't rendered, and Colaborar is desktop-only.
      ...(!IS_MOBILE && !isSidebarOpen
        ? [
            {
              key: 'metrics',
              icon: <IconMetrics />,
              label: 'Métricas',
              className: 'topbar-overflow-narrow-only',
            },
          ]
        : []),
      ...(!IS_MOBILE
        ? [
            {
              key: 'collaborate',
              icon: <IconCollaborate />,
              label: 'Colaborar',
              className: 'topbar-overflow-narrow-only',
              children: collaborateMenu.items,
            },
          ]
        : []),
      {
        key: 'about',
        icon: <IconAbout />,
        label: 'Sobre',
      },
      {
        key: 'legend',
        icon: <IconMap />,
        label: 'Legenda do mapa',
      },
      {
        key: 'embed',
        icon: <IconEmbed />,
        label: 'Incorporar no seu site',
      },
      { type: 'divider' },
      {
        key: 'privacy',
        label: (
          <Link to={PRIVACY_POLICY_PATH} className="text-inherit">
            Aviso de Privacidade
          </Link>
        ),
      },
      {
        key: 'telegram',
        label: (
          <a
            href={TELEGRAM_COMMUNITY_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center justify-between gap-1 w-full text-inherit"
          >
            <span>Comunidade no Telegram</span>
            <IconExternal aria-hidden className="opacity-60" />
          </a>
        ),
      },
    ],
    onClick: ({ key }) => {
      if (key === 'legend') openLayersLegendModal();
      else if (key === 'about') openAboutModal();
      else if (key === 'metrics') toggleSidebar(true);
      else if (key === 'embed') showEmbedDialog();
      else if (key !== 'theme') handleMenuClick({ key });
    },
  };

  const fullMapHref = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('embed');
    url.searchParams.delete('preview');
    url.searchParams.delete('legend');
    url.searchParams.delete('theme');
    return url.toString();
  };

  return (
    <IconContext.Provider value={{ className: 'react-icon' }}>
      <div
        id="topbar"
        className={`w-full absolute flex py-3 ${embedMode ? 'px-2' : 'px-2 sm:px-6'}`}
        style={{ height: TOPBAR_HEIGHT, zIndex: 1 }}
      >
        <div className="flex items-start justify-between text-white w-full">
          {!IS_MOBILE && !embedMode && (
            <div className="flex items-center gap-2 mt-2">
              <a href="/">
                <Logo className="text-sm" />
              </a>
              {!IS_PROD && (
                <span
                  className="inline-flex items-center px-[0.42em] pt-[0.18em] pb-[0.22em] rounded font-heading-display text-[1.05rem] tracking-wide leading-none text-neutral-900 bg-yellow-400 -rotate-[8deg] select-none"
                  title="Esta não é a versão de produção"
                >
                  Beta
                </span>
              )}
            </div>
          )}

          {!embedMode && (
            <div className={`city-picker sm:text-center ${IS_MOBILE ? 'w-full' : ''}`}>
              <div className="flex flex-col items-center sm:mb-1">
                <div
                  className={`relative z-10 flex items-center gap-2 ${IS_MOBILE ? 'w-full' : ''}`}
                >
                  <div className={`relative ${IS_MOBILE ? 'w-full' : ''} rounded-full`}>
                    <Button
                      className={`glass-bg city-picker__search ${IS_MOBILE ? '' : 'city-picker__search--desktop'}`}
                      block={IS_MOBILE}
                      size={IS_MOBILE ? 'large' : 'middle'}
                      onClick={showCityPicker}
                      aria-label={searchAriaLabel}
                    >
                      <span className="flex items-center gap-1 m-0 sm:w-auto w-full min-w-0 font-normal">
                        <IconSearch className="opacity-60 flex-shrink-0 -ml-1" aria-hidden />
                        <span className="opacity-60 truncate">Buscar</span>
                      </span>
                    </Button>
                  </div>

                  {!IS_MOBILE && triggerGeolocate && (
                    <Tooltip title="Mostrar minha localização" placement="bottom">
                      <Button
                        id="geolocateTopbarButton"
                        className="glass-bg topbar-map-action"
                        size="middle"
                        shape="circle"
                        onClick={triggerGeolocate}
                        aria-label="Mostrar minha localização"
                      >
                        <MdOutlineMyLocation aria-hidden />
                      </Button>
                    </Tooltip>
                  )}

                  {!IS_MOBILE && toggleDirectionsPanel && (
                    <Tooltip title="Planejar rota de bicicleta" placement="bottom">
                      <Button
                        id="directionsPanelTopbarButton"
                        className="topbar-map-action directions-topbar-button"
                        size="middle"
                        shape="circle"
                        onClick={toggleDirectionsPanel}
                        aria-label="Planejar rota de bicicleta"
                      >
                        <LuBike aria-hidden />
                      </Button>
                    </Tooltip>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className={`nav-links font-white${embedMode ? ' ml-auto' : ''}`}>
            {!embedMode ? (
              <div className={`flex gap-2 items-center ${IS_MOBILE ? 'ml-1' : 'ml-2'}`}>
                <div className="topbar-nav-expanded">
                  <Dropdown
                    menu={{ ...collaborateMenu, className: 'topbar-collaborate-menu' }}
                    classNames={{ root: 'topbar-menu-dropdown' }}
                    mouseEnterDelay={0.05}
                  >
                    <Button className="glass-bg">
                      <span> Colaborar </span>
                      <IconCaret className="text-green-300" style={{ marginRight: '-3px' }} />
                    </Button>
                  </Dropdown>

                  {!isSidebarOpen && (
                    <Button className="glass-bg" onClick={() => toggleSidebar(true)}>
                      Métricas
                    </Button>
                  )}
                </div>

                {IS_MOBILE ? (
                  <Button
                    className="glass-bg topbar-nav-overflow"
                    shape="circle"
                    size="large"
                    aria-label="Mais opções"
                    aria-expanded={overflowOpen}
                    aria-haspopup="dialog"
                    icon={<IconMore aria-hidden />}
                    onClick={() => {
                      // The place sheet sits under this menu, so close it first.
                      popupSheet.close();
                      setOverflowOpen(true);
                    }}
                  />
                ) : (
                  <Dropdown
                    menu={{
                      ...overflowMenu,
                      className: 'topbar-nav-overflow-menu',
                      // The Colaborar flyout is portaled outside the dropdown, so it needs the same class.
                      classNames: { root: 'topbar-menu-dropdown' },
                    }}
                    trigger={['hover', 'click']}
                    mouseEnterDelay={0.05}
                    open={overflowOpen}
                    onOpenChange={(nextOpen, info) => {
                      if (nextOpen) {
                        setOverflowOpen(true);
                        return;
                      }
                      if (info?.source !== 'menu' && overflowIgnoreCloseRef.current) {
                        overflowIgnoreCloseRef.current = false;
                        overflowHoverClickKeptOpenRef.current = true;
                        return;
                      }
                      overflowOpenedByHoverRef.current = false;
                      overflowHoverClickKeptOpenRef.current = false;
                      setOverflowOpen(false);
                    }}
                    placement="bottomRight"
                    classNames={{ root: 'topbar-menu-dropdown topbar-nav-overflow-dropdown' }}
                  >
                    <Button
                      className="glass-bg topbar-nav-overflow"
                      shape="circle"
                      size="middle"
                      aria-label="Mais opções"
                      icon={<IconMore aria-hidden />}
                      onMouseEnter={() => {
                        // Only a pointer that opens the closed menu counts as a hover-open.
                        if (!overflowOpen) overflowOpenedByHoverRef.current = true;
                      }}
                      onClickCapture={() => {
                        // A click that opens the closed menu is not a hover-open, so the
                        // next click should close it.
                        if (!overflowOpen) {
                          overflowOpenedByHoverRef.current = false;
                          return;
                        }
                        if (
                          overflowOpenedByHoverRef.current &&
                          !overflowHoverClickKeptOpenRef.current
                        ) {
                          overflowIgnoreCloseRef.current = true;
                        }
                      }}
                    />
                  </Dropdown>
                )}
              </div>
            ) : embedPreview ? null : (
              <Button
                size="small"
                icon={<IconMap aria-hidden />}
                target="_blank"
                href={fullMapHref()}
                onMouseDown={(event) => {
                  event.currentTarget.href = fullMapHref();
                }}
              >
                Ver mapa completo
              </Button>
            )}
          </div>
        </div>
      </div>

      {IS_MOBILE && !embedMode ? (
        <Drawer.Root open={overflowOpen} onOpenChange={setOverflowOpen}>
          <Drawer.Portal>
            <Drawer.Backdrop className="topbar-menu-backdrop" />
            <Drawer.Viewport className="topbar-menu-viewport">
              <Drawer.Popup className="topbar-menu-drawer">
                <Drawer.Title className="sr-only">Mais opções</Drawer.Title>
                <Drawer.Description className="sr-only">
                  Sobre, legenda, links e tema do CicloMapa.
                </Drawer.Description>
                <div className="topbar-menu-handle" aria-hidden />
                <Drawer.Content className="flex flex-col px-2 pb-2">
                  <button
                    type="button"
                    className="topbar-menu-row"
                    onClick={() => {
                      setOverflowOpen(false);
                      openAboutModal();
                    }}
                  >
                    <IconAbout aria-hidden />
                    Sobre
                  </button>
                  <button
                    type="button"
                    className="topbar-menu-row"
                    onClick={() => {
                      setOverflowOpen(false);
                      openLayersLegendModal();
                    }}
                  >
                    <IconMap aria-hidden />
                    Legenda do mapa
                  </button>
                  <button
                    type="button"
                    className="topbar-menu-row"
                    onClick={() => {
                      setOverflowOpen(false);
                      showEmbedDialog();
                    }}
                  >
                    <IconEmbed aria-hidden />
                    Incorporar no seu site
                  </button>
                  <div className="topbar-menu-divider" />
                  <Link
                    to={PRIVACY_POLICY_PATH}
                    className="topbar-menu-row"
                    onClick={() => setOverflowOpen(false)}
                  >
                    Aviso de Privacidade
                  </Link>
                  <a
                    href={TELEGRAM_COMMUNITY_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="topbar-menu-row"
                    onClick={() => setOverflowOpen(false)}
                  >
                    <span>Comunidade no Telegram</span>
                    <IconExternal aria-hidden className="opacity-60" />
                  </a>
                  <div className="topbar-menu-divider" />
                  <div className="px-2 pb-1 pt-2">
                    <Segmented
                      block
                      aria-label="Tema"
                      value={themePreference}
                      onChange={setThemePreference}
                      options={[
                        {
                          value: 'light',
                          icon: <IconSun aria-hidden />,
                          label: <span className="sr-only">Claro</span>,
                          tooltip: 'Claro',
                        },
                        {
                          value: 'dark',
                          icon: <IconMoon aria-hidden />,
                          label: <span className="sr-only">Escuro</span>,
                          tooltip: 'Escuro',
                        },
                        {
                          value: 'system',
                          icon: <IconSystemTheme aria-hidden />,
                          label: <span className="sr-only">Sistema</span>,
                          tooltip: 'Sistema',
                        },
                      ]}
                    />
                  </div>
                </Drawer.Content>
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      ) : null}

      <EditModal
        open={editModal}
        lat={currentLat}
        lng={currentLng}
        z={currentZoom}
        osmUrl={popupEditUrl}
        onClose={closeEditModal}
        onCheckboxChange={onEditModalCheckboxChange}
      />
    </IconContext.Provider>
  );
}

export default TopBar;

TopBar.propTypes = {
  title: PropTypes.string.isRequired,
  embedMode: PropTypes.bool,
  embedPreview: PropTypes.bool,
  themePreference: PropTypes.oneOf(['light', 'dark', 'system']),
  setThemePreference: PropTypes.func.isRequired,
  lat: PropTypes.number,
  lng: PropTypes.number,
  z: PropTypes.number,
  getViewport: PropTypes.func,
  openAboutModal: PropTypes.func.isRequired,
  openLayersLegendModal: PropTypes.func.isRequired,
  isSidebarOpen: PropTypes.bool,
  toggleSidebar: PropTypes.func.isRequired,
  toggleDirectionsPanel: PropTypes.func,
  triggerGeolocate: PropTypes.func,
};

TopBar.defaultProps = {
  embedMode: false,
  embedPreview: false,
  themePreference: 'system',
  lat: null,
  lng: null,
  z: null,
  isSidebarOpen: false,
};
