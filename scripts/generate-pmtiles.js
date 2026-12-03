#!/usr/bin/env node

/**
 * Generate PMtiles from multiple areas
 *
 * Usage:
 *   node scripts/generate-pmtiles.js [options] <area1> [area2] [area3] ...
 *
 * Options:
 *   --output <file>     Output PMtiles file path (default: all.pmtiles)
 *   --areas <list>      Comma-separated list of areas (alternative to positional args)
 *   --endpoint <url>    Overpass API endpoint (passed to overpass-to-geojson.js)
 *   --include-layers    Comma-separated list of layer names to include
 *   --exclude-layers    Comma-separated list of layer names to exclude
 *   --include-poi       Include POI (Point of Interest) layers
 *   --maximum-zoom <n>  Tippecanoe max zoom (default: 13). Use 15+ for analysis archives.
 *   --skip-geojson      Skip GeoJSON generation if files already exist
 *   --skip-existing-geojsons   Alias for --skip-geojson
 *   --cleanup           Remove GeoJSON files after PMtiles generation
 *   --help, -h          Show this help message
 */

const { spawn, spawnSync } = require('child_process');
const path = require('path');
const fs = require('fs').promises;

const AREA_ALIASES = {
  'south america': [
    'Argentina',
    'Bolivia',
    'Brazil',
    'Chile',
    'Colombia',
    'Ecuador',
    'Guyana',
    'Paraguay',
    'Peru',
    'Suriname',
    'Uruguay',
    'Venezuela',
  ],
  'latin america': [
    'Argentina',
    'Bolivia',
    'Chile',
    'Colombia',
    'Ecuador',
    'Guyana',
    'Mexico',
    'Paraguay',
    'Peru',
    'Suriname',
    'Uruguay',
    'Venezuela',
    'Belize',
    'Costa Rica',
    'El Salvador',
    'Guatemala',
    'Honduras',
    'Nicaragua',
    'Panama',
  ],
  es_pt: ['Spain', 'Portugal'],
  'iberian peninsula': ['Spain', 'Portugal', 'Andorra', 'Gibraltar'],
  europe: [
    'Austria',
    'Belgium',
    'Denmark',
    'Finland',
    'France',
    'Germany',
    'Ireland',
    'Italy',
    'Luxembourg',
    'Netherlands',
    'Norway',
    'Portugal',
    'Spain',
    'Sweden',
    'Switzerland',
  ],
  uk: ['United Kingdom'],
};

// Path to the overpass-to-geojson script
const OVERPASS_SCRIPT = path.join(__dirname, 'overpass-to-geojson.js');

function normalizeAreaKey(value) {
  return value.trim().toLowerCase();
}

function expandAreaAliases(areas) {
  const expanded = [];
  areas.forEach((area) => {
    const aliasKey = normalizeAreaKey(area);
    const aliasAreas = AREA_ALIASES[aliasKey];
    if (aliasAreas) {
      expanded.push(...aliasAreas);
    } else {
      expanded.push(area);
    }
  });
  return expanded;
}

// Parse command line arguments
function parseArgs() {
  const args = process.argv.slice(2);
  const config = {
    output: 'all.pmtiles',
    areas: [],
    endpoint: null,
    includeLayers: null,
    excludeLayers: null,
    includePoi: false,
    maximumZoom: null,
    skipGeoJSON: false,
    cleanup: false,
  };

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];

    if (arg === '--output' && i + 1 < args.length) {
      config.output = args[++i];
    } else if (arg === '--areas' && i + 1 < args.length) {
      // Parse comma-separated areas
      config.areas = args[++i]
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
    } else if (arg === '--endpoint' && i + 1 < args.length) {
      config.endpoint = args[++i];
    } else if (arg === '--include-layers' && i + 1 < args.length) {
      config.includeLayers = args[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--exclude-layers' && i + 1 < args.length) {
      config.excludeLayers = args[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    } else if (arg === '--include-poi') {
      config.includePoi = true;
    } else if (arg === '--maximum-zoom' && i + 1 < args.length) {
      config.maximumZoom = args[++i];
    } else if (arg === '--skip-geojson') {
      config.skipGeoJSON = true;
    } else if (arg === '--skip-existing-geojsons') {
      config.skipGeoJSON = true;
    } else if (arg === '--cleanup') {
      config.cleanup = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(`
Generate PMtiles from multiple areas

Usage:
  node scripts/generate-pmtiles.js [options] <area1> [area2] [area3] ...

Options:
  --output <file>     Output PMtiles file path (default: all.pmtiles)
  --areas <list>      Comma-separated list of areas (alternative to positional args)
  --endpoint <url>    Overpass API endpoint (passed to overpass-to-geojson.js)
  --include-layers    Comma-separated list of layer names to include (whitelist)
  --exclude-layers    Comma-separated list of layer names to exclude
  --include-poi       Include POI (Point of Interest) layers
  --maximum-zoom <n>  Tippecanoe max zoom (default: 13). Use 15+ for analysis (no tile size limits).
  --skip-geojson      Skip GeoJSON generation if files already exist
  --skip-existing-geojsons   Alias for --skip-geojson
  --cleanup           Remove GeoJSON files after PMtiles generation
  --help, -h          Show this help message

Examples:
  node scripts/generate-pmtiles.js "Brazil" "Spain"
  node scripts/generate-pmtiles.js --areas "Brazil,Spain" --output world.pmtiles
  node scripts/generate-pmtiles.js "Barcelona" --maximum-zoom 15 --output barcelona-analysis.pmtiles
  node scripts/generate-pmtiles.js "Brazil" "Spain" --cleanup

Aliases:
  "South America" -> Argentina, Bolivia, Brazil, Chile, Colombia, Ecuador, Guyana, Paraguay, Peru, Suriname, Uruguay, Venezuela
  "Latin America" -> South/Central America + Mexico, excluding Brazil (see AREA_ALIASES in generate-pmtiles.js)
  "es_pt" -> Spain, Portugal
  "Iberian Peninsula" -> Spain, Portugal, Andorra, Gibraltar
  "europe" -> Austria, Belgium, Denmark, Finland, France, Germany, Ireland, Italy, Luxembourg, Netherlands, Norway, Portugal, Spain, Sweden, Switzerland
  "uk" -> United Kingdom
            `);
      process.exit(0);
    } else if (!arg.startsWith('--')) {
      // Positional argument - treat as area name
      config.areas.push(arg);
    }
  }

  config.areas = expandAreaAliases(config.areas);

  return config;
}

// Run overpass-to-geojson.js for a single area
async function generateGeoJSONForArea(area, outputPath, options = {}) {
  return new Promise((resolve, reject) => {
    const args = ['--from-layers', '--area', area, '--output', outputPath];
    if (options.endpoint) {
      args.push('--endpoint', options.endpoint);
    }
    if (options.includeLayers && options.includeLayers.length > 0) {
      args.push('--include-layers', options.includeLayers.join(','));
    }
    if (options.excludeLayers && options.excludeLayers.length > 0) {
      args.push('--exclude-layers', options.excludeLayers.join(','));
    }
    if (options.includePoi) {
      args.push('--include-poi');
    }
    // Country outlines have thousands of name=* tags and tippecanoe's size limits will
    // drop the actual cycle data; per-city boundaries come from GeoJSON elsewhere.
    args.push('--skip-boundary');

    console.log(`\n📥 Generating GeoJSON for: ${area}`);

    const child = spawn('node', [OVERPASS_SCRIPT, ...args], {
      stdio: 'inherit',
      cwd: path.join(__dirname, '..'),
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`overpass-to-geojson.js exited with code ${code} for area: ${area}`));
      }
    });

    child.on('error', (error) => {
      reject(new Error(`Failed to spawn overpass-to-geojson.js: ${error.message}`));
    });
  });
}

// Get the expected output filename for an area (matching overpass-to-geojson.js logic)
function getExpectedGeoJSONFilename(area) {
  // This matches the logic in overpass-to-geojson.js generateDefaultFilename
  const areaSlug = slugify(area);
  return `${areaSlug}.geojson`;
}

// Slugify function (from overpass-to-geojson.js)
function slugify(str) {
  const a = 'àáäâãåăæçèéëêǵḧìíïîḿńǹñòóöôœøṕŕßśșțùúüûǘẃẍÿź·/_,:;';
  const b = 'aaaaaaaaceeeeghiiiimnnnooooooprssstuuuuuwxyz------';
  const p = new RegExp(a.split('').join('|'), 'g');
  return str
    .toString()
    .toLowerCase()
    .replace(/\s+/g, '-') // Replace spaces with -
    .replace(p, (c) => b.charAt(a.indexOf(c))) // Replace special characters
    .replace(/&/g, '-and-') // Replace & with 'and'
    .replace(/[^\w-]+/g, '') // Remove all non-word characters
    .replace(/--+/g, '-') // Replace multiple - with single -
    .replace(/^-+/, '') // Trim - from start of text
    .replace(/-+$/, ''); // Trim - from end of text
}

function shellQuote(value) {
  const str = String(value);
  if (/^[A-Za-z0-9_\/\.\-=:]+$/.test(str)) {
    return str;
  }
  return `"${str.replace(/["\\]/g, '\\$&')}"`;
}

// Check if tippecanoe is available
async function checkTippecanoe() {
  return new Promise((resolve) => {
    const child = spawn('tippecanoe', ['--version'], {
      stdio: 'pipe',
    });

    child.on('close', (code) => {
      resolve(code === 0);
    });

    child.on('error', () => {
      resolve(false);
    });
  });
}

// Which CicloMapa layers (by name) end up in the archive, mirroring the filtering in
// overpass-to-geojson.js. The app reads this list back from the PMTiles metadata to
// decide which layer toggles to show.
async function resolveIncludedLayerNames(config) {
  const layersPath = path.join(__dirname, '..', 'src', 'config', 'layers.json');
  const layers = JSON.parse(await fs.readFile(layersPath, 'utf8'));
  const toKey = (name) => name.toLowerCase();
  const includeSet = config.includeLayers && new Set(config.includeLayers.map(toKey));
  const excludeSet = config.excludeLayers && new Set(config.excludeLayers.map(toKey));

  return layers
    .filter((l) => l.filters && !l.onlyDebug)
    .filter((l) => config.includePoi || l.type !== 'poi')
    .filter((l) => !includeSet || includeSet.has(toKey(l.name)) || includeSet.has(slugify(l.name)))
    .filter(
      (l) => !excludeSet || (!excludeSet.has(toKey(l.name)) && !excludeSet.has(slugify(l.name)))
    )
    .filter((l) => includeSet || l.isActive !== false)
    .map((l) => l.name);
}

// Run tippecanoe to generate PMtiles
async function generatePMtiles(geojsonFiles, outputPath, includedLayerNames, options = {}) {
  return new Promise((resolve, reject) => {
    // Check if tippecanoe is available
    checkTippecanoe().then((available) => {
      if (!available) {
        reject(new Error('tippecanoe is not installed or not in PATH. Please install it first.'));
        return;
      }

      // Display default is z13 (tippecanoe -zg was guessing ~11–12 for country bundles).
      // Analysis builds pass 15+ and get unlimited tile size below.
      const maximumZoom =
        options.maximumZoom != null && String(options.maximumZoom).length > 0
          ? String(options.maximumZoom)
          : '13';
      const analysisDetail = maximumZoom !== 'g' && Number(maximumZoom) >= 15;

      console.log(`\n🗺️  Generating PMtiles from ${geojsonFiles.length} GeoJSON file(s)...`);
      console.log(`   Files: ${geojsonFiles.map((f) => path.basename(f)).join(', ')}`);
      console.log(`   Layers: ${includedLayerNames.join(', ')}`);
      console.log(
        `   Max zoom: ${maximumZoom}${analysisDetail ? ' (analysis / no tile size limit)' : ''}`
      );

      const args = [
        '-o',
        outputPath,
        '--force',
        `--maximum-zoom=${maximumZoom}`,
        '--generate-ids',
        '-l',
        'default',
        // Drop admin country polygons that can dominate tile size and starve cycle features.
        '-j',
        '{"*":["any",["has","highway"],["has","cycleway"],["has","amenity"],["has","shop"],["has","bicycle"]]}',
        // Stored in the archive's JSON metadata `description`; the app parses it.
        '--description',
        JSON.stringify({ ciclomapa: { layers: includedLayerNames } }),
      ];

      // Analysis builds only: keep geometry, don't drop/simplify away to fit tile size.
      if (analysisDetail) {
        args.push('--no-tile-size-limit', '--no-feature-limit');
      }

      args.push(...geojsonFiles);

      const commandPreview = ['tippecanoe', ...args].map(shellQuote).join(' ');
      console.log(`   Command: ${commandPreview}`);

      const child = spawn('tippecanoe', args, {
        stdio: 'inherit',
        cwd: path.join(__dirname, '..'),
      });

      child.on('close', (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`tippecanoe exited with code ${code}`));
        }
      });

      child.on('error', (error) => {
        reject(new Error(`Failed to spawn tippecanoe: ${error.message}`));
      });
    });
  });
}

// Check if a file exists
async function fileExists(filePath) {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function countGeoJSONFeatures(filePath) {
  const raw = await fs.readFile(filePath, 'utf8');
  const geoJson = JSON.parse(raw);
  return Array.isArray(geoJson.features) ? geoJson.features.length : 0;
}

const OSM_TAG_MARKERS = [/"highway"\s*:/g, /"amenity"\s*:/g, /"shop"\s*:/g];
const TAG_MARKER_OVERLAP = 32;

function countOsmTagMarkers(filePath) {
  return new Promise((resolve, reject) => {
    const counts = OSM_TAG_MARKERS.map(() => 0);
    let tail = '';
    const stream = require('fs').createReadStream(filePath, { encoding: 'utf8' });
    stream.on('data', (chunk) => {
      const combined = tail + chunk;
      OSM_TAG_MARKERS.forEach((re, idx) => {
        for (const match of combined.matchAll(re)) {
          if (match.index + match[0].length > tail.length) counts[idx] += 1;
        }
      });
      tail = combined.slice(-TAG_MARKER_OVERLAP);
    });
    stream.on('end', () => resolve(counts.reduce((sum, n) => sum + n, 0)));
    stream.on('error', reject);
  });
}

async function assertGeoJSONHasOsmCycleData(geojsonFiles, minTagged = 500) {
  for (const file of geojsonFiles) {
    const tagged = await countOsmTagMarkers(file);
    const label = path.basename(file);
    if (tagged < minTagged) {
      throw new Error(
        `${label} has only ${tagged} OSM highway/amenity/shop tags (need >= ${minTagged}). ` +
          'The Overpass result may be empty or boundary-only; re-run without --skip-geojson.'
      );
    }
    console.log(`   ✓ ${label}: ${tagged.toLocaleString()} highway/amenity/shop tags`);
  }
}

function qualityRegionForAreas(areas) {
  const joined = areas.join(' ').toLowerCase();
  if (/\bspain\b|\bespaña\b|\bes_pt\b/.test(joined)) return 'spain';
  return 'brazil';
}

function assertPmtilesQuality(outputPath, areas) {
  const region = qualityRegionForAreas(areas);
  const result = spawnSync(
    process.execPath,
    ['scripts/pmtiles-quality-check.mjs', outputPath, region],
    {
      cwd: path.join(__dirname, '..'),
      stdio: 'inherit',
    }
  );
  if (result.status !== 0) {
    throw new Error('PMTiles quality check failed (archive would render empty on the map).');
  }
}

function layerNamesKey(names) {
  return [...names]
    .map((n) => n.toLowerCase())
    .sort()
    .join('\0');
}

// GeoJSON files stamp `ciclomapa.layers` when written. Metadata for the archive must
// match those stamps so --skip-geojson can't advertise POI (or other) layers that
// were never queried into the reused files.
async function assertGeoJSONLayerStampMatches(geojsonFiles, expectedLayerNames) {
  const expectedKey = layerNamesKey(expectedLayerNames);
  for (const file of geojsonFiles) {
    const raw = await fs.readFile(file, 'utf8');
    const geoJson = JSON.parse(raw);
    const stamped = geoJson.ciclomapa?.layers;
    const label = path.basename(file);

    if (!Array.isArray(stamped) || stamped.length === 0) {
      throw new Error(
        `${label} has no ciclomapa.layers stamp. Re-run without --skip-geojson so layer metadata matches what Tippecanoe will ingest.`
      );
    }

    if (layerNamesKey(stamped) !== expectedKey) {
      throw new Error(
        `${label} was built with different layers than this run ` +
          `(file: ${stamped.join(', ')}; this run: ${expectedLayerNames.join(', ')}). ` +
          `Re-run without --skip-geojson.`
      );
    }
  }
}

// Main function
async function main() {
  try {
    const config = parseArgs();

    if (config.areas.length === 0) {
      console.error('❌ Error: No areas specified');
      console.error('   Use --areas "Area1,Area2" or provide areas as positional arguments');
      console.error('   Run with --help for usage information');
      process.exit(1);
    }

    console.log('');
    console.log('🚀 PMtiles Generator');
    console.log('─'.repeat(60));
    console.log(`   Areas: ${config.areas.join(', ')}`);
    console.log(`   Output: ${config.output}`);
    console.log(`   Skip GeoJSON: ${config.skipGeoJSON ? 'YES' : 'NO'}`);
    console.log(
      `   Include layers: ${config.includeLayers ? config.includeLayers.join(', ') : 'default (cycle infra)'}`
    );
    console.log(
      `   Exclude layers: ${config.excludeLayers ? config.excludeLayers.join(', ') : 'NONE'}`
    );
    console.log(`   Include POI: ${config.includePoi ? 'YES' : 'NO'}`);
    console.log('─'.repeat(60));

    const geojsonFiles = [];
    const cwd = process.cwd();
    console.log(`\n📂 Working directory: ${cwd}`);

    // Generate GeoJSON for each area
    for (const area of config.areas) {
      const expectedFilename = getExpectedGeoJSONFilename(area);
      const expectedPath = path.join(cwd, expectedFilename);
      geojsonFiles.push(expectedPath);

      console.log(`\n🔍 Checking area: "${area}"`);
      console.log(`   Expected filename: ${expectedFilename}`);
      console.log(`   Expected path: ${expectedPath}`);

      const fileExistsResult = await fileExists(expectedPath);
      console.log(`   File exists: ${fileExistsResult ? 'YES' : 'NO'}`);
      console.log(`   Skip flag enabled: ${config.skipGeoJSON ? 'YES' : 'NO'}`);

      // Check if file already exists and skip-geojson is set
      if (config.skipGeoJSON && fileExistsResult) {
        console.log(`\n⏭️  SKIPPING GeoJSON generation for "${area}"`);
        console.log(`   Reason: --skip-geojson flag is set AND file already exists`);
        console.log(`   Using existing file: ${expectedPath}`);
        continue;
      }

      if (config.skipGeoJSON && !fileExistsResult) {
        console.log(`\n⚠️  Skip flag is set but file doesn't exist - will generate`);
      }

      try {
        await generateGeoJSONForArea(area, expectedPath, {
          endpoint: config.endpoint,
          includeLayers: config.includeLayers,
          excludeLayers: config.excludeLayers,
          includePoi: config.includePoi,
        });
      } catch (error) {
        console.error(`\n❌ Failed to generate GeoJSON for "${area}": ${error.message}`);
        throw error;
      }
    }

    // Verify all GeoJSON files exist and have features
    console.log(`\n✅ Verifying GeoJSON files before PMtiles generation...`);
    const missingFiles = [];
    const emptyFiles = [];
    const existingFiles = [];
    for (const file of geojsonFiles) {
      const exists = await fileExists(file);
      if (!exists) {
        missingFiles.push(path.basename(file));
        console.log(`   ❌ Missing: ${path.basename(file)} (${file})`);
        continue;
      }

      const featureCount = await countGeoJSONFeatures(file);
      if (featureCount === 0) {
        emptyFiles.push(path.basename(file));
        console.log(`   ❌ Empty (0 features): ${path.basename(file)} (${file})`);
        continue;
      }

      existingFiles.push(file);
      console.log(`   ✓ Found: ${path.basename(file)} (${featureCount} features)`);
    }

    if (missingFiles.length > 0) {
      console.error(`\n❌ Error: ${missingFiles.length} GeoJSON file(s) not found:`);
      missingFiles.forEach((f) => console.error(`   - ${f}`));
      throw new Error(`GeoJSON files not found: ${missingFiles.join(', ')}`);
    }

    if (emptyFiles.length > 0) {
      console.error(`\n❌ Error: ${emptyFiles.length} GeoJSON file(s) have 0 features:`);
      emptyFiles.forEach((f) => console.error(`   - ${f}`));
      throw new Error(
        `Empty GeoJSON (no OSM data): ${emptyFiles.join(', ')}. Re-run without --skip-geojson.`
      );
    }

    console.log(
      `\n📊 Summary: ${existingFiles.length} GeoJSON file(s) ready for PMtiles generation`
    );

    const includedLayerNames = await resolveIncludedLayerNames(config);
    await assertGeoJSONLayerStampMatches(existingFiles, includedLayerNames);
    await assertGeoJSONHasOsmCycleData(existingFiles);

    // Generate PMtiles
    await generatePMtiles(geojsonFiles, config.output, includedLayerNames, {
      maximumZoom: config.maximumZoom,
    });

    console.log('\n🔎 Verifying PMTiles archive samples cycle infrastructure…');
    await assertPmtilesQuality(config.output, config.areas);

    // Cleanup GeoJSON files if requested
    if (config.cleanup) {
      console.log(`\n🧹 Cleaning up GeoJSON files...`);
      for (const file of geojsonFiles) {
        try {
          await fs.unlink(file);
          console.log(`   ✓ Removed ${path.basename(file)}`);
        } catch (error) {
          console.warn(`   ⚠️  Failed to remove ${path.basename(file)}: ${error.message}`);
        }
      }
    }

    console.log('');
    console.log('✨ Done!');
    console.log(`   PMtiles file: ${config.output}`);
    console.log('');
  } catch (error) {
    console.error('');
    console.error('❌ Error:', error.message);
    console.error('');
    process.exit(1);
  }
}

// Run if called directly
if (require.main === module) {
  main();
}

module.exports = {
  main,
  generateGeoJSONForArea,
  generatePMtiles,
  resolveIncludedLayerNames,
  expandAreaAliases,
  getExpectedGeoJSONFilename,
};
