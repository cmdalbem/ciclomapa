import skmeans from 'skmeans';
import turfDistance from '@turf/distance';

// Heuristic thresholds (units: kilometers unless noted)
// Relaxed: geometry-first used to require "very tight" parallel/endpoint similarity.
// Fortaleza data includes valid opposite-side pairs with larger separation / digitization drift.
const MIN_PAIR_SCORE = 0.42;
const MAX_PARALLEL_DIST_KM = 0.06; // ~60m average point-to-point distance (Fortaleza drift)
const MAX_ENDPOINT_DIST_KM = 0.18; // ~180m endpoint closeness
const MAX_DIR_DEV_DEG = 55;

const GRID_SIZE_DEG = 0.0025; // ~280m at the equator (coarse binning)
const MAX_POINTS_PER_SEG = 35;
const MAX_SAMPLES_FOR_DIST = 25;
// Robustness knobs for "digitization drift" in Fortaleza:
// - parallel distance uses a trimmed mean to ignore a fraction of outlier drift
// - endpoint distance uses nearest points near each end (not only the exact endpoints)
const PARALLEL_TRIM_TOP_RATIO = 0.35; // ignore worst 35% min-dist samples
const ENDPOINT_NEAR_POINTS = 10; // points to consider near each segment end

function clamp01(x) {
  return Math.min(1, Math.max(0, x));
}

function normalizeName(name) {
  if (typeof name !== 'string') return null;
  const s = name.trim().toLowerCase();
  return s || null;
}

function hasOppositeLane(seg) {
  const props = seg?.properties || {};
  const values = [props['cycleway:left'], props['cycleway:right'], props.cycleway];

  const isOpp = (v) => {
    if (!v) return false;
    if (Array.isArray(v)) return v.some((inner) => isOpp(inner));
    if (typeof v !== 'string') return false;
    return /opposite_lane/i.test(v);
  };

  return values.some((v) => isOpp(v));
}

function getOnewayBicycleIsYes(seg) {
  const onewayBicycle = seg.properties['oneway:bicycle'];
  if (onewayBicycle === 'yes') return true;

  // Some OSM data uses `oneway:bicycle=no` even when cycle lanes exist.
  // Treat it as eligible as long as the street is one-way and we have
  // cycleway tagging on at least one side.
  if (onewayBicycle === 'no') {
    const leftVal = seg.properties['cycleway:left'];
    const rightVal = seg.properties['cycleway:right'];
    const cyclewayVal = seg.properties.cycleway;

    const hasTrack = (v) => {
      if (!v) return false;
      if (Array.isArray(v)) return v.some((inner) => hasTrack(inner));
      if (typeof v !== 'string') return false;
      return /track/i.test(v);
    };

    return (
      seg.properties.oneway === 'yes' &&
      (hasTrack(leftVal) || hasTrack(rightVal) || hasTrack(cyclewayVal))
    );
  }

  if (onewayBicycle) return false;
  return seg.properties.oneway === 'yes';
}

function toRadians(degrees) {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians) {
  return (radians * 180) / Math.PI;
}

function toPositiveAngle(degrees) {
  return degrees < 0 ? degrees + 360 : degrees;
}

function angleToVector(degrees) {
  const radians = toRadians(degrees);
  return [Math.cos(radians), Math.sin(radians)];
}

function angleBetweenPoints(p1, p2) {
  const radians = Math.atan2(p2[1] - p1[1], p2[0] - p1[0]);
  return toDegrees(radians);
}

function averageOfAngles(angles) {
  // Average direction via vector mean (handles wrap-around)
  let x = 0;
  let y = 0;
  angles.forEach((a) => {
    const radians = toRadians(a);
    x += Math.cos(radians);
    y += Math.sin(radians);
  });
  const avgRadians = Math.atan2(y, x);
  return toPositiveAngle(toDegrees(avgRadians));
}

function sampleCoords(coords, maxPoints) {
  if (!coords || coords.length === 0) return [];
  if (coords.length <= maxPoints) return coords;
  const step = Math.ceil(coords.length / maxPoints);
  const out = [];
  for (let i = 0; i < coords.length; i += step) out.push(coords[i]);
  const last = coords[coords.length - 1];
  if (out.length === 0 || out[out.length - 1] !== last) out.push(last);
  return out;
}

function computeAvgAngleFromCoords(coords) {
  if (!coords || coords.length < 2) return 0;
  const angles = [];
  for (let i = 0; i < coords.length - 1; i++) {
    angles.push(angleBetweenPoints(coords[i], coords[i + 1]));
  }
  if (angles.length === 0) return 0;
  return averageOfAngles(angles);
}

function closestPointOnSegment(p, a, b) {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const denom = abx * abx + aby * aby;
  if (denom === 0) return a;
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * abx + (p[1] - a[1]) * aby) / denom));
  return [a[0] + t * abx, a[1] + t * aby];
}

function minDistanceToPolylineKm(p, line) {
  if (!line || line.length === 0) return Infinity;
  if (line.length === 1) return turfDistance(p, line[0]);
  let min = Infinity;
  for (let i = 0; i < line.length - 1; i++) {
    const d = turfDistance(p, closestPointOnSegment(p, line[i], line[i + 1]));
    if (d < min) min = d;
  }
  return min;
}

function computeAvgMinPointDistanceKm(coordsA, coordsB) {
  // Robust "parallelism" proxy:
  // For each sampled point in A, distance to the nearest place on B's line
  // (not only B's vertices: a 2-point way has no vertex near its middle),
  // then a trimmed mean to ignore outlier drift.
  const samplesA = sampleCoords(coordsA, MAX_SAMPLES_FOR_DIST);
  const lineB = coordsB;
  if (samplesA.length === 0 || !lineB || lineB.length === 0) return Infinity;

  const minDists = [];
  for (const p of samplesA) {
    minDists.push(minDistanceToPolylineKm(p, lineB));
  }
  minDists.sort((a, b) => a - b);
  const keepCount = Math.max(1, Math.floor(minDists.length * (1 - PARALLEL_TRIM_TOP_RATIO)));
  const trimmed = minDists.slice(0, keepCount);
  const sum = trimmed.reduce((acc, cur) => acc + cur, 0);
  return sum / trimmed.length;
}

function computeEndpointDistanceKm(coordsA, coordsB) {
  const a0 = coordsA[0];
  const a1 = coordsA[coordsA.length - 1];
  const bStart = coordsB.slice(0, Math.min(ENDPOINT_NEAR_POINTS, coordsB.length));
  const bEnd = coordsB.slice(Math.max(0, coordsB.length - ENDPOINT_NEAR_POINTS));

  const minDistToPoints = (pt, points) => {
    let min = Infinity;
    for (const q of points) {
      const d = turfDistance(pt, q);
      if (d < min) min = d;
    }
    return min;
  };

  // "Same orientation" pairs:
  // A.start matches B.start neighborhood + A.end matches B.end neighborhood.
  const dSame = minDistToPoints(a0, bStart) + minDistToPoints(a1, bEnd);
  // "Opposite orientation" pairs:
  // A.start matches B.end neighborhood + A.end matches B.start neighborhood.
  const dOpp = minDistToPoints(a0, bEnd) + minDistToPoints(a1, bStart);
  return Math.min(dSame, dOpp);
}

function cellKeyOf(p) {
  return `${Math.floor(p[0] / GRID_SIZE_DEG)}:${Math.floor(p[1] / GRID_SIZE_DEG)}`;
}

// Every cell the way passes through. One key from the middle vertex lands on
// opposite ends for two 2-point ways drawn in opposite directions, so they
// never got compared.
function getGridCellKeys(coords) {
  const keys = new Set();
  const step = GRID_SIZE_DEG / 2;
  for (let i = 0; i < coords.length; i++) {
    const a = coords[i];
    keys.add(cellKeyOf(a));
    const b = coords[i + 1];
    if (!b) break;
    const n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / step);
    for (let k = 1; k < n; k++) {
      const t = k / n;
      keys.add(cellKeyOf([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]));
    }
  }
  return keys;
}

function segmentLengthKm(seg) {
  const tagged = Number(seg.properties?.['ciclomapa:segment_length']);
  if (Number.isFinite(tagged) && tagged > 0) return tagged;
  const coords = seg.geometry.coordinates;
  let sum = 0;
  for (let i = 0; i < coords.length - 1; i++) sum += turfDistance(coords[i], coords[i + 1]);
  return sum;
}

function buildEdges(segments) {
  const n = segments.length;
  const edges = new Map(); // i -> Set(j)

  const bins = new Map(); // cellKey -> number[]
  const cellKeysByIndex = new Array(n);
  for (let i = 0; i < n; i++) {
    const keys = getGridCellKeys(segments[i].geometry.coordinates);
    cellKeysByIndex[i] = keys;
    for (const key of keys) {
      if (!bins.has(key)) bins.set(key, []);
      bins.get(key).push(i);
    }
  }

  const lengthByIndex = segments.map((s) => segmentLengthKm(s));
  const coordsByIndex = segments.map((s) => s.geometry.coordinates);
  const avgAngleByIndex = segments.map((s) => computeAvgAngleFromCoords(s.geometry.coordinates));
  const sampleCoordsByIndex = coordsByIndex.map((coords) =>
    sampleCoords(coords, MAX_POINTS_PER_SEG)
  );
  const nameByIndex = segments.map((s) => normalizeName(s?.properties?.name));
  const oppositeLaneByIndex = segments.map((s) => hasOppositeLane(s));

  const splitKey = (key) => key.split(':').map(Number);
  const neighborsOf = (key) => {
    const [x, y] = splitKey(key);
    const out = [];
    for (let dx = -2; dx <= 2; dx++) {
      for (let dy = -2; dy <= 2; dy++) {
        out.push(`${x + dx}:${y + dy}`);
      }
    }
    return out;
  };

  const addEdge = (i, j) => {
    if (!edges.has(i)) edges.set(i, new Set());
    edges.get(i).add(j);
  };

  for (let i = 0; i < n; i++) {
    const neighborKeys = new Set();
    for (const key of cellKeysByIndex[i]) {
      for (const nk of neighborsOf(key)) neighborKeys.add(nk);
    }
    const candidates = new Set();
    for (const nk of neighborKeys) {
      const bucket = bins.get(nk);
      if (bucket) for (const j of bucket) candidates.add(j);
    }

    for (const j of candidates) {
      if (j <= i) continue;
      if (sampleCoordsByIndex[i].length < 2 || sampleCoordsByIndex[j].length < 2) continue;

      if (oppositeLaneByIndex[i] || oppositeLaneByIndex[j]) continue;

      const nameI = nameByIndex[i];
      const nameJ = nameByIndex[j];
      // Super-reliable heuristic:
      // if both segments have a name and the names differ, don't treat them
      // as an opposite-side paired street.
      if (nameI && nameJ && nameI !== nameJ) continue;

      // Both distances are one-directional. Always measure from the shorter way
      // onto the longer one, so swapping two features can't flip the result.
      const [from, to] = lengthByIndex[i] <= lengthByIndex[j] ? [i, j] : [j, i];
      const coordsFrom = sampleCoordsByIndex[from];
      const coordsTo = sampleCoordsByIndex[to];

      const avgMinDistKm = computeAvgMinPointDistanceKm(coordsFrom, coordsTo);
      if (avgMinDistKm > MAX_PARALLEL_DIST_KM * 2) continue;

      const endpointDistKm = computeEndpointDistanceKm(coordsFrom, coordsTo);
      // Endpoint alignment in OSM can be inconsistent for opposite-side pairs.
      // Use endpoint distance as a soft signal (via endpointScore) rather than
      // a strict "hard reject" at ~2x MAX_ENDPOINT_DIST_KM.
      if (endpointDistKm > MAX_ENDPOINT_DIST_KM * 8) continue;

      let angleDiff = Math.abs(avgAngleByIndex[i] - avgAngleByIndex[j]);
      angleDiff = angleDiff > 180 ? 360 - angleDiff : angleDiff;

      const dirScoreOpp = 1 - Math.abs(angleDiff - 180) / MAX_DIR_DEV_DEG;
      // Prefer opposite direction pairs (double-way); reject same-direction lanes.
      const directionScore = clamp01(dirScoreOpp);
      // Hard reject: avoid same-direction lane false positives.
      if (directionScore < 0.35) continue;

      // Score using the same scale as the cheap-rejection thresholds (more tolerant).
      const parallelScore = clamp01(1 - avgMinDistKm / (MAX_PARALLEL_DIST_KM * 2));
      const endpointScore = clamp01(1 - endpointDistKm / (MAX_ENDPOINT_DIST_KM * 2));

      const score = 0.52 * parallelScore + 0.33 * directionScore + 0.15 * endpointScore;
      if (score >= MIN_PAIR_SCORE) {
        addEdge(i, j);
        addEdge(j, i);
      }
    }
  }

  return edges;
}

function connectedComponentsFromEdges(n, edges) {
  const visited = new Array(n).fill(false);
  const components = [];

  for (let i = 0; i < n; i++) {
    if (visited[i]) continue;
    if (!edges.has(i)) continue;

    const queue = [i];
    visited[i] = true;
    const component = [];

    while (queue.length) {
      const cur = queue.shift();
      component.push(cur);
      const nextSet = edges.get(cur);
      if (!nextSet) continue;
      for (const nxt of nextSet) {
        if (!visited[nxt]) {
          visited[nxt] = true;
          queue.push(nxt);
        }
      }
    }

    if (component.length >= 2) components.push(component);
  }

  return components;
}

function computeMaxDistKm(coordsPoints) {
  let maxDist = 0;
  for (let i = 0; i < coordsPoints.length; i++) {
    for (let j = i + 1; j < coordsPoints.length; j++) {
      const d = turfDistance(coordsPoints[i], coordsPoints[j]);
      if (d > maxDist) maxDist = d;
    }
  }
  return maxDist;
}

export function run({ layer, segments }) {
  void layer;

  if (!segments || segments.length < 2) return [segments, {}];

  // Candidate filtering:
  // other engines restrict pairing candidates using oneway/cycleway tags.
  // geometry_first historically paired purely by geometry and became
  // too permissive with the expanded negative set.
  const candidateIndices = [];
  for (let i = 0; i < segments.length; i++) {
    if (getOnewayBicycleIsYes(segments[i])) candidateIndices.push(i);
  }

  if (candidateIndices.length < 2) return [segments, {}];

  const candidateSegments = candidateIndices.map((idx) => segments[idx]);

  // Geometry-first: build matching graph using ONLY geometric similarity,
  // but with stronger candidate eligibility.
  const edges = buildEdges(candidateSegments);
  const components = connectedComponentsFromEdges(candidateSegments.length, edges);

  if (components.length === 0) return [segments, {}];

  const groupsById = {};
  components.forEach((component, compIdx) => {
    const members = component.map((i) => candidateSegments[i]);

    const angles = members.map((seg) => computeAvgAngleFromCoords(seg.geometry.coordinates));
    const vectors = angles.map((a) => angleToVector(a));
    const clusters = skmeans(vectors, 2);

    members.forEach((seg, i) => {
      const side = clusters.idxs[i] ? 'a' : 'b';
      seg.properties['ciclomapa:duplicate_candidate'] = 'true';
      seg.properties['ciclomapa:side'] = side;
    });

    // Confidence estimation (for debug visualization):
    // compute a few best pair-scores within the component and bucket them.
    const sampledCoordsByMember = members.map((seg) =>
      sampleCoords(seg.geometry.coordinates, MAX_POINTS_PER_SEG)
    );
    const pairScores = [];
    let checkedPairs = 0;
    const MAX_GROUP_PAIR_SAMPLES = 28;

    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const avgMinDistKm = computeAvgMinPointDistanceKm(
          sampledCoordsByMember[i],
          sampledCoordsByMember[j]
        );
        const endpointDistKm = computeEndpointDistanceKm(
          sampledCoordsByMember[i],
          sampledCoordsByMember[j]
        );

        let angleDiff = Math.abs(angles[i] - angles[j]);
        angleDiff = angleDiff > 180 ? 360 - angleDiff : angleDiff;

        const dirScoreOpp = 1 - Math.abs(angleDiff - 180) / MAX_DIR_DEV_DEG;
        const directionScore = clamp01(dirScoreOpp);

        const parallelScore = clamp01(1 - avgMinDistKm / (MAX_PARALLEL_DIST_KM * 2));
        const endpointScore = clamp01(1 - endpointDistKm / (MAX_ENDPOINT_DIST_KM * 2));

        const score = 0.52 * parallelScore + 0.33 * directionScore + 0.15 * endpointScore;
        pairScores.push(score);

        checkedPairs++;
        if (checkedPairs >= MAX_GROUP_PAIR_SAMPLES) break;
      }
      if (checkedPairs >= MAX_GROUP_PAIR_SAMPLES) break;
    }

    pairScores.sort((a, b) => b - a);
    const topScores = pairScores.slice(0, Math.min(3, pairScores.length));
    const groupScore =
      topScores.length > 0 ? topScores.reduce((sum, s) => sum + s, 0) / topScores.length : 0;

    const confidenceBucket = groupScore >= 0.78 ? 'high' : groupScore >= 0.7 ? 'med' : 'low';
    members.forEach((seg) => {
      seg.properties['ciclomapa:match_confidence_bucket'] = confidenceBucket;
    });

    const allPointsSampled = [];
    members.forEach((seg) => {
      sampleCoords(seg.geometry.coordinates, MAX_POINTS_PER_SEG).forEach((p) =>
        allPointsSampled.push(p)
      );
    });

    const maxDistKm = computeMaxDistKm(allPointsSampled);
    members.forEach((seg) => {
      seg.properties['ciclomapa:max_dist'] = maxDistKm;
      seg.properties['ciclomapa:max_dist_m'] = (maxDistKm * 1000).toFixed(2);
    });

    groupsById[`geometry_group_${compIdx}`] = members;
  });

  return [segments, groupsById];
}
