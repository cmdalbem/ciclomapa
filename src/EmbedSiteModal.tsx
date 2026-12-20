import React, { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Input, Modal, Segmented, Spin, Switch } from 'antd';
import { HiOutlineCheck, HiOutlineClipboard } from 'react-icons/hi2';

import { EMBED_DIALOG_QUERY_PARAM, searchWithEmbedDialog } from './config/routes.js';
import { SITE_URL } from './utils/documentMeta.js';

// react-icons types the icon as returning ReactNode, which React 19 JSX rejects.
const HiOutlineClipboardIcon = HiOutlineClipboard as unknown as React.FC<
  React.SVGProps<SVGElement>
>;
const HiOutlineCheckIcon = HiOutlineCheck as unknown as React.FC<React.SVGProps<SVGElement>>;

export const DEFAULT_EMBED_WIDTH = '100%';
export const DEFAULT_EMBED_HEIGHT = '320';
export const EMBED_DIALOG_WIDTH = 640;

export type EmbedSize = 'small' | 'medium' | 'large' | 'custom';

const EMBED_SIZE_PRESETS: Record<
  Exclude<EmbedSize, 'custom'>,
  { width: string; height: string }
> = {
  small: { width: '100%', height: '240' },
  medium: { width: DEFAULT_EMBED_WIDTH, height: DEFAULT_EMBED_HEIGHT },
  large: { width: '100%', height: '480' },
};
// The preview is smaller than the app map, so the same zoom looks tighter.
// One level out is a rough stand-in for that size gap.
const EMBED_ZOOM_OUT = 2;

type Viewport = { lat: number; lng: number; zoom: number };

type EmbedSiteModalProps = {
  area?: string;
  lat?: number | null;
  lng?: number | null;
  zoom?: number | null;
  getViewport?: () => Viewport | null;
  embedMode?: boolean;
};

export function shortAreaLabel(area: string | undefined | null): string {
  return String(area || '')
    .split(',')
    .slice(0, 2)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}

export function normalizeEmbedWidth(raw: string): string | null {
  const text = String(raw || '').trim();
  const percent = text.match(/^(\d+(?:\.\d+)?)%$/);
  if (percent) {
    const value = Number(percent[1]);
    if (value > 0 && value <= 100) return `${percent[1]}%`;
    return null;
  }
  const pixels = text.match(/^(\d+(?:\.\d+)?)(?:px)?$/i);
  if (!pixels) return null;
  const value = Number(pixels[1]);
  if (value < 160 || value > 2400) return null;
  return String(Math.round(value));
}

export function normalizeEmbedHeight(raw: string): string | null {
  const match = String(raw || '')
    .trim()
    .match(/^(\d+(?:\.\d+)?)(?:\s*px)?$/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (value < 200 || value > 2000) return null;
  return String(Math.round(value));
}

function parseEmbedNumber(raw: string): number | null {
  const text = String(raw || '')
    .trim()
    .replace(',', '.');
  if (!/^-?(?:\d+\.?\d*|\.\d+)$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

export function parseEmbedLat(raw: string): number | null {
  const value = parseEmbedNumber(raw);
  if (value == null || value < -90 || value > 90) return null;
  return value;
}

export function parseEmbedLng(raw: string): number | null {
  const value = parseEmbedNumber(raw);
  if (value == null || value < -180 || value > 180) return null;
  return value;
}

export function parseEmbedZoom(raw: string): number | null {
  const value = parseEmbedNumber(raw);
  if (value == null || value < 0 || value > 22) return null;
  return value;
}

function formatEmbedLat(lat: number): string {
  return lat.toFixed(7);
}

function formatEmbedLng(lng: number): string {
  return lng.toFixed(7);
}

function formatEmbedZoom(zoom: number): string {
  return zoom.toFixed(2);
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildEmbedSrc(
  origin: string,
  pathname: string,
  viewport: Viewport,
  legend = true
): string {
  const path = pathname && pathname.startsWith('/') ? pathname : `/${pathname || ''}`;
  const params = new URLSearchParams();
  params.set('embed', 'true');
  params.set('lat', viewport.lat.toFixed(7));
  params.set('lng', viewport.lng.toFixed(7));
  params.set('z', viewport.zoom.toFixed(2));
  if (!legend) params.set('legend', 'false');
  const base = origin.replace(/\/$/, '');
  return `${base}${path}?${params.toString()}`;
}

export function buildEmbedSnippet({
  pathname,
  area,
  viewport,
  width,
  height,
  legend = true,
}: {
  pathname: string;
  area?: string;
  viewport: Viewport;
  width: string;
  height: string;
  legend?: boolean;
}): string {
  const src = buildEmbedSrc(SITE_URL, pathname, viewport, legend);
  const label = shortAreaLabel(area);
  const title = label ? `Mapa cicloviário de ${label}` : 'Mapa cicloviário';
  return `<iframe src="${escapeAttr(src)}" width="${width}" height="${height}" style="border:0;max-width:100%" loading="lazy" title="${escapeAttr(title)}"></iframe>`;
}

export function viewportFromEmbedSearch(search: string): Viewport | null {
  const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const latRaw = params.get('lat');
  const lngRaw = params.get('lng');
  const zoomRaw = params.get('z');
  if (!latRaw || !lngRaw || !zoomRaw) return null;
  const lat = Number(latRaw);
  const lng = Number(lngRaw);
  const zoom = Number(zoomRaw);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(zoom)) return null;
  return { lat, lng, zoom };
}

function readPreviewMapCamera(frame: HTMLIFrameElement | null): Viewport | null {
  try {
    const container = frame?.contentDocument?.querySelector('[data-testid="map-container"]') as
      | (HTMLElement & {
          _cicloMap?: { getCenter: () => { lat: number; lng: number }; getZoom: () => number };
        })
      | null;
    const map = container?._cicloMap;
    if (!map || typeof map.getCenter !== 'function' || typeof map.getZoom !== 'function')
      return null;
    const center = map.getCenter();
    const zoom = map.getZoom();
    if (!Number.isFinite(center.lat) || !Number.isFinite(center.lng) || !Number.isFinite(zoom)) {
      return null;
    }
    return { lat: center.lat, lng: center.lng, zoom };
  } catch {
    return null;
  }
}

function sameViewport(a: Viewport | null, b: Viewport | null): boolean {
  if (!a || !b) return false;
  return (
    a.lat.toFixed(7) === b.lat.toFixed(7) &&
    a.lng.toFixed(7) === b.lng.toFixed(7) &&
    a.zoom.toFixed(2) === b.zoom.toFixed(2)
  );
}

function readViewport(
  getViewport: EmbedSiteModalProps['getViewport'],
  lat: number | null | undefined,
  lng: number | null | undefined,
  zoom: number | null | undefined
): Viewport | null {
  const live = typeof getViewport === 'function' ? getViewport() : null;
  const nextLat = live && Number.isFinite(live.lat) ? live.lat : lat;
  const nextLng = live && Number.isFinite(live.lng) ? live.lng : lng;
  const nextZoom = live && Number.isFinite(live.zoom) ? live.zoom : zoom;
  if (!Number.isFinite(nextLat) || !Number.isFinite(nextLng) || !Number.isFinite(nextZoom)) {
    return null;
  }
  return { lat: nextLat as number, lng: nextLng as number, zoom: nextZoom as number };
}

type CameraField = 'lat' | 'lng' | 'zoom';

type BodyProps = {
  latInput: string;
  lngInput: string;
  zoomInput: string;
  lat: number | null;
  lng: number | null;
  zoom: number | null;
  size: EmbedSize;
  legendOn: boolean;
  widthInput: string;
  heightInput: string;
  width: string | null;
  height: string | null;
  previewSrc: string;
  previewRef: React.RefObject<HTMLIFrameElement | null>;
  snippet: string;
  copied: boolean;
  cameraPending: boolean;
  onLat: (value: string) => void;
  onLng: (value: string) => void;
  onZoom: (value: string) => void;
  onCameraFocus: (field: CameraField) => void;
  onCameraBlur: (field: CameraField) => void;
  onSize: (value: EmbedSize) => void;
  onLegend: (value: boolean) => void;
  onWidth: (value: string) => void;
  onHeight: (value: string) => void;
  onCopy: () => void;
};

function EmbedDialogBody({
  latInput,
  lngInput,
  zoomInput,
  lat,
  lng,
  zoom,
  size,
  legendOn,
  widthInput,
  heightInput,
  width,
  height,
  previewSrc,
  previewRef,
  snippet,
  copied,
  cameraPending,
  onLat,
  onLng,
  onZoom,
  onCameraFocus,
  onCameraBlur,
  onSize,
  onLegend,
  onWidth,
  onHeight,
  onCopy,
}: BodyProps) {
  const muted = 'opacity-60';

  return (
    <div>
      <p className="m-0 mb-4 text-sm opacity-70">
        Leve o mapa cicloviário da sua cidade para o seu site! Ajuste a posição do mapa e o zoom, e
        aí é só copiar código abaixo e colar no seu site para exibir um mapa interativo e sempre
        atualizado de ciclovias, bicicletários e muito mais.
      </p>

      <div className="flex items-start gap-5 mb-4">
        <div className="min-w-0 flex-1">
          <span className={`block text-xs font-medium mb-1 ${muted}`}>Tamanho</span>
          <Segmented
            block
            size="small"
            aria-label="Tamanho"
            value={size}
            onChange={(value) => onSize(value as EmbedSize)}
            options={[
              { label: 'Pequeno', value: 'small' },
              { label: 'Médio', value: 'medium' },
              { label: 'Grande', value: 'large' },
              { label: 'Personalizado', value: 'custom' },
            ]}
          />
          {size === 'custom' ? (
            <div className="mt-2 flex gap-2">
              <label className="min-w-0 flex-1">
                <span className={`block text-xs font-medium mb-1 ${muted}`}>Largura</span>
                <Input
                  variant="filled"
                  size="small"
                  value={widthInput}
                  onChange={(event) => onWidth(event.target.value)}
                  aria-label="Largura"
                  status={width ? undefined : 'error'}
                />
              </label>
              <label className="min-w-0 flex-1">
                <span className={`block text-xs font-medium mb-1 ${muted}`}>Altura</span>
                <Input
                  variant="filled"
                  size="small"
                  value={heightInput}
                  onChange={(event) => onHeight(event.target.value)}
                  aria-label="Altura"
                  status={height ? undefined : 'error'}
                  suffix={<span className="opacity-40">px</span>}
                />
              </label>
            </div>
          ) : null}
          {size === 'custom' && (!width || !height) ? (
            <p className="mt-1 mb-0 text-xs text-red-500">
              Largura em % ou px, altura em px. Por exemplo 100% e 600.
            </p>
          ) : null}
        </div>
        <label className="flex flex-shrink-0 flex-col items-start">
          <span className={`block text-xs font-medium mb-1 ${muted}`}>Legenda</span>
          <span className="flex h-6 items-center gap-2">
            <Switch size="small" checked={legendOn} onChange={onLegend} aria-label="Legenda" />
            <span className={`text-xs ${muted}`}>{legendOn ? 'Mostrar' : 'Esconder'}</span>
          </span>
        </label>
      </div>

      <div>
        <span className={`block text-xs font-medium mb-1 ${muted}`}>Prévia</span>
        <div className="overflow-hidden rounded-xl border border-black border-opacity-10">
          {previewSrc && height ? (
            <iframe
              ref={previewRef}
              src={previewSrc}
              title="Prévia do mapa incorporado"
              width={width || '100%'}
              height={Number(height)}
              style={{ border: 0, maxWidth: '100%', display: 'block' }}
            />
          ) : (
            <div className="h-40 rounded-lg border border-gray-300 px-2.5" />
          )}
        </div>
      </div>

      <div className="mt-3 flex gap-2">
        <label className="min-w-0 flex-1">
          <span className={`block text-xs font-medium mb-1 ${muted}`}>Latitude</span>
          <Input
            variant="filled"
            size="small"
            value={latInput}
            onChange={(event) => onLat(event.target.value)}
            onFocus={() => onCameraFocus('lat')}
            onBlur={() => onCameraBlur('lat')}
            aria-label="Latitude"
            inputMode="decimal"
            disabled={cameraPending}
            status={lat == null ? 'error' : undefined}
          />
        </label>
        <label className="min-w-0 flex-1">
          <span className={`block text-xs font-medium mb-1 ${muted}`}>Longitude</span>
          <Input
            variant="filled"
            size="small"
            value={lngInput}
            onChange={(event) => onLng(event.target.value)}
            onFocus={() => onCameraFocus('lng')}
            onBlur={() => onCameraBlur('lng')}
            aria-label="Longitude"
            inputMode="decimal"
            disabled={cameraPending}
            status={lng == null ? 'error' : undefined}
          />
        </label>
        <label className="min-w-0" style={{ width: '4.75rem' }}>
          <span className={`block text-xs font-medium mb-1 ${muted}`}>Zoom</span>
          <Input
            variant="filled"
            size="small"
            value={zoomInput}
            onChange={(event) => onZoom(event.target.value)}
            onFocus={() => onCameraFocus('zoom')}
            onBlur={() => onCameraBlur('zoom')}
            aria-label="Zoom"
            inputMode="decimal"
            disabled={cameraPending}
            status={zoom == null ? 'error' : undefined}
          />
        </label>
      </div>

      <div className="mt-4">
        <span className={`block text-xs font-medium mb-1 ${muted}`}>Código para copiar</span>
        <div
          className={`rounded-lg relative transition-colors group${snippet && !cameraPending ? ' cursor-pointer' : ''}`}
          style={{ background: 'var(--ant-color-fill-tertiary)' }}
          onClick={snippet && !cameraPending ? onCopy : undefined}
          onMouseEnter={
            snippet && !cameraPending
              ? (event) => {
                  event.currentTarget.style.background = 'var(--ant-color-fill-secondary)';
                }
              : undefined
          }
          onMouseLeave={
            snippet && !cameraPending
              ? (event) => {
                  event.currentTarget.style.background = 'var(--ant-color-fill-tertiary)';
                }
              : undefined
          }
        >
          <pre
            className={`embed-snippet m-0 px-2 py-1 text-xs leading-relaxed whitespace-pre-wrap break-all ${cameraPending ? 'opacity-20' : ''}`}
            data-testid="embed-snippet"
          >
            {snippet}
          </pre>
          {cameraPending ? (
            <div className="absolute inset-0 flex items-center justify-center">
              <Spin aria-label="Atualizando o código" />
            </div>
          ) : (
            <div
              className={`pointer-events-none absolute inset-0 flex items-center justify-center transition-opacity ${
                copied
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
              }`}
            >
              <Button
                type="primary"
                size="small"
                disabled={!snippet}
                icon={
                  copied ? (
                    <HiOutlineCheckIcon aria-hidden />
                  ) : (
                    <HiOutlineClipboardIcon aria-hidden />
                  )
                }
              >
                {copied ? 'Copiado' : 'Copiar'}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function EmbedSiteModal({
  area = '',
  lat = null,
  lng = null,
  zoom = null,
  getViewport,
  embedMode = false,
}: EmbedSiteModalProps) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const open = !embedMode && searchParams.has(EMBED_DIALOG_QUERY_PARAM);

  const previewRef = useRef<HTMLIFrameElement | null>(null);
  const seenPreviewCameraRef = useRef(false);
  const previewCameraRef = useRef<Viewport | null>(null);
  const viewportRef = useRef<Viewport | null>(null);
  const focusedCameraRef = useRef<CameraField | null>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [previewCamera, setPreviewCamera] = useState<Viewport | null>(null);
  const [latInput, setLatInput] = useState('');
  const [lngInput, setLngInput] = useState('');
  const [zoomInput, setZoomInput] = useState('');
  const latInputRef = useRef('');
  const lngInputRef = useRef('');
  const zoomInputRef = useRef('');
  const syncedCameraRef = useRef<Viewport | null>(null);
  latInputRef.current = latInput;
  lngInputRef.current = lngInput;
  zoomInputRef.current = zoomInput;
  viewportRef.current = viewport;

  const aimPreview = (next: Viewport | null) => {
    seenPreviewCameraRef.current = false;
    previewCameraRef.current = next;
    setPreviewCamera(next);
  };
  const [size, setSize] = useState<EmbedSize>('medium');
  const [legendOn, setLegendOn] = useState(true);
  const [widthInput, setWidthInput] = useState(DEFAULT_EMBED_WIDTH);
  const [heightInput, setHeightInput] = useState(DEFAULT_EMBED_HEIGHT);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const [cameraPending, setCameraPending] = useState(false);

  const sizeChoice =
    size === 'custom' ? { width: widthInput, height: heightInput } : EMBED_SIZE_PRESETS[size];
  const width = normalizeEmbedWidth(sizeChoice.width);
  const height = normalizeEmbedHeight(sizeChoice.height);
  const parsedLat = parseEmbedLat(latInput);
  const parsedLng = parseEmbedLng(lngInput);
  const parsedZoom = parseEmbedZoom(zoomInput);

  const close = () => {
    const liveSearch = window.location.search;
    const source = new URLSearchParams(liveSearch).has(EMBED_DIALOG_QUERY_PARAM)
      ? liveSearch
      : `?${searchParams.toString()}`;
    navigate(
      {
        pathname: location.pathname,
        search: searchWithEmbedDialog(source, false),
      },
      { replace: true }
    );
  };

  useEffect(() => {
    if (!open) {
      setViewport(null);
      aimPreview(null);
      setLatInput('');
      setLngInput('');
      setZoomInput('');
      syncedCameraRef.current = null;
      setSize('medium');
      setLegendOn(true);
      setWidthInput(DEFAULT_EMBED_WIDTH);
      setHeightInput(DEFAULT_EMBED_HEIGHT);
      setCopied(false);
      if (copiedTimerRef.current != null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
      setCameraPending(false);
      focusedCameraRef.current = null;
      return;
    }
    const captured = readViewport(getViewport, lat, lng, zoom);
    const current = captured
      ? { ...captured, zoom: Math.max(0, captured.zoom - EMBED_ZOOM_OUT) }
      : null;
    setViewport(current);
    aimPreview(current);
    if (current) {
      setLatInput(formatEmbedLat(current.lat));
      setLngInput(formatEmbedLng(current.lng));
      setZoomInput(formatEmbedZoom(current.zoom));
      syncedCameraRef.current = current;
    }
    // Capture the map camera once, when the dialog opens, one zoom level out.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!viewport) return;
    const previous = syncedCameraRef.current;
    // A focused field can stay put while the user is mid-edit. If it still shows
    // the last synced camera, a preview move is allowed to replace it.
    const latUntouched = !previous || latInputRef.current === formatEmbedLat(previous.lat);
    const lngUntouched = !previous || lngInputRef.current === formatEmbedLng(previous.lng);
    const zoomUntouched = !previous || zoomInputRef.current === formatEmbedZoom(previous.zoom);
    if (focusedCameraRef.current !== 'lat' || latUntouched) {
      setLatInput(formatEmbedLat(viewport.lat));
    }
    if (focusedCameraRef.current !== 'lng' || lngUntouched) {
      setLngInput(formatEmbedLng(viewport.lng));
    }
    if (focusedCameraRef.current !== 'zoom' || zoomUntouched) {
      setZoomInput(formatEmbedZoom(viewport.zoom));
    }
    syncedCameraRef.current = viewport;
  }, [viewport]);

  useEffect(() => {
    if (!open) return undefined;
    const timer = window.setInterval(() => {
      const live = readPreviewMapCamera(previewRef.current);
      const shown = viewportRef.current;
      const pending = Boolean(
        seenPreviewCameraRef.current && live && shown && !sameViewport(live, shown)
      );
      setCameraPending((current) => (current === pending ? current : pending));

      let search = '';
      try {
        search = previewRef.current?.contentWindow?.location?.search || '';
      } catch {
        return;
      }
      const next = viewportFromEmbedSearch(search);
      const asked = previewCameraRef.current;
      if (!next || !asked) return;
      if (sameViewport(next, asked)) {
        seenPreviewCameraRef.current = true;
        return;
      }
      // Ignore the previous document while the iframe is still loading the camera we asked for.
      if (!seenPreviewCameraRef.current || sameViewport(next, viewportRef.current)) return;
      setViewport(next);
    }, 100);
    return () => window.clearInterval(timer);
  }, [open]);

  const commitCamera = (next: Viewport) => {
    const current = viewportRef.current;
    if (current && sameViewport(next, current)) return;
    setViewport(next);
    aimPreview(next);
  };

  const onLat = (value: string) => {
    setLatInput(value);
    const nextLat = parseEmbedLat(value);
    const current = viewportRef.current;
    if (nextLat == null || !current) return;
    commitCamera({ ...current, lat: nextLat });
  };

  const onLng = (value: string) => {
    setLngInput(value);
    const nextLng = parseEmbedLng(value);
    const current = viewportRef.current;
    if (nextLng == null || !current) return;
    commitCamera({ ...current, lng: nextLng });
  };

  const onZoom = (value: string) => {
    setZoomInput(value);
    const nextZoom = parseEmbedZoom(value);
    const current = viewportRef.current;
    if (nextZoom == null || !current) return;
    commitCamera({ ...current, zoom: nextZoom });
  };

  const onCameraBlur = (field: CameraField) => {
    focusedCameraRef.current = null;
    const current = viewportRef.current;
    if (!current) return;
    if (field === 'lat') setLatInput(formatEmbedLat(current.lat));
    if (field === 'lng') setLngInput(formatEmbedLng(current.lng));
    if (field === 'zoom') setZoomInput(formatEmbedZoom(current.zoom));
  };

  const snippet =
    viewport && parsedLat != null && parsedLng != null && parsedZoom != null && width && height
      ? buildEmbedSnippet({
          pathname: location.pathname,
          area,
          viewport,
          width,
          height,
          legend: legendOn,
        })
      : '';

  const previewSrc =
    previewCamera && typeof window !== 'undefined'
      ? buildEmbedSrc(window.location.origin, location.pathname, previewCamera, legendOn)
      : '';

  const copySnippet = async () => {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      setCopied(true);
      if (copiedTimerRef.current != null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copiedTimerRef.current = null;
      }, 3000);
    } catch {
      setCopied(false);
    }
  };

  if (!open) return null;

  const body = (
    <EmbedDialogBody
      latInput={latInput}
      lngInput={lngInput}
      zoomInput={zoomInput}
      lat={parsedLat}
      lng={parsedLng}
      zoom={parsedZoom}
      size={size}
      legendOn={legendOn}
      widthInput={widthInput}
      heightInput={heightInput}
      width={width}
      height={height}
      previewSrc={previewSrc}
      previewRef={previewRef}
      snippet={snippet}
      copied={copied}
      cameraPending={cameraPending}
      onLat={onLat}
      onLng={onLng}
      onZoom={onZoom}
      onCameraFocus={(field) => {
        focusedCameraRef.current = field;
      }}
      onCameraBlur={onCameraBlur}
      onLegend={(value) => {
        setLegendOn(value);
        // The iframe src stays put while the preview is panned, so a legend reload
        // has to start from the camera now on screen.
        const next = readPreviewMapCamera(previewRef.current) || viewportRef.current;
        if (!next) return;
        setViewport(next);
        aimPreview(next);
      }}
      onSize={(next) => {
        setSize(next);
        if (next !== 'custom') {
          setWidthInput(EMBED_SIZE_PRESETS[next].width);
          setHeightInput(EMBED_SIZE_PRESETS[next].height);
        }
      }}
      onWidth={setWidthInput}
      onHeight={setHeightInput}
      onCopy={copySnippet}
    />
  );

  return (
    <Modal
      title="Incorporar no seu site"
      open
      onCancel={close}
      footer={null}
      centered
      destroyOnHidden
      width={
        width && !width.endsWith('%')
          ? Math.max(EMBED_DIALOG_WIDTH, Number(width) + 48)
          : EMBED_DIALOG_WIDTH
      }
    >
      {body}
    </Modal>
  );
}
