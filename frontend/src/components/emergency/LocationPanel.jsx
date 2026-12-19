import React from 'react';
import { ExternalLink, MapPin } from 'lucide-react';
import { locationState, mapsLink, whereHeadline } from '../../utils/labels';
import { maskSensitiveText } from '../../utils/formatters';
import { fullStamp } from './model';

const SOURCE = {
  MOBILE_GPS: "Rider's phone GPS",
  LAST_KNOWN_GPS: "Last known phone GPS",
  SIMULATION_STATIC_DEMO: 'Fixed demo position',
  STATIC_DEMO_FALLBACK: 'Fixed reference position',
  LOCATION_UNAVAILABLE: 'None available',
  EXPLICIT_COORDINATES: 'Entered coordinates'
};

function Row({ label, children }) {
  return <div className="em-fact"><dt>{label}</dt><dd>{children}</dd></div>;
}

/** Where the crash was recorded, how good that position is, and when it was taken. */
export default function LocationPanel({ acc }) {
  const loc = locationState(acc);
  const maps = mapsLink(acc);
  const accuracy = acc.location_accuracy_m != null ? `±${Math.round(Number(acc.location_accuracy_m))} m` : null;
  const ageS = acc.location_age_seconds != null ? Math.round(Number(acc.location_age_seconds)) : null;
  const ageText = ageS == null ? null : ageS < 90 ? `${ageS} s before impact` : `${Math.round(ageS / 60)} min before impact`;

  return (
    <section className="em-sec" aria-labelledby="em-loc-title">
      <div className="em-sec-head">
        <h3 id="em-loc-title"><MapPin size={15} aria-hidden="true" /> Location snapshot</h3>
        <span className={`pill ${loc.tone}`}>{loc.label}</span>
      </div>
      <div className={`em-place ${loc.hasCoords ? '' : 'none'}`}>{loc.hasCoords ? whereHeadline(acc) : 'No position recorded'}</div>
      {loc.hasCoords && <div className="em-coords id num">{acc.latitude}, {acc.longitude}</div>}
      {loc.note && <p className="em-note-line">{loc.note}</p>}
      <dl className="em-facts">
        <Row label="GPS source">{SOURCE[acc.location_source] || 'Not recorded'}</Row>
        <Row label="Accuracy">{accuracy || <span className="muted">Not recorded</span>}</Row>
        <Row label="Fix taken">
          {acc.location_timestamp ? <><span className="id num">{fullStamp(acc.location_timestamp)}</span>{ageText && <span className="muted"> · {ageText}</span>}</> : <span className="muted">Not recorded</span>}
        </Row>
        {acc.location_fallback_reason && <Row label="Why">{maskSensitiveText(acc.location_fallback_reason)}</Row>}
      </dl>
      {maps && (
        <a className="btn btn-secondary btn-sm em-maps" href={maps} target="_blank" rel="noopener noreferrer">
          Open in Maps <ExternalLink size={14} aria-hidden="true" />
        </a>
      )}
    </section>
  );
}
