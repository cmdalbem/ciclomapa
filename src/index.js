import './instrument';

import React, { Suspense } from 'react';
import ReactDOM from 'react-dom/client'; // Note the updated import
import * as Sentry from '@sentry/react';
import App from './App';
import * as serviceWorkerRegistration from './serviceWorkerRegistration';
import { BrowserRouter as Router, Routes, Route } from 'react-router-dom';
import { getCssCustomProperties } from './config/design-tokens.js';
import { IS_PROD } from './config/constants.js';
import { PRIVACY_POLICY_PATH } from './config/routes.js';
import { setPendingUpdate, shouldReloadForSwUpdate } from './pwaUpdate.js';
import { SpeedInsights } from '@vercel/speed-insights/react';

// Self-hosted fonts (non-blocking: loaded with the JS entry, not render-blocking <link> in HTML).
import './styles/fonts.less';
import { readDebugFontIsGeist } from './dev/debugFont.js';

if (readDebugFontIsGeist()) document.documentElement.dataset.font = 'geist';

// Dev-only screen: lazy so its module (and helpers under ./dev/) stay out of the initial
// bundle; the rest of the app still loads App and friends eagerly on every visit.
const PlaceTypeIconsReviewPage = React.lazy(() =>
  IS_PROD ? Promise.resolve({ default: () => null }) : import('./dev/PlaceTypeIconsReviewPage.jsx')
);

// No-op console.debug in production to reduce noise
if (process.env.NODE_ENV === 'production') {
  console.debug = () => {};
}

// Expose design tokens as CSS custom properties
const tokens = getCssCustomProperties();
Object.entries(tokens).forEach(([key, value]) => {
  document.documentElement.style.setProperty(key, value);
});

// Function to set viewport height CSS custom property
// This accounts for mobile browser UI (address bar, navigation bar) which 100vh doesn't
function setViewportHeight() {
  document.documentElement.style.setProperty('--viewport-height', `${window.innerHeight}px`);
}

// Set initial viewport height
setViewportHeight();

// Update viewport height on resize and orientation change
// Use a debounced approach to avoid excessive updates
let resizeTimeout;
function handleResize() {
  clearTimeout(resizeTimeout);
  resizeTimeout = setTimeout(() => {
    setViewportHeight();
  }, 100);
}

window.addEventListener('resize', handleResize);
window.addEventListener('orientationchange', () => {
  // Small delay to ensure the viewport has updated after orientation change
  setTimeout(setViewportHeight, 100);
});

// Also update on visual viewport changes (for mobile browsers with dynamic UI)
if (window.visualViewport) {
  window.visualViewport.addEventListener('resize', handleResize);
  window.visualViewport.addEventListener('scroll', handleResize);
}

function SentryFallback() {
  return (
    <div style={{ padding: 24, fontFamily: 'system-ui, sans-serif' }}>
      <p>Algo deu errado. Recarregue a página ou tente de novo em instantes.</p>
      <button type="button" onClick={() => window.location.reload()}>
        Recarregar
      </button>
    </div>
  );
}

// Create a root using ReactDOM.createRoot
const root = ReactDOM.createRoot(document.getElementById('root'), {
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
});

const shouldExposeDebugHandles =
  new URLSearchParams(window.location.search).has('debug') && process.env.NODE_ENV !== 'production';

function AppRoutes() {
  const appRef = (app) => {
    if (!shouldExposeDebugHandles) return;
    window.ciclomapa = app;
  };

  return (
    <Routes>
      <Route path="/" element={<App ref={appRef} />} />
      <Route path={PRIVACY_POLICY_PATH} element={<App ref={appRef} />} />
      <Route path="/routes" element={<App ref={appRef} />} />
      <Route path="/:city/routes" element={<App ref={appRef} />} />
      <Route path="/:city" element={<App ref={appRef} />} />
      {!IS_PROD ? (
        <Route
          path="/dev/place-type-icons"
          element={
            <Suspense fallback={null}>
              <PlaceTypeIconsReviewPage />
            </Suspense>
          }
        />
      ) : null}
    </Routes>
  );
}

// Render the app using the new root API
root.render(
  <Sentry.ErrorBoundary fallback={<SentryFallback />}>
    <Router>
      <AppRoutes />
      <SpeedInsights />
    </Router>
  </Sentry.ErrorBoundary>
);

// --- Service Worker update lifecycle ---
// Show PwaUpdateBanner when an update is waiting; reload only after the user accepts.
let hasReloadedForSwUpdate = false;
if ('serviceWorker' in navigator) {
  const hadControllerOnLoad = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hasReloadedForSwUpdate) return;
    if (!hadControllerOnLoad) return;
    if (!shouldReloadForSwUpdate()) return;
    hasReloadedForSwUpdate = true;
    window.location.reload();
  });
}

// --- Chunk-load error recovery with infinite-reload guard ---
const CHUNK_RELOAD_KEY = 'ciclomapa-chunk-fail-reloads';

function reloadForChunkError() {
  const count = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
  if (count >= 2) return;
  sessionStorage.setItem(CHUNK_RELOAD_KEY, String(count + 1));
  window.location.reload();
}

window.addEventListener('load', () => sessionStorage.removeItem(CHUNK_RELOAD_KEY));

window.addEventListener('error', (event) => {
  const msg = event?.message || '';
  if (typeof msg === 'string' && msg.includes('Loading chunk') && msg.includes('failed')) {
    reloadForChunkError();
  }
});
window.addEventListener('unhandledrejection', (event) => {
  const msg = event?.reason?.message || '';
  if (typeof msg === 'string' && msg.includes('Loading chunk') && msg.includes('failed')) {
    reloadForChunkError();
  }
});

// Register service worker (production only).
serviceWorkerRegistration.register({
  onUpdate: (registration) => {
    setPendingUpdate(registration);
  },
});
