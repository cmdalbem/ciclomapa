import { computeTypologies } from './utils/geojsonUtils.js';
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
});

describe('computeTypologies regular layers', () => {
  it('tags cycleway:both=track on a cycleway as Ciclovia', () => {
    expect(classify({ highway: 'residential', 'cycleway:both': 'track' }, layersDefinitions)).toBe(
      'Ciclovia'
    );
  });

  it('does not count a bare highway=footway as Calçada compartilhada', () => {
    expect(classify({ highway: 'footway' }, layersDefinitions)).not.toBe('Calçada compartilhada');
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
