import React from 'react';
import {
  ShieldCheck,
  ShieldOff,
  CloudOff,
  LoaderCircle,
  MapPin,
  UserRound,
  PhoneCall,
  ChevronRight,
  TriangleAlert,
  CircleCheck
} from 'lucide-react';
import { callEventSentence, formatMasked } from '../utils/plainLanguage';

const HERO_ICON = {
  ok: ShieldCheck,
  off: ShieldOff,
  offline: CloudOff,
  busy: LoaderCircle
};

function Row({ Icon, label, value, onClick }) {
  return (
    <li>
      <button type="button" className="row" onClick={onClick}>
        <span className="row-icon" aria-hidden="true">
          <Icon size={22} />
        </span>
        <span className="row-text">
          <span className="row-label">{label}</span>
          <span className="row-value">{value}</span>
        </span>
        <ChevronRight size={20} className="row-chevron" aria-hidden="true" />
      </button>
    </li>
  );
}

export default function StatusView({
  hero,
  onHeroAction,
  locationValue,
  contactValue,
  callValue,
  onJump,
  lastCallEvent,
  notices,
  monitoring,
  onStop
}) {
  const HeroIcon = HERO_ICON[hero.icon] || ShieldOff;
  const eventText = callEventSentence(lastCallEvent);

  return (
    <div className="page">
      <h1 className="sr-only">Status</h1>

      <section
        className={`hero hero-${hero.tone}`}
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        <span className="hero-icon" aria-hidden="true">
          <HeroIcon size={40} className={hero.icon === 'busy' ? 'spin' : undefined} />
        </span>
        <h2 className="hero-headline">{hero.headline}</h2>
        <p className="hero-sentence">{hero.sentence}</p>
        {hero.action && (
          <button type="button" className="btn btn-primary btn-block" onClick={() => onHeroAction(hero.action.key)}>
            {hero.action.label}
          </button>
        )}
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

      <ul className="rows" aria-label="Summary">
        <Row Icon={MapPin} label="Location" value={locationValue} onClick={() => onJump('section-location')} />
        <Row
          Icon={UserRound}
          label="Emergency contact"
          value={formatMasked(contactValue) || 'Not set'}
          onClick={() => onJump('section-call')}
        />
        <Row Icon={PhoneCall} label="Emergency call" value={callValue} onClick={() => onJump('section-call')} />
      </ul>

      {eventText && (
        <p className="event">
          <CircleCheck size={20} aria-hidden="true" />
          <span>{eventText}</span>
        </p>
      )}

      {monitoring && (
        <button type="button" className="btn btn-text btn-block" onClick={onStop}>
          Stop protection
        </button>
      )}
    </div>
  );
}
