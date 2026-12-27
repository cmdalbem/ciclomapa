import React, { useLayoutEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  Checkbox,
  ConfigProvider,
  Input,
  Space,
  Table,
  Tabs,
  Tooltip,
  Typography,
  message,
} from 'antd';
import type { TableColumnsType } from 'antd';
import * as HiIcons from 'react-icons/hi';
import * as Hi2Icons from 'react-icons/hi2';
import * as GiIcons from 'react-icons/gi';
import * as PiIcons from 'react-icons/pi';
import * as TbIcons from 'react-icons/tb';
import * as LuIcons from 'react-icons/lu';
import * as MdIcons from 'react-icons/md';
import { PLACE_TYPE_ICON_RULES } from '../GooglePlacesGeocoder.js';
import { BICYCLE_PARKING_TYPES } from '../bicycleParkingTypes.js';
import { BikePumpIcon, POPUP_BOOLEAN_TAG_KEYS, TAG_KEY_ICONS } from '../popupTagIcons.js';
import { osmi18n } from '../osmi18n';
import '../MapPopups.css';
import { getPlaceTypeDescription } from './placeTypeIconDescriptions.js';
import { getAntdTheme } from '../config/antdTheme.js';
import tagUsage from './tagUsageSnapshot.json';
import osmTagDescriptionsJson from './osmTagDescriptions.json';
import bicycleParkingOsmJson from './bicycleParkingOsmDescriptions.json';
import BikeParkingCard, { type BikeParkingCardNote } from '../components/BikeParkingCard';

const osmTagDescriptions = osmTagDescriptionsJson as Record<
  string,
  { title: string; description: string } | undefined
>;
// Wiki text per bicycle_parking=* value. Keys look like "bicycle_parking=stands" in the table.
const bicycleParkingOsm = bicycleParkingOsmJson as Record<
  string,
  { description: string; url: string | null; taginfo: string | null } | undefined
>;

function osmDocFor(key: string): { description: string; href: string } | undefined {
  if (key.startsWith('bicycle_parking=')) {
    const doc = bicycleParkingOsm[key.slice('bicycle_parking='.length)];
    if (!doc) return undefined;
    const share = doc.taginfo ? ` Worldwide on Taginfo: ${doc.taginfo} of tagged parkings.` : '';
    return {
      description: `${doc.description}${share}`,
      href: doc.url ?? 'https://wiki.openstreetmap.org/wiki/Key:bicycle_parking',
    };
  }
  const doc = osmTagDescriptions[key];
  if (!doc) return undefined;
  return {
    description: doc.description,
    href: `https://wiki.openstreetmap.org/wiki/${doc.title}`,
  };
}
const InfoIcon = HiIcons.HiOutlineInformationCircle as unknown as React.FC<
  React.SVGProps<SVGElement>
>;

// react-icons' IconType does not satisfy JSX component typing here, so use a plain component type.
type IconType = React.ComponentType<{ style?: React.CSSProperties }>;

type IconOption = { name: string; Icon: IconType | null };

type TagRow = {
  key: string;
  label: string;
  inPopup: boolean;
  count: number | null;
  pct: number | null;
  Icon: IconType | null;
  boolean: boolean;
  defaultName: string;
  options: IconOption[];
};

type PlaceTypeRow = {
  key: string;
  priority: number;
  type: string;
  Icon: IconType;
  description: string;
  iconName: string;
};

const GEOCODING_TYPES_DOC =
  'https://developers.google.com/maps/documentation/javascript/geocoding#address-types';
const PLACE_TYPES_DOC =
  'https://developers.google.com/maps/documentation/places/web-service/place-types';

// Every icon set the candidate names can come from. The first set with a match wins.
const ICON_SETS = [
  Hi2Icons,
  HiIcons,
  GiIcons,
  PiIcons,
  TbIcons,
  LuIcons,
  MdIcons,
] as unknown as Array<Record<string, IconType | undefined>>;

const TAG_ICONS = TAG_KEY_ICONS as unknown as Record<string, IconType | undefined>;
const CUSTOM_TAG_ICONS: Record<string, IconType> = {
  Airpump: BikePumpIcon as unknown as IconType,
};
const PLACE_TYPE_ROWS = PLACE_TYPE_ICON_RULES as unknown as Array<[string, IconType]>;

function iconDisplayName(Icon: IconType | null | undefined): string {
  const named = Icon as { displayName?: string; name?: string } | null | undefined;
  if (!named) return '—';
  return named.displayName || named.name || 'Component';
}

function svgMaskIcon(url: string, name: string): IconType {
  const Icon = ({ style }: { style?: React.CSSProperties }) => (
    <span
      aria-hidden="true"
      className="popup-tag-svg-icon"
      style={{ ...style, '--tag-svg-icon': `url('${url}')` } as React.CSSProperties}
    />
  );
  Icon.displayName = name;
  return Icon;
}

/** Preview-only alternatives for popup tag icons. The first name is the one in use. */
const TAG_KEY_ICON_CANDIDATES: Record<string, string[]> = {
  capacity: ['HiOutlineUsers', 'HiOutlineUserGroup', 'HiOutlineSquares2X2', 'HiOutlineCube'],
  description: [
    'HiOutlineBars3BottomLeft',
    'HiOutlineDocumentText',
    'HiOutlineInformationCircle',
    'HiOutlineChatAlt',
  ],
  operator: [
    'HiOutlineBuildingOffice',
    'HiOutlineBuildingOffice2',
    'HiOutlineBuildingStorefront',
    'HiOutlineBriefcase',
  ],
  ref: ['HiOutlineHashtag', 'HiOutlineTag', 'HiOutlineBookmark', 'HiOutlineTicket'],
  lit: ['GiStreetLight', 'HiOutlineSun', 'HiOutlineSparkles', 'HiOutlineBolt'],
  maxspeed: ['PiSpeedometer', 'HiOutlineBolt', 'HiOutlineChartBar', 'HiOutlineArrowUp'],
  oneway: [
    'HiOutlineArrowRight',
    'HiOutlineArrowLongRight',
    'HiOutlineArrowRightCircle',
    'HiOutlineArrowUturnRight',
  ],
  'oneway:bicycle': ['HiOutlineArrowRight', 'PiBicycle', 'LuBike', 'TbBike'],
  surface: ['TbRoad', 'HiOutlineSquares2X2', 'HiOutlineBars3', 'HiOutlineSquare3Stack3D'],
  access: ['HiOutlineKey', 'HiOutlineLockOpen', 'HiOutlineShieldCheck', 'HiOutlineHandRaised'],
  covered: ['PiWarehouse', 'LuWarehouse', 'TbBuildingWarehouse', 'HiOutlineHome'],
  opening_hours: ['HiOutlineClock', 'HiOutlineCalendar', 'HiOutlineCalendarDays', 'HiOutlineSun'],
  bicycle_parking: ['HiOutlineSquares2X2', 'HiOutlineCube', 'HiOutlineMapPin', 'HiOutlineTruck'],
  website: ['HiOutlineLink', 'HiOutlineGlobeAlt', 'HiOutlineComputerDesktop', 'HiOutlineGlobe'],
  phone: ['PiPhone', 'PiPhoneBold', 'PiPhoneFill', 'TbPhoneFilled'],
  email: ['HiOutlineEnvelope', 'HiOutlineAtSymbol', 'HiOutlinePaperAirplane', 'HiOutlineInbox'],
  note: [
    'HiOutlineChatBubbleLeft',
    'HiOutlinePencilSquare',
    'HiOutlineBookOpen',
    'HiOutlineClipboardDocument',
  ],
  'note:pt': [
    'HiOutlineChatBubbleLeft',
    'HiOutlinePencilSquare',
    'HiOutlineBookOpen',
    'HiOutlineClipboardDocument',
  ],
  wheelchair: ['PiWheelchair', 'HiOutlineUserCircle', 'HiOutlineUser', 'HiOutlineHeart'],
  surveillance: ['HiOutlineVideoCamera', 'HiOutlineEye', 'HiOutlineShieldCheck', 'HiOutlineBell'],
  supervised: ['HiOutlineShieldCheck', 'HiOutlineEye', 'HiOutlineUserCircle', 'HiOutlineUsers'],
  start_date: ['HiOutlineCalendar', 'HiOutlineCalendarDays', 'HiOutlineClock', 'HiOutlineFlag'],
  fee: ['PiCurrencyDollar', 'PiCoins', 'PiMoney', 'PiTag'],
  'payment:cash': [
    'HiOutlineCurrencyDollar',
    'HiOutlineBanknotes',
    'HiOutlineWallet',
    'HiOutlineCreditCard',
  ],
  'payment:credit_cards': [
    'HiOutlineCreditCard',
    'HiOutlineWallet',
    'HiOutlineBanknotes',
    'HiOutlineCurrencyDollar',
  ],
  'payment:debit_cards': [
    'HiOutlineCreditCard',
    'HiOutlineWallet',
    'HiOutlineBanknotes',
    'HiOutlineCurrencyDollar',
  ],
  'payment:mobile_app': [
    'HiOutlineDevicePhoneMobile',
    'HiOutlineQrCode',
    'HiOutlineWallet',
    'HiOutlineCreditCard',
  ],
  'service:bicycle:repair': [
    'HiOutlineWrench',
    'HiOutlineWrenchScrewdriver',
    'HiOutlineCog6Tooth',
    'HiOutlineBolt',
  ],
  'service:bicycle:tools': [
    'HiOutlineWrenchScrewdriver',
    'HiOutlineWrench',
    'HiOutlineCog6Tooth',
    'HiOutlineSquares2X2',
  ],
  'service:bicycle:retail': ['PiBicycle', 'PiStorefront', 'PiShoppingBag', 'PiShoppingCart'],
  'service:bicycle:pump': ['Airpump', 'MdOutlineTireRepair', 'PiGasPump', 'GiWindpump'],
  'service:bicycle:second_hand': [
    'PiBicycle',
    'PiRecycle',
    'PiArrowsClockwise',
    'HiOutlineRefresh',
  ],
  'service:bicycle:cleaning': ['HiOutlineSparkles', 'PiBroom', 'GiMagicBroom', 'TbWashDryclean'],
  'service:bicycle:parts': ['PiGear', 'HiOutlineCog6Tooth', 'HiOutlineCube', 'PiPuzzlePiece'],
  'service:bicycle:rental': ['PiBicycle', 'HiOutlineClock', 'PiCalendar', 'HiOutlineTicket'],
  'service:bicycle:diy': ['PiHammer', 'PiWrench', 'LuHammer', 'HiOutlineWrench'],
  service: ['PiGear', 'HiOutlineCog6Tooth', 'PiHandshake', 'HiOutlineBriefcase'],
  tunnel: ['TbBuildingTunnel', 'LuTrainFrontTunnel', 'GiFlameTunnel', 'HiOutlineArrowsUpDown'],
  'addr:street': ['HiOutlineMapPin', 'HiOutlineLocationMarker', 'HiOutlineHome', 'PiMapPin'],
  'addr:housenumber': ['HiOutlineMapPin', 'HiOutlineHashtag', 'HiOutlineHome', 'PiHouse'],
};

const TABLE_MAX_WIDTH = 1500;

const usageByKey: Record<string, { count: number; pct: number } | undefined> = Object.fromEntries(
  tagUsage.rows.map((row) => [row.key, row])
);
const parkingUsageByValue: Record<string, { count: number; pct: number } | undefined> =
  Object.fromEntries(tagUsage.bicycleParkingValues.map((row) => [row.value, row]));

// Every key that has a usage count, an icon in use, or preview options.
const TAG_KEYS: string[] = [
  ...new Set([
    ...tagUsage.rows.map((row) => row.key),
    ...Object.keys(TAG_KEY_ICON_CANDIDATES),
    ...Object.keys(TAG_ICONS),
  ]),
];

const TAG_ROWS: TagRow[] = TAG_KEYS.map((key): TagRow => {
  const usage = usageByKey[key];
  const mapped = TAG_ICONS[key] ?? null;
  const names = TAG_KEY_ICON_CANDIDATES[key] ?? [];
  return {
    key,
    label: osmi18n[key] || '—',
    // Same rule as the popup: a key shows when it has a translation, or it's a link tag.
    inPopup:
      ['website', 'email', 'facebook'].includes(key) ||
      (Object.hasOwn(osmi18n, key) && Boolean(osmi18n[key])),
    count: usage?.count ?? null,
    pct: usage?.pct ?? null,
    Icon: mapped,
    boolean: POPUP_BOOLEAN_TAG_KEYS.has(key),
    defaultName: mapped && names.length > 0 ? names[0] : 'none',
    options: [
      ...names.map((name): IconOption => ({
        name,
        Icon: CUSTOM_TAG_ICONS[name] ?? ICON_SETS.map((set) => set[name]).find(Boolean) ?? null,
      })),
      { name: 'none', Icon: null },
      { name: 'other', Icon: null },
    ],
  };
}).sort((a, b) => (b.count ?? 0) - (a.count ?? 0));

const PARKING_TYPES = BICYCLE_PARKING_TYPES as Record<
  string,
  { label?: string | null; icon?: IconType | string | null }
>;

// Component icons are used as-is. Icons still given as a file path are drawn as a mask.
const PARKING_SVG_ICONS: Record<string, IconType> = Object.fromEntries(
  Object.entries(PARKING_TYPES).flatMap(([value, note]) => {
    if (!note.icon) return [];
    const Icon =
      typeof note.icon === 'string' ? svgMaskIcon(note.icon, value) : (note.icon as IconType);
    return [[value, Icon]];
  })
);

const MAX_TAG_COUNT = Math.max(1, ...TAG_ROWS.map((row) => row.count ?? 0));

const iconColumn = {
  title: 'Icon',
  key: 'icon',
  width: 72,
  align: 'center' as const,
  render: (_: unknown, row: { Icon: IconType | null }) => {
    const IconCmp = row.Icon;
    return IconCmp ? (
      <IconCmp style={{ fontSize: 22, verticalAlign: 'middle', color: '#555' }} />
    ) : (
      '—'
    );
  },
};

const placeTypeColumns: TableColumnsType<PlaceTypeRow> = [
  {
    title: 'Priority',
    dataIndex: 'priority',
    width: 88,
    sorter: (a, b) => a.priority - b.priority,
    defaultSortOrder: 'ascend',
  },
  {
    title: 'Component',
    dataIndex: 'iconName',
    width: 200,
    render: (name: string) => <Typography.Text type="secondary">{name}</Typography.Text>,
  },
  iconColumn,
  {
    title: 'Type',
    dataIndex: 'type',
    width: 220,
    render: (t: string) => <Typography.Text code>{t}</Typography.Text>,
  },
  {
    title: 'Description',
    dataIndex: 'description',
    render: (text: string) => (
      <Typography.Paragraph style={{ marginBottom: 0 }}>{text}</Typography.Paragraph>
    ),
  },
];

export default function IconReviewPage() {
  // Follow the app's theme: it sets `theme-dark` / `theme-light` on <body>.
  const [isDark, setIsDark] = useState(() => document.body.classList.contains('theme-dark'));
  useLayoutEffect(() => {
    const sync = () => setIsDark(document.body.classList.contains('theme-dark'));
    const observer = new MutationObserver(sync);
    observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    sync();
    return () => observer.disconnect();
  }, []);

  // Preview picks. Local to this page; nothing is saved or applied to the map.
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [otherText, setOtherText] = useState<Record<string, string>>({});
  const [hideNotInPopup, setHideNotInPopup] = useState(true);
  const [hideWithoutIcon, setHideWithoutIcon] = useState(false);

  const visibleRows = TAG_ROWS.filter(
    (row) => (!hideNotInPopup || row.inPopup) && (!hideWithoutIcon || row.Icon)
  );

  const selectedFor = (row: TagRow): string => picked[row.key] ?? row.defaultName;

  const selections: Record<string, string> = Object.fromEntries(
    visibleRows.map((row) => {
      const sel = selectedFor(row);
      return [row.key, sel === 'other' ? otherText[row.key] || 'other' : sel];
    })
  );
  const selectionsJson = JSON.stringify(selections, null, 2);

  const copySelections = () => {
    navigator.clipboard.writeText(selectionsJson).then(
      () => message.success('Copied to clipboard'),
      () => message.error('Could not copy')
    );
  };

  const tagColumns: TableColumnsType<TagRow> = [
    iconColumn,
    {
      title: 'OSM key',
      dataIndex: 'key',
      width: 240,
      render: (t: string) => {
        const doc = osmDocFor(t);
        return (
          <Space size={4} wrap={false} style={{ whiteSpace: 'nowrap' }}>
            <Typography.Text code style={{ whiteSpace: 'nowrap' }}>
              {t}
            </Typography.Text>
            {doc ? (
              <Tooltip
                title={
                  <>
                    {doc.description}{' '}
                    <a href={doc.href} target="_blank" rel="noreferrer">
                      OSM wiki
                    </a>
                  </>
                }
              >
                <InfoIcon style={{ color: '#888', verticalAlign: 'middle' }} />
              </Tooltip>
            ) : null}
          </Space>
        );
      },
    },
    {
      title: 'Translation',
      dataIndex: 'label',
      width: 180,
    },
    {
      title: 'In popup',
      dataIndex: 'inPopup',
      width: 100,
      align: 'center',
      render: (shown: boolean) => (shown ? 'Yes' : 'No'),
    },
    {
      title: 'Boolean',
      dataIndex: 'boolean',
      width: 100,
      align: 'center',
      render: (isBoolean: boolean) => (isBoolean ? 'Yes' : 'No'),
    },
    {
      title: 'Occurrences',
      dataIndex: 'count',
      width: 170,
      align: 'right',
      sorter: (a, b) => (a.count ?? 0) - (b.count ?? 0),
      defaultSortOrder: 'descend',
      render: (n: number | null) => (
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 8 }}>
          <span style={{ fontVariantNumeric: 'tabular-nums' }}>
            {n == null ? '—' : n.toLocaleString('pt-BR')}
          </span>
          <div
            style={{
              width: 90,
              height: 6,
              borderRadius: 3,
              background: 'rgba(0, 0, 0, 0.06)',
              flexShrink: 0,
            }}
          >
            <div
              style={{
                width: `${((n ?? 0) / MAX_TAG_COUNT) * 100}%`,
                height: '100%',
                borderRadius: 3,
                background: '#555',
              }}
            />
          </div>
        </div>
      ),
    },
    {
      title: '% of features',
      dataIndex: 'pct',
      width: 110,
      align: 'right',
      sorter: (a, b) => (a.pct ?? 0) - (b.pct ?? 0),
      render: (n: number | null) => (n == null ? '—' : `${n.toFixed(2)}%`),
    },
    {
      title: 'Options (click to preview)',
      key: 'options',
      width: 320,
      render: (_, row: TagRow) => {
        const selected = selectedFor(row);
        return (
          <div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'nowrap' }}>
              {row.options.map(({ name, Icon }) => {
                const isSelected = selected === name;
                return (
                  <Button
                    key={name}
                    size="middle"
                    aria-pressed={isSelected}
                    title={name}
                    onClick={() => setPicked((prev) => ({ ...prev, [row.key]: name }))}
                    style={{
                      minWidth: 36,
                      paddingInline: 8,
                      borderColor: isSelected ? '#111' : undefined,
                      boxShadow: isSelected ? 'inset 0 0 0 1px #111' : undefined,
                      color: isSelected ? '#111' : '#777',
                    }}
                  >
                    {Icon ? (
                      // Popup labels draw these at 1em of text-sm (14px on desktop).
                      <Icon style={{ fontSize: 14 }} />
                    ) : (
                      <Typography.Text>{name}</Typography.Text>
                    )}
                  </Button>
                );
              })}
            </div>
            {selected === 'other' ? (
              <Input
                size="small"
                placeholder="icon name, or any note"
                value={otherText[row.key] ?? ''}
                onChange={(e) => setOtherText((prev) => ({ ...prev, [row.key]: e.target.value }))}
                style={{ maxWidth: 320, marginTop: 8 }}
              />
            ) : null}
          </div>
        );
      },
    },
    {
      title: 'Selected',
      key: 'selected',
      width: 220,
      render: (_, row: TagRow) => (
        <Typography.Text code>
          {selectedFor(row) === 'other' ? otherText[row.key] || 'other' : selectedFor(row)}
        </Typography.Text>
      ),
    },
  ];

  const placeTypeRows: PlaceTypeRow[] = useMemo(
    () =>
      PLACE_TYPE_ROWS.map(([type, Icon], i) => ({
        key: type,
        priority: i + 1,
        type,
        Icon,
        description: getPlaceTypeDescription(type),
        iconName: iconDisplayName(Icon),
      })),
    []
  );

  const tagsTab = (
    <>
      <Typography.Paragraph>
        Tags with how often each one shows up in the{' '}
        {tagUsage.totalFeatures.toLocaleString('pt-BR')} features of the Brazil extract (
        {tagUsage.source}). Tags in fewer than {tagUsage.minFeatures} features are left out. The
        Icon column is the mapping in use right now. The first option in each row is that icon, and
        clicking another one only previews it here.
      </Typography.Paragraph>
      <Space size="large" wrap style={{ marginBottom: 12 }}>
        <Checkbox checked={hideNotInPopup} onChange={(e) => setHideNotInPopup(e.target.checked)}>
          Hide tags not shown in popups
        </Checkbox>
        <Checkbox checked={hideWithoutIcon} onChange={(e) => setHideWithoutIcon(e.target.checked)}>
          Hide tags without an icon
        </Checkbox>
        <Typography.Text type="secondary">
          Showing {visibleRows.length} of {TAG_ROWS.length} tags
        </Typography.Text>
      </Space>
      <div style={{ maxWidth: TABLE_MAX_WIDTH }}>
        <Table
          size="small"
          pagination={false}
          columns={tagColumns}
          dataSource={visibleRows}
          scroll={{ x: true }}
        />
      </div>
      <Typography.Paragraph style={{ marginTop: 16 }}>
        <Button type="primary" onClick={copySelections}>
          Copy selections
        </Button>
      </Typography.Paragraph>
      <pre
        style={{
          background: isDark ? 'rgba(255, 255, 255, 0.06)' : '#fff',
          padding: 12,
          borderRadius: 6,
          fontSize: 12,
          overflowX: 'auto',
        }}
      >
        {selectionsJson}
      </pre>
    </>
  );

  const placesTab = (
    <>
      <Typography.Paragraph>
        Rows follow <Typography.Text strong>PLACE_TYPE_ICON_RULES</Typography.Text> order (highest
        specificity first). Documentation blurbs for Geocoder types follow the official
        &ldquo;Address types and address component types&rdquo; section; see{' '}
        <Typography.Link href={GEOCODING_TYPES_DOC} target="_blank" rel="noreferrer">
          Geocoding Service · Address types
        </Typography.Link>
        . Place-only categories reference the{' '}
        <Typography.Link href={PLACE_TYPES_DOC} target="_blank" rel="noreferrer">
          Place types
        </Typography.Link>{' '}
        list instead.
      </Typography.Paragraph>
      <div style={{ maxWidth: TABLE_MAX_WIDTH }}>
        <Table
          size="small"
          pagination={false}
          columns={placeTypeColumns}
          dataSource={placeTypeRows}
          scroll={{ x: true }}
        />
      </div>
    </>
  );

  const parkingTab = (
    <>
      <Typography.Paragraph>
        The same card the popup shows when a bike parking type is opened, one per type, most used
        first. Usage comes from the Brazil extract ({tagUsage.totalFeatures.toLocaleString('pt-BR')}{' '}
        features). Verdicts come from the UCB guide.
      </Typography.Paragraph>
      <div
        className="popup-big"
        style={
          {
            '--popup-text-color': isDark ? '#fff' : '#111',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: 16,
          } as React.CSSProperties
        }
      >
        {Object.entries(PARKING_TYPES)
          .sort(
            ([a], [b]) =>
              (parkingUsageByValue[b]?.count ?? 0) - (parkingUsageByValue[a]?.count ?? 0)
          )
          .map(([value, note]) => {
            const GlyphIcon = PARKING_SVG_ICONS[value];
            const usage = parkingUsageByValue[value];
            return (
              <div key={value}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                  {GlyphIcon ? <GlyphIcon style={{ fontSize: 16 }} /> : null}
                  <Typography.Text strong>{note.label || value}</Typography.Text>
                  <Typography.Text code>{value}</Typography.Text>
                </div>
                <Typography.Text type="secondary" style={{ display: 'block', marginBottom: 6 }}>
                  {usage
                    ? `${usage.count.toLocaleString('pt-BR')} features, ${usage.pct.toFixed(2)}% of the Brazil extract`
                    : 'Not in the Brazil extract'}
                </Typography.Text>
                <BikeParkingCard note={note as unknown as BikeParkingCardNote} />
              </div>
            );
          })}
      </div>
    </>
  );

  return (
    <ConfigProvider theme={getAntdTheme(isDark)}>
      <div
        style={{
          // App.less sets overflow:hidden on html/body/#root for the map; scroll here instead.
          height: '100vh',
          maxHeight: '100vh',
          overflowY: 'auto',
          overflowX: 'hidden',
          WebkitOverflowScrolling: 'touch',
          boxSizing: 'border-box',
          padding: 24,
          background: isDark ? 'var(--color-bg-dark)' : 'var(--color-bg-light)',
          fontFamily: "'Inter', system-ui, sans-serif",
        }}
      >
        <Typography.Title level={2} style={{ marginTop: 0 }}>
          Icon review
        </Typography.Title>
        <Typography.Paragraph>
          <Link to="/">← Back to map</Link>
        </Typography.Paragraph>
        <Tabs
          items={[
            { key: 'tags', label: 'Popup tags', children: tagsTab },
            { key: 'places', label: 'Search result types', children: placesTab },
            { key: 'parking', label: 'Bike parking types', children: parkingTab },
          ]}
        />
      </div>
    </ConfigProvider>
  );
}
