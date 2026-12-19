import React, { useState } from 'react';
import Logo from '../brand/Logo';
import { getImageUrl } from '../../services/api';
import { callState, eventLabel, incidentState, locationState, mapsLink, messageState, placeName, whereHeadline } from '../../utils/labels';
import { clock, dateOnly, eventDetail, fixed, frameSlots, fullDateTime, humanizeEvent, num, originOf, safeText, sensorSourceText, triggerText } from './evidenceModel';
import './print-report.css';

const NONE = 'Not recorded';

function Row({ label, children, mono }) {
  return (
    <tr>
      <th scope="row">{label}</th>
      <td className={mono ? 'rp-mono' : ''}>{children}</td>
    </tr>
  );
}

function Section({ n, title, children }) {
  return (
    <section className="rp-section">
      <h2><span className="rp-n">{String(n).padStart(2, '0')}</span>{title}</h2>
      {children}
    </section>
  );
}

function Frame({ slot, total }) {
  const [failed, setFailed] = useState(false);
  const img = slot.image;
  const stamp = img?.timestamp ? `${dateOnly(img.timestamp)}, ${clock(img.timestamp, true)}` : null;
  return (
    <figure className="rp-frame">
      <div className={`rp-frame-box ${!img || failed ? 'empty' : ''}`}>
        {img && !failed && (
          // Eager on purpose: the print job waits for these to load.
          <img src={getImageUrl(img.filename)} alt={`Evidence frame ${slot.n} of ${total}`} loading="eager" decoding="sync" onError={() => setFailed(true)} />
        )}
        {!img && <span>Frame {slot.n} not received</span>}
        {img && failed && <span>Image file missing</span>}
      </div>
      <figcaption>
        <b>Frame {slot.n} of {total}</b>
        <span>{stamp || 'Time not recorded'}</span>
        {img?.filename && <span className="rp-mono rp-file">{img.filename}</span>}
      </figcaption>
    </figure>
  );
}

/** Premium A4 accident report. Rendered off-screen and only visible to the print engine. */
export default function IncidentReport({ acc, generatedAt }) {
  const st = incidentState(acc);
  const origin = originOf(acc);
  const loc = locationState(acc);
  const maps = mapsLink(acc);
  const msg = messageState(acc);
  const call = callState(acc);
  const slots = frameSlots(acc.images);
  const received = (acc.images || []).length;
  const timeline = acc.timeline || [];
  const place = placeName(acc);
  const accel = num(acc.accel_g);
  const ms2 = num(acc.accel_ms2);
  const gyro = num(acc.gyro_dps);
  const tilt = num(acc.tilt_deg);
  const delta = num(acc.impact_delta_g);

  return (
    <article className="rp" aria-label={`Accident report ${acc.incident_id || ''}`}>
      <header className="rp-head">
        <Logo size={34} tone="dark" version />
        <div className="rp-head-meta">
          <div className="rp-kicker">Accident evidence report</div>
          <div className="rp-mono">Generated {fullDateTime(generatedAt)}</div>
        </div>
      </header>
      <div className="rp-rule" />

      <div className="rp-title">
        <div className="rp-kicker">Incident</div>
        <h1 className="rp-mono">{acc.incident_id || `Incident ${acc.id}`}</h1>
        <p>Detected {fullDateTime(acc.timestamp)}</p>
        <div className="rp-tags">
          <span>{st.label}</span>
          <span>{origin.long}</span>
          <span>Evidence frames {received} of 5</span>
        </div>
      </div>

      <Section n={1} title="Incident identification">
        <table className="rp-kv">
          <tbody>
            <Row label="Incident ID" mono>{acc.incident_id || NONE}</Row>
            <Row label="Detection time" mono>{fullDateTime(acc.timestamp)}</Row>
            <Row label="Motorcycle ID" mono>{acc.vehicle_id || NONE}</Row>
            <Row label="Device ID" mono>{acc.device_id || NONE}</Row>
            <Row label="Record type">{origin.long}</Row>
            <Row label="Incident status">{st.label}</Row>
            <Row label="Detection trigger">{triggerText(acc)}</Row>
            <Row label="Data source">{sensorSourceText(acc)}</Row>
          </tbody>
        </table>
      </Section>

      <Section n={2} title="Location snapshot">
        <table className="rp-kv">
          <tbody>
            <Row label="Place">{place || whereHeadline(acc)}</Row>
            <Row label="Coordinates" mono>{loc.hasCoords ? `${acc.latitude}, ${acc.longitude}` : 'Not available'}</Row>
            <Row label="GPS source">{loc.label}</Row>
            <Row label="GPS accuracy" mono>{num(acc.location_accuracy_m) != null ? `±${fixed(acc.location_accuracy_m, 1)} m` : NONE}</Row>
            <Row label="GPS fix time" mono>{acc.location_timestamp ? fullDateTime(acc.location_timestamp) : NONE}</Row>
            {maps && <Row label="Map reference" mono>{maps.replace(/^https?:\/\//, '')}</Row>}
          </tbody>
        </table>
        {loc.note && <p className="rp-note">{loc.note}</p>}
        {acc.location_fallback_reason && <p className="rp-note">{safeText(acc.location_fallback_reason)}</p>}
      </Section>

      <Section n={3} title="Sensor telemetry">
        <table className="rp-grid">
          <thead>
            <tr><th scope="col">Measurement</th><th scope="col" className="rp-r">Recorded value</th><th scope="col">Note</th></tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Acceleration magnitude</th>
              <td className="rp-r rp-mono">{accel == null ? NONE : `${accel.toFixed(2)} g`}</td>
              <td>{accel == null ? '' : ms2 != null ? `${ms2.toFixed(2)} m/s²` : 'm/s² not recorded'}</td>
            </tr>
            <tr>
              <th scope="row">Angular velocity</th>
              <td className="rp-r rp-mono">{gyro == null ? NONE : `${gyro.toFixed(1)} deg/s`}</td>
              <td>Rotation rate at detection</td>
            </tr>
            <tr>
              <th scope="row">Estimated tilt</th>
              <td className="rp-r rp-mono">{tilt == null ? NONE : `${tilt.toFixed(1)}°`}</td>
              <td>Estimated, relative to the recorded baseline. Not a riding lean angle.</td>
            </tr>
            <tr>
              <th scope="row">Sudden impact delta</th>
              <td className="rp-r rp-mono">{delta == null ? NONE : `${delta.toFixed(2)} g`}</td>
              <td>Sudden change in acceleration</td>
            </tr>
            <tr>
              <th scope="row">Detection trigger</th>
              <td className="rp-r" colSpan={2}>{triggerText(acc)}</td>
            </tr>
          </tbody>
        </table>
        <p className="rp-note">Values are the single snapshot stored at the moment of detection. No continuous sensor trace is recorded.</p>
      </Section>

      <Section n={4} title="Accident evidence images">
        <div className="rp-frames">
          {slots.map((s) => <Frame key={s.image?.id ?? `slot-${s.n}`} slot={s} total={slots.length} />)}
        </div>
      </Section>

      <Section n={5} title="Emergency communication history">
        <table className="rp-grid rp-comm">
          <thead>
            <tr><th scope="col">Channel</th><th scope="col">Outcome</th><th scope="col">Details</th></tr>
          </thead>
          <tbody>
            <tr>
              <th scope="row">Text message to the emergency contact</th>
              <td><b>{msg.label}</b></td>
              <td>{msg.note}{acc.sms_dispatched_at && ['SENT', 'SUBMITTED', 'DELIVERED'].includes(acc.sms_status) ? ` Sent to the SMS service ${fullDateTime(acc.sms_dispatched_at)}.` : ''}{acc.sms_error ? ` ${safeText(acc.sms_error)}` : ''}</td>
            </tr>
            <tr>
              <th scope="row">Phone call to the emergency contact</th>
              <td><b>{call.label}</b></td>
              <td>{call.note}{acc.call_initiated_at ? ` Call placed ${fullDateTime(acc.call_initiated_at)}.` : ''}{acc.call_recipient_masked ? ` Recipient ${safeText(acc.call_recipient_masked)}.` : ''}{acc.call_error ? ` ${safeText(acc.call_error)}` : ''}</td>
            </tr>
          </tbody>
        </table>
        {acc.call_status === 'CALL_INITIATED' && <p className="rp-note">GuardianPi records that a call was placed. It does not know whether the call was answered.</p>}
      </Section>

      <Section n={6} title="Response timeline">
        {timeline.length === 0 ? (
          <p className="rp-note">No events were recorded for this incident.</p>
        ) : (
          <table className="rp-grid rp-timeline">
            <thead>
              <tr><th scope="col">Time</th><th scope="col">Event</th><th scope="col">Detail</th></tr>
            </thead>
            <tbody>
              {timeline.map((log) => (
                <tr key={log.id}>
                  <td className="rp-mono rp-nowrap">{fullDateTime(log.timestamp)}</td>
                  <td>{eventLabel(log) || humanizeEvent(log.event_type)}</td>
                  <td>{eventDetail(log)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Section>

      <Section n={7} title="Operator notes">
        {acc.operator_notes ? <p className="rp-notes-body">{safeText(acc.operator_notes)}</p> : <p className="rp-note">No operator notes were recorded.</p>}
      </Section>

      <footer className="rp-foot">
        <p><b>Informational digital black box record, not certified forensic evidence.</b> It reproduces what GuardianPi stored for this incident and has not been independently verified.</p>
        <p className="rp-mono">Generated {fullDateTime(generatedAt)} · GuardianPi 2.0 · {acc.incident_id}</p>
      </footer>
    </article>
  );
}
