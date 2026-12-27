import type { ComponentType, CSSProperties, SVGProps } from 'react';

const GUIDE_URL = 'https://uniaodeciclistas.org.br/biblioteca/guia-estacionamento-bicicletas/';

export type BikeParkingCardNote = {
  text?: string | null;
  verdict?: 'adequado' | 'inadequado';
  illustration?: ComponentType<SVGProps<SVGSVGElement> & { size?: number | string }>;
};

/** The expanded bike parking type: drawing on top, muted description below. Used by the popup and the admin gallery. */
export default function BikeParkingCard({ note }: { note: BikeParkingCardNote }) {
  const { verdict, illustration: Illustration, text } = note;
  const tone = verdict
    ? verdict === 'inadequado'
      ? ' popup-type-card--inadequado'
      : ''
    : ' popup-type-card--neutral';
  const style: CSSProperties = {};

  return (
    <div className={`popup-type-card${tone}`} style={style}>
      {verdict ? (
        <span className={`popup-type-verdict popup-type-verdict--${verdict}`}>
          {verdict === 'adequado' ? 'Adequado' : 'Inadequado'}
        </span>
      ) : null}
      {Illustration ? (
        <div className="popup-parking-scene">
          <Illustration className="popup-parking-art" size={144} strokeWidth={1.25} />
        </div>
      ) : null}
      <div className="popup-type-card-text text-sm leading-snug">
        <span className="opacity-70">{text}</span>
        {verdict ? (
          <>
            {' '}
            <a
              className="popup-type-source"
              target="_blank"
              rel="noopener noreferrer"
              href={GUIDE_URL}
            >
              Guia da UCB
            </a>
          </>
        ) : null}
      </div>
    </div>
  );
}
