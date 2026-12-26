import { theme } from 'antd';

import { colors } from './design-tokens.js';

const { defaultAlgorithm, darkAlgorithm } = theme;

/** Dark algorithm maps a white primary to gray, which washes out controls filled with it. */
function darkBrandAlgorithm(seedToken, mapToken) {
  const token = darkAlgorithm(seedToken, mapToken);
  return {
    ...token,
    colorPrimary: '#ffffff',
    colorPrimaryText: '#ffffff',
  };
}

/** Matches legacy CicloMapa branding; dark tokens align with former antd.dark.less base. */
const BRAND_TOKEN = {
  colorPrimary: 'black',
  colorLink: 'black',
  colorLinkHover: '#444444',
  borderRadius: 8,
  fontFamily: "'Inter', system-ui, sans-serif",
};

const DARK_EXTRA = {
  // colorPrimary: '#b6f9d1',
  // colorPrimary: '#4ea76f',
  colorPrimary: 'white',
  // colorPrimaryText: 'black',
  // `Button[type="primary"]` uses the "light solid" text token for its label.
  // When `colorPrimary` is white, the default label also becomes white unless
  // we explicitly override this token.
  colorTextLightSolid: 'black',
  colorTextLightSolidHover: 'black',
  colorTextLightSolidActive: 'black',
  colorLink: 'white',
  colorLinkHover: '#aaaaaa',
  // Dark algorithm leaves layout at pure black, so tracks like Segmented sit on a hole.
  colorBgLayout: colors.bgDark,
  // colorText: 'white',
  // colorBgBase: '#141414',
  // colorBgContainer: '#141414',
  // colorBgElevated: '#262626',
};

/** @param {boolean} isDarkMode */
export function getAntdTheme(isDarkMode) {
  return {
    algorithm: isDarkMode ? darkBrandAlgorithm : defaultAlgorithm,
    token: {
      ...BRAND_TOKEN,
      ...(isDarkMode ? DARK_EXTRA : {}),
    },
  };
}

/** Props spread onto ConfigProvider (theme, overlay defaults). */
export function getAntdConfigProviderProps(isDarkMode) {
  return {
    theme: getAntdTheme(isDarkMode),
    // Map-heavy UI: avoid fullscreen blur on every modal (antd v6 default).
    modal: { mask: { blur: false } },
    // Tooltips appear a bit sooner on hover (antd default is 0.1s).
    tooltip: { mouseEnterDelay: 0.05 },
    drawer: { mask: { blur: false } },
  };
}
