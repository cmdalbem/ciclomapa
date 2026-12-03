#!/usr/bin/env node
/**
 * Fail fast when a PMTiles archive would render empty on the map: sample dense
 * cities and require real cycle/POI features, not just the country admin polygon.
 *
 * Usage:
 *   node scripts/pmtiles-quality-check.mjs <local-path-or-url>
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import { PbfReader } from 'pbf';

const MIN_INFRA_FEATURES = 25;

class NodeFileSource {
  constructor(filePath) {
    this.filePath = filePath;
  }

  getKey() {
    return this.filePath;
  }

  async getBytes(offset, length) {
    const fh = await fsp.open(this.filePath, 'r');
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await fh.read(buf, 0, length, offset);
      return {
        data: buf.subarray(0, bytesRead).buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead),
      };
    } finally {
      await fh.close();
    }
  }
}

const SAMPLE_REGIONS = {
  brazil: [
    { name: 'Fortaleza', lng: -38.5267, lat: -3.7327 },
    { name: 'São Paulo', lng: -46.6333, lat: -23.5505 },
    { name: 'Rio de Janeiro', lng: -43.1729, lat: -22.9068 },
  ],
  spain: [
    { name: 'Madrid', lng: -3.7038, lat: 40.4168 },
    { name: 'Barcelona', lng: 2.1734, lat: 41.3851 },
    { name: 'Valencia', lng: -0.3763, lat: 39.4699 },
  ],
};

function lngLatToTile(lng, lat, zoom) {
  const latRad = (lat * Math.PI) / 180;
  const n = 2 ** zoom;
  const x = Math.floor(((lng + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n);
  return { x, y, z: zoom };
}

function isCicloFeature(properties, geomType) {
  if (!properties || typeof properties !== 'object') return false;
  if (properties.boundary === 'administrative') return false;
  if (geomType === 2) {
    return (
      properties.highway != null ||
      properties.cycleway != null ||
      properties.bicycle != null
    );
  }
  if (geomType === 1) {
    return properties.amenity != null || properties.shop != null;
  }
  return false;
}

async function openSource(arg) {
  if (/^https?:\/\//.test(arg)) {
    return new PMTiles(arg);
  }
  if (!fs.existsSync(arg)) {
    throw new Error(`File not found: ${arg}`);
  }
  return new PMTiles(new NodeFileSource(arg));
}

async function countInfraAtPoint(pmtiles, header, { name, lng, lat }) {
  const z = header.maxZoom;
  const { x, y } = lngLatToTile(lng, lat, z);
  const tileResult = await pmtiles.getZxy(z, x, y);
  if (!tileResult) {
    return { name, z, x, y, infra: 0, total: 0 };
  }

  const tile = new VectorTile(new PbfReader(tileResult.data));
  let infra = 0;
  let total = 0;
  for (const layerName of Object.keys(tile.layers)) {
    const layer = tile.layers[layerName];
    for (let i = 0; i < layer.length; i++) {
      total += 1;
      const feat = layer.feature(i);
      if (isCicloFeature(feat.properties, feat.type)) infra += 1;
    }
  }
  return { name, z, x, y, infra, total };
}

export async function assertPmtilesHasCycleInfra(source, region = 'brazil') {
  const samplePoints = SAMPLE_REGIONS[region] || SAMPLE_REGIONS.brazil;
  const pmtiles = await openSource(source);
  const header = await pmtiles.getHeader();
  const samples = await Promise.all(
    samplePoints.map((pt) => countInfraAtPoint(pmtiles, header, pt))
  );
  const infraTotal = samples.reduce((sum, s) => sum + s.infra, 0);

  if (infraTotal < MIN_INFRA_FEATURES) {
    const detail = samples
      .map((s) => `${s.name} z${s.z}/${s.x}/${s.y}: ${s.infra} infra / ${s.total} features`)
      .join('; ');
    throw new Error(
      `PMTiles archive looks empty on the map (${infraTotal} infra features sampled, need >= ${MIN_INFRA_FEATURES}). ${detail}`
    );
  }

  return { infraTotal, samples };
}

const arg = process.argv[2];
const region = (process.argv[3] || 'brazil').toLowerCase();
if (!arg) {
  console.error('Usage: node scripts/pmtiles-quality-check.mjs <file-or-url> [region]');
  console.error('  region: brazil (default) | spain');
  process.exit(1);
}

try {
  const result = await assertPmtilesHasCycleInfra(arg, region);
  const sampleCount = (SAMPLE_REGIONS[region] || SAMPLE_REGIONS.brazil).length;
  console.log(`✓ PMTiles quality OK (${result.infraTotal} infra features across ${sampleCount} samples)`);
  for (const s of result.samples) {
    console.log(`  ${s.name}: ${s.infra} infra / ${s.total} total @ z${s.z}`);
  }
} catch (error) {
  console.error(`❌ ${error.message}`);
  process.exit(1);
}