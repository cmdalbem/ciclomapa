import { pairingGroupToggleChanges } from './layersCatalog.js';

const group = [
  { id: 'a', isActive: true, mapperGroupDefault: true },
  { id: 'b', isActive: false, mapperGroupDefault: false },
  { id: 'c', isActive: true, mapperGroupDefault: false },
];

const asMap = (changes) => Object.fromEntries(changes.map((c) => [c.id, c.isActive]));

beforeEach(() => {
  window.localStorage.clear();
});

describe('pairingGroupToggleChanges', () => {
  it('falls back to layer defaults when the group was never turned off before', () => {
    const off = group.map((l) => ({ ...l, isActive: false }));
    expect(asMap(pairingGroupToggleChanges(off, 'fortaleza-hall'))).toEqual({
      a: true,
      b: false,
      c: false,
    });
  });

  it('turns the whole group off', () => {
    expect(asMap(pairingGroupToggleChanges(group, 'rio-hall'))).toEqual({
      a: false,
      b: false,
      c: false,
    });
  });

  it('restores the internal toggles from before the group was turned off', () => {
    const custom = [
      { id: 'a', isActive: false, mapperGroupDefault: true },
      { id: 'b', isActive: true, mapperGroupDefault: false },
      { id: 'c', isActive: false, mapperGroupDefault: false },
    ];
    const off = pairingGroupToggleChanges(custom, 'rio-hall');
    expect(asMap(off)).toEqual({ a: false, b: false, c: false });

    const offLayers = custom.map((l) => ({ ...l, isActive: false }));
    const restored = pairingGroupToggleChanges(offLayers, 'rio-hall');
    expect(asMap(restored)).toEqual({ a: false, b: true, c: false });
  });

  it('keeps memory separate per group', () => {
    pairingGroupToggleChanges(group, 'rio-hall');
    const other = group.map((l) => ({ ...l, isActive: false }));
    expect(asMap(pairingGroupToggleChanges(other, 'curitiba-hall'))).toEqual({
      a: true,
      b: false,
      c: false,
    });
  });
});
