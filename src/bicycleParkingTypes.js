import bikeParkingHelixIcon from './img/icons/bike-parkings/helix.svg';

function ParkingIcon({ size = '1em', children, ...props }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

const BikeParkingStands = (props) => (
  <ParkingIcon {...props}>
    <path d="M2.5 13.5V7a3.5 3.5 0 0 1 7 0v6.5M10.47 3.64A3.5 3.5 0 0 1 13 7v6.5M.75 13.5h14.5" />
  </ParkingIcon>
);

const BikeParkingWallLoops = (props) => (
  <ParkingIcon {...props}>
    <path d="M2.5 13.5v-3a3 3 0 0 1 3-3h1a3 3 0 0 1 3 3v3M11.21 7.66a3 3 0 0 1 2.04 2.84v3M.75 13.5h14.5" />
  </ParkingIcon>
);

const BikeParkingBuilding = (props) => (
  <ParkingIcon {...props}>
    <path d="M3 14V2h10v12M1.5 14h13M5.75 5h.5M9.75 5h.5M5.75 8h.5M9.75 8h.5M6.5 14v-3h3v3" />
  </ParkingIcon>
);

const BikeParkingRack = (props) => (
  <ParkingIcon {...props}>
    <path d="M2.75 11.5V8a1.5 1.5 0 0 1 1.5-1.5h3.5A1.5 1.5 0 0 1 9.25 8v3.5M11.25 6.5h.5a1.5 1.5 0 0 1 1.5 1.5v3.5M1.5 11.5h13v2.25h-13z" />
  </ParkingIcon>
);

const BikeParkingGroundSlots = (props) => (
  <ParkingIcon {...props}>
    <circle cx="8" cy="6" r="4.5" />
    <path d="M1 9.5h2.5v4.5h9V9.5H15" />
  </ParkingIcon>
);

const BikeParkingShed = (props) => (
  <ParkingIcon {...props}>
    <path d="M1.5 6L8 2l6.5 4M3 6v8M13 6v8" />
    <circle cx="5.75" cy="11.5" r="1.75" />
    <circle cx="10.25" cy="11.5" r="1.75" />
  </ParkingIcon>
);

const BikeParkingBollard = (props) => (
  <ParkingIcon {...props}>
    <path d="M6.5 14V3.5a1.5 1.5 0 0 1 3 0V14M6.5 5.5H3.5v4h3M9.5 5.5h3v4h-3M4 14h8" />
  </ParkingIcon>
);

const BikeParkingAnchors = (props) => (
  <ParkingIcon {...props}>
    <path d="M2 2v12M2 6h3M2 10h3" />
    <circle cx="8.5" cy="8" r="3.5" />
  </ParkingIcon>
);

const BikeParkingHandlebarHolder = (props) => (
  <ParkingIcon {...props}>
    <path d="M2 2h12M8 2v4M3 9.5V8a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v1.5M8 9v5" />
  </ParkingIcon>
);

const BikeParkingInformal = (props) => (
  <ParkingIcon {...props}>
    <path d="M1.5 5h13M1.5 9h13M3 3v11M8 5v9M13 3v11" />
  </ParkingIcon>
);

const BikeParkingTree = (props) => (
  <ParkingIcon {...props}>
    <path d="M8 1.5l-5 6h2.5L2.5 11.5h11l-3-4H13zM8 11.5v3" />
  </ParkingIcon>
);

const BikeParkingWideStands = (props) => (
  <ParkingIcon {...props}>
    <path d="M1.5 13.5V6.5a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v7M5.5 4.5v9M10.5 4.5v9" />
  </ParkingIcon>
);

const BikeParkingSafeLoops = (props) => (
  <ParkingIcon {...props}>
    <path d="M3 14V7a2 2 0 0 1 4 0v7M7 9h4V3.5h3M1.5 14h13" />
  </ParkingIcon>
);

const BikeParkingLockers = (props) => (
  <ParkingIcon {...props}>
    <path d="M2 2h12v12H2zM8 2v12M5.5 7.5v1M10.5 7.5v1" />
  </ParkingIcon>
);

const BikeParkingSaddleHolder = (props) => (
  <ParkingIcon {...props}>
    <path d="M2 3h12M8 3v3M4 6h8l-6 3H4zM7 9v5" />
  </ParkingIcon>
);

const BikeParkingWave = (props) => (
  <ParkingIcon {...props}>
    <path d="M1.5 14V6a2 2 0 0 1 4 0v4a2.5 2.5 0 0 0 5 0V6a2 2 0 0 1 4 0v8" />
  </ParkingIcon>
);

const BikeParkingFloor = (props) => (
  <ParkingIcon {...props}>
    <circle cx="4" cy="8" r="2.75" />
    <circle cx="12" cy="8" r="2.75" />
    <path d="M4 8l2.5-4h4L12 8H8L6.5 4M1.5 13.75h13" />
  </ParkingIcon>
);

const BikeParkingUpright = (props) => (
  <ParkingIcon {...props}>
    <path d="M2 1.5v13M2 2.25h6.75M8.75 4.5l3.5 3.5-3.5 3.5" />
    <circle cx="8.75" cy="4.5" r="2.25" />
    <circle cx="8.75" cy="11.5" r="2.25" />
  </ParkingIcon>
);

const BikeParkingCrossbar = (props) => (
  <ParkingIcon {...props}>
    <path d="M2 2v12M14 2v12M2 6h12M7 6v2a1 1 0 0 0 2 0V6" />
  </ParkingIcon>
);

/* Large drawings for the popup. The faded bike shows how it is parked on each structure. */
function ParkingArt({ size = 128, children, ...props }) {
  return (
    <svg
      viewBox="0 0 64 50"
      width={size}
      height={(size * 50) / 64}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      {children}
    </svg>
  );
}

/* Cuts a small gap in `children` wherever the `front` lines cross them, so lines don't pile up. */
function Behind({ id, front, children }) {
  const maskId = `parking-art-${id}`;
  return (
    <>
      <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="64" height="50">
        <rect width="64" height="50" fill="white" stroke="none" />
        <g stroke="black" strokeWidth="4">
          {front}
        </g>
      </mask>
      <g mask={`url(#${maskId})`}>{children}</g>
    </>
  );
}

function ParkedBike({ x, y, rotate = 0, scale = 1, knockout = false }) {
  return (
    <g
      transform={`translate(${x} ${y}) rotate(${rotate}) scale(${scale})`}
      opacity={knockout ? undefined : '.3'}
      // The bike stays neutral so the structure's color stands out from it.
      style={knockout ? undefined : { stroke: 'var(--popup-text-color, currentColor)' }}
    >
      <circle cx="-12" cy="0" r="9" />
      <circle cx="12" cy="0" r="9" />
      <path d="M-12 0L-5 -12H7L0 0H-12M0 0L-7 -16M-10 -16h6M12 0L6 -16l5 -1" />
    </g>
  );
}

const BikeParkingStandsArt = (props) => (
  <ParkingArt {...props}>
    <Behind id="stands" front={<path d="M24 45V31a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4V45" />}>
      <ParkedBike x={32} y={35} />
    </Behind>
    <path d="M24 45V31a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4V45" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingWallLoopsArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="wall-loops"
      front={
        <>
          <path d="M8 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />
          <path d="M16 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />
          <path d="M24 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />
        </>
      }
    >
      <ParkedBike x={40} y={35} />
    </Behind>
    <Behind id="wall-loops-a" front={<path d="M16 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />}>
      <path d="M8 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />
    </Behind>
    <Behind id="wall-loops-b" front={<path d="M24 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />}>
      <path d="M16 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />
    </Behind>
    <path d="M24 45V37a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V45" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingBuildingArt = (props) => (
  <ParkingArt {...props}>
    <path d="M8 45V6h48v39M16 14h6M29 14h6M42 14h6M16 22h6M29 22h6M42 22h6" />
    <ParkedBike x={32} y={39} scale={0.55} />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingRackArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="rack"
      front={
        <>
          <path d="M8 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />
          <path d="M17 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />
          <path d="M26 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />
          <path d="M4 40h40v5H4z" />
        </>
      }
    >
      <ParkedBike x={38} y={35} />
    </Behind>
    <Behind id="rack-a" front={<path d="M17 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />}>
      <path d="M8 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />
    </Behind>
    <Behind id="rack-b" front={<path d="M26 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />}>
      <path d="M17 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />
    </Behind>
    <path d="M26 40V34a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4V40" />
    <path d="M4 40h40v5H4z" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingGroundSlotsArt = (props) => (
  <ParkingArt {...props}>
    <Behind id="ground-slots" front={<path d="M2 45h12v3h12v-3h38" />}>
      <ParkedBike x={32} y={38} />
    </Behind>
    <path d="M2 45h12v3h12v-3h38" />
  </ParkingArt>
);

const BikeParkingShedArt = (props) => (
  <ParkingArt {...props}>
    <path d="M4 16L32 4l28 12M8 15v30M56 15v30" />
    <ParkedBike x={32} y={36} scale={0.9} />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingBollardArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="bollard"
      front={
        <>
          <path d="M17 45V18a3 3 0 0 1 6 0v27" />
          <circle cx="27" cy="26" r="4" />
          <circle cx="13" cy="26" r="4" />
        </>
      }
    >
      <ParkedBike x={42} y={35} />
    </Behind>
    <path d="M17 45V18a3 3 0 0 1 6 0v27" />
    <circle cx="27" cy="26" r="4" />
    <circle cx="13" cy="26" r="4" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingAnchorsArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="anchors"
      front={
        <>
          <path d="M8 4v41M8 26h4" />
          <circle cx="16" cy="26" r="4" />
          <path d="M20 26l9 3" />
        </>
      }
    >
      <ParkedBike x={36} y={35} />
    </Behind>
    <path d="M8 4v41M8 26h4" />
    <circle cx="16" cy="26" r="4" />
    <path d="M20 26l9 3" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingHandlebarHolderArt = (props) => (
  <ParkingArt {...props}>
    <Behind id="handlebar" front={<path d="M10 45V8h22v6M29 14h6" />}>
      <ParkedBike x={40} y={25} rotate={-55} scale={0.8} />
    </Behind>
    <path d="M10 45V8h22v6M29 14h6" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingInformalArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="informal"
      front={<path d="M4 18h56M4 38h56M8 14v31M20 14v31M32 14v31M44 14v31M56 14v31" />}
    >
      <ParkedBike x={32} y={35} />
    </Behind>
    <path d="M4 18h56M4 38h56M8 14v31M20 14v31M32 14v31M44 14v31M56 14v31" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingTreeArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="tree"
      front={
        <path d="M15 45V26M23 45V26M15 28C4 28 4 14 13 13C13 2 29 2 30 12C39 15 35 28 23 28" />
      }
    >
      <ParkedBike x={42} y={35} />
    </Behind>
    <path d="M15 45V26M23 45V26M15 28C4 28 4 14 13 13C13 2 29 2 30 12C39 15 35 28 23 28" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingWideStandsArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="wide-stands-back"
      front={
        <>
          <path d="M8 45V24a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4V45" />
          <ParkedBike x={35} y={36} scale={0.85} knockout />
        </>
      }
    >
      <ParkedBike x={30} y={32} scale={0.85} />
    </Behind>
    <Behind id="wide-stands" front={<ParkedBike x={35} y={36} scale={0.85} knockout />}>
      <path d="M8 45V24a4 4 0 0 1 4-4h40a4 4 0 0 1 4 4V45" />
    </Behind>
    <ParkedBike x={35} y={36} scale={0.85} />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingSafeLoopsArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="safe-loops"
      front={
        <>
          <path d="M12 45V36a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4V45" />
          <path d="M26 38h8V20h8" />
        </>
      }
    >
      <ParkedBike x={36} y={35} />
    </Behind>
    <path d="M12 45V36a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4V45" />
    <path d="M26 38h8V20h8" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingLockersArt = (props) => (
  <ParkingArt {...props}>
    <path d="M4 6h56v39H4zM32 6v39M27 24v5M37 24v5M10 12h10M44 12h10" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingSaddleHolderArt = (props) => (
  <ParkingArt {...props}>
    <path d="M8 45V15h24" />
    <ParkedBike x={36} y={31} />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingWaveArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="wave"
      front={
        <path d="M10 45V28a5 5 0 0 1 10 0v8a5 5 0 0 0 10 0v-8a5 5 0 0 1 10 0v8a5 5 0 0 0 10 0v-8" />
      }
    >
      <ParkedBike x={32} y={35} />
    </Behind>
    <path d="M10 45V28a5 5 0 0 1 10 0v8a5 5 0 0 0 10 0v-8a5 5 0 0 1 10 0v8a5 5 0 0 0 10 0v-8" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingFloorArt = (props) => (
  <ParkingArt {...props}>
    <Behind
      id="floor"
      front={
        <>
          <path d="M10 41L4 48h56l-6-7" />
          <path d="M28 8h4a4 4 0 0 1 0 8h-4zM28 8v14" />
        </>
      }
    >
      <ParkedBike x={32} y={35} />
    </Behind>
    <path d="M10 41L4 48h56l-6-7" />
    <path d="M28 8h4a4 4 0 0 1 0 8h-4zM28 8v14" />
  </ParkingArt>
);

const BikeParkingUprightArt = (props) => (
  <ParkingArt {...props}>
    <Behind id="upright" front={<path d="M14 2v44M14 8h14" />}>
      <ParkedBike x={30} y={25} rotate={-90} scale={0.9} />
    </Behind>
    <path d="M14 2v44M14 8h14" />
    <path d="M2 45h60" />
  </ParkingArt>
);

const BikeParkingCrossbarArt = (props) => (
  <ParkingArt {...props}>
    <Behind id="crossbar" front={<path d="M6 2v43M6 24h52M58 2v43" />}>
      <ParkedBike x={32} y={35} />
    </Behind>
    <path d="M6 2v43M6 24h52M58 2v43" />
    <path d="M2 45h60" />
  </ParkingArt>
);

/**
 * Documented bicycle_parking values from the OSM wiki, sorted by Taginfo usage.
 * https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
 * Counts are objects tagged bicycle_parking=* on 2026-12-26, out of 807,649.
 * https://taginfo.openstreetmap.org/keys/bicycle_parking
 * Each type has the Taginfo count and share on one comment line, then the OSM wiki description,
 * then a link to that documentation.
 * label is the Portuguese name shown in the popup. icon is the small glyph used on the map pin,
 * illustration is the large drawing used in the popup.
 * text is set when we have a description.
 * verdict is set only for the types the UCB guide names as adequate or not. Those texts, and the
 * ones for shed and building, are our own summary of it (the guide is CC BY-NC-SA 4.0):
 * https://uniaodeciclistas.org.br/biblioteca/guia-estacionamento-bicicletas/
 * Text adapted from the bike de boa guide (github.com/bikedeboa/bikedeboa, MIT, Cristiano Dalbem).
 * Most icons are the stroke drawings above. Helix still uses the old filled SVG.
 */
export const BICYCLE_PARKING_TYPES = {
  // 494,176 · 61.19%
  // A bent piece of metal against which you can lean your entire bicycle.
  // Makes it possible to lock the frame and a wheel to it.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=stands
  stands: {
    label: 'U invertido',
    icon: BikeParkingStands,
    illustration: BikeParkingStandsArt,
    verdict: 'adequado',
    text: 'O melhor tipo: a bike apoia em dois pontos do quadro, com as duas rodas no chão, e dá pra prender quadro e rodas com u-lock. Serve pra qualquer tipo de bike sem estragar nada. Só cuide se está bem fixado no chão.',
  },
  // 147,762 · 18.30%
  // Narrow slots that stabilize both sides of a single bicycle wheel,
  // without providing support to the bicycle frame. Often called wheelbenders.
  // The rack does not have to be mounted on a wall.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=wall_loops
  wall_loops: {
    label: 'De roda',
    icon: BikeParkingWallLoops,
    illustration: BikeParkingWallLoopsArt,
    verdict: 'inadequado',
    text: 'Também conhecido como entorta-roda ou escorredor. A bike fica mal equilibrada e não dá pra prender o quadro, e pode entortar e arranhar aro e raios, e atrapalha quem tem freio a disco. Infelizmente é muito comum no Brasil.',
  },
  // 33,289 · 4.12%
  // A rack can hold several bicycles. Often called wheelbenders.
  // This type of parking lacks side-support for the bicycle frame.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=rack
  rack: {
    label: 'Rack',
    icon: BikeParkingRack,
    illustration: BikeParkingRackArt,
    verdict: 'inadequado',
    text: 'Costuma ser um cabide ou uma fileira de argolas que segura a roda, como o de roda. Muitas vezes nem é fixado no chão, então a bike fica mal apoiada e não dá pra prender o quadro.',
  },
  // 29,083 · 3.60%
  // A custom-built closed shed in which many bikes can be stored,
  // possibly with individual stands inside.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=shed
  shed: {
    label: 'Abrigo',
    icon: BikeParkingShed,
    illustration: BikeParkingShedArt,
    text: 'Abrigo fechado pra guardar várias bikes, às vezes com suportes dentro. Pra valer como bicicletário precisa ter controle de acesso e segurança, além de boa iluminação.',
  },
  // 23,680 · 2.93%
  // A special kind of bollard designed for bike locking. Generally, the bike is locked
  // to the central pole and arms of some sort prevent thieves from simply lifting the bike over the pole.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=bollard
  bollard: {
    label: 'Bollard',
    icon: BikeParkingBollard,
    illustration: BikeParkingBollardArt,
    text: 'Poste feito pra prender a bike. A argola, ou os braços, impedem que ela seja levantada por cima. Se o cadeado alcançar, dá pra prender o quadro.',
  },
  // 12,676 · 1.57%
  // A modern variation of wall-loops. The bicycle is supported by an additional frame.
  // Makes it possible to lock the frame and a wheel to it.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=safe_loops
  safe_loops: {
    label: 'De roda com apoio',
    icon: BikeParkingSafeLoops,
    illustration: BikeParkingSafeLoopsArt,
    text: 'Parecido com o de roda, mas com uma estrutura a mais que apoia a bike. Costuma dar pra prender o quadro e a roda.',
  },
  // 8,707 · 1.08%
  // A single metal tube bent into multiple loops, to which multiple bikes can be locked
  // at a single point, perpendicular to the stand.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  wave: {
    label: 'Onda',
    icon: BikeParkingWave,
    illustration: BikeParkingWaveArt,
    verdict: 'inadequado',
    text: 'Um tubo só, dobrado em várias ondas. Cabe menos bike do que parece e muita gente acaba preferindo encostar numa placa. Normalmente só dá pra prender num ponto, então a bike tomba mais fácil do que num U invertido.',
  },
  // 8,683 · 1.08%
  // Parking takes the form of lockers which enclose bicycles fully and individually,
  // typically secured with some form of key or combination system.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=lockers
  lockers: {
    label: 'Armários',
    icon: BikeParkingLockers,
    illustration: BikeParkingLockersArt,
    text: 'Cada bike fica num armário fechado, geralmente com chave ou senha. É dos tipos mais seguros, e aparece bastante em estação.',
  },
  // 8,576 · 1.06%
  // Like shed, but with a proper building, which means that bicycles are protected
  // from the elements.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=building
  building: {
    label: 'Edifício',
    icon: BikeParkingBuilding,
    illustration: BikeParkingBuildingArt,
    text: 'Bicicletário dentro de um prédio, protegido da chuva e do sol. O que faz diferença é ter controle de acesso, segurança e boa iluminação à noite. Pode ter horário de funcionamento.',
  },
  // 8,500 · 1.05%
  // A type of stand with a wide bent piece of metal against which you can lean your
  // entire bicycle. Wider than a regular stand: one can park bicycles on each side without
  // handlebars standing in the way.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=wide_stands
  wide_stands: {
    label: 'U invertido grande',
    icon: BikeParkingWideStands,
    illustration: BikeParkingWideStandsArt,
    verdict: 'adequado',
    text: 'Versão maior do U invertido, e cabe bike dos dois lados. A bike apoia de lado e dá pra prender o quadro e as rodas com u-lock. Tem que estar bem fixado no chão.',
  },
  // 6,377 · 0.79%
  // An area designated for the parking of bicycles, but without any kind of
  // racks or stands. No security.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=floor
  floor: {
    label: 'Área livre',
    icon: BikeParkingFloor,
    illustration: BikeParkingFloorArt,
    text: 'Área marcada pra deixar bike, sem suporte nenhum. Não tem onde apoiar nem prender o quadro, então não substitui um paraciclo de verdade.',
  },
  // 4,087 · 0.51%
  // An anchor: a relatively small loop, through which a lock is threaded to park
  // one's bicycle, hammered into a wall, the ground, or boulders, or mounted on a post.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  anchors: {
    label: 'Argola',
    icon: BikeParkingAnchors,
    illustration: BikeParkingAnchorsArt,
    text: 'Argolinha presa na parede ou no chão. Dá pra passar o cadeado por ela, mas sem apoio pro quadro, então a bike fica meio solta.',
  },
  // 2,031 · 0.25%
  // A metal structure with holders where the handlebar of a bicycle may be mounted
  // in order to park the bicycle. The bicycle often has one or both wheels off the ground.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  handlebar_holder: {
    label: 'De guidão',
    icon: BikeParkingHandlebarHolder,
    illustration: BikeParkingHandlebarHolderArt,
    verdict: 'inadequado',
    text: 'A bike fica encaixada pelo guidão. Pode danificar cabos, manetes, farol e velocímetro, não serve pra todo tipo de bike nem pra quem usa cestinha, e não dá pra prender o quadro.',
  },
  // 1,999 · 0.25%
  // Slots in the ground for a wheel. No security.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  ground_slots: {
    label: 'Fendas no chão',
    icon: BikeParkingGroundSlots,
    illustration: BikeParkingGroundSlotsArt,
    verdict: 'inadequado',
    text: 'Fenda no chão, geralmente de concreto, onde a roda encaixa. Não serve pra todo tamanho de aro, pode arranhar ou entortar a roda e não tem onde prender o quadro.',
  },
  // 1,793 · 0.22%
  // A two-tier rack, where two bicycles can be stored above each other.
  // https://wiki.openstreetmap.org/wiki/Tag:bicycle_parking=two-tier
  'two-tier': { label: null, icon: null, text: null },
  // 1,329 · 0.16%
  // Notably large or well-used railings, fences, or other street furniture which
  // nobody objects to having bikes chained to for short periods of time.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  informal: {
    label: 'Informal',
    icon: BikeParkingInformal,
    verdict: 'inadequado',
    illustration: BikeParkingInformalArt,
    text: 'Grade, cerca ou poste que já existe na rua e que as pessoas usam pra prender a bike. Não foi feito pra isso, então usa só por pouco tempo.',
  },
  // 1,081 · 0.13%
  // Indicates bicycle parking is explicitly disallowed. Not a parking type.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  no: { icon: null, text: null },
  // 636 · 0.08%
  // A lean-to bracket with possibility to use a lock through eyelet.
  // The seat tube can be held by the stand.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  lean_and_stick: { icon: null, text: null },
  // 315 · 0.04%
  // A combination of container and stand in which many bikes can be stored,
  // the front wheel being encased to prevent removal.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  streetpod: { label: null, icon: null, text: null },
  // 199 · 0.02%
  // Bicycle is parked or hanged in vertical position.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  upright_stands: {
    label: 'De pendurar',
    icon: BikeParkingUpright,
    illustration: BikeParkingUprightArt,
    verdict: 'inadequado',
    text: 'O famoso varal, parece uma goleira com ganchos. Exige força e jeito pra pendurar a bike, então às vezes precisa de ajuda. Sem uma trava flexível ou um suporte extra não dá pra prender o quadro, e ainda pode danificar o aro e os refletores.',
  },
  // 199 · 0.02%
  // A bar where you place the tip of your saddle, lifting the rear wheel off the ground.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  saddle_holder: {
    label: 'Suporte de selim',
    icon: BikeParkingSaddleHolder,
    illustration: BikeParkingSaddleHolderArt,
    text: 'Barra onde a ponta do selim encaixa, com a roda de trás no ar. Segura a bike, mas não prende o quadro.',
  },
  // 177 · 0.02%
  // A bar attached to a wall and designed as a bike parking.
  // As a rule, separate places for bikes are not marked.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  crossbar: {
    label: 'Barra na parede',
    icon: BikeParkingCrossbar,
    illustration: BikeParkingCrossbarArt,
    text: 'Barra presa na parede que serve de bicicletário. Normalmente não tem vaga marcada, então cada um encaixa onde couber.',
  },
  // 89 · 0.01%
  // A bicycle tree.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  tree: {
    label: 'Árvore',
    icon: BikeParkingTree,
    illustration: BikeParkingTreeArt,
    text: 'Prender a bike numa árvore. Cuidado pra não machucar o tronco, e use um cadeado que passe pelo quadro ou pela roda.',
  },
  // 89 · 0.01%
  // A stand which features two chains and the ability to lock the bike from the frame.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  arcadia: { icon: null, text: null },
  // 56 · 0.01%
  // A stand featuring a turning bar, with which the bicycle is locked.
  // Having two lock points, it makes possible to attach both the frame and wheel.
  // The lock is activated using NFC or an app.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  smart_dock: { icon: null, text: null },
  // 28 · <0.01%
  // A log with slots used as an improvised, antique-style parking lot.
  // It does not protect bicycles from theft.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  log_with_slots: { icon: null, text: null },
  // 17 · <0.01%
  // Tense rope. Makes it possible to lock the frame and a wheel to it.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  rope: { label: 'Corda', icon: null, text: null },
  // 12 · <0.01%
  // A single metal helix, made usually from a steel tube. The slots are not vertical.
  // https://wiki.openstreetmap.org/wiki/Key:bicycle_parking
  helix: {
    label: 'Hélice',
    icon: bikeParkingHelixIcon,
    text: 'Uma mola de metal, comum em bicicletário de design. Os vãos são inclinados, a bike fica mal apoiada e pode cair. Se for usar, prende no ponto mais firme que der, de preferência pelo quadro.',
  },
};
