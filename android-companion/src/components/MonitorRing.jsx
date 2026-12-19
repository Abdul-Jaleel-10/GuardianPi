import React from 'react';
import { Check, Pause, TriangleAlert, WifiOff, LoaderCircle } from 'lucide-react';
import { MotorcycleMark } from './MotorcycleArt';

const BADGE_ICON = {
  ok: Check,
  pause: Pause,
  alert: TriangleAlert,
  offline: WifiOff,
  busy: LoaderCircle
};

const TICKS = Array.from({ length: 60 }, (_, i) => i);

/**
 * Instrument-style status ring. The ring colour and the badge icon both carry the state,
 * so colour is never the only signal. A brass notch marks 12 o'clock.
 */
export default function MonitorRing({ tone, icon }) {
  const Badge = BADGE_ICON[icon] || Pause;
  return (
    <div className={`ring tone-${tone}`} aria-hidden="true">
      <svg viewBox="0 0 200 200" className="ring-svg" focusable="false">
        {TICKS.map((i) => {
          const major = i % 5 === 0;
          return (
            <line
              key={i}
              x1="100"
              y1={major ? 4 : 6}
              x2="100"
              y2="10"
              stroke="var(--line-strong)"
              strokeWidth={major ? 1.6 : 1}
              strokeLinecap="round"
              transform={`rotate(${i * 6} 100 100)`}
            />
          );
        })}
        <circle cx="100" cy="100" r="76" fill="var(--surface-2)" stroke="var(--line)" strokeWidth="1" />
        <circle className="ring-pulse" cx="100" cy="100" r="86" fill="none" stroke="var(--tone)" strokeWidth="2" />
        <circle
          className={`ring-arc${tone === 'info' ? ' ring-arc-busy' : ''}${tone === 'neutral' ? ' ring-arc-idle' : ''}`}
          cx="100"
          cy="100"
          r="86"
          fill="none"
          stroke="var(--tone)"
          strokeWidth="5"
          strokeLinecap="round"
          transform="rotate(-90 100 100)"
        />
        <path d="M94 0h12l-6 9z" fill="#b8924a" />
      </svg>
      <MotorcycleMark className="ring-bike" />
      <span className="ring-badge">
        <Badge size={18} strokeWidth={2.6} className={icon === 'busy' ? 'spin' : undefined} />
      </span>
    </div>
  );
}
