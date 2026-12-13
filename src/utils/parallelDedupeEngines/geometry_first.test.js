import { calculateLayersLengths } from '../geojsonUtils.js';

// ~1m at Curitiba latitude
const M_LNG = 1 / 100900;
const M_LAT = 1 / 111000;
const pt = (xm, ym = 0) => [-49.26 + xm * M_LNG, -25.5 + ym * M_LAT];

const layers = [
  { id: 'ciclovia', name: 'Ciclovia', type: 'way', filters: [['highway', 'cycleway']] },
];

function oneway(id, coordinates, props = {}) {
  return {
    type: 'Feature',
    properties: { id, highway: 'cycleway', oneway: 'yes', name: 'Avenida X', ...props },
    geometry: { type: 'LineString', coordinates },
  };
}

function lengthKm(features) {
  const geoJson = { type: 'FeatureCollection', features: JSON.parse(JSON.stringify(features)) };
  return calculateLayersLengths(geoJson, layers, 'pessimistic', false, 'geometry_first').ciclovia;
}

describe('geometry_first + pessimistic', () => {
  it('pairs two long 2-point one-ways drawn in opposite directions', () => {
    const a = oneway('way/a', [pt(0), pt(1100)]);
    const b = oneway('way/b', [pt(1100, 12), pt(0, 12)]);
    expect(lengthKm([a, b])).toBeCloseTo(1.1, 1);
  });

  it('pairs a detailed one-way with a 2-point one-way running beside it', () => {
    const longer = oneway('way/long', [
      [0, 0],
      [0, 0.0099],
    ]);
    const shorter = oneway(
      'way/short',
      Array.from({ length: 21 }, (_, i) => [0.000108, 0.00945 - i * 0.00045])
    );
    const shortFirst = lengthKm([shorter, longer]);
    const longFirst = lengthKm([longer, shorter]);
    expect(shortFirst).toBeCloseTo(longFirst, 5);
    expect(shortFirst).toBeGreaterThan(0.8);
    expect(shortFirst).toBeLessThan(1.4);
  });

  it('counts the long way when a short stub pairs with it, in either order', () => {
    const stub = oneway('way/stub', [pt(0, 5), pt(22, 5)]);
    const long = oneway('way/long', [pt(623), pt(467), pt(311), pt(156), pt(0)]);
    const stubFirst = lengthKm([stub, long]);
    const longFirst = lengthKm([long, stub]);
    expect(stubFirst).toBeCloseTo(longFirst, 5);
    expect(stubFirst).toBeGreaterThan(0.6);
  });
});
