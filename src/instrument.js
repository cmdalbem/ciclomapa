import * as Sentry from '@sentry/react';

const dsn = process.env.REACT_APP_SENTRY_DSN;

// Only report from production. Preview deploys and localhost stay off, even if
// the DSN is present.
function sentryEnvironment() {
  if (typeof window === 'undefined') return null;
  const host = window.location.hostname;
  if (host === 'ciclomapa.app' || host === 'www.ciclomapa.app') return 'production';
  return null;
}

const environment = sentryEnvironment();

if (dsn && environment) {
  Sentry.init({
    dsn,
    environment,
    sendDefaultPii: false,
    dataCollection: {
      userInfo: false,
      httpBodies: [],
    },
    integrations: (integrations) => [
      ...integrations,
      Sentry.captureConsoleIntegration({ levels: ['error', 'warn'] }),
    ],
    // Drop known noise before it hits the free-plan quota. Chunk-load failures
    // already trigger a reload in index.js. Google Places and Mapbox `light`
    // deprecations are library/style warnings until those APIs are migrated.
    // WebGL init failures are a client GPU/browser limit; Map.js shows a fallback.
    ignoreErrors: [
      /Loading chunk [\d]+ failed/,
      'ResizeObserver loop limit exceeded',
      'ResizeObserver loop completed with undelivered notifications',
      /google\.maps\.places\.(PlacesService|AutocompleteService)/,
      /As of May 2023, bounds, location, and radius are deprecated/,
      /The `light` root property is deprecated/,
      /Failed to initialize WebGL/,
    ],
  });

  let anonymousUserId;
  try {
    anonymousUserId = window.localStorage.getItem('ciclomapa:sentry-user-id');
    if (!anonymousUserId) {
      anonymousUserId = window.crypto.randomUUID();
      window.localStorage.setItem('ciclomapa:sentry-user-id', anonymousUserId);
    }
  } catch {
    anonymousUserId = window.crypto.randomUUID();
  }
  Sentry.setUser({ id: anonymousUserId });
}
