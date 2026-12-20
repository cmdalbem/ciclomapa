/**
 * Debug overlay that marks where any two lines land on the same screen pixels,
 * whatever their structure (lanes, shared paths, official GIS, ...).
 *
 * Each line is stroked additively into a canvas, so every stroke adds a fixed
 * amount of red. An SVG filter then turns any pixel past the threshold (two or
 * more strokes) solid magenta. The threshold runs on the GPU, so there's no
 * readback of the canvas into JavaScript.
 */

const LINE_CSS_PX = 5;
const STROKE_RED = 64;
const FILTER_ID = 'cm-optical-overlap';
// Alpha (= red / 255) at or above which a pixel counts as overlapping. 90 / 255 ≈ 0.35.
const FILTER_STEPS = 20;
const FILTER_THRESHOLD_STEP = 7;

function ensureOverlapFilter() {
  if (document.getElementById(FILTER_ID)) return;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.position = 'absolute';
  const table = Array.from({ length: FILTER_STEPS }, (_, i) =>
    i < FILTER_THRESHOLD_STEP ? 0 : 1
  ).join(' ');
  svg.innerHTML = `<filter id="${FILTER_ID}" color-interpolation-filters="sRGB">
    <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0.169  0 0 0 0 0.839  1 0 0 0 0"/>
    <feComponentTransfer><feFuncA type="discrete" tableValues="${table}"/></feComponentTransfer>
  </filter>`;
  document.body.appendChild(svg);
}

function intersects(bbox, bounds) {
  return !(
    bbox[0] > bounds.getEast() ||
    bbox[2] < bounds.getWest() ||
    bbox[1] > bounds.getNorth() ||
    bbox[3] < bounds.getSouth()
  );
}

export default class OpticalOverlap {
  /**
   * @param {mapboxgl.Map} map
   * @param {() => Array<{ coords: number[][], bbox: number[] }>} getLines
   */
  constructor(map, getLines) {
    this.map = map;
    this.getLines = getLines;
    this.enabled = false;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'cm-optical-overlap';
    Object.assign(this.canvas.style, {
      position: 'absolute',
      top: '0',
      left: '0',
      width: '100%',
      height: '100%',
      pointerEvents: 'none',
      zIndex: '1',
      filter: `url(#${FILTER_ID})`,
    });
    this.onMove = () => this.draw();
  }

  setEnabled(on) {
    if (on === this.enabled) return;
    this.enabled = on;
    if (on) {
      ensureOverlapFilter();
      this.map.getContainer().appendChild(this.canvas);
      this.map.on('moveend', this.onMove);
      this.draw();
    } else {
      this.map.off('moveend', this.onMove);
      this.canvas.remove();
    }
  }

  refresh() {
    if (this.enabled) this.draw();
  }

  draw() {
    const map = this.map;
    const container = map.getContainer();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(container.clientWidth * dpr);
    const h = Math.round(container.clientHeight * dpr);
    if (!w || !h) return;

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }

    const ctx = this.canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = `rgb(${STROKE_RED},0,0)`;
    ctx.lineWidth = LINE_CSS_PX * dpr;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';

    const bounds = map.getBounds();
    for (const { coords, bbox } of this.getLines()) {
      if (!intersects(bbox, bounds)) continue;
      ctx.beginPath();
      coords.forEach(([lng, lat], i) => {
        const p = map.project([lng, lat]);
        if (i === 0) ctx.moveTo(p.x * dpr, p.y * dpr);
        else ctx.lineTo(p.x * dpr, p.y * dpr);
      });
      ctx.stroke();
    }
  }
}
