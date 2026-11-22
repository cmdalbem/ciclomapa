import pako from 'pako';
// import { gzip } from 'zlib';

import turfLength from '@turf/length';
import turfLineOverlap from '@turf/line-overlap';
import { IS_MOBILE, LENGTH_COUNTED_LAYER_IDS } from '../config/constants.js';
import {
  DEFAULT_PARALLEL_DEDUPE_ENGINE,
  getParallelDedupeEngine,
  resolveParallelDedupeEngineId,
} from './parallelDedupeEngines/engineTypes.js';
import {
  applyDualMappedCycleways,
  applyOppositeOnewayLanes,
  applyOverlappingDedicatedCycleways,
} from './parallelDedupeEngines/dual_mapped.js';
import { tagSalvadorHallInventory } from '../config/hallOverlays.js';

export function gzipDecompress(data) {
  return JSON.parse(pako.inflate(data), { to: 'string' });
}

export function gzipCompress(data) {
  const compressed = pako.deflate(JSON.stringify(data), { to: 'string' });

  // Test if compression went OK
  // const decompressed = JSON.parse(pako.inflate(compressed), { to: 'string' });
  // console.log(decompressed);

  return compressed;
}

export function cleanUpOSMTags(data) {
  data.features.forEach((feature) => {
    Object.keys(feature.properties).forEach((propertyKey) => {
      if (propertyKey !== 'id' && propertyKey !== 'name' && propertyKey !== 'type')
        delete feature.properties[propertyKey];
    });
  });
}

export function cleanUpInternalTags(data) {
  data.features.forEach((feature) => {
    Object.keys(feature.properties).forEach((propertyKey) => {
      if (propertyKey.includes('ciclomapa')) {
        delete feature.properties[propertyKey];
      }
    });
  });
}

function layerHitsExcept(properties, except) {
  if (!except || except.length === 0) return false;
  return except.some((pair) => properties[pair[0]] === pair[1]);
}

export function computeTypologies(data, layers) {
  const DEBUG = false;

  if (!data || !data.features || data.features.length === 0 || !layers) {
    console.error('computeTypologies(): missing parameters');
    return data;
  }

  data.features.forEach((feature) => {
    if (DEBUG) {
      console.debug(`${feature.properties.id} (${feature.properties.name})`);
    }

    if (!feature.properties.type) {
      // Reverse layers orders so the most important ones override less important ones.
      //   Slice is used here to don't destructively reverse the original array.
      layers
        .slice()
        .reverse()
        .filter((l) => !!l.filters)
        .forEach((layer) => {
          let match = false;
          layer.filters.forEach((filter) => {
            let partsToMatch;
            if (typeof filter[0] === 'object') {
              partsToMatch = [false, false];
            } else {
              partsToMatch = [false];
            }

            Object.keys(feature.properties).forEach((propertyKey) => {
              if (typeof filter[0] === 'object') {
                if (
                  propertyKey === filter[0][0] &&
                  feature.properties[propertyKey] === filter[0][1]
                ) {
                  partsToMatch[0] = true;
                }

                if (
                  propertyKey === filter[1][0] &&
                  feature.properties[propertyKey] === filter[1][1]
                ) {
                  partsToMatch[1] = true;
                }
              } else {
                if (propertyKey === filter[0] && feature.properties[propertyKey] === filter[1]) {
                  partsToMatch[0] = true;
                }
              }
            });

            // Two-part filters (e.g. highway + segregated) need both parts to match.
            const isCompound = typeof filter[0] === 'object';
            if (isCompound ? partsToMatch[0] && partsToMatch[1] : partsToMatch[0]) {
              match = true;
            }

            // console.debug(`.  .  ${filter} ${match ? '✓' : ''}`);
          });

          if (match && layerHitsExcept(feature.properties, layer.except)) {
            match = false;
          }

          if (match) {
            // "Proibido" layer should have priority over the rest
            if (!feature.properties.type || feature.properties.type !== 'Proibido') {
              feature.properties.type = layer.name;
            }
          }

          if (DEBUG && match) {
            console.debug(`.  ${layer.name}`);
          }
        });
    }
  });

  return data;
}

const CUIABA_HALL_PROP = 'ciclomapa:cuiaba_hall';
const CUIABA_HALL_COUNTED_TYPES = new Set(['Ciclovia', 'Ciclofaixa']);
// Semob Apr 2024 inventory + the Contorno Leste announcement. Name match only.
const CUIABA_HALL_LIST_NEEDLES = [
  'vuolo',
  'tancredo',
  'avenida do cpa',
  'ciclovia avenida do cpa',
  'das torres',
  'tatsumi',
  'koga',
  'ciclovia v2',
  'avenida v-2',
  'avenida v2',
  'emanuel pinheiro',
  'palmiro',
  'erico',
  'preza',
  'rui barbosa',
  'orla do porto',
  'manoel jose de arruda',
  'parque do barbado',
  'arquimedes',
  'estrada do moinho',
  'elder candia',
  'helder candia',
  'ciriaco candia',
  'mt-010',
  'mt 010',
  'parque das aguas',
  'parque da aguas',
  'dante',
  'trabalhador',
];
const CUIABA_HALL_ANNOUNCED_NEEDLES = ['contorno leste'];

function foldHallText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function cuiabaHallBlob(properties) {
  if (!properties) return '';
  return foldHallText(
    [properties.name, properties.street, properties['addr:street'], properties.ref]
      .filter(Boolean)
      .join(' | ')
  );
}

function hallNeedlesHit(blob, needles) {
  return needles.some((n) => blob.includes(n));
}

export function isCuiabaHallLocation(location) {
  return foldHallText(location).includes('cuiaba');
}

/** Temporary Cuiabá overlay: tag OSM ways that look like Semob's named inventory. */
export function tagCuiabaHallInventory(geoJson, location) {
  if (!geoJson?.features?.length) return geoJson;
  const inCuiaba = isCuiabaHallLocation(location);
  for (const feature of geoJson.features) {
    const properties = feature.properties;
    if (!properties) continue;
    delete properties[CUIABA_HALL_PROP];
    if (!inCuiaba) continue;
    const blob = cuiabaHallBlob(properties);
    if (hallNeedlesHit(blob, CUIABA_HALL_ANNOUNCED_NEEDLES)) {
      properties[CUIABA_HALL_PROP] = 'announced';
    } else if (hallNeedlesHit(blob, CUIABA_HALL_LIST_NEEDLES)) {
      properties[CUIABA_HALL_PROP] = 'list';
    } else if (CUIABA_HALL_COUNTED_TYPES.has(properties.type)) {
      properties[CUIABA_HALL_PROP] = 'extra';
    }
  }
  return geoJson;
}

export function tagHallInventories(geoJson, location) {
  tagCuiabaHallInventory(geoJson, location);
  tagSalvadorHallInventory(geoJson, location);
  return geoJson;
}

Math.toRadians = function (degrees) {
  return (degrees * Math.PI) / 180;
};

Math.toDegrees = function (radians) {
  return (radians * 180) / Math.PI;
};

Math.toPositiveAngle = function (degrees) {
  if (degrees < 0) return degrees + 360;
  else return degrees;
};

Math.angleToVector = function (degrees) {
  const radians = Math.toRadians(degrees);
  const x = Math.cos(radians);
  const y = Math.sin(radians);
  return [x, y];
};

export function angleBetweenPoints(p1, p2) {
  const radians = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
  return Math.toDegrees(radians);
}

export function averageOfAngles(angles) {
  let x = 0;
  let y = 0;
  angles.forEach((a) => {
    let radians = Math.toRadians(a);
    x += Math.cos(radians);
    y += Math.sin(radians);
  });

  const avgRadians = Math.atan2(y, x);
  const avgDegrees = Math.toDegrees(avgRadians);
  // const avgPositiveDegrees = Math.toPositiveAngle(avgDegrees);

  return avgDegrees;
}

export function angleToEmojiDirection(angle) {
  let char;

  angle = Math.toPositiveAngle(angle);

  if (angle > 0 && angle <= 22) {
    char = '➡️';
  } else if (angle > 22 && angle <= 67) {
    char = '↗️';
  } else if (angle > 67 && angle <= 112) {
    char = '⬆️';
  } else if (angle > 112 && angle <= 157) {
    char = '↖️';
  } else if (angle > 157 && angle <= 202) {
    char = '⬅️';
  } else if (angle > 202 && angle <= 247) {
    char = '↙️';
  } else if (angle > 247 && angle <= 292) {
    char = '⬇️';
  } else if (angle > 292 && angle <= 337) {
    char = '↘️';
  } else if (angle > 337 && angle <= 360) {
    char = '↘️';
  }

  return char;
}

const MIN_GROUP_SIDE_RATIO = 0.5;

export function calculateLayersLengths(
  geoJson,
  layers,
  strategy,
  poiOnly = false,
  parallelDedupeEngine = DEFAULT_PARALLEL_DEDUPE_ENGINE
) {
  // Length math is skipped on mobile (heavy); callers treat an empty result as "no fresh lengths".
  // Still classify typologies so route coverage and cached geoJson keep feature.properties.type.
  // poiOnly still counts points: that part is cheap, and saved lengths have come back as 0.
  if (IS_MOBILE && !poiOnly) {
    computeTypologies(geoJson, layers);
    return {};
  }

  let lengths = {};
  const engineId = resolveParallelDedupeEngineId(parallelDedupeEngine);
  const geoJsonWithTypes = computeTypologies(geoJson, layers);

  if (!poiOnly) {
    console.debug('calculateLayersLengths()', strategy, geoJson, layers);
  }

  // POI case: just count total number of elements
  layers
    .filter((l) => l.type === 'poi')
    .forEach((l) => {
      let segments =
        geoJsonWithTypes && geoJsonWithTypes.features
          ? geoJsonWithTypes.features.filter((f) => f.properties.type === l.name)
          : [];

      lengths[l.id] = segments.length;
    });

  if (poiOnly) return lengths;

  // Way case: go full-blown length computation.
  // Dual-mapping (on-street cycleway tag + separately drawn highway=cycleway)
  // has to see every counted layer at once: a ciclofaixa next to a ciclovia
  // never meets if we only pair inside one type.
  const countedWork = [];

  layers
    .filter((l) => l.type === 'way')
    .forEach((l) => {
      lengths[l.id] = 0;

      // Use local classification to filter
      let segments =
        geoJsonWithTypes && geoJsonWithTypes.features
          ? geoJsonWithTypes.features.filter((f) => f.properties.type === l.name)
          : [];

      // Calculate lengths
      segments.forEach((seg) => {
        // Reset internal tags for when recalculating
        for (let k in seg.properties) {
          if (k.includes('ciclomapa')) {
            delete seg.properties[k];
          }
        }

        const thisLength = turfLength(seg);
        seg.properties['ciclomapa:segment_length'] = thisLength;
        seg.properties['ciclomapa:segment_length_m'] = (thisLength * 1000).toFixed(2);
        seg.properties['ciclomapa:paired'] = 'false';
        seg.properties['ciclomapa:engine'] = engineId;
      });

      if (LENGTH_COUNTED_LAYER_IDS.includes(l.id)) {
        const engine = getParallelDedupeEngine(engineId);
        const [pairedSegments, streetsByName] = engine({ layer: l, segments });
        countedWork.push({ layer: l, segments: pairedSegments, streetsByName });
      }
    });

  const countedSegments = countedWork.flatMap((work) => work.segments);
  applyDualMappedCycleways(countedSegments);
  applyOverlappingDedicatedCycleways(countedSegments);
  applyOppositeOnewayLanes(countedSegments);

  countedWork.forEach(({ layer: l, segments, streetsByName }) => {
    // Sum total lengths for names streets
    for (let key in streetsByName) {
      const street = streetsByName[key];

      street.totalLength = 0;
      street.totalLengthSideA = 0;
      street.totalLengthSideB = 0;
      street.forEach((seg) => {
        seg.properties['ciclomapa:group_id'] = key;
        seg.properties['ciclomapa:engine'] = engineId;
        seg.properties['ciclomapa:paired'] = 'true';
      });
      street.forEach((seg) => {
        street.totalLength += seg.properties['ciclomapa:segment_length'];
        if (seg.properties['ciclomapa:side'] === 'a') {
          street.totalLengthSideA += seg.properties['ciclomapa:segment_length'];
        } else {
          street.totalLengthSideB += seg.properties['ciclomapa:segment_length'];
        }
      });
      // When one side is much smaller it's usually a stub or a direction that's only
      // partly mapped, and the bigger side is the real corridor. Pessimistic would keep
      // the stub (22m out of a 600m pair), average would halve the 600m.
      street.lopsided =
        Math.min(street.totalLengthSideA, street.totalLengthSideB) <
        MIN_GROUP_SIDE_RATIO * Math.max(street.totalLengthSideA, street.totalLengthSideB);
      street.forEach((seg) => {
        seg.properties['ciclomapa:dist_by_length_ratio'] = (
          seg.properties['ciclomapa:max_dist'] / street.totalLength
        ).toFixed(2);

        // Raw length = sum of segments lengths (thus, not real official length)
        seg.properties['ciclomapa:total_raw_length'] = street.totalLength;
        seg.properties['ciclomapa:total_raw_length__side_a'] = street.totalLengthSideA;
        seg.properties['ciclomapa:total_raw_length__side_b'] = street.totalLengthSideB;

        if (street.totalLengthSideA > street.totalLengthSideB) {
          seg.properties['ciclomapa:bigger_side'] = 'a';
          seg.properties['ciclomapa:smaller_side'] = 'b';
        } else {
          seg.properties['ciclomapa:bigger_side'] = 'b';
          seg.properties['ciclomapa:smaller_side'] = 'a';
        }
        seg.properties['ciclomapa:pessimistic_side'] = street.lopsided
          ? seg.properties['ciclomapa:bigger_side']
          : seg.properties['ciclomapa:smaller_side'];
      });
    }

    // Sum up layer lengths
    if (strategy !== 'average') {
      segments.forEach((seg) => {
        if (
          !seg.properties['ciclomapa:duplicate_candidate'] ||
          (strategy === 'pessimistic' &&
            seg.properties['ciclomapa:side'] === seg.properties['ciclomapa:pessimistic_side']) ||
          (strategy === 'optimistic' &&
            seg.properties['ciclomapa:side'] === seg.properties['ciclomapa:bigger_side']) ||
          (strategy === 'random' && seg.properties['ciclomapa:side'] === 'a')
        ) {
          lengths[l.id] += seg.properties['ciclomapa:segment_length'];
          seg.properties['ciclomapa:considered'] = 'true';
        }
      });
    } else {
      // Sum all segments that are not part of duplicated streets
      segments
        .filter((seg) => !seg.properties['ciclomapa:duplicate_candidate'])
        .forEach((seg) => {
          lengths[l.id] += seg.properties['ciclomapa:segment_length'];
          seg.properties['ciclomapa:considered'] = 'true';
        });

      // Sum total length of duplicated streets
      for (let name in streetsByName) {
        const street = streetsByName[name];
        lengths[l.id] += street.lopsided
          ? Math.max(street.totalLengthSideA, street.totalLengthSideB)
          : street.totalLength / 2;
        street.forEach((seg) => {
          seg.properties['ciclomapa:considered'] = 'true';
        });
      }
    }
  });

  return lengths;
}

/**
 * Calculate the percentage of a route that is covered by cyclepaths
 * @param {Object} route - GeoJSON LineString representing the route
 * @param {Object} geoJson - GeoJSON FeatureCollection containing all cyclepath data
 * @param {Array} layers - Array of layer definitions from layers.json
 * @returns {Object} - { coverage: number, coverageByType: Object, overlappingCyclepaths: Array }
 */
export function calculateCyclepathCoverage(route, geoJson, layers) {
  if (!route || !geoJson || !layers) {
    console.error('Missing data for cyclepath coverage calculation:', {
      route: !!route,
      geoJson: !!geoJson,
      layers: !!layers,
    });
    return { coverage: 0, coverageByType: {}, overlappingCyclepaths: [] };
  }

  // Get cyclepath layer names from layers.json
  // Only consider layers that are ACTUAL cycling infrastructure!
  const cyclepathLayerNames = layers
    .filter((layer) => LENGTH_COUNTED_LAYER_IDS.includes(layer.id))
    .map((layer) => layer.name);

  if (cyclepathLayerNames.length === 0) {
    console.error('No cyclepath layer names found');
    return { coverage: 0, coverageByType: {}, overlappingCyclepaths: [] };
  }

  // Filter cyclepath features from geoJson (data is already processed)
  const cyclepathFeatures = geoJson.features.filter(
    (feature) =>
      feature.properties &&
      feature.properties.type &&
      cyclepathLayerNames.includes(feature.properties.type) &&
      feature.geometry &&
      feature.geometry.type === 'LineString'
  );

  if (cyclepathFeatures.length === 0) {
    console.error('No cyclepath features found after filtering');
    return { coverage: 0, coverageByType: {}, overlappingCyclepaths: [] };
  }

  let totalOverlapLength = 0;
  const overlapSegments = [];
  const coverageByType = {};

  // Initialize coverage tracking for each infrastructure type
  cyclepathLayerNames.forEach((layerName) => {
    coverageByType[layerName] = 0;
  });

  // Calculate total route length
  const routeLength = turfLength(route, { units: 'kilometers' });
  if (routeLength === 0) {
    return { coverage: 0, coverageByType: {}, overlappingCyclepaths: [] };
  }

  // Check overlap with each cyclepath
  cyclepathFeatures.forEach((cyclepath, index) => {
    try {
      const overlap = turfLineOverlap(route, cyclepath, { tolerance: 0.001 });

      if (overlap && overlap.features && overlap.features.length > 0) {
        overlap.features.forEach((segment, segIndex) => {
          const segmentLength = turfLength(segment, { units: 'kilometers' });
          totalOverlapLength += segmentLength;

          // Track coverage by infrastructure type
          const cyclepathType = cyclepath.properties.type;
          if (coverageByType.hasOwnProperty(cyclepathType)) {
            coverageByType[cyclepathType] += segmentLength;
          }

          // Store overlap segment for debug visualization
          overlapSegments.push({
            ...segment,
            properties: {
              debug_cyclepath_index: index,
              debug_cyclepath_name:
                cyclepath.properties.name || cyclepath.properties.ref || 'Unnamed',
              debug_cyclepath_type: cyclepath.properties.type,
              debug_segment_index: segIndex,
              debug_segment_length_km: segmentLength,
            },
          });
        });
      }
    } catch (error) {
      console.error('Error calculating overlap with cyclepath:', error);
    }
  });

  // Calculate coverage percentages
  const coveragePercentage = (totalOverlapLength / routeLength) * 100;

  // Convert coverage by type to percentages
  const coverageByTypePercentages = {};
  Object.keys(coverageByType).forEach((type) => {
    coverageByTypePercentages[type] = Math.min(
      Math.max((coverageByType[type] / routeLength) * 100, 0),
      100
    );
  });

  return {
    coverage: Math.min(Math.max(coveragePercentage, 0), 100), // Clamp between 0 and 100
    coverageByType: coverageByTypePercentages,
    overlappingCyclepaths: overlapSegments, // Return the overlap segments instead of full cyclepaths
  };
}
