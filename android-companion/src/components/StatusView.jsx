import React from 'react';
import {
  Crosshair,
  Satellite,
  RefreshCw,
  Radio,
  Link2,
  UserRound,
  PhoneCall,
  Square,
  ChevronRight,
  TriangleAlert,
  CircleCheck,
  CircleAlert,
  CircleHelp,
  Minus,
  Info
} from 'lucide-react';
import MonitorRing from './MonitorRing';
import { callEventSentence } from '../utils/plainLanguage';

const ROW_ICON = {
  gps: Satellite,
  accuracy: Crosshair,
  sync: RefreshCw,
  gateway: Radio,
  pairing: Link2,
  contact: UserRound,
  call: PhoneCall
};

const TONE_ICON = {
  ok: CircleCheck,
  warn: TriangleAlert,
  danger: CircleAlert,
  unknown: CircleHelp,
  neutral: Minus
};

function StatusRow({ row }) {
  const RowIcon = ROW_ICON[row.icon] || Info;
  const ToneIcon = TONE_ICON[row.tone] || Minus;
  return (
    <li className={`srow t-${row.tone}`}>
      <span className="srow-icon" aria-hidden="true">
        <RowIcon size={20} />
      </span>
      <span className="srow-text">
        <span className="srow-label">{row.label}</span>
        <span className={`srow-value${row.mono ? ' mono' : ''}`}>{row.value}</span>
        {row.meta && <span className={`srow-meta${row.metaMono ? ' mono' : ''}`}>{row.meta}</span>}
      </span>
      <ToneIcon size={20} className="srow-tone" aria-hidden="true" />
    </li>
  );
}

export default function StatusView({
  hero,
  onHeroAction,
  groups,
  onJump,
  lastCallEvent,
  notices,
  monitoring,
  onStop
}) {
  const eventText = callEventSentence(lastCallEvent);

  return (
    <div className="page">
      <h1 className="sr-only">Monitor</h1>

      <section className={`monitor tone-${hero.tone}`} aria-label="Safety monitoring">
        <MonitorRing tone={hero.tone} icon={hero.icon} />
        <div role="status" aria-live="polite" aria-atomic="true" className="monitor-text">
          <p className={`eyebrow${monitoring ? ' on' : ''}`}>
            {monitoring ? 'Safety monitoring is on' : 'Safety monitoring is off'}
          </p>
          <h2 className="monitor-headline">{hero.headline}</h2>
          <p className="monitor-sentence">{hero.sentence}</p>
        </div>
        <div className="monitor-actions">
          {hero.action && (
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={() => onHeroAction(hero.action.key)}
            >
              {hero.action.label}
            </button>
          )}
          {monitoring && (
            <button type="button" className="btn btn-secondary btn-lg btn-block" onClick={onStop}>
              <Square size={16} fill="currentColor" aria-hidden="true" />
              Stop Safety Monitoring
            </button>
          )}
        </div>
      </section>

      {notices.length > 0 && (
        <div className="notices">
          {notices.map((n) => (
            <p key={n.key} className={`notice ${n.tone}`}>
              <TriangleAlert size={20} aria-hidden="true" />
              <span>{n.text}</span>
            </p>
          ))}
        </div>
      )}

      {groups.map((g) => (
        <section key={g.key} className="group" aria-labelledby={`g-${g.key}`}>
          <div className="group-head">
            <h2 id={`g-${g.key}`}>{g.title}</h2>
            <button type="button" className="group-link" onClick={() => onJump(g.section)}>
              Manage
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          </div>
          <ul className="srows">
            {g.rows.map((r) => (
              <StatusRow key={r.key} row={r} />
            ))}
          </ul>
        </section>
      ))}

      {eventText && (
        <p className="event">
          <CircleCheck size={20} aria-hidden="true" />
          <span>{eventText}</span>
        </p>
      )}

      <p className="quiet">
        <span className="quiet-rule" aria-hidden="true" />
        Please don&apos;t use this app while riding. Monitoring keeps working in the background.
      </p>
    </div>
  );
}
