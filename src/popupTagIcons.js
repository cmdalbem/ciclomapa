import React from 'react';
import { GiStreetLight } from 'react-icons/gi';
import bikePumpIcon from './img/icons/bike-parkings/airpump.svg';
import {
  PiBicycle,
  PiCurrencyDollar,
  PiGear,
  PiHammer,
  PiSpeedometer,
  PiWarehouse,
  PiWheelchair,
} from 'react-icons/pi';
import { TbRoad } from 'react-icons/tb';
import {
  HiOutlineArrowRight,
  HiOutlineBars3BottomLeft,
  HiOutlineCalendar,
  HiOutlineChatBubbleLeft,
  HiOutlineClock,
  HiOutlineCreditCard,
  HiOutlineCurrencyDollar,
  HiOutlineDevicePhoneMobile,
  HiOutlineEnvelope,
  HiOutlineShieldCheck,
  HiOutlineVideoCamera,
  HiOutlineWrench,
  HiOutlineWrenchScrewdriver,
  HiOutlineKey,
  HiOutlineMapPin,
  HiOutlineSparkles,
  HiOutlineUsers,
} from 'react-icons/hi2';

/** Floor pump glyph. Drawn with a mask so it follows the popup text color. */
export function BikePumpIcon({ style, ...props }) {
  return React.createElement('span', {
    ...props,
    'aria-hidden': props['aria-hidden'] ?? true,
    className: 'popup-tag-svg-icon',
    style: {
      ...style,
      '--tag-svg-icon': `url('${bikePumpIcon}')`,
    },
  });
}
BikePumpIcon.displayName = 'Airpump';

/** Yes/no tags. Only used by the icon review dashboard to flag boolean keys. */
export const POPUP_BOOLEAN_TAG_KEYS = new Set([
  'covered',
  'fee',
  'lit',
  'oneway',
  'oneway:bicycle',
  'payment:cash',
  'payment:credit_cards',
  'payment:debit_cards',
  'payment:mobile_app',
  'supervised',
  'surveillance',
  'tunnel',
  'wheelchair',
]);

/** Icons for the main tag keys. Keys without one keep an empty slot so the labels still line up. */
export const TAG_KEY_ICONS = {
  capacity: HiOutlineUsers,
  description: HiOutlineBars3BottomLeft,
  maxspeed: PiSpeedometer,
  surface: TbRoad,
  access: HiOutlineKey,
  opening_hours: HiOutlineClock,
  email: HiOutlineEnvelope,
  note: HiOutlineChatBubbleLeft,
  'note:pt': HiOutlineChatBubbleLeft,
  start_date: HiOutlineCalendar,
  lit: GiStreetLight,
  oneway: HiOutlineArrowRight,
  'oneway:bicycle': HiOutlineArrowRight,
  covered: PiWarehouse,
  wheelchair: PiWheelchair,
  surveillance: HiOutlineVideoCamera,
  supervised: HiOutlineShieldCheck,
  fee: PiCurrencyDollar,
  'payment:cash': HiOutlineCurrencyDollar,
  'payment:credit_cards': HiOutlineCreditCard,
  'payment:debit_cards': HiOutlineCreditCard,
  'payment:mobile_app': HiOutlineDevicePhoneMobile,
  'service:bicycle:repair': HiOutlineWrench,
  'service:bicycle:tools': HiOutlineWrenchScrewdriver,
  'service:bicycle:pump': BikePumpIcon,
  'service:bicycle:second_hand': PiBicycle,
  'service:bicycle:cleaning': HiOutlineSparkles,
  'service:bicycle:parts': PiGear,
  'service:bicycle:rental': PiBicycle,
  'service:bicycle:diy': PiHammer,
  'service:bicycle:retail': PiBicycle,
  'addr:street': HiOutlineMapPin,
  'addr:housenumber': HiOutlineMapPin,
};
