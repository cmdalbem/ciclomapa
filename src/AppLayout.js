/**
 * Layout component for the main app shell: header, main (map), asides, modals.
 * Receives state and handlers from App to keep App.js focused on state and logic.
 */
import React, { Suspense } from 'react';
import PropTypes from 'prop-types';
import AboutModal from './AboutModal.js';
import PrivacyPolicyModal from './PrivacyPolicy.jsx';
import Map from './Map.js';
import TopBar from './TopBar.js';
import LayersPanel from './LayersPanel.js';
import LayersBar from './LayersBar.js';
import { IS_MOBILE, IS_PROD, ENABLE_SATELLITE_TOGGLE } from './config/constants.js';

const AnalyticsSidebar = React.lazy(() => import('./AnalyticsSidebar.js'));
const DirectionsPanel = React.lazy(() => import('./DirectionsPanel.js'));
const CitySwitcherModal = React.lazy(() => import('./CitySwitcherModal'));
const LayersLegendModal = React.lazy(() => import('./LayersLegendModal.js'));
const ApiDebugOverlay = React.lazy(() => import('./dev/ApiDebugOverlay.jsx'));

export default function AppLayout({
  state,
  handlers,
  directionsPanelRef,
  seoPageTitle,
  cityCanonicalSlug,
}) {
  const vp = typeof handlers.getMapViewport === 'function' ? handlers.getMapViewport() : null;
  const citySwitcherLat = vp && Number.isFinite(vp.lat) ? vp.lat : state.lat;
  const citySwitcherLng = vp && Number.isFinite(vp.lng) ? vp.lng : state.lng;
  const citySwitcherMapCenter =
    Number.isFinite(citySwitcherLat) && Number.isFinite(citySwitcherLng)
      ? { lat: citySwitcherLat, lng: citySwitcherLng }
      : null;

  return (
    <div
      id="ciclomapa"
      className={[
        state.hideUI || state.hideUIFromUrl ? 'hideUI' : '',
        state.isSidebarOpen ? 'analyticsSidebarOpen' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <h1 className="sr-only">{seoPageTitle}</h1>
      {/* {!IS_PROD && (
        <div className="fixed bottom-0 left-0 right-0 z-10 flex text-white opacity-20 items-center justify-center text-center text-xs py-1">
          Você está em um <b className="ml-1">ambiente de teste</b>, pode futricar à vontade! ;)
        </div>
      )} */}

      <div className="flex">
        <main className="relative w-full" id="main-map" aria-label="Mapa">
          <header id="topbar-wrapper" aria-label="Barra superior">
            <TopBar
              title={state.area}
              lat={state.lat}
              lng={state.lng}
              z={state.zoom}
              getViewport={handlers.getMapViewport}
              isSidebarOpen={state.isSidebarOpen}
              toggleSidebar={handlers.toggleSidebar}
              embedMode={state.embedMode}
              openAboutModal={handlers.openAboutModal}
              isDarkMode={state.isDarkMode}
              toggleTheme={handlers.toggleTheme}
              mapperMode={state.mapperMode}
              toggleMapperMode={handlers.toggleMapperMode}
              toggleDirectionsPanel={handlers.toggleDirectionsPanel}
              triggerGeolocate={handlers.triggerGeolocate}
            />
          </header>
          {state.mapBootReady ? (
            <Map
              key={state.mapKey}
              ref={(mapComponent) => {
                handlers.setMapComponentRef?.(mapComponent);
                if (!IS_PROD && state.debugMode) {
                  window.map = mapComponent;
                }
              }}
              data={state.geoJson}
              layers={state.layers}
              layersVersion={state.layersVersion}
              style={state.mapStyle}
              zoom={state.zoom}
              lat={state.lat}
              lng={state.lng}
              showSatellite={ENABLE_SATELLITE_TOGGLE ? state.showSatellite : false}
              location={state.area}
              onMapMoved={handlers.onMapMoved}
              onMapPositionChange={handlers.onMapPositionChange}
              needsCityGeoJsonContext={handlers.needsCityGeoJsonContext}
              shouldShowCityBoundary={handlers.shouldShowCityBoundary}
              isSidebarOpen={state.isSidebarOpen}
              updateLengths={handlers.updateLengths}
              embedMode={state.embedMode}
              debugMode={state.debugMode}
              mapperMode={state.mapperMode}
              isDarkMode={state.isDarkMode}
              setMapRef={handlers.setMapRef}
              directionsPanelRef={directionsPanelRef}
              toPoint={state.toPoint}
              isTrackingUserLocation={state.isTrackingUserLocation}
              onTrackingUserLocationChange={handlers.onTrackingUserLocationChange}
              globalSearchPin={state.globalSearchPin}
              onGlobalSearchPinDismiss={handlers.clearGlobalSearchPin}
              favorites={state.favorites}
              onFavoritesChanged={handlers.handleFavoritesChanged}
              cleanMode={state.cleanMode}
            />
          ) : null}

          {!IS_MOBILE && !state.embedMode && (
            <aside
              aria-label="Painel de análises"
              className={[
                'analytics-sidebar-overlay',
                state.isSidebarOpen
                  ? 'analytics-sidebar-overlay--open'
                  : 'analytics-sidebar-overlay--closed',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <Suspense fallback={null}>
                <AnalyticsSidebar
                  layers={state.layers}
                  lengths={state.lengths}
                  open={state.isSidebarOpen}
                  location={state.area}
                  cityMetadata={state.airtableCityFields}
                  cityMetadataRecords={state.airtableMetadataRecords}
                  rankingKey={state.rankingKey}
                  onRankingKeyChange={handlers.setRankingKey}
                  lengthCalculationStrategy={state.lengthCalculationStrategy}
                  parallelDedupeEngine={state.parallelDedupeEngine}
                  debugMode={state.debugMode}
                  mapperMode={state.mapperMode}
                  isDarkMode={state.isDarkMode}
                  toggle={handlers.toggleSidebar}
                  onChangeStrategy={handlers.onChangeStrategy}
                  onChangeParallelDedupeEngine={handlers.onChangeParallelDedupeEngine}
                  downloadData={handlers.downloadData}
                  lastUpdate={state.dataUpdatedAt}
                  loading={state.loading}
                  forceUpdate={handlers.forceUpdate}
                  cancelDataLoad={handlers.cancelDataLoad}
                  openCityPicker={handlers.openCityPicker}
                  followViewportCity={state.followViewportCity}
                  onFollowViewportCityChange={handlers.setFollowViewportCity}
                />
              </Suspense>
            </aside>
          )}
        </main>
      </div>

      <Suspense fallback={null}>
        <CitySwitcherModal
          mapCenter={citySwitcherMapCenter}
          onPlacesResultSelected={handlers.handleGlobalSearchPlaceSelect}
          onCatalogCityPicked={handlers.clearGlobalSearchPin}
          onFavoritesChanged={handlers.handleFavoritesChanged}
        />
      </Suspense>

      <nav aria-label="Camadas do mapa">
        <LayersBar
          layers={state.layers}
          onLayersChange={handlers.onLayersChange}
          layersVersion={state.layersVersion}
          onLayersVersionChange={handlers.onLayersVersionChange}
          showLayersVersionSwitch={!state.embedMode && (state.mapperMode || state.debugMode)}
          embedMode={state.embedMode}
          isDarkMode={state.isDarkMode}
          openLayersLegendModal={handlers.openLayersLegendModal}
        />
      </nav>

      <aside aria-label="Painel de camadas">
        <LayersPanel
          layers={state.layers}
          lengths={state.lengths}
          onLayersChange={handlers.onLayersChange}
          layersVersion={state.layersVersion}
          onLayersVersionChange={handlers.onLayersVersionChange}
          showLayersVersionSwitch={!state.embedMode && (state.mapperMode || state.debugMode)}
          embedMode={state.embedMode}
          isDarkMode={state.isDarkMode}
          openLayersLegendModal={handlers.openLayersLegendModal}
        />
      </aside>

      {!state.embedMode && (
        <aside aria-label="Painel de rotas">
          <Suspense fallback={null}>
            <DirectionsPanel
              ref={handlers.setDirectionsPanelRef}
              embedMode={state.embedMode}
              map={state.map}
              geoJson={state.geoJson}
              layers={state.layers}
              area={state.area}
              fromPoint={state.fromPoint}
              toPoint={state.toPoint}
              onFromPointChange={handlers.setFromPoint}
              onToPointChange={handlers.setToPoint}
              onClearRoutePoints={handlers.clearRoutePoints}
              onDirectionsPanelToggle={handlers.onDirectionsPanelToggle}
              isDarkMode={state.isDarkMode}
              debugMode={state.debugMode}
              onAreaChange={handlers.setArea}
              openLayersLegendModal={handlers.openLayersLegendModal}
              favorites={state.favorites}
            />
          </Suspense>
        </aside>
      )}

      <AboutModal
        visible={state.aboutModal}
        onClose={handlers.closeAboutModal}
        openLayersLegendModal={handlers.openLayersLegendModal}
        openPrivacyPolicyModal={handlers.openPrivacyPolicyModal}
        openCityPicker={handlers.openCityPicker}
        embedMode={state.embedMode}
        isDarkMode={state.isDarkMode}
        cityCanonicalSlug={cityCanonicalSlug}
        lengths={state.lengths}
        layers={state.layers}
        mapDataLoading={state.loading}
        mapHasGeoJson={state.geoJson != null}
      />

      <Suspense fallback={null}>
        <LayersLegendModal
          visible={state.layersLegendModal}
          onClose={handlers.closeLayersLegendModal}
          layers={state.layers}
          isDarkMode={state.isDarkMode}
          scrollToSection={state.layersLegendScrollToSection}
        />
      </Suspense>

      <PrivacyPolicyModal
        visible={state.privacyPolicyModal}
        onClose={handlers.closePrivacyPolicyModal}
      />

      {(!IS_PROD || state.debugMode) && (
        <Suspense fallback={null}>
          <ApiDebugOverlay initiallyOpen={!!state.debugMode} map={state.map} />
        </Suspense>
      )}
    </div>
  );
}

AppLayout.propTypes = {
  seoPageTitle: PropTypes.string,
  cityCanonicalSlug: PropTypes.string,
  directionsPanelRef: PropTypes.object,
  state: PropTypes.shape({
    hideUI: PropTypes.bool,
    hideUIFromUrl: PropTypes.bool,
    isSidebarOpen: PropTypes.bool,
    followViewportCity: PropTypes.bool,
    area: PropTypes.string,
    dataUpdatedAt: PropTypes.string,
    lat: PropTypes.number,
    lng: PropTypes.number,
    zoom: PropTypes.number,
    embedMode: PropTypes.bool,
    isDarkMode: PropTypes.bool,
    loading: PropTypes.bool,
    mapKey: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    debugMode: PropTypes.bool,
    mapperMode: PropTypes.bool,
    geoJson: PropTypes.object,
    layers: PropTypes.array,
    layersVersion: PropTypes.string,
    mapStyle: PropTypes.string,
    showSatellite: PropTypes.bool,
    toPoint: PropTypes.object,
    fromPoint: PropTypes.object,
    isTrackingUserLocation: PropTypes.bool,
    globalSearchPin: PropTypes.object,
    favorites: PropTypes.oneOfType([PropTypes.array, PropTypes.object]),
    cleanMode: PropTypes.bool,
    lengths: PropTypes.object,
    airtableCityFields: PropTypes.object,
    airtableMetadataRecords: PropTypes.array,
    lengthCalculationStrategy: PropTypes.string,
    map: PropTypes.object,
    aboutModal: PropTypes.bool,
    mapBootReady: PropTypes.bool,
    layersLegendModal: PropTypes.bool,
    layersLegendScrollToSection: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    privacyPolicyModal: PropTypes.bool,
  }).isRequired,
  handlers: PropTypes.shape({
    downloadData: PropTypes.func,
    onMapMoved: PropTypes.func,
    onMapPositionChange: PropTypes.func,
    needsCityGeoJsonContext: PropTypes.func,
    getMapViewport: PropTypes.func,
    forceUpdate: PropTypes.func,
    cancelDataLoad: PropTypes.func,
    toggleSidebar: PropTypes.func,
    openAboutModal: PropTypes.func,
    toggleTheme: PropTypes.func,
    toggleMapperMode: PropTypes.func,
    updateLengths: PropTypes.func,
    setMapRef: PropTypes.func,
    setMapComponentRef: PropTypes.func,
    triggerGeolocate: PropTypes.func,
    onTrackingUserLocationChange: PropTypes.func,
    clearGlobalSearchPin: PropTypes.func,
    handleFavoritesChanged: PropTypes.func,
    onLayersChange: PropTypes.func,
    onLayersVersionChange: PropTypes.func,
    openLayersLegendModal: PropTypes.func,
    handleGlobalSearchPlaceSelect: PropTypes.func,
    setDirectionsPanelRef: PropTypes.func,
    setFromPoint: PropTypes.func,
    setToPoint: PropTypes.func,
    clearRoutePoints: PropTypes.func,
    onDirectionsPanelToggle: PropTypes.func,
    toggleDirectionsPanel: PropTypes.func,
    setArea: PropTypes.func,
    closeAboutModal: PropTypes.func,
    openCityPicker: PropTypes.func,
    closeLayersLegendModal: PropTypes.func,
    openPrivacyPolicyModal: PropTypes.func,
    closePrivacyPolicyModal: PropTypes.func,
    onChangeStrategy: PropTypes.func,
    setFollowViewportCity: PropTypes.func,
  }).isRequired,
};
