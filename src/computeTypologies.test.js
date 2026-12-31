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

describe('computeTypologies low speed streets', () => {
  const typeOf = (properties) => classify(properties, layersDefinitions);

  it.each([
    ['residential', '30'],
    ['residential', '20'],
    ['living_street', '30'],
    ['living_street', '20'],
    ['service', '30'],
    ['service', '20'],
    ['unclassified', '30'],
    ['unclassified', '20'],
  ])('keeps highway=%s with maxspeed=%s in Baixa velocidade', (highway, maxspeed) => {
    expect(typeOf({ highway, maxspeed })).toBe('Baixa velocidade');
  });

  it('keeps bicycle-friendly living streets without a maxspeed tag', () => {
    expect(typeOf({ highway: 'living_street', bicycle: 'yes' })).toBe('Baixa velocidade');
  });

  it.each([
    { railway: 'rail', maxspeed: '30' },
    { railway: 'rail', maxspeed: '20' },
    { highway: 'motorway', maxspeed: '30' },
    { highway: 'trunk', maxspeed: '30' },
    { highway: 'primary', maxspeed: '30' },
    { highway: 'secondary', maxspeed: '20' },
    { highway: 'tertiary', maxspeed: '30' },
    { highway: 'track', maxspeed: '30' },
    { highway: 'path', maxspeed: '20' },
    { highway: 'footway', maxspeed: '20' },
  ])('does not treat %o as a low-speed street', (properties) => {
    expect(typeOf(properties)).toBeUndefined();
  });

  it('keeps cycleways in Ciclovia even with a low maxspeed', () => {
    expect(typeOf({ highway: 'cycleway', maxspeed: '30' })).toBe('Ciclovia');
  });

  it('keeps on-street cycle lanes ahead of the low-speed layer', () => {
    expect(typeOf({ highway: 'residential', maxspeed: '30', cycleway: 'lane' })).toBe('Ciclofaixa');
  });

  it('keeps bicycle-friendly tracks in Trilha', () => {
    expect(typeOf({ highway: 'track', bicycle: 'yes', maxspeed: '30' })).toBe('Trilha');
  });

  it('keeps Proibido ahead of the low-speed layer', () => {
    expect(typeOf({ highway: 'residential', maxspeed: '30', bicycle: 'no' })).toBe('Proibido');
  });
});
