import OpticalOverlap from './OpticalOverlap.js';

function fakeCtx() {
  return {
    setTransform: jest.fn(),
    clearRect: jest.fn(),
    beginPath: jest.fn(),
    moveTo: jest.fn(),
    lineTo: jest.fn(),
    stroke: jest.fn(),
  };
}

function fakeMap(bounds = { west: -1, east: 2, south: -1, north: 1 }) {
  const container = document.createElement('div');
  Object.defineProperty(container, 'clientWidth', { value: 200 });
  Object.defineProperty(container, 'clientHeight', { value: 100 });
  return {
    getContainer: () => container,
    getBounds: () => ({
      getWest: () => bounds.west,
      getEast: () => bounds.east,
      getSouth: () => bounds.south,
      getNorth: () => bounds.north,
    }),
    project: ([lng, lat]) => ({ x: lng, y: lat }),
    on: jest.fn(),
    off: jest.fn(),
  };
}

const line = (bbox, coords) => ({ bbox, coords });

afterEach(() => {
  jest.restoreAllMocks();
  document.getElementById('cm-optical-overlap')?.remove();
});

it('strokes only lines that are inside the current view', () => {
  const ctx = fakeCtx();
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx);

  const visible = line(
    [0, 0, 1, 0],
    [
      [0, 0],
      [1, 0],
    ]
  );
  const offscreen = line(
    [10, 10, 11, 10],
    [
      [10, 10],
      [11, 10],
    ]
  );
  const map = fakeMap();
  const overlay = new OpticalOverlap(map, () => [visible, offscreen]);
  overlay.setEnabled(true);

  expect(map.on).toHaveBeenCalledWith('moveend', expect.any(Function));
  expect(ctx.stroke).toHaveBeenCalledTimes(1);
  expect(ctx.moveTo).toHaveBeenCalledWith(0, 0);
  expect(ctx.lineTo).toHaveBeenCalledWith(1, 0);
});

it('applies the overlap filter to the canvas and detaches on disable', () => {
  jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => fakeCtx());
  const map = fakeMap();
  const overlay = new OpticalOverlap(map, () => []);
  overlay.setEnabled(true);

  expect(document.getElementById('cm-optical-overlap')).toBeInTheDocument();
  expect(overlay.canvas.style.filter).toBe('url(#cm-optical-overlap)');
  expect(map.getContainer().contains(overlay.canvas)).toBe(true);

  overlay.setEnabled(false);
  expect(map.off).toHaveBeenCalledWith('moveend', expect.any(Function));
  expect(map.getContainer().contains(overlay.canvas)).toBe(false);
});
