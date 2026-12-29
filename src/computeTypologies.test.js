import {
  computeTypologies,
  calculateLayersLengths,
  calculateCyclepathCoverage,
} from './utils/geojsonUtils.js';
import OSMController from './OSMController.js';
import { LENGTH_COUNTED_LAYER_IDS } from './config/constants.js';
import layersDefinitions from './config/layers.json';

const feature = (properties) => ({
  type: 'Feature',
  geometry: { type: 'LineString', coordinates: [] },
  properties: { id: 1, ...properties },
});

const classify = (properties, layers) => {
  const data = { type: 'FeatureCollection', features: [feature(properties)] };
  return computeTypologies(data, layers).features[0].properties.type;
};

describe('computeTypologies two-part filters', () => {
  const layers = [
    {
      name: 'Pair',
      filters: [
        [
          ['highway', 'path'],
          ['segregated', 'yes'],
        ],
      ],
    },
  ];

  it('needs both parts to match', () => {
    expect(classify({ highway: 'path' }, layers)).toBeUndefined();
    expect(classify({ highway: 'path', segregated: 'yes' }, layers)).toBe('Pair');
  });
});

describe('computeTypologies except', () => {
  const layers = [
    {
      name: 'Track',
      filters: [['cycleway:both', 'track']],
      except: [['segregated', 'no']],
    },
  ];

  it('drops a match when an except pair is present', () => {
    expect(classify({ 'cycleway:both': 'track', segregated: 'no' }, layers)).toBeUndefined();
    expect(classify({ 'cycleway:both': 'track' }, layers)).toBe('Track');
  });

  it('requires every part of a compound exception and keeps alternatives independent', () => {
    const layers = [
      {
        name: 'Track',
        filters: [['bicycle', 'no']],
        except: [
          [
            ['highway', 'footway'],
            ['footway', 'sidewalk'],
          ],
          ['access', 'private'],
        ],
      },
    ];

    expect(
      classify({ bicycle: 'no', highway: 'footway', footway: 'sidewalk' }, layers)
    ).toBeUndefined();
    expect(classify({ bicycle: 'no', highway: 'footway' }, layers)).toBe('Track');
    expect(classify({ bicycle: 'no', footway: 'sidewalk' }, layers)).toBe('Track');
    expect(classify({ bicycle: 'no', access: 'private' }, layers)).toBeUndefined();
  });
});

describe.each(['no', 'dismount'])('Proibido with bicycle=%s', (bicycle) => {
  it('excludes sidewalks tagged as highway=footway and footway=sidewalk', () => {
    expect(
      classify({ highway: 'footway', footway: 'sidewalk', bicycle }, layersDefinitions)
    ).toBeUndefined();
  });

  it.each([
    { segregated: 'yes' },
    { cycleway: 'track' },
    { cycleway: 'lane' },
    { cycleway: 'sidepath' },
  ])(
    'does not classify or count restricted sidewalks with %j as cycling infrastructure',
    (tags) => {
      const layers = OSMController.getLayers(false, false);
      const geometry = {
        type: 'LineString',
        coordinates: [
          [0, 0],
          [0.001, 0],
        ],
      };
      const restricted = {
        ...feature({ highway: 'footway', footway: 'sidewalk', bicycle, ...tags }),
        geometry,
      };
      const allowed = {
        ...feature({ highway: 'footway', footway: 'sidewalk', bicycle: 'designated' }),
        geometry,
      };
      const data = { type: 'FeatureCollection', features: [restricted, allowed] };
      const lengths = calculateLayersLengths(data, layers, 'pessimistic');
      expect(restricted.properties.type).toBeUndefined();
      expect(allowed.properties.type).toBe('Calçada compartilhada');
      expect(lengths['calcada-compartilhada']).toBeGreaterThan(0);
      expect(lengths.ciclovia).toBe(0);
      expect(lengths.ciclofaixa).toBe(0);
      const restrictedOnly = { type: 'FeatureCollection', features: [restricted] };
      const restrictedLengths = calculateLayersLengths(restrictedOnly, layers, 'pessimistic');
      expect(LENGTH_COUNTED_LAYER_IDS.every((id) => restrictedLengths[id] === 0)).toBe(true);
      expect(calculateCyclepathCoverage(allowed, restrictedOnly, layers).coverage).toBe(0);
    }
  );

  it.each([
    { highway: 'footway' },
    { highway: 'footway', footway: 'crossing' },
    { highway: 'pedestrian' },
    { highway: 'pedestrian', footway: 'sidewalk' },
    { highway: 'residential', footway: 'sidewalk' },
    { highway: 'cycleway' },
    { highway: 'path', segregated: 'yes' },
    { footway: 'sidewalk' },
    {},
  ])('keeps other prohibited ways, including %j', (properties) => {
    expect(classify({ ...properties, bicycle }, layersDefinitions)).toBe('Proibido');
  });
});

describe('computeTypologies regular layers', () => {
  it.each([{ type: 'poi' }, { type: 'way', onlyDebug: true }])(
    'keeps excluded sidewalks available to %j layers',
    (layer) => {
      expect(
        classify({ highway: 'footway', footway: 'sidewalk', bicycle: 'no' }, [
          { name: 'Control', filters: [['bicycle', 'no']], ...layer },
        ])
      ).toBe('Control');
    }
  );

  it('tags cycleway:both=track on a cycleway as Ciclovia', () => {
    expect(classify({ highway: 'residential', 'cycleway:both': 'track' }, layersDefinitions)).toBe(
      'Ciclovia'
    );
  });

  it('does not count a bare highway=footway as Calçada compartilhada', () => {
    expect(classify({ highway: 'footway' }, layersDefinitions)).not.toBe('Calçada compartilhada');
  });

  it('keeps designated bicycle access on sidewalks as Calçada compartilhada', () => {
    expect(
      classify(
        { highway: 'footway', footway: 'sidewalk', bicycle: 'designated' },
        layersDefinitions
      )
    ).toBe('Calçada compartilhada');
  });

  it('keeps segregated pedestrian ways as Calçada compartilhada', () => {
    expect(
      classify(
        { highway: 'pedestrian', bicycle: 'designated', segregated: 'yes' },
        layersDefinitions
      )
    ).toBe('Calçada compartilhada');
  });
});
