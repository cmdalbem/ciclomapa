/* eslint-disable no-loop-func */
import osmtogeojson from 'osmtogeojson';

import { appNotification } from './antdNotification';

import {
  DEFAULT_BORDER_WIDTH,
  OVERPASS_SERVERS,
  AREA_ID_OVERRIDES,
  ENABLE_BOUNDARY_LAYER,
  OUTRAS_VIAS_LAYER_NAMES,
} from './config/constants.js';
import { API_TYPES, trackCall } from './dev/apiTracker.js';
import { slugify } from './utils/utils.js';

import {
  DEFAULT_LAYERS_VERSION,
  getLayersDefinition,
  LAYERS_VERSION_DIFF_LAYER,
} from './config/layersCatalog.js';

// Browsers forbid setting User-Agent on fetch; Referer is enough for OSM etiquette here.
const OSM_FETCH_HEADERS = {
  Accept: 'application/json',
};

class OSMController {
  static async searchNominatim(query, options = {}) {
    const {
      limit = 10,
      addressdetails = 1,
      format = 'json',
      featureType,
      acceptLanguage,
      countrycodes,
      layer,
      bounded,
      viewbox,
      ...extraParams
    } = options;

    const url = new URL('https://nominatim.openstreetmap.org/search');
    url.searchParams.set('format', format);
    url.searchParams.set('q', query);
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('addressdetails', String(addressdetails));
    if (featureType) {
      url.searchParams.set('featureType', String(featureType));
    }
    if (acceptLanguage) {
      url.searchParams.set('accept-language', String(acceptLanguage));
    }
    if (countrycodes) {
      const value = Array.isArray(countrycodes) ? countrycodes.join(',') : String(countrycodes);
      url.searchParams.set('countrycodes', value);
    }
    if (layer) {
      const value = Array.isArray(layer) ? layer.join(',') : String(layer);
      url.searchParams.set('layer', value);
    }
    if (bounded !== undefined) {
      url.searchParams.set('bounded', String(bounded ? 1 : 0));
    }
    if (viewbox) {
      const value = Array.isArray(viewbox) ? viewbox.join(',') : String(viewbox);
      url.searchParams.set('viewbox', value);
    }
    Object.entries(extraParams).forEach(([key, value]) => {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    });

    trackCall({ api: API_TYPES.NOMINATIM_SEARCH, details: query });

    const response = await fetch(url.toString(), {
      headers: OSM_FETCH_HEADERS,
    });
    if (!response.ok) {
      throw new Error(`Nominatim search failed (${response.status})`);
    }
    return response.json();
  }

  static normalizeAreaNameFromNominatimDisplayName(displayName) {
    if (!displayName) return '';
    const parts = displayName
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length <= 3) return parts.join(', ');
    return parts.slice(0, 3).join(', ');
  }

  static normalizeAreaNameFromNominatimResult(result) {
    if (!result || typeof result !== 'object') return '';

    const address = result.address || {};
    const city =
      address.city ||
      address.municipality ||
      address.town ||
      address.village ||
      address.county ||
      result.name ||
      '';
    const state = address.state || address.state_district || '';
    const country = address.country || '';

    const parts = [city, state, country].map((p) => String(p).trim()).filter(Boolean);
    if (parts.length > 0) return parts.join(', ');

    return OSMController.normalizeAreaNameFromNominatimDisplayName(result.display_name);
  }

  // getQuery() converts our CicloMapa layers filter syntax to the OSM Overpass query syntax
  // Example:
  //      "filters": [
  //          [["highway","track"],["bicycle","designated"]],
  //          [["highway","track"],["bicycle","yes"]],
  //          [["highway","path"],["bicycle","designated"]],
  //          [["highway","path"],["bicycle","yes"]]
  //      ],
  //
  //  ...becomes:
  //
  //      way["highway"="track"]["bicycle"="designated"](area.a);
  //      way["highway"="track"]["bicycle"="yes"](area.a);
  //      way["highway"="path"]["bicycle"="designated"](area.a);
  //      way["highway"="path"]["bicycle"="yes"](area.a);
  static getQuery(constraints) {
    const bbox = constraints.bbox;
    const areaId = constraints.areaId;

    if (constraints.boundaryOnly) {
      return `
            [out:json][timeout:120];
            area(${areaId})->.a;
            nwr(pivot.a)->.citybnd;
            (.citybnd;>;);
            out geom;
        `;
    }

    const filteredLayers = getLayersDefinition(
      constraints.layersVersion || DEFAULT_LAYERS_VERSION
    ).filter((l) => {
      if (!l.filters) return false;
      if (l.onlyDebug) return false;
      if (OUTRAS_VIAS_LAYER_NAMES.has(l.name)) return false;
      return true;
    });

    const body = filteredLayers
      .map((l) =>
        (l.type === 'poi' ? ['node', 'way'] : ['way'])
          .map((element) =>
            l.filters
              .map(
                (f) =>
                  element +
                  (typeof f[0] === 'string'
                    ? `["${f[0]}"="${f[1]}"]`
                    : f.map((f_inner) => `["${f_inner[0]}"="${f_inner[1]}"]`).join('')) +
                  (bbox ? `(${bbox});\n` : `(area.a);\n`)
              )
              .join('')
          )
          .join('')
      )
      .join('');

    const boundaryQuery =
      !bbox && ENABLE_BOUNDARY_LAYER
        ? `
                nwr(pivot.a)->.citybnd;
                (.citybnd;>;);
                out geom;
            `
        : '';

    return `
            [out:json][timeout:500];
            ${!bbox && `area(${areaId})->.a;`}
            ${boundaryQuery}
            (
                ${body}
            );
            out body geom;
        `;
  }

  static getLayers(isDarkMode, isDebugMode, layersVersion, mapperMode = false) {
    let layers = getLayersDefinition(layersVersion).map((layer) => ({
      ...layer,
      style: layer.style ? { ...layer.style } : undefined,
    }));

    const includeMapperLayers = Boolean(isDebugMode || mapperMode);

    if (includeMapperLayers) {
      layers = [
        {
          ...LAYERS_VERSION_DIFF_LAYER,
          style: { ...LAYERS_VERSION_DIFF_LAYER.style },
        },
        ...layers,
      ];
    }

    layers.forEach((l) => {
      // Generate an ID based on name
      l.id = slugify(l.name);

      // Omitted values
      l.isActive = l.isActive !== undefined ? l.isActive : true;
      l.type = l.type || 'way';
      if (l.style) {
        if (isDarkMode) {
          l.style.lineColor = l.style.lineColorDark ? l.style.lineColorDark : l.style.lineColor;
          l.style.textColor = l.style.textColorDark ? l.style.textColorDark : l.style.textColor;
        }

        l.style.lineStyle = l.style.lineStyle || 'solid';

        if (l.style.borderColor) {
          l.style.borderStyle = l.style.borderStyle || 'solid';
          l.style.borderWidth = l.style.borderWidth || DEFAULT_BORDER_WIDTH;
        }
      }
    });

    if (!includeMapperLayers) {
      layers = layers.filter((l) => !l.onlyDebug || (l.onlyDebug && l.onlyDebug === false));
    }

    return layers;
  }

  static getAreaId(areaName) {
    return new Promise((resolve, reject) => {
      const overriden = AREA_ID_OVERRIDES[areaName];
      if (overriden) {
        resolve(overriden);
      } else {
        OSMController.searchNominatim(areaName, { limit: 10, addressdetails: 0 })
          .then((nominatimData) => {
            console.debug('nominatimData', nominatimData);

            if (nominatimData.length > 0) {
              // This tries to replicate the behavior of the "geocodeArea" filter on Overpass Turbo.
              // Gets the first 'relation' result from Nomatim and extract its corresponding area.
              // Source: https://wiki.openstreetmap.org/wiki/Overpass_API/Overpass_QL#By_area_.28area.29
              let osmId;
              for (let i = 0; i < nominatimData.length && osmId === undefined; i++) {
                console.log('nominatimData[i]', nominatimData[i]);
                if (nominatimData[i].osm_type === 'relation') {
                  osmId = nominatimData[i].osm_id;
                }
              }
              // Fallback if there's no relation in search results. Not sure if it's needed, but just in case.
              if (!osmId) {
                osmId = nominatimData[0].osm_id;
              }

              let areaId = 3600000000 + osmId;

              resolve(areaId);
            } else {
              reject(new Error('Area not found'));
            }
          })
          .catch((e) => {
            console.error('Deu erro! Saca só:', e);
            appNotification.error({
              title: 'Erro',
              description: 'Ops, erro na API do Nominatim. Abra o console para ver mais detalhes.',
            });

            reject(e);
          });
      }
    });
  }

  static getData(constraints) {
    let isAborted = false;
    let settled = false;
    const serverControllers = [];
    let settle = () => {};

    const promise = new Promise((resolve, reject) => {
      settle = (kind, value) => {
        if (settled) return;
        settled = true;
        if (kind === 'resolve') resolve(value);
        else reject(value);
      };

      this.getAreaId(constraints.area)
        .then((areaId) => {
          if (isAborted) {
            settle('reject', new Error('Request aborted'));
            return;
          }

          const query = OSMController.getQuery({
            areaId,
            areaName: constraints.area,
            boundaryOnly: constraints.boundaryOnly,
          });
          console.debug('generated query: ', query);

          const encodedQuery = encodeURI(query);

          trackCall({ api: API_TYPES.OVERPASS, details: constraints.area });

          let pending = OVERPASS_SERVERS.length;
          let resolved = false;

          const finishAttempt = ({ empty } = {}) => {
            if (isAborted || settled || resolved) return;
            pending -= 1;
            if (pending > 0) return;
            if (!empty) {
              console.warn(
                `All Overpass servers failed or returned empty for "${constraints.area}"`
              );
            } else {
              console.debug('All Overpass servers returned empty.');
            }
            settle('resolve', { geoJson: null });
          };

          OVERPASS_SERVERS.forEach((server, i) => {
            const endpoint = server + '?data=' + encodedQuery;
            const controller = new AbortController();
            serverControllers[i] = controller;

            console.debug(`[SERVER #${i}] ${server}`);

            fetch(endpoint, {
              signal: controller.signal,
              headers: OSM_FETCH_HEADERS,
            })
              .then(async (response) => {
                if (!response.ok) {
                  // Overpass often returns HTML error bodies (busy / timeout / rate limit).
                  const body = (await response.text().catch(() => '')).slice(0, 240);
                  throw new Error(
                    `Overpass HTTP ${response.status} ${response.statusText}${body ? `: ${body}` : ''}`
                  );
                }
                return response.json();
              })
              .then((data) => {
                if (isAborted || settled || resolved) {
                  return;
                }

                if (data.elements && data.elements.length > 0) {
                  console.debug(`[SERVER #${i}] Success!`);
                  resolved = true;
                  serverControllers.forEach((c, r) => {
                    if (r !== i) {
                      console.debug(`[SERVER #${r}] Aborting`);
                      c.abort();
                    }
                  });

                  console.debug('osm data: ', data);

                  const geoJson = osmtogeojson(
                    { elements: data.elements },
                    { flatProperties: true }
                  );

                  console.debug('converted to geoJSON: ', geoJson);

                  settle('resolve', {
                    geoJson: geoJson,
                  });
                } else {
                  console.debug(`[SERVER #${i}] Empty result`);
                  finishAttempt({ empty: true });
                }
              })
              .catch((e) => {
                if (isAborted || settled || resolved) {
                  return;
                }
                // Per-server busy/timeouts (and stray AbortErrors) are expected while
                // we race fallbacks. Don't console.error: Sentry captureConsole
                // treats those as app errors.
                if (e.name !== 'AbortError') {
                  console.debug(`[SERVER #${i}] ${e.message || e}`);
                }
                finishAttempt();
              });
          });
        })
        .catch((e) => {
          if (isAborted) {
            settle('reject', new Error('Request aborted'));
            return;
          }
          console.error(e);
          settle('reject', e);
        });
    });

    promise.abort = () => {
      console.debug('OSM request aborted');
      isAborted = true;
      serverControllers.forEach((controller) => controller?.abort());
      settle('reject', new Error('Request aborted'));
    };

    return promise;
  }
}

export default OSMController;
