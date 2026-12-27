import mapboxgl from 'mapbox-gl';
import { renderToStaticMarkup } from 'react-dom/server';
import { HiPencilSquare } from 'react-icons/hi2';

import './MapPopups.css';
import './components/MapperBox.css';
import { osmi18n as i18n, getOsmDebugTagDescription, osmTypologyDebugRank } from './osmi18n';
import Analytics from './Analytics.js';
import { formatDistance, formatDuration } from './utils/routeUtils.js';
import { formatTimeAgo } from './utils/utils.js';

import {
  CICLOMAPA_USER_AGENT,
  ENABLE_COMMENTS,
  IS_MOBILE,
  PMTILES_SOURCE_ID,
  PMTILES_SOURCE_LAYER,
} from './config/constants.js';
import { getPlaceTypeIconElement } from './GooglePlacesGeocoder.js';
import { isFavorite, isFavoriteById } from './favoritesStore';
import { MobilePopup } from './components/MobilePopupSheet';
import { API_TYPES, trackCall } from './dev/apiTracker.js';
import { BICYCLE_PARKING_TYPES } from './bicycleParkingTypes.js';
import BikeParkingCard from './components/BikeParkingCard';
import { TAG_KEY_ICONS } from './popupTagIcons.js';

/** POI address line from Overpass tags; Nominatim fallback (https://operations.osmfoundation.org/policies/nominatim/). */

export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** Black or white text against a hex background. Mapper overlays often have no textColor. */
export function contrastingTextOn(bg) {
  const hex = String(bg || '')
    .replace('#', '')
    .trim();
  const full =
    hex.length === 3
      ? hex
          .split('')
          .map((c) => c + c)
          .join('')
      : hex;
  if (full.length !== 6 || /[^0-9a-f]/i.test(full)) return '#ffffff';
  const n = parseInt(full, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const y = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return y > 0.55 ? '#111111' : '#ffffff';
}

const POPUP_PLACE_TYPE_ICON_CLASS =
  'search-result-popup-place-icon w-4 h-4 flex-shrink-0 mt-1 opacity-70';

/** SVG string for the same place-type icon as the city search dropdown (Google `types`). */
function renderPlaceTypeIconHtml(types) {
  const el = getPlaceTypeIconElement(types, {
    className: POPUP_PLACE_TYPE_ICON_CLASS,
    matchedClassName: POPUP_PLACE_TYPE_ICON_CLASS,
  });
  return renderToStaticMarkup(el);
}

const FAV_HEART_OUTLINE_SVG = `<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12z"/></svg>`;
const FAV_HEART_FILLED_SVG = `<svg fill="currentColor" stroke="currentColor" stroke-width="0" viewBox="0 0 24 24" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" d="M11.645 20.91l-.007-.003-.022-.012a15.247 15.247 0 01-.383-.218 25.18 25.18 0 01-4.244-3.17C4.688 15.36 2.25 12.174 2.25 8.25 2.25 5.322 4.714 3 7.688 3A5.5 5.5 0 0112 5.052 5.5 5.5 0 0116.313 3c2.973 0 5.437 2.322 5.437 5.25 0 3.925-2.438 7.111-4.739 9.256a25.175 25.175 0 01-4.244 3.17l-.022.012-.007.004-.002.001h-.002L12 21.12l-1.645-.211z" clip-rule="evenodd"/></svg>`;
const DIRECTIONS_ICON_SVG = `<svg stroke="currentColor" fill="none" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><circle cx="18.5" cy="17.5" r="3.5"/><circle cx="5.5" cy="17.5" r="3.5"/><circle cx="15" cy="5" r="1"/><path d="M12 17.5V14l-3-3 4-3 2 3h2"/></svg>`;

/** Key/value tags: labels in the left column, values in the right. */
// Cells stretch to the row height so the row lines line up. Text starts at the top of each cell.
const TAG_GRID_CLASS = 'grid';
const TAG_GRID_STYLE = 'grid-template-columns: fit-content(10rem) minmax(0, 1fr)';
const COMMENT_ICON_SVG = `<svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" class="react-icon mb-0.5 mr-1" height="1em" width="1em" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><path stroke-linecap="round" stroke-linejoin="round" d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-5l-5 5v-5z"/></svg>`;
const EDIT_ICON_SVG = renderToStaticMarkup(
  <HiPencilSquare aria-hidden="true" className="react-icon mb-0.5 mr-1" height="1em" width="1em" />
);
const STREET_VIEW_ICON_SVG = `<svg stroke="currentColor" fill="none" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
const MAPILLARY_ICON_SVG = `<svg stroke="currentColor" fill="none" stroke-width="2" viewBox="0 0 24 24" stroke-linecap="round" stroke-linejoin="round" class="react-icon mb-0.5 mr-1" height="1em" width="1em" xmlns="http://www.w3.org/2000/svg"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`;

/**
 * Open Street View at a viewpoint with the little map pane visible
 * (cbp first param 11 = SV on top, map below).
 */
export function buildGoogleStreetViewUrl(lat, lng) {
  const url = new URL('https://www.google.com/maps');
  url.searchParams.set('layer', 'c');
  url.searchParams.set('cbll', `${lat},${lng}`);
  url.searchParams.set('cbp', '11,0,0,0,0');
  return url.toString();
}

/** Mapillary coverage map zoomed to the clicked feature. */
export function buildMapillaryUrl(lat, lng) {
  const url = new URL('https://www.mapillary.com/app/');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lng', String(lng));
  url.searchParams.set('z', '17');
  return url.toString();
}

/** `favMeta` mirrors `favoritesStore` fields when favoriting from the search-result popup. */
function buildFavBtnHtml(lng, lat, title, color, favoriteId = null, favMeta = null) {
  const active =
    favoriteId != null && favoriteId !== ''
      ? isFavoriteById(favoriteId)
      : isFavorite(lng, lat, title, favMeta?.placeId);
  const activeClass = active ? ' popup-fav-btn--active' : '';
  const icon = active ? FAV_HEART_FILLED_SVG : FAV_HEART_OUTLINE_SVG;
  const label = active ? 'Favoritado' : 'Favoritar';
  const idAttr =
    favoriteId != null && favoriteId !== ''
      ? ` data-fav-id="${escapeHtml(String(favoriteId))}"`
      : '';
  let metaAttrs = '';
  if (favMeta && typeof favMeta === 'object') {
    const typesJson = JSON.stringify(Array.isArray(favMeta.placeTypes) ? favMeta.placeTypes : []);
    metaAttrs = ` data-fav-subtitle="${escapeHtml(favMeta.subtitle || '')}" data-fav-area-context="${escapeHtml(
      favMeta.areaContext || ''
    )}" data-fav-place-id="${escapeHtml(favMeta.placeId || '')}" data-fav-place-types="${escapeHtml(typesJson)}"`;
  }
  return `<button type="button"
      class="popup-action popup-fav-btn${activeClass} flex-shrink-0 px-3 py-1.5 text-sm rounded-full whitespace-nowrap"
      data-fav-lng="${lng}" data-fav-lat="${lat}" data-fav-title="${escapeHtml(title)}"
      ${idAttr}${metaAttrs}
      onclick="window.toggleFavoriteFromPopup && window.toggleFavoriteFromPopup(this);"
  ><span class="popup-fav-btn__icon">${icon}</span><span class="popup-fav-btn__label">${label}</span></button>`;
}

export function formatAddressLineFromOsmProperties(properties) {
  if (!properties || typeof properties !== 'object') return null;

  const full = properties['addr:full'];
  if (full != null && String(full).trim()) {
    return String(full).trim();
  }

  const contact = properties['contact:address'];
  if (contact != null && String(contact).trim()) {
    return String(contact).trim();
  }

  const street = properties['addr:street'];
  const nbr = properties['addr:housenumber'];
  const housename = properties['addr:housename'];

  const streetParts = [];
  if (housename) streetParts.push(String(housename));
  const roadLine = [street, nbr].filter(Boolean).join(', ');
  if (roadLine) streetParts.push(roadLine);

  const suburb =
    properties['addr:suburb'] ||
    properties['addr:neighbourhood'] ||
    properties['addr:quarter'] ||
    properties['addr:district'];

  const city =
    properties['addr:city'] ||
    properties['addr:town'] ||
    properties['addr:village'] ||
    properties['addr:municipality'];

  const pc = properties['addr:postcode'];

  const cityPart = [pc, city].filter(Boolean).join(' ').trim();
  const regionPart = cityPart || null;

  const segments = [];
  const first = streetParts.join(' — ') || roadLine || null;
  if (first) segments.push(first);
  if (suburb) segments.push(String(suburb));
  if (regionPart) segments.push(regionPart);

  if (segments.length === 0) return null;
  return segments.join(' · ');
}

export function omitAddressTagsForDetailGrid(properties) {
  const out = { ...properties };
  Object.keys(out).forEach((k) => {
    if (k.startsWith('addr:') || k === 'contact:address') {
      delete out[k];
    }
  });
  return out;
}

/** First segment of the app area label (e.g. "Porto Alegre, RS, Brasil" → "Porto Alegre"). */
export function primaryCityFromAreaLabel(areaLabel) {
  if (!areaLabel || typeof areaLabel !== 'string') return '';
  return areaLabel.split(',')[0].trim();
}

/**
 * Short line from Nominatim reverse: street + neighbourhood + city only (no state/country).
 * Omits city when it matches the map's selected area. Never uses display_name (too long).
 */
export function formatNominatimReverseLine(data, opts = {}) {
  if (!data || typeof data !== 'object' || data.error) return null;

  const a = data.address;
  if (!a || typeof a !== 'object') return null;

  const road = a.road || a.pedestrian || a.path || a.footway || a.cycleway;
  const streetPart = [road, a.house_number].filter(Boolean).join(', ');

  const neighbourhoodPart = a.suburb || a.neighbourhood || a.quarter;
  const cityName = (a.city || a.town || a.village || a.municipality || a.hamlet || '').trim();

  const selectedPrimary = primaryCityFromAreaLabel(opts.selectedAreaLabel || '').toLowerCase();
  const cityMatches =
    selectedPrimary.length > 0 && cityName.length > 0 && cityName.toLowerCase() === selectedPrimary;

  const afterStreet = [];
  if (neighbourhoodPart) afterStreet.push(String(neighbourhoodPart));
  if (cityName && !cityMatches) afterStreet.push(cityName);

  const tail = afterStreet.join(', ');
  const line = [streetPart, tail].filter(Boolean).join(' · ');
  return line || null;
}

export async function reverseNominatimAddress(lat, lon, options = {}) {
  const { signal, acceptLanguage = 'pt-BR,pt,en', selectedAreaLabel } = options;

  trackCall({ api: API_TYPES.NOMINATIM_REVERSE, details: `${lat.toFixed(4)}, ${lon.toFixed(4)}` });

  const url = new URL('https://nominatim.openstreetmap.org/reverse');
  url.searchParams.set('lat', String(lat));
  url.searchParams.set('lon', String(lon));
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('zoom', '18');
  url.searchParams.set('accept-language', acceptLanguage);

  const response = await fetch(url.toString(), {
    signal,
    headers: {
      Accept: 'application/json',
      'User-Agent': CICLOMAPA_USER_AGENT,
    },
  });

  if (!response.ok) {
    throw new Error(`Nominatim reverse failed (${response.status})`);
  }

  const data = await response.json();
  return formatNominatimReverseLine(data, { selectedAreaLabel });
}

class MapPopups {
  map;

  popup;
  commentPopup;
  poiPopup;
  routeTooltips;
  previousCyclewayLayerClass;

  constructor(
    map,
    debugMode,
    isDarkMode = false,
    selectedAreaLabel = '',
    mapperMode = false,
    embedMode = false
  ) {
    this.map = map;
    this.debugMode = debugMode;
    this.mapperMode = Boolean(mapperMode || debugMode);
    this.embedMode = Boolean(embedMode);
    this.isDarkMode = isDarkMode;
    this.selectedAreaLabel = selectedAreaLabel || '';

    // "closeOnClick: false" enables chaining clicks continually
    //   from POI to POI, otherwise clicking on another POI would
    //   just close the popup from the previous one.
    this.cyclewayPopup = IS_MOBILE
      ? new MobilePopup()
      : new mapboxgl.Popup({
          className: 'popup-big',
          closeOnClick: true,
        });
    this.cyclewayPopup.on('close', (e) => {
      if (this.selectedCycleway) {
        try {
          this.map.setFeatureState(
            this.selectedCyclewayFeatureState || {
              source: PMTILES_SOURCE_ID,
              sourceLayer: PMTILES_SOURCE_LAYER,
              id: this.selectedCycleway,
            },
            { selected: false }
          );
        } catch (e) {}
      }
      this.selectedCycleway = null;
      this.selectedCyclewayFeatureState = null;
    });

    this.commentPopup = IS_MOBILE
      ? new MobilePopup()
      : new mapboxgl.Popup({
          className: 'popup-big popup-comment',
          closeOnClick: true,
          offset: 25,
          // Mapbox defaults to 240px. Comment text has no action buttons to size the card.
          maxWidth: '478px',
        });

    this.poiPopup = IS_MOBILE
      ? new MobilePopup()
      : new mapboxgl.Popup({
          className: 'popup-big',
          closeOnClick: true,
          offset: 25,
        });
    this.poiPopup.on('close', () => {
      this.poiAddressAbortController?.abort();
      this.poiAddressAbortController = null;
    });

    this.searchResultPopup = IS_MOBILE
      ? new MobilePopup()
      : new mapboxgl.Popup({
          className: 'popup-big',
          closeOnClick: true,
          offset: 25,
        });

    this.routeTooltips = [];
    this.poiAddressAbortController = null;
    this.poiAddressRequestId = 0;

    this._onKeyDown = (e) => {
      if (!e || e.key !== 'Escape' || e.defaultPrevented || e.repeat) return;
      if (this._isTypingInFormField(e.target)) return;
      if (!this.hasOpenPopup()) return;
      e.preventDefault();
      this.closeAllPopups();
    };
    document.addEventListener('keydown', this._onKeyDown);
  }

  _isTypingInFormField(target) {
    if (!target) return false;
    const tag = (target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    return Boolean(target.isContentEditable);
  }

  hasOpenPopup() {
    return [this.cyclewayPopup, this.commentPopup, this.poiPopup, this.searchResultPopup].some(
      (popup) => popup && typeof popup.isOpen === 'function' && popup.isOpen()
    );
  }

  setSelectedAreaLabel(label) {
    this.selectedAreaLabel = label || '';
  }

  attachMobileActiveHandler(popupInstance) {
    if (!IS_MOBILE || !popupInstance) return;

    const el = popupInstance.getElement();
    el.addEventListener(
      'touchstart',
      (e) => {
        console.debug('touchstart', e.target);
        if (e.target.closest('button, a, [role="button"], .no-toggle')) return;
        // Prevent map drag/reposition from interfering with first toggle
        try {
          e.preventDefault();
        } catch (_) {}
        e.stopPropagation();
        const toggleResult = el.classList.toggle('active');
        console.debug('toggleResult', toggleResult);
      },
      { passive: false }
    );
  }

  renderDebugTagTooltip(description) {
    if (!description?.summary) return '';

    const summary = escapeHtml(description.summary);
    const values = Array.isArray(description.values) ? description.values : [];
    const valuesHtml =
      values.length > 0
        ? `<div class="popup-debug-tag-tooltip__values">
            <div class="popup-debug-tag-tooltip__values-label">Valores comuns</div>
            <ul class="popup-debug-tag-tooltip__list">
              ${values.map((v) => `<li>${escapeHtml(v)}</li>`).join('')}
            </ul>
          </div>`
        : '';

    return `
      <div class="popup-debug-tag-tooltip absolute bottom-full left-0 mb-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-200 pointer-events-none z-10">
        <div class="popup-debug-tag-tooltip__summary">${summary}</div>
        ${valuesHtml}
        <div class="popup-debug-tag-tooltip__arrow"></div>
      </div>`;
  }

  renderPropertyCell({ key, content, displayName, isDebug, description, card }) {
    // Keys without an icon get no slot at all, so their labels sit flush left.
    // Own properties only: a tag like constructor=yes must not pick up Object.prototype.
    const KeyIcon = !isDebug && Object.hasOwn(TAG_KEY_ICONS, key) ? TAG_KEY_ICONS[key] : null;
    // Inline glyph on the label's first line, so it sits on the text baseline.
    const iconHtml = KeyIcon
      ? renderToStaticMarkup(
          <KeyIcon
            aria-hidden="true"
            style={{
              display: 'inline-block',
              width: '1em',
              height: '1em',
              verticalAlign: '-0.125em',
              marginRight: '0.4em',
            }}
          />
        )
      : '';
    const labelColor = isDebug ? 'text-red-500 font-medium' : 'opacity-70';
    const safeName = escapeHtml(displayName);

    const labelHtml =
      isDebug && description
        ? `<div class="relative inline-block group">
            <button type="button" class="${labelColor} border-b border-dotted border-current cursor-help bg-transparent p-0 text-left">
              ${safeName}
            </button>
            ${this.renderDebugTagTooltip(description)}
          </div>`
        : `<div class="${labelColor}">${iconHtml}${safeName}</div>`;

    let detailsHtml = '';
    if (card) {
      // A normal table row whose value opens the card below it.
      content = `<button type="button" class="popup-type-toggle flex items-center gap-1 p-0 text-left cursor-pointer" aria-expanded="false" onclick="var open = this.closest('[data-popup-tag]').classList.toggle('popup-type-open'); this.setAttribute('aria-expanded', String(open));">${content}<svg class="popup-type-chevron" viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button>`;
      detailsHtml = `<div class="popup-type-details">${card}</div>`;
    }

    return `
      <div data-popup-tag="${escapeHtml(key)}" data-popup-tag-kind="${isDebug ? 'debug' : 'main'}" class="contents">
        <div class="shrink-0" style="${KeyIcon ? 'padding-left: 1.4em; text-indent: -1.4em;' : ''}">${labelHtml}</div>
        <div class="min-w-0 overflow-ellipsis overflow-hidden${isDebug ? ' font-mono' : ''}${card ? ' popup-type-value' : ''}">
          ${content}
        </div>
        ${detailsHtml}
      </div>`;
  }

  renderProperties(properties, { kind = 'poi' } = {}) {
    const mainCells = [];
    // Keys without an icon go after the ones with one.
    const mainCellsWithoutIcon = [];
    const debugPrimary = [];
    const debugOther = [];
    // Pedestrian/a11y tags that show up on shared paths but don't belong in the
    // normal cycling-lane popup. Keep them on POIs; mappers still see the raw key.
    const poiOnlyTags = new Set(['wheelchair']);

    Object.keys(properties)
      .filter((key) => (this.mapperMode ? true : !key.startsWith('ciclomapa:')))
      .forEach((key) => {
        const untranslatedValue = properties[key];
        // Own properties only, so OSM values like constructor=yes don't match Object.prototype.
        const translatedName = Object.hasOwn(i18n, key) ? i18n[key] : undefined;
        const translatedValue = Object.hasOwn(i18n, untranslatedValue)
          ? i18n[untranslatedValue]
          : undefined;
        const isLinkTag = key === 'website' || key === 'email' || key === 'facebook';
        const hideFromWayMain = kind === 'way' && poiOnlyTags.has(key);

        let content = '';
        let isDebug = false;

        if (hideFromWayMain && !this.mapperMode) {
          return;
        }

        if (isLinkTag) {
          // Sometimes people will not put the http part of the link on OSM,
          // making the browser think the link is a subpage of CicloMapa and
          // adding our domain to the beggining of it.
          const link = String(untranslatedValue).includes('http')
            ? String(untranslatedValue)
            : 'http://' + untranslatedValue;
          const safeLink = escapeHtml(link);
          content = `<a target="_blank" rel="noopener" class="underline" href="${safeLink}">${safeLink}</a>`;
        } else if (hideFromWayMain) {
          content = escapeHtml(String(untranslatedValue));
          isDebug = true;
        } else if (translatedName) {
          content = escapeHtml(String(translatedValue || untranslatedValue));
        } else if (this.mapperMode) {
          content = escapeHtml(String(untranslatedValue));
          isDebug = true;
        } else {
          console.debug('Map tooltip: ignored OSM tag:', key, untranslatedValue);
          return;
        }

        let cellContent = content;
        let note = null;
        let card;
        if (!isDebug && key === 'bicycle_parking') {
          note = Object.hasOwn(BICYCLE_PARKING_TYPES, untranslatedValue)
            ? BICYCLE_PARKING_TYPES[untranslatedValue]
            : null;
          if (note?.label) {
            content = escapeHtml(note.label);
          }
          cellContent = content;
          if (note && (note.illustration || note.text)) {
            card = renderToStaticMarkup(<BikeParkingCard note={note} />);
          }
          if (note?.illustration) {
            const SmallGlyph = note.icon;
            const smallGlyphHtml = renderToStaticMarkup(
              <SmallGlyph
                className="popup-parking-icon"
                style={{
                  display: 'inline-block',
                  width: '1em',
                  height: '1em',
                  marginRight: 0,
                  verticalAlign: '-0.125em',
                }}
              />
            );
            cellContent = `${smallGlyphHtml}${content}`;
          } else if (note?.icon) {
            const ParkingIcon = note.icon;
            const iconHtml =
              typeof ParkingIcon === 'string'
                ? `<span class="popup-parking-icon" style="--parking-icon: url('${ParkingIcon}')" aria-hidden="true"></span>`
                : renderToStaticMarkup(
                    <ParkingIcon
                      className="popup-parking-icon"
                      style={{
                        display: 'inline-block',
                        width: '1em',
                        height: '1em',
                        marginRight: '0.3em',
                        verticalAlign: '-0.125em',
                      }}
                    />
                  );
            cellContent = `${iconHtml}${content}`;
          }
        }

        const cell = this.renderPropertyCell({
          key,
          content: cellContent,
          displayName: isDebug ? key : translatedName || key,
          isDebug,
          description: isDebug ? getOsmDebugTagDescription(key) : undefined,
          card,
        });

        if (!isDebug) {
          if (key === 'bicycle_parking') {
            mainCells.unshift(cell);
            return;
          }
          (Object.hasOwn(TAG_KEY_ICONS, key) ? mainCells : mainCellsWithoutIcon).push(cell);
          return;
        }

        const rank = osmTypologyDebugRank(key);
        if (rank >= 0) {
          debugPrimary.push({ rank, cell });
        } else {
          debugOther.push(cell);
        }
      });

    // Tipo and Coberto change whether someone parks here, so bike parking popups
    // keep those rows even when OSM has no value.
    if (kind === 'poi' && properties.amenity === 'bicycle_parking') {
      const unknownHtml = `<span class="italic opacity-50">${escapeHtml(i18n.unknown)}</span>`;
      if (properties.bicycle_parking == null || String(properties.bicycle_parking).trim() === '') {
        mainCells.unshift(
          this.renderPropertyCell({
            key: 'bicycle_parking',
            content: unknownHtml,
            displayName: i18n.bicycle_parking,
            isDebug: false,
          })
        );
      }
    }

    debugPrimary.sort((a, b) => a.rank - b.rank);
    const primaryCells = debugPrimary.map((item) => item.cell);

    const mapperTagsHtml = this.renderMapperTagsHtml(primaryCells, debugOther);
    // Iconed rows first. The rest fold behind a "Ver mais" toggle, but only when there are iconed rows.
    let rowCells = [...mainCells];
    if (mainCellsWithoutIcon.length > 0 && mainCells.length > 0) {
      rowCells.push(
        `<div class="contents popup-more-group">${mainCellsWithoutIcon.join('')}</div>`,
        `<button type="button" class="popup-more-tags-toggle" aria-expanded="false" onclick="var open = this.closest('.popup-body').classList.toggle('popup-more-tags-open'); this.setAttribute('aria-expanded', String(open));"><span class="popup-more-tags-more">Ver mais<span class="popup-more-tags-count">${mainCellsWithoutIcon.length}</span></span><span class="popup-more-tags-less">Ver menos</span><svg class="popup-more-tags-chevron" viewBox="0 0 16 16" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button>`
      );
    } else {
      rowCells = [...rowCells, ...mainCellsWithoutIcon];
    }
    const rowsHtml =
      rowCells.length > 0
        ? `<div class="${TAG_GRID_CLASS}" style="${TAG_GRID_STYLE}">${rowCells.join('')}</div>`
        : '';
    const mainHtml = rowsHtml ? `<div class="mt-4 text-sm popup-body">${rowsHtml}</div>` : '';

    return { mainHtml, mapperTagsHtml };
  }

  renderMapperTagsHtml(primaryCells, debugOther) {
    if (!this.mapperMode) return '';
    if (primaryCells.length === 0 && debugOther.length === 0) return '';

    const visibleCells = primaryCells.length > 0 ? primaryCells : debugOther;
    const collapsedCells = primaryCells.length > 0 ? debugOther : [];
    const primaryGrid = `<div class="${TAG_GRID_CLASS}" style="${TAG_GRID_STYLE}">${visibleCells.join('')}</div>`;
    const moreBlock =
      collapsedCells.length > 0
        ? `<details class="popup-debug-tags__more">
            <summary class="popup-debug-tags__more-summary">Ver mais (${collapsedCells.length})</summary>
            <div class="${TAG_GRID_CLASS} popup-debug-tags__more-grid" style="${TAG_GRID_STYLE}">${collapsedCells.join('')}</div>
          </details>`
        : '';

    return `${primaryGrid}${moreBlock}`;
  }

  renderMapperLocationActions(coordinates) {
    if (!this.mapperMode || !coordinates || coordinates.length !== 2) return '';
    const [lng, lat] = coordinates;
    const streetViewHref = escapeHtml(buildGoogleStreetViewUrl(lat, lng));
    const mapillaryHref = escapeHtml(buildMapillaryUrl(lat, lng));
    return `<div class="cm-mapper-box__actions">
      <a class="cm-mapper-box__action" target="_blank" rel="noopener" href="${streetViewHref}">
        ${STREET_VIEW_ICON_SVG}
        Street View
      </a>
      <a class="cm-mapper-box__action" target="_blank" rel="noopener" href="${mapillaryHref}">
        ${MAPILLARY_ICON_SVG}
        Mapillary
      </a>
    </div>`;
  }

  renderMapperBox(mapperTagsHtml, coordinates) {
    if (!this.mapperMode) return '';
    const actionsHtml = this.renderMapperLocationActions(coordinates);
    if (!mapperTagsHtml && !actionsHtml) return '';
    return `
      <div class="cm-mapper-box mt-4 text-sm popup-body" data-mapper-box>
        <div class="cm-mapper-box__label">Modo mapeador</div>
        ${mapperTagsHtml}
        ${actionsHtml}
      </div>`;
  }

  renderFeatureDetails(properties, coordinates = null, { kind = 'poi' } = {}) {
    const { mainHtml, mapperTagsHtml } = this.renderProperties(properties, { kind });
    return `${mainHtml}${this.renderMapperBox(mapperTagsHtml, coordinates)}`;
  }

  getSearchResultFooter(
    color = 'white',
    coordinates = null,
    title = '',
    favoriteId = null,
    favMeta = null
  ) {
    if (!coordinates || coordinates.length !== 2) return '';
    const [lng, lat] = coordinates;
    return `
            <div class="popup-footer-outer -mb-6 md:mt-8 mt-5 pt-4 pb-4 rounded-bl-lg rounded-br-lg" >
                <div class="popup-footer-actions flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 px-4">
                    <button type="button" class="popup-action popup-action--primary flex-shrink-0 px-3 py-1.5 text-sm rounded-full whitespace-nowrap"
                        onclick="window.setDestinationFromPopup && window.setDestinationFromPopup(${JSON.stringify(
                          coordinates
                        )})"
                    >
                        ${DIRECTIONS_ICON_SVG}
                        Como chegar
                    </button>
                    ${
                      this.embedMode
                        ? ''
                        : buildFavBtnHtml(lng, lat, title, color, favoriteId, favMeta)
                    }
                    ${
                      ENABLE_COMMENTS
                        ? `
                    <button type="button"
                        class="popup-action flex-shrink-0 px-3 py-1.5 text-sm rounded-full whitespace-nowrap"
                        onclick="document.dispatchEvent(new CustomEvent('ciclomapa-comment-at', { detail: { lng: ${lng}, lat: ${lat} } }));"
                    >
                        ${COMMENT_ICON_SVG}
                        Comentar
                    </button>`
                        : ''
                    }
                </div>
            </div>
        `;
  }

  showSearchResultPopup({
    lng,
    lat,
    title,
    address,
    placeTypes,
    favoriteId,
    placeId,
    areaContext,
  }) {
    const titleHtml = title
      ? escapeHtml(title)
      : '<span class="font-medium italic opacity-50">Local</span>';
    const addressLine = address ? escapeHtml(address) : '';
    const addressBlock = addressLine
      ? `<div class="text-sm break-words opacity-60 leading-snug">${addressLine}</div>`
      : '';

    const iconHtml = renderPlaceTypeIconHtml(placeTypes);

    const favMeta = {
      subtitle: address || '',
      placeTypes: Array.isArray(placeTypes) ? placeTypes : [],
      placeId: placeId || '',
      areaContext: areaContext || '',
    };

    const html = `
            <div class="flex items-start gap-3 mt-2 mb-3">
                <div class="flex-shrink-0 flex items-start justify-center pt-0.5" aria-hidden="true">${iconHtml}</div>
                <div class="flex-1 min-w-0">
                    <div class="text-base md:text-lg font-semibold leading-none tracking-tight break-words">${titleHtml}</div>
                    ${addressBlock}
                </div>
            </div>
            ${this.getSearchResultFooter('white', [lng, lat], title || '', favoriteId ?? null, favMeta)}
        `;

    this.searchResultPopup.setLngLat([lng, lat]).setHTML(html).addTo(this.map);
  }

  hideSearchResultPopup() {
    try {
      this.searchResultPopup.remove();
    } catch (e) {
      /* already removed */
    }
  }

  /** Footer for map feature popups (POI, cycleway, …). Favorite control lives only in {@link getSearchResultFooter}. */
  getFooter(osmUrl, coordinates = null) {
    return `
            <div class="popup-footer-outer -mb-6 md:mt-5 mt-4 pt-2 pb-4 rounded-bl-lg rounded-br-lg" >
                <div class="popup-footer-actions flex flex-nowrap gap-1.5 overflow-x-auto pb-0.5 px-4">
                ${
                  (coordinates &&
                    `
                    <button type="button" class="popup-action popup-action--primary flex-shrink-0 px-3 py-1.5 text-sm rounded-full whitespace-nowrap"
                        onclick="window.setDestinationFromPopup && window.setDestinationFromPopup(${JSON.stringify(coordinates)})"
                    >
                        ${DIRECTIONS_ICON_SVG}
                        Como chegar
                    </button>
                `) ||
                  ''
                }

                <button type="button" class="popup-action flex-shrink-0 px-3 py-1.5 text-sm rounded-full whitespace-nowrap"
                    data-osm-url="${escapeHtml(osmUrl)}"
                    onclick="document.dispatchEvent(new CustomEvent('openEditMapFromPopup', { detail: this.dataset.osmUrl }))"
                >
                    ${EDIT_ICON_SVG}
                    Editar
                </button>

                ${
                  ENABLE_COMMENTS
                    ? `
                <a  href="#"
                    class="popup-action flex-shrink-0 px-3 py-1.5 text-sm rounded-full whitespace-nowrap"
                    onClick="document.dispatchEvent(new Event('newComment'));"
                >
                    ${COMMENT_ICON_SVG}
                    Comentar
                </a>`
                    : ''
                }
                </div>
            </div>
        `;
  }

  showCommentPopup(e) {
    const coords = e.features[0].geometry.coordinates.slice();
    const properties = e.features[0].properties;
    // Arrays and objects get serialized by Mapbox.
    const tags = properties.tags ? JSON.parse(properties.tags).filter((t) => t !== 'Outros') : [];
    const tagsHtml =
      tags.length > 0
        ? `<div class="flex flex-wrap gap-1.5 mt-3">${tags
            .map(
              (t) => `
                    <div
                        class="inline-flex items-center py-0 px-2 rounded-full font-semibold tracking-wide"
                        style="background-color: var(--popup-text-color); color: var(--popup-text-color-on-primary);"
                    >
                        ${escapeHtml(t)}
                    </div>`
            )
            .join('')}</div>`
        : '';
    const when = formatTimeAgo(properties.createdAt, { capitalizeFirstLetter: true });

    const html = `
            <div>
                ${tagsHtml}
                <div class="mt-2 text-sm leading-snug break-words">
                    ${escapeHtml(properties.text)}
                </div>
                <div class="mt-4 text-sm opacity-70 leading-snug">
                    ${when ? `<div>${when}</div>` : ''}
                    <div class="mt-1">
                        Comentário enviado por alguém no CicloMapa para ajudar a melhorar o
                        mapeamento neste ponto. Não é uma edição do OpenStreetMap: o mapa em si
                        só muda quando alguém edita o OSM.
                    </div>
                </div>
            </div>
        `;

    this.commentPopup.setLngLat(coords).setHTML(html).addTo(this.map);
    // Disabled while we probably don't really need it
    // this.attachMobileActiveHandler(this.commentPopup);
  }

  showPOIPopup(e, iconSrc, poiType) {
    const coords = e.lngLat;
    const properties = e.features[0].properties;
    const osmUrl = `https://www.openstreetmap.org/${properties['@id'] || properties.id}`;

    if (this.debugMode) {
      console.debug('POI popup properties:', properties);
    }

    if (this.poiAddressAbortController) {
      this.poiAddressAbortController.abort();
    }
    this.poiAddressAbortController = new AbortController();
    const addressSignal = this.poiAddressAbortController.signal;
    const addressRequestId = ++this.poiAddressRequestId;

    const addressFromOsm = formatAddressLineFromOsmProperties(properties);
    const propertiesForGrid = omitAddressTagsForDetailGrid(properties);

    const poiTypeMapFallback = {
      'poi-bikeshop': 'Oficina/loja (sem nome)',
      'poi-rental': 'Estação de bicicleta (sem nome)',
    };

    const titleHtml = properties.name
      ? escapeHtml(properties.name)
      : poiType === 'poi-bikeparking'
        ? '<span>Bicicletário/paraciclo</span>'
        : `<span class="font-medium italic opacity-50">${poiTypeMapFallback[poiType]}</span>`;

    const addressClassesBase = 'text-sm break-words opacity-60 leading-snug';
    const addressAttrs = addressFromOsm
      ? 'data-poi-address-slot'
      : 'data-poi-address-slot data-poi-address-pending aria-busy="true" aria-label="Carregando endereço"';
    const addressInner = addressFromOsm
      ? escapeHtml(addressFromOsm)
      : `<span class="poi-popup-address-skeleton" aria-hidden="true">
              <span class="poi-popup-address-skeleton__line"></span>
              <span class="poi-popup-address-skeleton__line"></span>
            </span>`;

    let html = `
            <div class="flex items-start space-x-3 mt-2 mb-3">
                <img src="${iconSrc}" class="w-9 h-9 md:w-10 md:h-10 flex-shrink-0 mt-0.5 md:mt-1 object-contain" alt="" />
                <div class="flex-1 min-w-0">
                    <div class="text-base md:text-lg font-semibold leading-none tracking-tight break-words">${titleHtml}</div>
                    <div class="${addressClassesBase}" ${addressAttrs}>${addressInner}</div>
                </div>
            </div>

            ${this.renderFeatureDetails(propertiesForGrid, [coords.lng, coords.lat], {
              kind: 'poi',
            })}

            ${this.getFooter(osmUrl, [coords.lng, coords.lat])}
        `;

    this.poiPopup.setLngLat(coords).setHTML(html).addTo(this.map);

    if (!addressFromOsm) {
      reverseNominatimAddress(coords.lat, coords.lng, {
        signal: addressSignal,
        selectedAreaLabel: this.selectedAreaLabel,
      })
        .then((line) => {
          if (addressRequestId !== this.poiAddressRequestId) return;
          const el = this.poiPopup.getElement()?.querySelector('[data-poi-address-slot]');
          if (!el) return;
          if (line) {
            el.textContent = line;
            el.classList.remove('poi-popup-header__address--pending');
            el.removeAttribute('data-poi-address-pending');
            el.removeAttribute('aria-busy');
            el.removeAttribute('aria-label');
          } else {
            el.remove();
          }
        })
        .catch((err) => {
          if (err.name === 'AbortError') return;
          console.debug('POI address (Nominatim) failed:', err);
          if (addressRequestId !== this.poiAddressRequestId) return;
          this.poiPopup.getElement()?.querySelector('[data-poi-address-pending]')?.remove();
        });
    }
    // Disabeld while we probably don't really need it
    // this.attachMobileActiveHandler(this.poiPopup);

    Analytics.event('view_item', {
      items: [
        {
          item_name: `${poiType} - ${properties.name}`,
          item_variant: poiType,
          item_category: 'map data',
        },
      ],
    });
  }

  applyCyclewayPopupTheme(layer) {
    const el = document.querySelector('.popup-big.mapboxgl-popup');
    if (!el) return;

    // Overlay layers like Não pareados are #111 with no textColor. Painting the
    // whole card with that color leaves black-on-black type.
    if (layer.onlyDebug) {
      el.style.removeProperty('--popup-bg-color');
      el.style.removeProperty('--popup-text-color');
      el.style.removeProperty('--popup-text-color-on-primary');
      return;
    }

    const bg = layer.style?.lineColor;
    const text = layer.style?.textColor || contrastingTextOn(bg);
    el.style.setProperty('--popup-bg-color', bg);
    el.style.setProperty('--popup-text-color-on-primary', bg);
    el.style.setProperty('--popup-text-color', text);
  }

  showCyclewayPopup(e, layer) {
    const coords = e.lngLat;
    const properties = e.features[0].properties;
    const osmUrl = `https://www.openstreetmap.org/${properties.id}`;
    const bgClass = layer.id;
    const feature = e.features[0];
    this.selectedCycleway = feature.id;
    this.selectedCyclewayFeatureState = feature.source
      ? {
          source: feature.source,
          ...(feature.sourceLayer ? { sourceLayer: feature.sourceLayer } : {}),
          id: feature.id,
        }
      : {
          source: PMTILES_SOURCE_ID,
          sourceLayer: PMTILES_SOURCE_LAYER,
          id: feature.id,
        };

    if (this.previousCyclewayLayerClass) {
      this.cyclewayPopup.removeClassName(this.previousCyclewayLayerClass);
    }
    this.previousCyclewayLayerClass = bgClass;

    const chipBg = layer.onlyDebug
      ? layer.style?.lineColor || 'var(--popup-text-color)'
      : 'var(--popup-text-color)';
    const chipFg = layer.onlyDebug
      ? contrastingTextOn(layer.style?.lineColor)
      : 'var(--popup-bg-color)';

    let html = `
            <div>
                
                <div class="relative inline-block mt-3 group">
                    <div
                        class="inline-flex items-center py-0 px-2 rounded-full font-semibold tracking-wide cursor-pointer"
                        style="background-color: ${chipBg}; color: ${chipFg};"
                    >
                        ${layer.name}
                    </div>
                    ${
                      layer.description
                        ? `
                        <div class="absolute bottom-full left-1/2 transform -translate-x-1/2 mb-2 px-3 py-2 bg-gray-900 text-white text-xs font-normal rounded-lg shadow-lg opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none w-64 z-10">
                            ${layer.description}
                            <div class="absolute top-full left-1/2 transform -translate-x-1/2 w-0 h-0 border-l-4 border-r-4 border-t-4 border-transparent border-t-gray-900"></div>
                        </div>
                    `
                        : ''
                    }
                </div>

                <div class="md:text-2xl text-lg mt-2 md:mb-5 mb-3 tracking-tight">
                    ${
                      properties.name
                        ? escapeHtml(properties.name)
                        : '<span class="italic opacity-50">Via sem nome</span>'
                    }
                </div>

                ${this.renderFeatureDetails(properties, [coords.lng, coords.lat], {
                  kind: 'way',
                })}

                ${this.getFooter(osmUrl, [coords.lng, coords.lat])}
            </div>
        `;

    this.cyclewayPopup.setLngLat(coords).setHTML(html).addTo(this.map);
    this.cyclewayPopup.addClassName(bgClass);
    // Disabeld while we probably don't really need it
    // this.attachMobileActiveHandler(this.cyclewayPopup);

    this.applyCyclewayPopupTheme(layer);

    // document.querySelector('.mapboxgl-popup-content').style.backgroundColor = layer.style.lineColor;
    // document.querySelector('.mapboxgl-popup-tip').style.borderTopColor = layer.style.lineColor;
    // document.querySelector('.mapboxgl-popup-tip').style.borderBottomColor = layer.style.lineColor;
    // document.querySelector('.mapboxgl-popup-content').style.color = layer.style.textColor;
    // document.querySelector('.mapboxgl-popup-close-button').style.color = layer.style.textColor;

    Analytics.event('view_item', {
      items: [
        {
          item_name: `${layer.name} - ${properties.name}`,
          item_variant: layer.name,
          item_category: 'map data',
        },
      ],
    });
  }

  hidePopup() {
    this.cyclewayPopup.removeClassName(this.previousCyclewayLayerClass);
    this.previousCyclewayLayerClass = null;

    this.cyclewayPopup.remove();
  }

  // Route tooltip methods
  createRouteTooltipHTML(route, routeIndex, selectedRouteIndex = null) {
    const routeScore = route.score || null;
    const routeScoreClass = route.scoreClass || null;

    // const stateClass = this.getTooltipStateClass(routeIndex, selectedRouteIndex);
    const stateVariables = this.getTooltipStateVariables(routeIndex, selectedRouteIndex);

    const baseClasses =
      'px-2 py-1 text-sm text-xs font-medium shadow-lg cursor-pointer transition-all duration-200 max-w-[200px]';

    return `
            <div class="route-tooltip-content" style="--popup-bg-color: ${stateVariables.bgColor}; --popup-text-color: ${stateVariables.textColor}">
                <div class="${baseClasses}" data-route-index="${routeIndex}">
                    <div class="flex items-center space-x-2">
                        ${
                          routeScore !== null
                            ? `
                            <div class="${routeScoreClass} px-1 py-0.5 text-xs font-mono rounded" style="color: white">
                                ${routeScore}
                            </div>
                        `
                            : ''
                        }
                        ${
                          IS_MOBILE
                            ? ''
                            : `
                            <div class="flex flex-col">
                                <span class="font-semibold">${formatDistance(route.distance)}</span>
                                <span class="text-gray-500">${formatDuration(route.duration)}</span>
                            </div>
                        `
                        }
                    </div>
                </div>
            </div>
        `;
  }

  getTooltipStateVariables(routeIndex, selectedRouteIndex) {
    // Selected route
    if (selectedRouteIndex === routeIndex) {
      return {
        bgColor: this.isDarkMode ? '#ffffff' : '#000000',
        textColor: this.isDarkMode ? '#000000' : '#ffffff',
      };
    }

    // Unselected route
    if (selectedRouteIndex !== null) {
      return {
        bgColor: this.isDarkMode ? '#000000' : '#f5f5f5',
        textColor: this.isDarkMode ? '#d1d1d1' : '#525252',
      };
    }
    return { bgColor: 'inherit', textColor: 'inherit' };
  }

  updateRouteTooltips(directions, onRouteSelected, selectedRouteIndex = null) {
    // Clear existing route tooltips
    this.clearRouteTooltips();

    if (directions && directions.routes && directions.routes.length > 0) {
      directions.routes.forEach((route) => {
        if (!route.geometry || route.geometry.type !== 'LineString') {
          return;
        }

        console.debug('updateRouteTooltips - route', route, route.sortedIndex);

        // Calculate midpoint of the route
        const coordinates = route.geometry.coordinates;
        const percentageSlot = (route.sortedIndex + 1) / (directions.routes.length + 1);
        const midPoint = coordinates[Math.floor(coordinates.length * percentageSlot)];

        // Create popup for this route
        const popup = new mapboxgl.Popup({
          closeButton: false,
          closeOnClick: false,
          closeOnMove: false,
          className: 'route-tooltip-popup',
        })
          .setLngLat(midPoint)
          .setHTML(this.createRouteTooltipHTML(route, route.sortedIndex, selectedRouteIndex))
          .addTo(this.map);

        // Add click handler to the popup content
        popup.getElement().addEventListener('click', (e) => {
          e.stopPropagation();
          if (onRouteSelected) {
            onRouteSelected(route.sortedIndex);
          }
        });

        // Store popup reference for cleanup
        this.routeTooltips.push(popup);
      });

      // Update tooltip states after creation
      this.updateTooltipStates(selectedRouteIndex);
    }
  }

  updateTooltipStates(selectedRouteIndex) {
    if (!this.routeTooltips) return;

    this.routeTooltips.forEach((popup, index) => {
      const contentDiv = popup.getElement();
      if (contentDiv) {
        const stateVariables = this.getTooltipStateVariables(index, selectedRouteIndex);
        contentDiv.style.setProperty('--popup-bg-color', stateVariables.bgColor);
        contentDiv.style.setProperty('--popup-text-color-on-primary', stateVariables.bgColor);
        contentDiv.style.setProperty('--popup-text-color', stateVariables.textColor);
      }
    });
  }

  updateTooltipSelectedState(selectedRouteIndex) {
    this.updateTooltipStates(selectedRouteIndex);
  }

  clearRouteTooltips() {
    this.routeTooltips.forEach((popup) => popup.remove());
    this.routeTooltips = [];
  }

  closeAllPopups() {
    this.poiAddressAbortController?.abort();
    this.poiAddressAbortController = null;
    this.cyclewayPopup.remove();
    this.commentPopup.remove();
    this.poiPopup.remove();
    this.hideSearchResultPopup();
  }

  destroy() {
    document.removeEventListener('keydown', this._onKeyDown);
    this.closeAllPopups();
    this.clearRouteTooltips();
  }
}

export default MapPopups;
