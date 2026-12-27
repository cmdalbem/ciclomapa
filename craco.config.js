const CracoLessPlugin = require('craco-less');
const { sentryWebpackPlugin } = require('@sentry/webpack-plugin');

// Tree-shake antd in webpack only; applying this in Jest breaks TS/ESM transforms.
const babelPlugins =
  process.env.NODE_ENV === 'test'
    ? []
    : [
        [
          'import',
          {
            libraryName: 'antd',
            libraryDirectory: 'es',
            style: false,
          },
          'antd',
        ],
      ];

module.exports = {
  babel: {
    plugins: babelPlugins,
  },
  plugins: [
    {
      plugin: CracoLessPlugin,
      options: {
        lessLoaderOptions: {
          lessOptions: {
            javascriptEnabled: true,
          },
        },
      },
    },
  ],
  webpack: {
    configure: (webpackConfig) => {
      // CRA's source-map-loader walks node_modules JS. zipson and @firebase/auth
      // ship maps that point at files not in the npm package (ENOENT spam in
      // yarn start / vercel dev).
      const sourceMapLoaderRule = webpackConfig.module.rules.find(
        (rule) => typeof rule.loader === 'string' && rule.loader.includes('source-map-loader')
      );

      if (sourceMapLoaderRule) {
        const existingExclude = sourceMapLoaderRule.exclude
          ? [].concat(sourceMapLoaderRule.exclude)
          : [];
        sourceMapLoaderRule.exclude = [
          ...existingExclude,
          /[\\/]node_modules[\\/]zipson[\\/]/,
          /[\\/]node_modules[\\/]@firebase[\\/]/,
        ];
      }

      // CRA's default webpack config runs Babel on most node_modules packages.
      // mapbox-gl shares code between the main thread and its Web Worker; transpiling
      // it injects helpers (e.g. _createClass) that exist only in the main bundle, so the
      // worker throws ReferenceError for minified names like "a" / "o" in production.
      // https://docs.mapbox.com/mapbox-gl-js/guides/install/#transpiling
      const mapboxGlPath = /[\\/]node_modules[\\/]mapbox-gl[\\/]/;
      const oneOfRule = webpackConfig.module.rules.find((rule) => rule.oneOf)?.oneOf;
      if (oneOfRule) {
        for (const rule of oneOfRule) {
          const isNodeModulesBabelRule =
            rule.loader &&
            String(rule.loader).includes('babel-loader') &&
            !rule.include &&
            rule.test &&
            String(rule.test).includes('mjs');
          if (!isNodeModulesBabelRule) continue;

          if (Array.isArray(rule.exclude)) {
            rule.exclude.push(mapboxGlPath);
          } else if (rule.exclude) {
            rule.exclude = [rule.exclude, mapboxGlPath];
          } else {
            rule.exclude = mapboxGlPath;
          }
        }
      }

      if (process.env.NODE_ENV === 'production') {
        const sentryOrg = process.env.SENTRY_ORG;
        const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
        // Preview deploys skip Sentry source maps. Those maps are what push the
        // Vercel build over its memory limit. This project does not expose
        // VERCEL_ENV, so preview also sets SENTRY_SOURCEMAPS=0.
        const previewDeploy =
          process.env.VERCEL_ENV === 'preview' ||
          process.env.REACT_APP_VERCEL_ENV === 'preview' ||
          process.env.SENTRY_SOURCEMAPS === '0';
        const uploadSentryMaps = !previewDeploy && sentryOrg && sentryAuthToken;
        if (uploadSentryMaps) {
          // Hidden maps: not fetched by the browser. Upload, then delete so they
          // never ship on Vercel.
          webpackConfig.devtool = 'hidden-source-map';
          webpackConfig.plugins.push(
            sentryWebpackPlugin({
              org: sentryOrg,
              project: process.env.SENTRY_PROJECT || 'ciclomapa',
              authToken: sentryAuthToken,
              telemetry: false,
              sourcemaps: {
                filesToDeleteAfterUpload: ['./build/**/*.map'],
              },
            })
          );
        } else {
          webpackConfig.devtool = false;
        }
      }

      return webpackConfig;
    },
  },
  devServer: {
    proxy: {
      '/api/openrouteservice': {
        target: 'https://api.openrouteservice.org',
        changeOrigin: true,
        pathRewrite: {
          '^/api/openrouteservice': '',
        },
        secure: true,
        logLevel: 'debug',
      },
      '/pmtiles': {
        target: 'http://localhost:3000',
        changeOrigin: true,
        secure: false,
        logLevel: 'debug',
      },
    },
  },
};
