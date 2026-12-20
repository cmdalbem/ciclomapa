import React, { Component, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PropTypes from 'prop-types';
import { Popover, Button, Select, Checkbox, Dropdown, Modal, Switch, Tabs, Tooltip } from 'antd';
import './AnalyticsSidebar.css';

import {
  PieChart,
  Pie,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  CartesianGrid,
} from 'recharts';

import {
  HiX as IconClose,
  HiInformationCircle as IconInfo,
  HiOutlineRefresh as IconUpdate,
  HiOutlineChevronDown as IconCaret,
  HiDownload as IconDownload,
  HiDotsVertical as IconMore,
  HiOutlineDatabase as IconDatabase,
} from 'react-icons/hi';

import { MdAccountBalance as IconPrefeitura } from 'react-icons/md';
import { HiTableCells as IconComparativos } from 'react-icons/hi2';

import {
  CITY_SWITCHER_MINI_CHART_LAYER_IDS,
  ENABLE_OSM_RANKING_LENGTHS_CACHE,
  LENGTH_CALCULATE_STRATEGIES,
  LENGTH_COUNTED_LAYER_IDS,
} from './config/constants.js';
import { THIN_SPACE, appendKmUnit } from './utils/routeUtils.js';
import { slugify, timeSince } from './utils/utils.js';
import Storage from './Storage.js';
import { hyphenateSync } from 'hyphen/pt';
import { appModal } from './antdModal.js';
import {
  listCitiesWithMetric,
  citySlugFromLocationLabel,
  metricHistoryYears,
} from './AirtableDatabase.js';
import {
  getCanonicalCitySlug,
  getPredefinedCitySlugDefinition,
  getPredefinedCityStaticLocation,
} from './config/citySlugCatalog.js';
import { BRAZIL_CAPITAL_CITY_SLUGS } from './config/topCitiesCatalog.js';
import { PARALLEL_DEDUPE_ENGINES } from './utils/parallelDedupeEngines/engineTypes.js';
import {
  CityInfraMiniRing,
  CityInfraMiniRingPlaceholder,
  miniChartSliceTotalKm,
} from './components/CityInfraMiniRing';

const SOFT_HYPHEN = '\u00AD';

const PIE_CHART_WIDTH_PX = 207;
const nullableNumber = PropTypes.oneOfType([PropTypes.number, PropTypes.oneOf([null])]);

const INFRA_LAYER_IDS = LENGTH_COUNTED_LAYER_IDS;

// Same slice as the city-hall / picker mini chart: ciclovia + ciclofaixa only.
// Ciclorrota and calçada stay countable but off the total until the user turns them on.
const DEFAULT_LENGTHS_INCLUDE = () =>
  INFRA_LAYER_IDS.reduce((acc, id) => {
    acc[id] = CITY_SWITCHER_MINI_CHART_LAYER_IDS.includes(id);
    return acc;
  }, {});

// v2: defaults dropped ciclorrota / calçada from the total. Bumped so old all-true prefs reset.
const STORAGE_KEY_LENGTHS_INCLUDE = 'analyticsViasLengthsInclude_v2';

function formatCitiesMetricValue(value, kind) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '';
  if (kind === 'percent') {
    return `${n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`;
  }
  if (kind === 'index') {
    return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (kind === 'km') {
    return appendKmUnit(n.toFixed(1));
  }
  return String(n);
}

function rankingCityCopy(slug, cityName) {
  const areaLabel = getPredefinedCityStaticLocation(slug)?.areaLabel;
  const parts = String(areaLabel || cityName)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    name: parts[0] || cityName,
    meta: parts[1] || '',
  };
}

/** Same localStorage key as CitySwitcherModal. Ranking peeks cached OSM lengths for the OSM column. */
const CITY_SWITCHER_STATS_KM_CACHE_KEY = 'ciclomapa_city_switcher_stats_km_v4';
/** Same as STATS_TOTALS_SUCCESS_TTL_MS in CitySwitcherModal (not imported, both are lazy chunks). */
const CITY_SWITCHER_STATS_KM_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Same ids `slugify(layer.name)` gives the live sidebar. The picker cache does not store these. */
const OSM_RANKING_POI_LAYER_IDS = [
  slugify('Bicicletários & paraciclos'),
  slugify('Estações'),
  slugify('Lojas & oficinas'),
];
const OSM_RANKING_COLUMNS = [
  { key: 'ciclovia', label: 'Ciclovias' },
  { key: 'ciclofaixa', label: 'Ciclofaixas' },
  { key: 'km', label: 'Total', sort: true },
  { key: 'ciclorrota', label: 'Ciclorrotas', secondary: true },
  { key: 'calcada-compartilhada', label: 'Calçadas', secondary: true },
  { key: 'pois', label: 'Pontos', secondary: true, count: true },
];

function peekCachedLengthsKmByLayer(slug) {
  if (!slug || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(CITY_SWITCHER_STATS_KM_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const row = parsed && typeof parsed === 'object' ? parsed[slug] : null;
    const fetchedAt = typeof row?.fetchedAt === 'number' ? row.fetchedAt : 0;
    if (Date.now() - fetchedAt > CITY_SWITCHER_STATS_KM_CACHE_TTL_MS) return null;
    const lengths = row?.lengthsKmByLayer;
    return lengths && typeof lengths === 'object' ? lengths : null;
  } catch {
    return null;
  }
}

function lengthsKmByLayerFromStatsDoc(lengths) {
  if (!lengths || typeof lengths !== 'object') return null;
  const out = {};
  for (const id of [...LENGTH_COUNTED_LAYER_IDS, ...OSM_RANKING_POI_LAYER_IDS]) {
    const v = Number(lengths[id]);
    if (Number.isFinite(v) && v >= 0) out[id] = v;
  }
  const hasSomething =
    miniChartSliceTotalKm(out) > 0 ||
    LENGTH_COUNTED_LAYER_IDS.some((id) => Number(out[id]) > 0) ||
    OSM_RANKING_POI_LAYER_IDS.some((id) => Number(out[id]) > 0);
  return hasSomething ? out : null;
}

function rankingLengthsMissingPois(lengths) {
  if (!lengths) return true;
  return OSM_RANKING_POI_LAYER_IDS.some((id) => lengths[id] == null);
}

/** Full OSM ranking rows, including POI counts the city-picker cache does not keep. */
const OSM_RANKING_LENGTHS_CACHE_KEY = 'ciclomapa_osm_ranking_lengths_v1';
let osmRankingCacheRaw;
let osmRankingCacheParsed = {};

function readOsmRankingCache() {
  if (!ENABLE_OSM_RANKING_LENGTHS_CACHE || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(OSM_RANKING_LENGTHS_CACHE_KEY);
    if (raw !== osmRankingCacheRaw) {
      osmRankingCacheRaw = raw;
      const parsed = raw ? JSON.parse(raw) : {};
      osmRankingCacheParsed = parsed && typeof parsed === 'object' ? parsed : {};
    }
  } catch {
    osmRankingCacheRaw = null;
    osmRankingCacheParsed = {};
  }
  return osmRankingCacheParsed;
}

function freshOsmRankingEntry(slug) {
  const row = readOsmRankingCache()[slug];
  if (!row || typeof row.fetchedAt !== 'number') return null;
  if (Date.now() - row.fetchedAt > CITY_SWITCHER_STATS_KM_CACHE_TTL_MS) return null;
  return row;
}

function rememberOsmRankingLengths(updates) {
  if (!ENABLE_OSM_RANKING_LENGTHS_CACHE || !updates || typeof window === 'undefined') return;
  const cache = { ...readOsmRankingCache() };
  const fetchedAt = Date.now();
  for (const [slug, lengths] of Object.entries(updates)) {
    if (!slug) continue;
    cache[slug] = { lengths: lengths || null, fetchedAt };
  }
  try {
    const raw = JSON.stringify(cache);
    window.localStorage.setItem(OSM_RANKING_LENGTHS_CACHE_KEY, raw);
    osmRankingCacheRaw = raw;
    osmRankingCacheParsed = cache;
  } catch {
    /* ignore quota / private mode */
  }
}

function statsDocIdsForRankingSlug(slug) {
  const ids = [];
  const seen = new Set();
  const push = (value) => {
    const id = slugify(String(value || ''));
    if (!id || seen.has(id)) return;
    seen.add(id);
    ids.push(id);
  };
  const canonical = getCanonicalCitySlug(slug) || slug;
  const def = getPredefinedCitySlugDefinition(canonical);
  push(canonical);
  push(slug);
  push(def?.staticLocation?.areaLabel);
  push(getPredefinedCityStaticLocation(slug)?.areaLabel);
  push(def?.query);
  return ids;
}

async function fetchRankingLengthsBySlug(slugs) {
  const unique = [...new Set((slugs || []).filter(Boolean))];
  if (unique.length === 0) return {};
  const storage = new Storage();
  const out = {};
  const fetchedOk = {};
  let nextIndex = 0;
  const concurrency = Math.min(10, unique.length);

  async function worker() {
    for (;;) {
      const i = nextIndex++;
      if (i >= unique.length) return;
      const slug = unique[i];
      const remembered = freshOsmRankingEntry(slug);
      if (remembered) {
        out[slug] = remembered.lengths || null;
        continue;
      }
      const cached = lengthsKmByLayerFromStatsDoc(peekCachedLengthsKmByLayer(slug));
      if (cached && !rankingLengthsMissingPois(cached)) {
        out[slug] = cached;
        continue;
      }
      let fetched = null;
      for (const docId of statsDocIdsForRankingSlug(slug)) {
        try {
          const doc = await storage.getCityStatsDoc(docId);
          const lengths = lengthsKmByLayerFromStatsDoc(doc?.lengths);
          if (lengths) {
            fetched = lengths;
            break;
          }
        } catch {
          // Keep trying the other doc ids for this city.
        }
      }
      // A miss and a thrown read both come back as null. Don't stamp those for a week.
      // Picker km can still fill the row, and the next open will try the stats doc again.
      if (!fetched) {
        if (cached) out[slug] = cached;
        continue;
      }
      const merged = { ...(cached || {}), ...fetched };
      out[slug] = merged;
      fetchedOk[slug] = merged;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  rememberOsmRankingLengths(fetchedOk);
  return out;
}

function readLengthsIncludeFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_LENGTHS_INCLUDE);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const next = DEFAULT_LENGTHS_INCLUDE();
    for (const id of INFRA_LAYER_IDS) {
      if (typeof parsed[id] === 'boolean') next[id] = parsed[id];
    }
    return next;
  } catch {
    return null;
  }
}

const layerShape = PropTypes.shape({
  id: PropTypes.string.isRequired,
  name: PropTypes.string.isRequired,
  shortName: PropTypes.string,
  displayName: PropTypes.string,
  type: PropTypes.string,
  style: PropTypes.shape({
    lineStyle: PropTypes.string,
    lineColor: PropTypes.string,
  }),
});

const OpenStreetMapDisclaimer = () => (
  <p className="m-0 italic opacity-50">
    Estes números se baseiam no estado atual do mapeamento colaborativo no OpenStreetMap e podem não
    refletir a realidade com precisão.
  </p>
);

const PNB_DESCRIPTION =
  'O People Near Bike (pessoas próximas a bicicleta) é apurado anualmente pelo ITDP Brasil para avaliar as políticas de ciclomobilidade com maior efetividade e indica o percentual de pessoas que moram a até 300 metros de ciclovias e ciclofaixas.';
const PREFEITURA_KM_TITLE = 'Dados da Prefeitura 2026';
const PREFEITURA_KM_DESCRIPTION =
  'Total de ciclovias e ciclofaixas divulgada como dados da Prefeitura com base no levantamento anual da Aliança Bike.';
const [PREFEITURA_KM_DESCRIPTION_BEFORE_TYPES, PREFEITURA_KM_DESCRIPTION_AFTER_TYPES] =
  PREFEITURA_KM_DESCRIPTION.split('ciclovias e ciclofaixas');
const PREFEITURA_KM_DISCLAIMER =
  'Estes números são dados da prefeitura mas podem não refletir a realidade com precisão.';
const OSM_CAPITALS_TITLE = 'OpenStreetMap nas capitais';
const OSM_CAPITALS_DESCRIPTION =
  'Extensão de ciclovias e ciclofaixas calculada pelo CicloMapa a partir do OpenStreetMap. Quando a mesma via aparece dos dois lados da rua, entra a média dos dois lados, para não contar a rua duas vezes.';
const OSM_CAPITALS_DISCLAIMER =
  'Estes números se baseiam no estado atual do mapeamento colaborativo no OpenStreetMap e podem não refletir a realidade com precisão.';

const PrefeituraDisclaimer = () => (
  <p className="m-0 italic opacity-50">{PREFEITURA_KM_DISCLAIMER}</p>
);

function comparableAliancaKm(lengths) {
  return CITY_SWITCHER_MINI_CHART_LAYER_IDS.reduce(
    (sum, id) => sum + (lengths && lengths[id] ? Number(lengths[id]) || 0 : 0),
    0
  );
}

const RANKING_VALUE_CLASS = 'text-right text-xs leading-tight whitespace-nowrap tabular-nums';

const ANALYTICS_SKEL_SIZE = {
  lg: 'w-[5.5rem] h-7 mt-1',
  md: 'w-10 h-3 flex-shrink-0',
  bar: 'block w-full h-1 mt-1',
};

const AnalyticsSkeleton = ({ variant = 'md' }) => (
  <span
    data-testid={`analytics-skel-${variant}`}
    className={[
      'inline-block rounded-full animate-pulse-2x bg-white bg-opacity-20',
      ANALYTICS_SKEL_SIZE[variant],
    ].join(' ')}
    aria-hidden
  />
);

AnalyticsSkeleton.propTypes = {
  variant: PropTypes.oneOf(['lg', 'md', 'bar']),
};

class AnalyticsSidebar extends Component {
  constructor(props) {
    super(props);

    this.state = {
      lengthsInclude: readLengthsIncludeFromStorage() || DEFAULT_LENGTHS_INCLUDE(),
      citiesRankingKey: props.rankingKey || null,
    };
  }

  componentDidUpdate(prevProps) {
    if (
      this.props.rankingKey !== prevProps.rankingKey &&
      (this.props.rankingKey || null) !== this.state.citiesRankingKey
    ) {
      this.setState({ citiesRankingKey: this.props.rankingKey || null });
    }
  }

  openCitiesRanking(key) {
    this.setState({ citiesRankingKey: key });
    this.props.onRankingKeyChange?.(key);
  }

  /** Tabs that have enough cities to compare. */
  rankingTabs() {
    return [
      ['osm', 'OSM'],
      ['pnb', 'PNB'],
      ['prefeitura', 'Prefeituras'],
    ]
      .map(([key, label]) => {
        const spec = this.rankingSpecFor(key);
        return spec ? { key, label, spec } : null;
      })
      .filter(Boolean);
  }

  openComparativos(key) {
    const tabs = this.rankingTabs();
    const next = tabs.some((tab) => tab.key === key) ? key : tabs[0]?.key;
    if (!next) return;
    this.openCitiesRanking(next);
  }

  closeCitiesRanking() {
    this.setState({ citiesRankingKey: null });
    this.props.onRankingKeyChange?.(null);
  }

  /** Spec for the comparison dialog of one metric, or null when there aren't enough cities to compare. */
  rankingSpecFor(key) {
    const records = this.props.cityMetadataRecords;
    if (key === 'pnb') {
      const rows = listCitiesWithMetric(records, 'pnb_total', {
        yearPrefix: 'pnb_',
        preferLatestYear: true,
      });
      if (rows.length < 2) return null;
      return {
        title: 'PNB',
        description: PNB_DESCRIPTION,
        link: 'https://itdpbrasil.org/pnb/',
        valueLabel: 'PNB',
        valueKind: 'percent',
        rows,
        years: metricHistoryYears(rows),
      };
    }
    if (key === 'prefeitura') {
      const rows = listCitiesWithMetric(records, 'alianca_2026', {
        yearPrefix: 'alianca_',
      });
      if (rows.length < 2) return null;
      return {
        title: PREFEITURA_KM_TITLE,
        description: PREFEITURA_KM_DESCRIPTION,
        link: 'https://aliancabike.org.br/dados-do-setor/ciclovias-e-ciclofaixas/',
        disclaimer: PREFEITURA_KM_DISCLAIMER,
        valueLabel: 'km',
        valueKind: 'km',
        rows,
        years: metricHistoryYears(rows),
      };
    }
    if (key === 'osm') {
      if (BRAZIL_CAPITAL_CITY_SLUGS.length < 2) return null;
      const rows = BRAZIL_CAPITAL_CITY_SLUGS.map((slug) => {
        const areaLabel = getPredefinedCityStaticLocation(slug)?.areaLabel;
        const cityName = String(areaLabel || slug)
          .split(',')[0]
          .trim();
        return { slug, cityName, value: 0 };
      });
      return {
        title: OSM_CAPITALS_TITLE,
        description: OSM_CAPITALS_DESCRIPTION,
        disclaimer: OSM_CAPITALS_DISCLAIMER,
        valueLabel: 'km',
        valueKind: 'km',
        valueSource: 'osm',
        rows,
      };
    }
    return null;
  }

  generatePatterns(layers) {
    return layers
      .filter((l) => l.style && l.style.lineStyle === 'dashed')
      .map((l) => (
        <pattern
          key={`pattern-${l.id}`}
          id={`pattern-${l.id}`}
          width="4"
          height="4"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="2" cy="2" r="1.5" fill={l.style.lineColor} />
        </pattern>
      ));
  }

  toggleLengthsInclude(layerId) {
    this.setState((prev) => {
      const next = { ...prev.lengthsInclude, [layerId]: !prev.lengthsInclude[layerId] };
      if (!INFRA_LAYER_IDS.some((id) => next[id])) {
        return null;
      }
      try {
        localStorage.setItem(STORAGE_KEY_LENGTHS_INCLUDE, JSON.stringify(next));
      } catch {
        /* ignore quota / private mode */
      }
      return { lengthsInclude: next };
    });
  }

  confirmForceUpdate() {
    appModal.confirm({
      title: 'Sincronizar dados?',
      content:
        'Vamos sincronizar esta cidade com os dados mais recentes do OpenStreetMap. Dependendo do tamanho isso pode levar alguns minutos.',
      okText: 'Sincronizar',
      cancelText: 'Cancelar',
      onOk: () => {
        this.props.forceUpdate?.();
      },
    });
  }

  getInfraLayersSorted() {
    const { layers } = this.props;
    if (!layers) return [];
    const layersById = layers.reduce((acc, layer) => {
      acc[layer.id] = layer;
      return acc;
    }, {});

    return INFRA_LAYER_IDS.map((id) => layersById[id]).filter(Boolean);
  }

  getViasMetrics() {
    const { lengths, isDarkMode } = this.props;
    const { lengthsInclude } = this.state;
    const infraLayers = this.getInfraLayersSorted();

    const rawTotal = INFRA_LAYER_IDS.reduce(
      (sum, id) => sum + (lengths && lengths[id] ? lengths[id] : 0),
      0
    );

    const effectiveTotal = INFRA_LAYER_IDS.reduce((sum, id) => {
      if (!lengthsInclude[id]) return sum;
      return sum + (lengths && lengths[id] ? lengths[id] : 0);
    }, 0);

    const chartsData =
      lengths &&
      infraLayers
        .filter((l) => lengthsInclude[l.id] && Math.floor(lengths[l.id]) > 0)
        .map((l) => ({
          value: lengths[l.id],
          fill: l.style.lineStyle === 'solid' ? l.style.lineColor : `url(#pattern-${l.id})`,
        }));

    const placeholderFill = isDarkMode ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.1)';
    const pieSlices =
      chartsData && chartsData.length > 0 && effectiveTotal > 0
        ? chartsData
        : [{ value: 1, fill: placeholderFill }];

    const hasPieBreakdown = Boolean(chartsData && chartsData.length > 0 && effectiveTotal > 0);

    return { infraLayers, rawTotal, effectiveTotal, pieSlices, hasPieBreakdown };
  }

  render() {
    const { lengths, layers, isDarkMode, cityMetadataRecords } = this.props;
    // The prefeitura km is ciclovia + ciclofaixa only, so it only compares fairly when those are the only types in the total.
    const prefeituraComparable = INFRA_LAYER_IDS.every(
      (id) =>
        Boolean(this.state.lengthsInclude[id]) === CITY_SWITCHER_MINI_CHART_LAYER_IDS.includes(id)
    );
    const pnbCities = listCitiesWithMetric(cityMetadataRecords, 'pnb_total', {
      yearPrefix: 'pnb_',
      preferLatestYear: true,
    });
    const prefeituraCities = listCitiesWithMetric(cityMetadataRecords, 'alianca_2026', {
      yearPrefix: 'alianca_',
    });
    const currentCitySlug = citySlugFromLocationLabel(this.props.location);
    const pnbEvolutionData = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025]
      .map((year) => {
        const value = this.props.cityMetadata && this.props.cityMetadata[`pnb_${year}`];
        return value !== undefined && value !== null
          ? { year: String(year), value: Number(value) }
          : null;
      })
      .filter((item) => item !== null && !Number.isNaN(item.value));
    const latestPnb = pnbEvolutionData.length
      ? pnbEvolutionData[pnbEvolutionData.length - 1]
      : null;

    /** Recharts Tooltip defaults are light-themed only; no native dark mode. */
    const pnbLineChartTooltipProps = isDarkMode
      ? {
          contentStyle: {
            backgroundColor: '#262626',
            border: '1px solid rgba(255, 255, 255, 0.15)',
            borderRadius: 6,
          },
          labelStyle: { color: 'rgba(255, 255, 255, 0.65)' },
          itemStyle: { color: 'rgba(255, 255, 255, 0.9)' },
        }
      : {};

    if (!layers) {
      return;
    }

    const vias = this.getViasMetrics();
    const hasLengthTotals = Boolean(lengths && Object.keys(lengths).length > 0);
    const showLengthsSkeleton = Boolean(this.props.loading) && !hasLengthTotals;
    const poiLayers = layers.filter((l) => l.type === 'poi' && l.name !== 'Comentários');
    const sourceMenuItems = [
      this.props.forceUpdate &&
        this.props.lastUpdate &&
        !this.props.loading && {
          key: 'refresh',
          icon: <IconUpdate className="mt-0.5 self-start" />,
          label: (
            <div className="max-w-[220px] py-0.5 leading-snug">
              <div>Sincronizar</div>
              <div className="mt-0.5 text-xs font-normal opacity-60 whitespace-normal">
                Traz as atualizações do OpenStreetMap para esta cidade.
              </div>
            </div>
          ),
        },
      this.props.downloadData && {
        key: 'download',
        icon: <IconDownload className="mt-0.5 self-start" />,
        label: (
          <div className="max-w-[220px] py-0.5 leading-snug">
            <div>Baixar GeoJSON</div>
            <div className="mt-0.5 text-xs font-normal opacity-60 whitespace-normal">
              Dados da infraestrutura cicloviária desta cidade para uso em seus próprios projetos e
              análises.
            </div>
          </div>
        ),
      },
    ].filter(Boolean);

    const cityName = this.props.location ? this.props.location.split(',')[0].trim() : '';
    const cityWords = cityName ? cityName.split(/\s+/) : [];
    const isSingleWordCity = cityWords.length === 1;
    let cityHead = '';
    let cityTail = '';
    if (cityName) {
      if (isSingleWordCity) {
        const syllables = hyphenateSync(cityName).split(SOFT_HYPHEN);
        const glue = Math.min(2, syllables.length);
        cityHead = syllables.slice(0, -glue).join(SOFT_HYPHEN);
        if (cityHead) {
          cityHead += SOFT_HYPHEN;
        }
        cityTail = syllables.slice(-glue).join('');
      } else {
        cityTail = cityWords[cityWords.length - 1];
        cityHead = `${cityWords.slice(0, -1).join(' ')} `;
      }
    }

    const translateStrategy = {
      random: 'Aleatório',
      optimistic: 'Otimista',
      pessimistic: 'Pessimista',
      average: 'Média',
    };
    const strategiesDropdown = (
      <div className="w-full flex justify-center mb-2">
        <Select
          size="small"
          className="w-full max-w-[200px]"
          value={this.props.lengthCalculationStrategy}
          onChange={this.props.onChangeStrategy}
          options={LENGTH_CALCULATE_STRATEGIES.map((s) => ({
            value: s,
            label: translateStrategy[s],
          }))}
          aria-label="Estratégia de cálculo de extensão"
        />
      </div>
    );
    const translateParallelDedupeEngine = {
      hybrid_tag_geometry: 'Híbrido',
      geometry_first: 'Geometria-first',
      topology_first: 'Topologia-first',
      corridor_merge: 'Corredor',
    };

    const rankingTabs = this.rankingTabs();
    const activeRanking =
      rankingTabs.find((tab) => tab.key === this.state.citiesRankingKey) || null;

    return (
      <div
        id="analyticsSidebar"
        className={`analytics-sidebar relative w-64 border-l border-opacity-10 border-white h-screen overflow-y-auto overflow-x-hidden glass-bg flex flex-col ${
          this.props.open ? 'analytics-sidebar--open' : 'analytics-sidebar--closed'
        }`}
      >
        <div className="px-5 pb-5 flex-1" aria-busy={showLengthsSkeleton || undefined}>
          <div className="flex w-full justify-between items-center pt-2 mt-1">
            <div className="flex items-center">
              <h2 className="my-0">Métricas</h2>
            </div>

            <div className="flex items-center gap-1 -mr-2">
              {rankingTabs.length > 0 && (
                <Tooltip title="Comparativos" placement="bottomLeft">
                  <Button
                    type="text"
                    shape="circle"
                    className="text-xl text-inherit"
                    icon={<IconComparativos />}
                    onClick={() => this.openComparativos()}
                    aria-label="Abrir comparativos"
                  />
                </Tooltip>
              )}
              <Button
                type="text"
                shape="circle"
                className="text-xl text-inherit"
                icon={<IconClose />}
                onClick={() => this.props.toggle(false)}
                aria-label="Fechar painel de métricas"
              />
            </div>
          </div>

          {this.props.location && (
            <button
              type="button"
              className="mt-3 mb-2 block w-full min-w-0 text-left bg-transparent border-0 p-0 cursor-pointer text-inherit hover:opacity-80 transition-opacity duration-200"
              onClick={this.props.openCityPicker}
              aria-label={`Trocar cidade. Cidade atual: ${this.props.location}`}
            >
              <div
                className={[
                  'text-3xl leading-snug uppercase font-heading-display',
                  isSingleWordCity && 'hyphens-manual',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                {cityHead}
                <span className="whitespace-nowrap">
                  {cityTail}
                  <IconCaret
                    className="inline align-middle opacity-60 ml-0.5"
                    size="0.55em"
                    aria-hidden
                  />
                </span>
              </div>
              <div className="mt-2 text-lg tracking-tight opacity-50 leading-tight">
                {this.props.location.split(',')[1] && `${this.props.location.split(',')[1]}`}
              </div>
            </button>
          )}

          <Section
            title="Vias"
            compareLabel="Comparar capitais no OpenStreetMap"
            onCompare={
              BRAZIL_CAPITAL_CITY_SLUGS.length >= 2 ? () => this.openComparativos('osm') : undefined
            }
            description={
              <p className="m-0">
                As extensões totais das vias são calculadas automaticamente com base nos dados do
                OpenStreetMap.
              </p>
            }
            disclaimer={<OpenStreetMapDisclaimer />}
          >
            {(this.props.debugMode || this.props.mapperMode) && (
              <div className="cm-mapper-box mb-4" data-mapper-box>
                <div className="cm-mapper-box__label">Modo mapeador</div>
                <div className="flex flex-col gap-2">
                  {this.props.onFollowViewportCityChange && (
                    <div className="flex items-center gap-2">
                      <Switch
                        size="small"
                        checked={!!this.props.followViewportCity}
                        onChange={this.props.onFollowViewportCityChange}
                        title="Troca as métricas quando o mapa vai para outro município"
                        aria-label="Mudar de cidade automaticamente com o mapa"
                      />
                      <span
                        className="text-xs font-normal opacity-60 leading-snug cursor-pointer"
                        onClick={() =>
                          this.props.onFollowViewportCityChange(!this.props.followViewportCity)
                        }
                      >
                        Mudar cidade automaticamente
                      </span>
                    </div>
                  )}
                  {strategiesDropdown}
                  <Select
                    size="small"
                    className="w-full max-w-[200px]"
                    value={this.props.parallelDedupeEngine}
                    onChange={this.props.onChangeParallelDedupeEngine}
                    options={PARALLEL_DEDUPE_ENGINES.map((engineId) => ({
                      value: engineId,
                      label: translateParallelDedupeEngine[engineId] || engineId,
                    }))}
                    aria-label="Motor de detecção de vias paralelas"
                  />
                </div>
              </div>
            )}

            <div className={`relative${showLengthsSkeleton ? ' animate-pulse-2x' : ''}`}>
              <PieChart width={PIE_CHART_WIDTH_PX} height={PIE_CHART_WIDTH_PX}>
                <defs>{this.generatePatterns(layers)}</defs>
                <Pie
                  data={vias.pieSlices}
                  dataKey="value"
                  cx={'50%'}
                  cy={'50%'}
                  innerRadius={90}
                  outerRadius={100}
                  paddingAngle={vias.hasPieBreakdown ? 4 : 0}
                  strokeWidth={0}
                  startAngle={90}
                  endAngle={450}
                  cornerRadius="50%"
                />
              </PieChart>

              <div
                className="absolute top-0 w-full flex flex-col items-center justify-center"
                style={{ height: `${PIE_CHART_WIDTH_PX}px`, width: `${PIE_CHART_WIDTH_PX}px` }}
              >
                {showLengthsSkeleton ? (
                  <span className="inline-flex flex-col items-center" aria-hidden>
                    <span className="tracking-wides text-xs opacity-40">TOTAL</span>
                    <AnalyticsSkeleton variant="lg" isDarkMode={this.props.isDarkMode} />
                  </span>
                ) : hasLengthTotals ? (
                  <>
                    <span className="inline-flex flex-col items-center cursor-default">
                      <span className="tracking-wides text-xs">TOTAL</span>
                      <span className="font-regular">
                        <span className="text-4xl tracking-tighter">
                          {vias.effectiveTotal.toFixed(1)}
                        </span>
                        <span className="text-sm">{`${THIN_SPACE}km`}</span>
                      </span>
                    </span>
                    {this.props.cityMetadata &&
                      this.props.cityMetadata.alianca_2026 !== undefined &&
                      this.props.cityMetadata.alianca_2026 !== null && (
                        <PrefeituraKmInfo
                          comparable={prefeituraComparable}
                          kmLabel={appendKmUnit(
                            Number(this.props.cityMetadata.alianca_2026).toFixed(1)
                          )}
                          osmKm={comparableAliancaKm(lengths)}
                          prefeituraKm={this.props.cityMetadata.alianca_2026}
                          onCompare={
                            prefeituraCities.length >= 2
                              ? () => this.openComparativos('prefeitura')
                              : undefined
                          }
                        />
                      )}
                  </>
                ) : (
                  <span className="opacity-50">Sem dados</span>
                )}
              </div>
            </div>

            <div className="mt-2">
              {showLengthsSkeleton
                ? vias.infraLayers.map((l) => (
                    <div key={l.id} className="mb-2" aria-hidden>
                      <div className="flex items-center justify-between px-0 py-0 text-xs font-semibold leading-5">
                        <span>{l.shortName || l.displayName || l.name}</span>
                        <AnalyticsSkeleton variant="md" isDarkMode={this.props.isDarkMode} />
                      </div>
                      <AnalyticsSkeleton variant="bar" isDarkMode={this.props.isDarkMode} />
                    </div>
                  ))
                : vias.infraLayers.map((l) => (
                    <ViaDataRow
                      key={l.id}
                      layer={l}
                      length={lengths && lengths[l.id]}
                      rawTotal={vias.rawTotal}
                      effectiveTotal={vias.effectiveTotal}
                      included={this.state.lengthsInclude[l.id]}
                      onToggleInclude={() => this.toggleLengthsInclude(l.id)}
                    />
                  ))}
            </div>
          </Section>

          {latestPnb && (
            <Section
              title="PNB"
              year={latestPnb.year}
              onCompare={pnbCities.length >= 2 ? () => this.openComparativos('pnb') : undefined}
              description={
                <p>
                  {PNB_DESCRIPTION}{' '}
                  <a
                    href="https://itdpbrasil.org/pnb/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block underline"
                  >
                    Saiba mais
                  </a>
                </p>
              }
            >
              <BigNum>{latestPnb.value + '%'}</BigNum>

              {this.props.cityMetadata.pnb_black_women !== undefined && (
                <DataLine
                  name="Mulheres negras"
                  length={this.props.cityMetadata.pnb_black_women}
                  unit="%"
                />
              )}
              {this.props.cityMetadata.pnb_women_less_one_salary !== undefined && (
                <DataLine
                  name="Mulheres renda até 1 SM"
                  length={this.props.cityMetadata.pnb_women_less_one_salary}
                  unit="%"
                />
              )}
              {/* {
                                this.props.cityMetadata.pnb_2024!==undefined &&
                                <DataLine
                                    name="2024"
                                    length={this.props.cityMetadata.pnb_2024}
                                    unit="%"
                                />
                            }
                            {
                                this.props.cityMetadata.pnb_2023!==undefined &&
                                <DataLine
                                    name="2023"
                                    length={this.props.cityMetadata.pnb_2023}
                                    unit="%"
                                />
                            }
                            {
                                this.props.cityMetadata.pnb_2022!==undefined &&
                                <DataLine
                                    name="2022"
                                    length={this.props.cityMetadata.pnb_2022}
                                    unit="%"
                                />
                            }
                            {
                                this.props.cityMetadata.pnb_2021!==undefined &&
                                <DataLine
                                    name="2021"
                                    length={this.props.cityMetadata.pnb_2021}
                                    unit="%"
                                />
                            }
                            {
                                this.props.cityMetadata.pnb_2020!==undefined &&
                                <DataLine
                                    name="2020"
                                    length={this.props.cityMetadata.pnb_2020}
                                    unit="%"
                                />
                            }
                            {
                                this.props.cityMetadata.pnb_2019!==undefined &&
                                <DataLine
                                    name="2019"
                                    length={this.props.cityMetadata.pnb_2019}
                                    unit="%"
                                />
                            }
                            {
                                this.props.cityMetadata.pnb_2018!==undefined &&
                                <DataLine
                                    name="2018"
                                    length={this.props.cityMetadata.pnb_2018}
                                    unit="%"
                                />
                            } */}

              {pnbEvolutionData.length >= 2 && (
                <div>
                  <div className="w-full mt-3" style={{ height: 132, marginBottom: -12 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart
                        data={pnbEvolutionData}
                        margin={{
                          right: 12,
                          left: 12,
                          top: 1,
                        }}
                      >
                        <XAxis
                          dataKey="year"
                          tick={{ fill: 'currentColor', opacity: 0.5, fontSize: 10 }}
                          ticks={['2018', '2020', '2022', '2025']}
                          interval={'preserveStartEnd'}
                          margin={{ left: 8, right: 8 }}
                          axisLine={false}
                          tickLine={false}
                        />
                        <YAxis
                          // domain={['dataMin', 'dataMax']}
                          domain={[0, 60]}
                          ticks={[20, 40, 60]}
                          interval={'preserveEnd'}
                          tick={{ fill: 'currentColor', opacity: 0.5, fontSize: 10 }}
                          axisLine={false}
                          tickLine={false}
                          mirror={true}
                        />
                        <CartesianGrid
                          stroke="currentColor"
                          strokeOpacity={0.2}
                          strokeWidth={0.5}
                        />
                        <RechartsTooltip {...pnbLineChartTooltipProps} />
                        <Area
                          type="monotone"
                          dataKey="value"
                          stroke={isDarkMode ? '#a8c957' : '#386641'}
                          strokeWidth={2}
                          fill={isDarkMode ? '#a8c957' : '#386641'}
                          fillOpacity={0.06}
                          dot={{ r: 1 }}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              )}
            </Section>
          )}

          <Section title="Pontos de interesse">
            {showLengthsSkeleton
              ? poiLayers.map((l) => (
                  <div
                    key={l.id}
                    className="flex items-center justify-between px-0 py-0 mb-2 text-xs font-semibold leading-5"
                    aria-hidden
                  >
                    <span>{l.name}</span>
                    <AnalyticsSkeleton variant="md" isDarkMode={this.props.isDarkMode} />
                  </div>
                ))
              : poiLayers.map(
                  (l) =>
                    lengths &&
                    lengths[l.id] >= 0 && (
                      <DataLine name={l.name} key={l.name} length={lengths[l.id]} />
                    )
                )}
          </Section>
        </div>

        <CitiesRankingModal
          spec={activeRanking?.spec || null}
          tabs={rankingTabs}
          activeKey={activeRanking?.key}
          onTabChange={(key) => this.openCitiesRanking(key)}
          currentSlug={currentCitySlug}
          currentLengths={lengths}
          infraLayers={this.getInfraLayersSorted()}
          isDarkMode={this.props.isDarkMode}
          onClose={() => this.closeCitiesRanking()}
        />

        {(this.props.loading || this.props.lastUpdate || this.props.downloadData) && (
          <div className="group relative mt-auto">
            <div className="flex items-center gap-2 px-5 py-3">
              <p className="m-0 min-w-0 flex-1 text-xs leading-snug opacity-50">
                <IconDatabase className="mr-1 inline-block h-3 w-3 align-[-0.15em]" aria-hidden />
                {this.props.lastUpdate
                  ? `Dados obtidos do OSM há ${timeSince(this.props.lastUpdate)}.`
                  : this.props.loading
                    ? 'Carregando dados desta cidade...'
                    : ''}
              </p>
              {this.props.loading && (
                <Button
                  type="text"
                  size="small"
                  className="h-auto flex-shrink-0 px-1 text-xs text-inherit opacity-70"
                  onClick={this.props.cancelDataLoad}
                >
                  Cancelar
                </Button>
              )}
            </div>
            {!this.props.loading && sourceMenuItems.length > 0 && (
              <div className="absolute right-2 top-1.5">
                <Dropdown
                  trigger={['click']}
                  placement="topRight"
                  menu={{
                    items: sourceMenuItems,
                    onClick: ({ key }) => {
                      if (key === 'refresh') this.confirmForceUpdate();
                      if (key === 'download') this.props.downloadData();
                    },
                  }}
                >
                  <Button
                    type="text"
                    shape="circle"
                    className="pointer-events-none text-inherit opacity-0 group-hover:pointer-events-auto group-hover:opacity-60 focus-visible:pointer-events-auto focus-visible:opacity-100"
                    icon={<IconMore />}
                    aria-label="Mais opções"
                  />
                </Dropdown>
              </div>
            )}
            {this.props.loading && (
              <div className="loader-container h-1">
                <div className="progress-materializecss">
                  <div className="indeterminate"></div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
}

AnalyticsSidebar.propTypes = {
  rankingKey: PropTypes.string,
  onRankingKeyChange: PropTypes.func,
  open: PropTypes.bool,
  toggle: PropTypes.func.isRequired,
  location: PropTypes.string,
  cityMetadata: PropTypes.object,
  cityMetadataRecords: PropTypes.array,
  lengths: PropTypes.objectOf(nullableNumber),
  layers: PropTypes.arrayOf(layerShape),
  isDarkMode: PropTypes.bool,
  debugMode: PropTypes.bool,
  mapperMode: PropTypes.bool,
  onChangeStrategy: PropTypes.func,
  lengthCalculationStrategy: PropTypes.string,
  parallelDedupeEngine: PropTypes.string,
  onChangeParallelDedupeEngine: PropTypes.func,
  followViewportCity: PropTypes.bool,
  onFollowViewportCityChange: PropTypes.func,
  downloadData: PropTypes.func,
  lastUpdate: PropTypes.oneOfType([PropTypes.instanceOf(Date), PropTypes.string]),
  loading: PropTypes.bool,
  forceUpdate: PropTypes.func,
  cancelDataLoad: PropTypes.func,
  openCityPicker: PropTypes.func,
};

const BigNum = ({ children }) => (
  <div className="text-3xl font-regular tracking-tighter -mt-2 mb-1">{children}</div>
);

BigNum.propTypes = {
  children: PropTypes.node,
};

const DataLineWithBarChart = (props) => (
  <div className="mb-2">
    <DataLine {...props} />

    {!props.hideBar && (
      <div className="w-full h-1 relative bg-white bg-opacity-10 mt-1 rounded-full">
        {props.percent > 0 && (
          <div
            className="h-1 rounded-full"
            style={{
              transition: 'width 1500ms ease',
              background:
                props.lineStyle === 'solid'
                  ? props.lineColor
                  : `repeating-linear-gradient(90deg, ${props.lineColor}, ${props.lineColor} 4px, transparent 4px, transparent 6px)`,
              width: (props.percent || 0) + '%',
            }}
          ></div>
        )}
      </div>
    )}
  </div>
);

DataLineWithBarChart.propTypes = {
  name: PropTypes.string.isRequired,
  length: nullableNumber,
  percent: PropTypes.number,
  lineStyle: PropTypes.string,
  lineColor: PropTypes.string,
  unit: PropTypes.string,
  hideBar: PropTypes.bool,
};

DataLineWithBarChart.defaultProps = {
  hideBar: false,
};

const ViaDataRow = ({ layer, length, rawTotal, effectiveTotal, included, onToggleInclude }) => {
  const km =
    length !== undefined && length !== null && !Number.isNaN(Number(length)) ? Number(length) : 0;
  const pctOfRaw = rawTotal > 0 ? (km / rawTotal) * 100 : 0;
  const pctOfEffective = included && effectiveTotal > 0 ? (km / effectiveTotal) * 100 : null;
  const showPctOfEffective =
    pctOfEffective !== null && (rawTotal <= 0 || Math.abs(pctOfRaw - pctOfEffective) >= 0.05);

  const popoverContent = (
    <div className="flex flex-col gap-2 leading-normal">
      {/* <div className="font-semibold mb-1"></div> */}
      <h3 className="text-lg">{layer.displayName || layer.name}</h3>
      <div>
        <table className="w-full border-collapse text-xs">
          <tbody>
            <tr>
              <td className="py-1.5 pr-3 opacity-70 align-top">Extensão</td>
              <td className="py-1.5 text-right whitespace-nowrap font-semibold align-top">
                {appendKmUnit(km.toFixed(1))}
              </td>
            </tr>

            {rawTotal > 0 && (
              <tr>
                <td className="py-1 pr-3 opacity-70 align-top">Pct. do mapeamento completo</td>
                <td className="py-1 text-right whitespace-nowrap align-top">
                  {pctOfRaw.toFixed(1)}%
                </td>
              </tr>
            )}

            {showPctOfEffective && (
              <tr>
                <td className="py-1 pr-3 opacity-70 align-top">Pct. do total exibido</td>
                <td className="py-1 text-right whitespace-nowrap align-top">
                  {pctOfEffective.toFixed(1)}%
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div
        className="pt-2 mt-2 border-t border-black border-opacity-10 border-solid"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <Checkbox
          checked={included}
          onChange={() => onToggleInclude()}
          className="select-none m-0 font-normal"
          aria-label={`Incluir ${layer.displayName || layer.name} no total de vias`}
        >
          Somar no total
        </Checkbox>
      </div>
    </div>
  );

  // Excluded rows keep their bar, measured against the full mapped total instead of the shown total.
  const barBase = included ? effectiveTotal : rawTotal;
  const barPercent = barBase > 0 ? Math.floor((km * 100) / barBase) : 0;
  const handleRowToggle = () => onToggleInclude();
  const handleRowKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onToggleInclude();
    }
  };

  return (
    <div className={`analytics-via-row rounded -mx-1 px-1 ${included ? '' : 'opacity-50'}`}>
      <Popover
        content={popoverContent}
        placement="left"
        trigger={['hover', 'focus']}
        mouseEnterDelay={0.2}
        classNames={{ root: 'analytics-via-detail-popover' }}
      >
        <div
          className="analytics-via-row__content cursor-pointer rounded outline-none focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2 focus-visible:outline-current focus-visible:outline-opacity-40"
          tabIndex={0}
          role="button"
          aria-pressed={included}
          aria-label={`Alternar inclusão de ${layer.displayName || layer.name} no total de vias`}
          onClick={handleRowToggle}
          onKeyDown={handleRowKeyDown}
        >
          <DataLineWithBarChart
            name={layer.shortName || layer.displayName}
            length={length}
            percent={barPercent}
            lineStyle={layer.style.lineStyle}
            lineColor={layer.style.lineColor}
            unit="km"
          />
        </div>
      </Popover>
    </div>
  );
};

ViaDataRow.propTypes = {
  layer: layerShape.isRequired,
  length: nullableNumber,
  rawTotal: PropTypes.number.isRequired,
  effectiveTotal: PropTypes.number.isRequired,
  included: PropTypes.bool.isRequired,
  onToggleInclude: PropTypes.func.isRequired,
};

const DataLine = (props) => (
  <div className="flex items-center justify-between px-0 py-0 text-xs font-semibold leading-5">
    <span className="flex items-center gap-1">{props.name}</span>

    <div className="flex items-center gap-2">
      {/* <span className="opacity-50">{props.percent !== undefined && props.percent + '%'}</span> */}
      <span>
        {props.length !== undefined &&
          (props.unit === 'km'
            ? appendKmUnit(String(Math.round(props.length)))
            : `${Math.round(props.length)}${props.unit || ''}`)}
      </span>
    </div>
  </div>
);

DataLine.propTypes = {
  name: PropTypes.string.isRequired,
  length: nullableNumber,
  percent: PropTypes.number,
  unit: PropTypes.string,
};

const MetricInfoActions = ({ compareLabel, onCompare }) => {
  if (!onCompare) return null;
  return (
    <div className="flex flex-col gap-2">
      <Button block icon={<IconComparativos />} onClick={onCompare} aria-label={compareLabel}>
        Comparar cidades
      </Button>
    </div>
  );
};

MetricInfoActions.propTypes = {
  compareLabel: PropTypes.string,
  onCompare: PropTypes.func,
};

const PrefeituraKmInfo = ({ kmLabel, onCompare, osmKm, prefeituraKm, comparable }) => {
  const [infoOpen, setInfoOpen] = React.useState(false);
  const ours = Number(osmKm);
  const prefeitura = Number(prefeituraKm);
  const osmSharePct =
    Number.isFinite(ours) && Number.isFinite(prefeitura) && prefeitura > 0 && ours >= 0
      ? Math.round((ours / prefeitura) * 100)
      : null;
  return (
    <Popover
      placement="left"
      arrow={{ pointAtCenter: true }}
      trigger={['hover', 'click']}
      mouseEnterDelay={0.1}
      mouseLeaveDelay={0.3}
      open={infoOpen}
      onOpenChange={setInfoOpen}
      content={
        <div className="flex flex-col gap-3 w-80 leading-normal">
          <h3 className="text-lg flex items-center gap-1">
            <IconPrefeitura className="inline-block text-xl opacity-70" /> {PREFEITURA_KM_TITLE}
          </h3>
          <p className="m-0">
            {PREFEITURA_KM_DESCRIPTION_BEFORE_TYPES}
            <strong className={comparable ? undefined : 'text-red-500'}>
              ciclovias e ciclofaixas
            </strong>
            {PREFEITURA_KM_DESCRIPTION_AFTER_TYPES}{' '}
            <a
              href="https://aliancabike.org.br/dados-do-setor/ciclovias-e-ciclofaixas/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-block underline"
            >
              Saiba mais
            </a>
          </p>
          <PrefeituraDisclaimer />
          <MetricInfoActions
            compareLabel="Comparar dados da Prefeitura entre cidades"
            onCompare={
              onCompare
                ? () => {
                    setInfoOpen(false);
                    onCompare();
                  }
                : undefined
            }
          />
        </div>
      }
    >
      <button
        type="button"
        className={`mt-1 flex items-center gap-0.5 p-0 border-0 bg-transparent cursor-pointer tracking-tight font-inherit text-inherit${comparable ? '' : ' opacity-50'}`}
        aria-label={
          osmSharePct === null
            ? `Informações: ${PREFEITURA_KM_TITLE}`
            : `Informações: ${PREFEITURA_KM_TITLE}. OSM em ${osmSharePct}% desse valor`
        }
      >
        <IconPrefeitura className="flex-shrink-0 opacity-90" />
        <span className="flex items-baseline underline decoration-dotted underline-offset-2">
          {kmLabel}
        </span>
      </button>
    </Popover>
  );
};

PrefeituraKmInfo.propTypes = {
  kmLabel: PropTypes.string.isRequired,
  onCompare: PropTypes.func,
  osmKm: nullableNumber,
  prefeituraKm: nullableNumber,
  comparable: PropTypes.bool,
};

const Section = (props) => {
  const [infoOpen, setInfoOpen] = React.useState(false);
  return (
    <div className="mt-7">
      <div className="flex w-full justify-between items-center">
        <h3 className="font-regular m-0 opacity-50">
          {props.title}

          {props.beta && (
            <span
              className="bg-white opacity-75 ml-2 px-1 py-0 rounded-full text-black text-xs"
              style={{ fontSize: 10 }}
            >
              BETA
            </span>
          )}
        </h3>

        <div className="flex items-center -mr-2">
          {props.year && <span className="text-xs leading-none opacity-50">{props.year}</span>}

          {props.description && (
            <Popover
              placement="left"
              arrow={{ pointAtCenter: true }}
              trigger={['hover', 'click']}
              mouseEnterDelay={0.1}
              mouseLeaveDelay={0.3}
              open={infoOpen}
              onOpenChange={setInfoOpen}
              key={props.title}
              content={
                <div className="flex flex-col gap-3 w-80 leading-normal">
                  <h3 className="text-lg">{props.title}</h3>
                  {props.description}
                  {props.disclaimer}
                  <MetricInfoActions
                    compareLabel={props.compareLabel || `Comparar ${props.title} entre cidades`}
                    onCompare={
                      props.onCompare
                        ? () => {
                            setInfoOpen(false);
                            props.onCompare();
                          }
                        : undefined
                    }
                  />
                </div>
              }
            >
              <Button
                type="text"
                shape="circle"
                className="!text-inherit opacity-50 hover:opacity-100"
                icon={<IconInfo />}
                aria-label={`Informações: ${props.title}`}
              />
            </Popover>
          )}
        </div>
      </div>

      <div className="mt-2">{props.children}</div>
    </div>
  );
};

Section.propTypes = {
  title: PropTypes.string.isRequired,
  description: PropTypes.node,
  children: PropTypes.node,
  year: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
  beta: PropTypes.bool,
  onCompare: PropTypes.func,
  compareLabel: PropTypes.string,
  disclaimer: PropTypes.node,
};

function MetricSparkline({ values, min, max, color }) {
  const knownCount = values.filter((value) => value != null && Number.isFinite(value)).length;
  if (knownCount < 2) return <span className="block self-stretch" aria-hidden />;

  const span = max - min || 1;
  const width = 64;
  const height = 20;
  const pad = 1.25;
  const count = values.length;
  const pointAt = (index, value) => {
    const clamped = Math.min(max, Math.max(min, value));
    const x = count === 1 ? width / 2 : (index / (count - 1)) * (width - pad * 2) + pad;
    const y = height - pad - ((clamped - min) / span) * (height - pad * 2);
    return [x, y];
  };
  const segments = [];
  let current = [];
  values.forEach((value, index) => {
    if (value == null || !Number.isFinite(value)) {
      if (current.length) segments.push(current);
      current = [];
      return;
    }
    current.push(pointAt(index, value));
  });
  if (current.length) segments.push(current);

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="block h-full w-full self-stretch"
      aria-hidden
    >
      {segments.map((segment, index) =>
        segment.length > 1 ? (
          <g key={index}>
            <polygon
              fill={color}
              fillOpacity="0.04"
              points={[
                ...segment,
                [segment[segment.length - 1][0], height],
                [segment[0][0], height],
              ]
                .map((point) => point.join(','))
                .join(' ')}
            />
            <polyline
              fill="none"
              stroke={color}
              strokeWidth="1.5"
              strokeLinejoin="round"
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
              points={segment.map((point) => point.join(',')).join(' ')}
            />
          </g>
        ) : null
      )}
    </svg>
  );
}

MetricSparkline.propTypes = {
  values: PropTypes.arrayOf(PropTypes.number),
  min: PropTypes.number.isRequired,
  max: PropTypes.number.isRequired,
  color: PropTypes.string.isRequired,
};

const CitiesRankingModal = ({
  spec,
  tabs = [],
  activeKey,
  onTabChange,
  currentSlug,
  currentLengths,
  infraLayers = [],
  isDarkMode,
  onClose,
}) => {
  const open = Boolean(spec);
  const baseRows = spec?.rows || [];
  const title = spec?.title || '';
  const description = spec?.description || '';
  const link = spec?.link || '';
  const disclaimer = spec?.disclaimer || '';
  const years = Array.isArray(spec?.years) ? spec.years : [];
  const showHistory = years.length >= 2;
  const latestYear = showHistory ? years[years.length - 1] : null;
  const osmAsValue = spec?.valueSource === 'osm';
  // History years alone (no trailing duplicate of the latest value under "km"/"PNB").
  const valueCols = osmAsValue
    ? OSM_RANKING_COLUMNS.map((col) => col.label)
    : showHistory
      ? years
      : [spec?.valueLabel || title];
  const [lengthsBySlug, setLengthsBySlug] = useState({});
  const [osmLengthsSettled, setOsmLengthsSettled] = useState(false);
  const rowSlugsKey = baseRows.map((row) => row.slug).join('|');
  const gridStyle = {
    gridTemplateColumns: showHistory
      ? `1.25rem minmax(0, 1fr) 3.5rem repeat(${valueCols.length}, 4.5rem)`
      : osmAsValue
        ? '1.25rem minmax(0, 1fr) 2rem 5.75rem 5.75rem 6.5rem 5.75rem 5rem 4rem'
        : `1.25rem minmax(0, 1fr) repeat(${valueCols.length}, 4.5rem)`,
  };

  useEffect(() => {
    if (!open || !osmAsValue) {
      setLengthsBySlug({});
      setOsmLengthsSettled(false);
      return undefined;
    }
    const seed = {};
    const missing = [];
    for (const row of baseRows) {
      const slug = row.slug;
      if (!slug) continue;
      const remembered = freshOsmRankingEntry(slug);
      if (remembered) {
        if (remembered.lengths) seed[slug] = remembered.lengths;
        continue;
      }
      const cached = lengthsKmByLayerFromStatsDoc(peekCachedLengthsKmByLayer(slug));
      if (cached) seed[slug] = cached;
      if (!cached || rankingLengthsMissingPois(cached)) missing.push(slug);
    }
    setLengthsBySlug(seed);
    if (missing.length === 0) {
      setOsmLengthsSettled(true);
      return undefined;
    }
    setOsmLengthsSettled(false);
    let cancelled = false;
    void fetchRankingLengthsBySlug(missing)
      .then((map) => {
        if (!cancelled) setLengthsBySlug((prev) => ({ ...prev, ...map }));
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setOsmLengthsSettled(true);
      });
    return () => {
      cancelled = true;
    };
    // The spec object is rebuilt on every sidebar render, so key on the city list instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rowSlugsKey stands in for baseRows
  }, [open, osmAsValue, rowSlugsKey]);

  const osmTableLoading =
    osmAsValue &&
    !osmLengthsSettled &&
    baseRows.some((row) => row.slug && !freshOsmRankingEntry(row.slug));

  const osmLengthsForSlug = (slug, isCurrent) => {
    if (isCurrent && currentLengths && Object.keys(currentLengths).length > 0) {
      return currentLengths;
    }
    return (
      lengthsBySlug[slug] ||
      freshOsmRankingEntry(slug)?.lengths ||
      lengthsKmByLayerFromStatsDoc(peekCachedLengthsKmByLayer(slug)) ||
      null
    );
  };
  const osmKmForSlug = (slug, isCurrent) =>
    miniChartSliceTotalKm(osmLengthsForSlug(slug, isCurrent));

  const rows = osmAsValue
    ? [...baseRows].sort((a, b) => {
        const aKm = osmKmForSlug(a.slug, Boolean(currentSlug && a.slug === currentSlug));
        const bKm = osmKmForSlug(b.slug, Boolean(currentSlug && b.slug === currentSlug));
        const aKnown = aKm > 0 ? 1 : 0;
        const bKnown = bKm > 0 ? 1 : 0;
        if (aKnown !== bKnown) return bKnown - aKnown;
        return bKm - aKm;
      })
    : showHistory
      ? [...baseRows].sort((a, b) => {
          const aRaw = a.history?.[latestYear];
          const bRaw = b.history?.[latestYear];
          const aKnown = aRaw == null ? 0 : 1;
          const bKnown = bRaw == null ? 0 : 1;
          if (aKnown !== bKnown) return bKnown - aKnown;
          if (aKnown && bKnown && aRaw !== bRaw) return bRaw - aRaw;
          return a.cityName.localeCompare(b.cityName, 'pt-BR');
        })
      : baseRows;
  const sortColumn = osmAsValue ? 'Total' : valueCols[valueCols.length - 1];
  // PNB uses the sidebar chart's fixed 0–60. Km charts share the biggest
  // year-to-year swing in the table, centered on each city, so a +20 km
  // rise is the same height everywhere. A 0-to-max scale flattens them:
  // nobody moves more than a few dozen km next to São Paulo's ~750.
  const sparklineSpan =
    spec?.valueKind === 'percent'
      ? null
      : Math.max(
          1,
          ...baseRows.map((row) => {
            const nums = years
              .map((year) => row.history?.[year])
              .filter((value) => value != null && Number.isFinite(Number(value)))
              .map(Number);
            if (nums.length < 2) return 0;
            return Math.max(...nums) - Math.min(...nums);
          })
        );
  const sparklineColor = isDarkMode ? '#a8c957' : '#386641';

  return (
    <Modal
      title="Comparativos"
      open={open}
      onCancel={onClose}
      footer={null}
      centered
      destroyOnHidden
      styles={{ wrapper: { overflow: 'hidden' } }}
      width={showHistory ? Math.min(960, 352 + valueCols.length * 76) : osmAsValue ? 960 : 520}
    >
      {open && (
        <div className="-mx-2 flex h-[min(70vh,calc(100dvh-9rem))] min-h-0 flex-col overflow-hidden">
          {tabs.length > 1 && (
            <Tabs
              activeKey={activeKey}
              onChange={onTabChange}
              items={tabs.map((tab) => ({ key: tab.key, label: tab.label }))}
              className="px-3 [&_.ant-tabs-content-holder]:hidden"
            />
          )}
          {description || link ? (
            <p className="m-0 mb-3 max-w-prose px-3 text-sm font-normal leading-snug opacity-70">
              {description}
              {description && link ? ' ' : null}
              {link ? (
                <a
                  href={link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-block underline"
                >
                  Saiba mais
                </a>
              ) : null}
            </p>
          ) : null}
          <div
            className={
              osmAsValue
                ? 'min-h-0 flex-1 overflow-x-auto overflow-y-hidden overscroll-contain'
                : 'contents'
            }
          >
            <div className={osmAsValue ? 'flex h-full min-h-0 min-w-[52rem] flex-col' : 'contents'}>
              {/* Header lives inside the scroll pane so its columns share the
                  scrollbar gutter with the rows (separate header = misaligned). */}
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
                <div
                  className="sticky top-0 z-[1] grid items-end gap-x-3 bg-[var(--ant-color-bg-elevated)] px-3 py-2 text-xs leading-tight"
                  style={gridStyle}
                >
                  <span />
                  <span className="opacity-50">Cidade</span>
                  {showHistory || osmAsValue ? <span /> : null}
                  {valueCols.map((col) => {
                    const osmCol = osmAsValue
                      ? OSM_RANKING_COLUMNS.find((item) => item.label === col)
                      : null;
                    const sorting = col === sortColumn;
                    return (
                      <span
                        key={col}
                        className={[
                          RANKING_VALUE_CLASS,
                          sorting
                            ? 'font-semibold'
                            : osmCol?.secondary
                              ? 'opacity-40'
                              : 'opacity-50',
                        ].join(' ')}
                        aria-sort={sorting ? 'descending' : undefined}
                      >
                        {sorting ? `${col} ↓` : col}
                      </span>
                    );
                  })}
                </div>
                {osmTableLoading ? (
                  <ul
                    className="m-0 list-none p-0"
                    aria-busy="true"
                    aria-label={`${title} por cidade`}
                  >
                    {baseRows.map((row) => (
                      <li
                        key={row.slug}
                        className="grid items-center gap-x-3 px-3 py-2.5"
                        style={{ ...gridStyle, borderTop: '1px solid var(--ant-color-split)' }}
                      >
                        <span
                          className="inline-block h-3 w-3 rounded-full animate-pulse-2x bg-white bg-opacity-20"
                          data-testid="analytics-skel-md"
                          aria-hidden
                        />
                        <span className="min-w-0">
                          <span className="flex h-[0.9375rem] items-center">
                            <span
                              className="inline-block h-3 w-28 rounded-full animate-pulse-2x bg-white bg-opacity-20"
                              aria-hidden
                            />
                          </span>
                          <span className="flex h-[0.9375rem] items-center">
                            <span
                              className="inline-block h-2.5 w-20 rounded-full animate-pulse-2x bg-white bg-opacity-20"
                              aria-hidden
                            />
                          </span>
                        </span>
                        <span
                          className="h-[18px] w-[18px] justify-self-center rounded-full animate-pulse-2x bg-white bg-opacity-20"
                          aria-hidden
                        />
                        {OSM_RANKING_COLUMNS.map((col) => (
                          <span key={col.key} className="flex justify-end">
                            <span
                              className={[
                                'inline-block h-3 rounded-full animate-pulse-2x bg-white',
                                col.count ? 'w-8' : 'w-16',
                                col.secondary ? 'bg-opacity-10' : 'bg-opacity-20',
                              ].join(' ')}
                              aria-hidden
                            />
                          </span>
                        ))}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <ul className="m-0 list-none p-0" aria-label={`${title} por cidade`}>
                    {rows.map((row, index) => {
                      const isCurrent = Boolean(currentSlug && row.slug === currentSlug);
                      const { name, meta } = rankingCityCopy(row.slug, row.cityName);
                      const osmLengths = osmAsValue ? osmLengthsForSlug(row.slug, isCurrent) : null;
                      const osmKm = osmAsValue ? miniChartSliceTotalKm(osmLengths) : 0;
                      const osmLayerKm = (id) => {
                        if (!osmLengths) return null;
                        const value = Number(osmLengths[id]);
                        return Number.isFinite(value) ? formatCitiesMetricValue(value, 'km') : null;
                      };
                      const osmPoiCount = () => {
                        if (!osmLengths) return null;
                        let sum = 0;
                        let any = false;
                        for (const id of OSM_RANKING_POI_LAYER_IDS) {
                          const value = Number(osmLengths[id]);
                          if (!Number.isFinite(value)) continue;
                          any = true;
                          sum += value;
                        }
                        // Older stats saves wrote 0 for every POI layer even when the city
                        // file has the points. Don't present that as a counted total.
                        return any && sum > 0 ? sum : null;
                      };
                      const historyValues = years.map((year) => {
                        const raw = row.history?.[year];
                        return raw == null ? null : Number(raw);
                      });
                      const historyNums = historyValues.filter(
                        (value) => value != null && Number.isFinite(value)
                      );
                      const historyMid = historyNums.length
                        ? (Math.min(...historyNums) + Math.max(...historyNums)) / 2
                        : 0;
                      const sparkMin = sparklineSpan == null ? 0 : historyMid - sparklineSpan / 2;
                      const sparkMax = sparklineSpan == null ? 60 : historyMid + sparklineSpan / 2;
                      const values = osmAsValue
                        ? OSM_RANKING_COLUMNS.map((col) => {
                            if (col.key === 'km') {
                              return {
                                key: col.key,
                                text: osmKm > 0 ? formatCitiesMetricValue(osmKm, 'km') : null,
                                latest: true,
                              };
                            }
                            if (col.count) {
                              const count = osmPoiCount();
                              return {
                                key: col.key,
                                text:
                                  count == null ? null : Math.round(count).toLocaleString('pt-BR'),
                                secondary: true,
                              };
                            }
                            return {
                              key: col.key,
                              text: osmLayerKm(col.key),
                              plain: !col.secondary,
                              secondary: Boolean(col.secondary),
                            };
                          })
                        : showHistory
                          ? years.map((year) => {
                              const raw = row.history?.[year] ?? null;
                              return {
                                key: year,
                                text:
                                  raw == null ? null : formatCitiesMetricValue(raw, spec.valueKind),
                                latest: year === latestYear,
                              };
                            })
                          : [
                              {
                                key: 'value',
                                text: formatCitiesMetricValue(row.value, spec.valueKind),
                                latest: true,
                              },
                            ];

                      return (
                        <li
                          key={row.slug}
                          className="grid items-center gap-x-3 px-3 py-2.5"
                          style={{
                            ...gridStyle,
                            borderTop: '1px solid var(--ant-color-split)',
                            background: isCurrent ? 'var(--ant-color-fill-tertiary)' : undefined,
                          }}
                          aria-current={isCurrent ? 'true' : undefined}
                        >
                          <span className="text-left text-xs tabular-nums leading-tight opacity-50">
                            {index + 1}
                          </span>
                          <Link
                            to={`/${encodeURIComponent(getCanonicalCitySlug(row.slug) || row.slug)}`}
                            replace
                            className="group block min-w-0 text-inherit"
                            onClick={(e) => {
                              if (
                                e.metaKey ||
                                e.ctrlKey ||
                                e.shiftKey ||
                                e.altKey ||
                                e.button !== 0
                              )
                                return;
                              onClose();
                            }}
                          >
                            <div className="truncate text-xs leading-tight group-hover:underline">
                              {name}
                            </div>
                            {meta ? (
                              <div className="truncate text-xs leading-tight opacity-50">
                                {meta}
                              </div>
                            ) : null}
                          </Link>
                          {showHistory ? (
                            <MetricSparkline
                              values={historyValues}
                              min={sparkMin}
                              max={sparkMax}
                              color={sparklineColor}
                            />
                          ) : null}
                          {osmAsValue ? (
                            osmKm > 0 ? (
                              <CityInfraMiniRing
                                lengthsKmByLayer={osmLengths}
                                infraLayers={infraLayers}
                                className="justify-self-center"
                              />
                            ) : (
                              <CityInfraMiniRingPlaceholder className="justify-self-center" />
                            )
                          ) : null}
                          {values.map((cell) => (
                            <span
                              key={cell.key}
                              className={[
                                RANKING_VALUE_CLASS,
                                !cell.text
                                  ? 'opacity-30'
                                  : cell.latest
                                    ? 'font-semibold'
                                    : cell.secondary
                                      ? 'opacity-50'
                                      : cell.plain
                                        ? ''
                                        : 'opacity-60',
                              ].join(' ')}
                            >
                              {cell.text ?? '—'}
                            </span>
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
          {disclaimer ? (
            <p className="m-0 mt-3 px-3 text-xs italic leading-snug opacity-50">{disclaimer}</p>
          ) : null}
        </div>
      )}
    </Modal>
  );
};

CitiesRankingModal.propTypes = {
  tabs: PropTypes.arrayOf(
    PropTypes.shape({
      key: PropTypes.string.isRequired,
      label: PropTypes.string.isRequired,
    })
  ),
  activeKey: PropTypes.string,
  onTabChange: PropTypes.func,
  spec: PropTypes.shape({
    title: PropTypes.string.isRequired,
    description: PropTypes.string,
    link: PropTypes.string,
    disclaimer: PropTypes.string,
    valueLabel: PropTypes.string,
    valueKind: PropTypes.oneOf(['percent', 'index', 'km']).isRequired,
    valueSource: PropTypes.oneOf(['osm']),
    years: PropTypes.arrayOf(PropTypes.number),
    rows: PropTypes.arrayOf(
      PropTypes.shape({
        cityName: PropTypes.string.isRequired,
        slug: PropTypes.string.isRequired,
        value: PropTypes.number.isRequired,
        history: PropTypes.object,
      })
    ).isRequired,
  }),
  currentSlug: PropTypes.string,
  currentLengths: PropTypes.object,
  infraLayers: PropTypes.array,
  isDarkMode: PropTypes.bool,
  onClose: PropTypes.func.isRequired,
};

export default AnalyticsSidebar;
