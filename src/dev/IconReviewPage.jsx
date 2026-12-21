import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, ConfigProvider, Input, Table, Tabs, Typography, message } from 'antd';
import * as HiIcons from 'react-icons/hi';
import * as Hi2Icons from 'react-icons/hi2';
import * as GiIcons from 'react-icons/gi';
import * as PiIcons from 'react-icons/pi';
import * as TbIcons from 'react-icons/tb';
import * as LuIcons from 'react-icons/lu';
import * as MdIcons from 'react-icons/md';
import { PLACE_TYPE_ICON_RULES } from '../GooglePlacesGeocoder.js';
import { TAG_KEY_ICONS } from '../MapPopups.js';
import { osmi18n } from '../osmi18n';
import { getPlaceTypeDescription } from './placeTypeIconDescriptions.js';
import { getAntdTheme } from '../config/antdTheme.js';
import tagUsage from './tagUsageSnapshot.json';

const GEOCODING_TYPES_DOC =
  'https://developers.google.com/maps/documentation/javascript/geocoding#address-types';
const PLACE_TYPES_DOC =
  'https://developers.google.com/maps/documentation/places/web-service/place-types';

function iconDisplayName(Icon) {
  if (!Icon) return '—';
  return Icon.displayName || Icon.name || 'Component';
}

/** Preview-only alternatives for popup tag icons. The first name is the one in use. */
const TAG_KEY_ICON_CANDIDATES = {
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
  'service:bicycle:pump': ['MdOutlineTireRepair', 'PiGasPump', 'GiWindpump', 'GiFlatTire'],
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

const usageByKey = Object.fromEntries(tagUsage.rows.map((row) => [row.key, row]));

// Every key that has a usage count, an icon in use, or preview options.
const TAG_KEYS = [
  ...new Set([
    ...tagUsage.rows.map((row) => row.key),
    ...Object.keys(TAG_KEY_ICON_CANDIDATES),
    ...Object.keys(TAG_KEY_ICONS),
  ]),
];

const TAG_ROWS = TAG_KEYS.map((key) => {
  const usage = usageByKey[key] || {};
  const mapped = TAG_KEY_ICONS[key] || null;
  const names = TAG_KEY_ICON_CANDIDATES[key] || [];
  return {
    key,
    label: osmi18n[key] || '—',
    count: usage.count ?? null,
    pct: usage.pct ?? null,
    Icon: mapped,
    defaultName: mapped && names.length > 0 ? names[0] : 'none',
    options: [
      ...names.map((name) => ({
        name,
        Icon:
          Hi2Icons[name] ||
          HiIcons[name] ||
          GiIcons[name] ||
          PiIcons[name] ||
          TbIcons[name] ||
          LuIcons[name] ||
          MdIcons[name],
      })),
      { name: 'none', Icon: null },
      { name: 'other', Icon: null },
    ],
  };
}).sort((a, b) => (b.count ?? 0) - (a.count ?? 0));

const iconColumn = {
  title: 'Icon',
  key: 'icon',
  width: 72,
  align: 'center',
  render: (_, row) => {
    const IconCmp = row.Icon;
    return IconCmp ? (
      <IconCmp style={{ fontSize: 22, verticalAlign: 'middle', color: '#555' }} />
    ) : (
      '—'
    );
  },
};

const placeTypeColumns = [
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
    render: (name) => <Typography.Text type="secondary">{name}</Typography.Text>,
  },
  iconColumn,
  {
    title: 'Type',
    dataIndex: 'type',
    width: 220,
    render: (t) => <Typography.Text code>{t}</Typography.Text>,
  },
  {
    title: 'Description',
    dataIndex: 'description',
    render: (text) => (
      <Typography.Paragraph style={{ marginBottom: 0 }}>{text}</Typography.Paragraph>
    ),
  },
];

export default function IconReviewPage() {
  // Preview picks. Local to this page; nothing is saved or applied to the map.
  const [picked, setPicked] = useState({});
  const [otherText, setOtherText] = useState({});

  const selectedFor = (row) => picked[row.key] ?? row.defaultName;

  const selections = Object.fromEntries(
    TAG_ROWS.map((row) => {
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

  const tagColumns = [
    iconColumn,
    {
      title: 'OSM key',
      dataIndex: 'key',
      width: 200,
      render: (t) => <Typography.Text code>{t}</Typography.Text>,
    },
    {
      title: 'Label',
      dataIndex: 'label',
      width: 180,
    },
    {
      title: 'Occurrences',
      dataIndex: 'count',
      width: 120,
      align: 'right',
      sorter: (a, b) => (a.count ?? 0) - (b.count ?? 0),
      defaultSortOrder: 'descend',
      render: (n) => (n == null ? '—' : n.toLocaleString('pt-BR')),
    },
    {
      title: '% of features',
      dataIndex: 'pct',
      width: 110,
      align: 'right',
      sorter: (a, b) => (a.pct ?? 0) - (b.pct ?? 0),
      render: (n) => (n == null ? '—' : `${n.toFixed(2)}%`),
    },
    {
      title: 'Options (click to preview)',
      key: 'options',
      render: (_, row) => {
        const selected = selectedFor(row);
        return (
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            {row.options.map(({ name, Icon }) => {
              const isSelected = selected === name;
              return (
                <Button
                  key={name}
                  size="large"
                  aria-pressed={isSelected}
                  title={name}
                  onClick={() => setPicked((prev) => ({ ...prev, [row.key]: name }))}
                  style={{
                    minWidth: 52,
                    borderColor: isSelected ? '#111' : undefined,
                    boxShadow: isSelected ? 'inset 0 0 0 1px #111' : undefined,
                    color: isSelected ? '#111' : '#777',
                  }}
                >
                  {Icon ? (
                    <Icon style={{ fontSize: 26 }} />
                  ) : (
                    <Typography.Text>{name}</Typography.Text>
                  )}
                </Button>
              );
            })}
            {selected === 'other' ? (
              <Input
                size="small"
                placeholder="icon name, or any note"
                value={otherText[row.key] ?? ''}
                onChange={(e) => setOtherText((prev) => ({ ...prev, [row.key]: e.target.value }))}
                style={{ maxWidth: 320 }}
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
      render: (_, row) => (
        <Typography.Text code>
          {selectedFor(row) === 'other' ? otherText[row.key] || 'other' : selectedFor(row)}
        </Typography.Text>
      ),
    },
  ];

  const placeTypeRows = useMemo(
    () =>
      PLACE_TYPE_ICON_RULES.map(([type, Icon], i) => ({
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
        Popup tags with how often each one shows up in the{' '}
        {tagUsage.totalFeatures.toLocaleString('pt-BR')} features of the Brazil extract (
        {tagUsage.source}). The Icon column is the mapping in use right now. The first option in
        each row is that icon, and clicking another one only previews it here.
      </Typography.Paragraph>
      <div style={{ maxWidth: TABLE_MAX_WIDTH }}>
        <Table
          size="small"
          pagination={false}
          columns={tagColumns}
          dataSource={TAG_ROWS}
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
          background: '#fff',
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

  return (
    <ConfigProvider theme={getAntdTheme(false)}>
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
          background: '#f5f5f5',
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
          ]}
        />
      </div>
    </ConfigProvider>
  );
}
