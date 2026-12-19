import React, { useCallback, useEffect, useRef, useState } from 'react';
import { MapPin, ExternalLink, Camera, ImageOff, Printer, FlaskConical, CheckCircle2 } from 'lucide-react';
import HospitalPanel from './HospitalPanel';
import EmergencyCallCard from './EmergencyCallCard';
import IncidentShareControl from './IncidentShareControl';
import { Banner, Pill } from './ui';
import { fetchAccidentDetail, fetchAccidentHospitals, getImageUrl, verifyAccidentSms } from '../services/api';
import { maskSensitiveText } from '../utils/formatters';
import {
  clockTime, eventLabel, fmtG, incidentState, incidentTitle, isDemo, locationState, mapsLink, nextStep, shortDate, timeAgo, whenText, whereHeadline
} from '../utils/labels';

function eventTone(log) {
  const s = log.status;
  if (s === 'danger' || s === 'error') return 'bad';
  if (s === 'warning') return 'warn';
  if (s === 'success') return 'ok';
  return 'info';
}

/** One incident, laid out in the order a person needs it. */
export default function IncidentCase({ accident, nowMs, isRemote, busy, onAcknowledge, onAssist, onResolve, onCancelAlert, onSendSos, onImageClick }) {
  const id = accident?.id;
  const [detail, setDetail] = useState(null);
  const [note, setNote] = useState('');
  const [hospitals, setHospitals] = useState(null);
  const [hospLoading, setHospLoading] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [missing, setMissing] = useState({});
  const seq = useRef(0);

  // Collapsed sections do not print, so open them for the report and restore afterwards.
  useEffect(() => {
    let reopened = [];
    const before = () => {
      reopened = Array.from(document.querySelectorAll('details.more:not([open])'));
      reopened.forEach((d) => d.setAttribute('open', ''));
    };
    const after = () => {
      reopened.forEach((d) => d.removeAttribute('open'));
      reopened = [];
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!id) return;
    try {
      setDetail(await fetchAccidentDetail(id));
    } catch {
      /* keep what is on screen */
    }
  }, [id]);

  useEffect(() => {
    if (!id) return undefined;
    const first = setTimeout(refresh, 0);
    const t = setInterval(refresh, 2500);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [id, refresh]);

  const loadHospitals = useCallback(async (force = false) => {
    if (!id) return;
    const mine = ++seq.current;
    setHospLoading(true);
    try {
      const res = await fetchAccidentHospitals(id, force);
      if (seq.current === mine) setHospitals(res);
    } catch (err) {
      if (seq.current === mine) setHospitals({ available: false, hospitals: [], error: err.message || 'Hospital lookup failed.' });
    } finally {
      if (seq.current === mine) setHospLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const t = setTimeout(() => loadHospitals(false), 0);
    return () => clearTimeout(t);
  }, [loadHospitals]);

  const acc = detail && detail.id === id ? detail : accident;
  if (!acc) return null;

  const state = incidentState(acc);
  const loc = locationState(acc);
  const maps = mapsLink(acc);
  const step = nextStep(acc);
  const demo = isDemo(acc);
  const images = (detail && detail.id === id ? detail.images : acc.images) || [];
  const timeline = (detail && detail.id === id ? detail.timeline : []) || [];
  const live = acc.status === 'ACTIVE';

  const act = async (fn) => {
    await fn(acc.id, note);
    setNote('');
    refresh();
  };

  const recheck = async () => {
    setRechecking(true);
    try {
      await verifyAccidentSms(acc.id);
      await refresh();
    } catch {
      /* status stays as is */
    } finally {
      setRechecking(false);
    }
  };

  const impact = fmtG(acc.accel_g);

  return (
    <div className="stack">
      <section className={`card ${live && state.tone === 'bad' && !demo ? 'emergency' : ''}`} aria-labelledby="case-title">
        <div className="case-head">
          <div>
            <div className="row-wrap" style={{ marginBottom: 6 }}>
              <Pill tone={state.tone} dot>{state.label}</Pill>
              {demo && <Pill tone="demo"><FlaskConical size={13} aria-hidden="true" /> Demo</Pill>}
              <span className="hint id">{acc.incident_id}</span>
            </div>
            <h2 id="case-title">{incidentTitle(acc)}</h2>
            <p className="muted">
              {whenText(acc.timestamp, nowMs)}
              {impact ? `, impact ${impact}` : ''}
            </p>
          </div>
          <div className="row-wrap no-print">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => window.print()}>
              <Printer size={16} aria-hidden="true" /> Print report
            </button>
          </div>
        </div>

        {step && step.key === 'wait' && (
          <div className="next-step urgent">
            <div className="title">{step.label}</div>
            <p className="hint" style={{ margin: '2px 0 12px' }}>{step.helper}</p>
            <div className="row-wrap">
              <button type="button" className="btn btn-safe" disabled={busy} onClick={() => onCancelAlert(acc.id)}>I&apos;m safe, cancel</button>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => onSendSos(acc.id)}>Send help now</button>
            </div>
          </div>
        )}

        {step && step.key !== 'wait' && (
          <div className="next-step no-print">
            <div className="row between start" style={{ flexWrap: 'wrap', gap: 14 }}>
              <div style={{ flex: '1 1 260px' }}>
                <div className="hint">Next step</div>
                <div className="title">{step.label}</div>
                <p className="hint">{step.helper}</p>
              </div>
              <div className="row-wrap">
                {step.key === 'acknowledge' && (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(onAcknowledge)}>Mark as seen</button>
                )}
                {step.key === 'assist' && (
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act(onAssist)}>Help is arranged</button>
                )}
                {step.key === 'resolve' && (
                  <button type="button" className="btn btn-safe" disabled={busy} onClick={() => act(onResolve)}>
                    <CheckCircle2 size={16} aria-hidden="true" /> Mark resolved
                  </button>
                )}
                {step.key !== 'resolve' && (
                  <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => act(onResolve)}>Close as resolved</button>
                )}
              </div>
            </div>
            <div className="field" style={{ marginTop: 14 }}>
              <label className="label" htmlFor="case-note">Note (optional)</label>
              <input id="case-note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: spoke to the rider, he is walking." />
            </div>
          </div>
        )}

        {!live && state.key === 'cancelled' && (
          <div style={{ padding: '0 24px 24px' }}>
            <Banner tone="info">This was cancelled as a false alarm. No help was requested. The photos and sensor readings are kept.</Banner>
          </div>
        )}
      </section>

      <section className="card" aria-labelledby="where-title">
        <div className="card-head"><h3 id="where-title">Where</h3><Pill tone={loc.tone}>{loc.label}</Pill></div>
        <div className="card-body stack-sm">
          <div className="where">
            <div className="row" style={{ alignItems: 'flex-start', minWidth: 0 }}>
              <span className={`where-pin ${loc.tone === 'warn' ? 'warn' : loc.tone === 'ok' ? '' : 'neutral'}`} aria-hidden="true"><MapPin size={22} /></span>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 650, fontSize: '1.05rem' }}>{whereHeadline(acc)}</div>
                {loc.hasCoords && <div className="hint num id">{acc.latitude}, {acc.longitude}</div>}
              </div>
            </div>
            {maps && (
              <a className="btn btn-primary" href={maps} target="_blank" rel="noopener noreferrer">
                Open in Maps <ExternalLink size={15} aria-hidden="true" />
              </a>
            )}
          </div>
          {loc.note && <p className="hint">{loc.note}</p>}
        </div>
      </section>

      <EmergencyCallCard accident={acc} onRecheckMessage={recheck} rechecking={rechecking} />

      <section className="card" aria-labelledby="photos-title">
        <div className="card-head">
          <h3 id="photos-title">Photos</h3>
          <span className="hint">{images.length} of 5</span>
        </div>
        <div className="card-body">
          {images.length === 0 ? (
            <p className="hint"><Camera size={15} aria-hidden="true" style={{ verticalAlign: '-3px' }} /> No photos have arrived yet.</p>
          ) : (
            <div className="photos">
              {images.map((img, i) => (
                <button
                  key={img.id || img.filename || i}
                  type="button"
                  className="photo"
                  onClick={() => !missing[img.filename] && onImageClick({ ...img, accident_id: acc.id }, images)}
                  aria-label={`Open photo ${i + 1}`}
                >
                  {missing[img.filename] ? (
                    <span className="photo-missing"><ImageOff size={20} aria-hidden="true" /><br />File missing</span>
                  ) : (
                    <img src={getImageUrl(img.filename)} alt={`Crash scene ${i + 1}`} loading="lazy" onError={() => setMissing((m) => ({ ...m, [img.filename]: true }))} />
                  )}
                  <span className="photo-n">{i + 1}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <HospitalPanel hospitalsData={hospitals} loading={hospLoading} accident={acc} onRefresh={() => loadHospitals(true)} />

      <section className="card" aria-labelledby="tl-title">
        <div className="card-head"><h3 id="tl-title">Timeline</h3></div>
        <div className="card-body">
          {timeline.length === 0 ? (
            <p className="hint">No events yet.</p>
          ) : (
            <div className="timeline">
              {timeline.map((log) => (
                <div key={log.id} className={`tl-item ${eventTone(log)}`}>
                  <div className="tl-time num">{shortDate(log.timestamp)}, {clockTime(log.timestamp)} ({timeAgo(log.timestamp, nowMs)})</div>
                  <div className="tl-text">{eventLabel(log) || maskSensitiveText(log.description)}</div>
                  {eventLabel(log) && log.description && log.source === 'OPERATOR_MANUAL' && (
                    <div className="hint">{maskSensitiveText(log.description)}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <details className="more">
        <summary>Details</summary>
        <div className="more-body stack-lg">
          <div className="facts">
            <div className="fact"><div className="fact-label">Peak impact</div><div className="fact-value num">{fmtG(acc.accel_g) || 'Not recorded'}</div></div>
            <div className="fact"><div className="fact-label">Spin rate</div><div className="fact-value num">{acc.gyro_dps != null ? `${Number(acc.gyro_dps).toFixed(0)} °/s` : 'Not recorded'}</div></div>
            <div className="fact"><div className="fact-label">Lean angle</div><div className="fact-value num">{acc.tilt_deg != null ? `${Number(acc.tilt_deg).toFixed(0)}°` : 'Not recorded'}</div></div>
            <div className="fact"><div className="fact-label">Sudden change</div><div className="fact-value num">{fmtG(acc.impact_delta_g) || 'Not recorded'}</div></div>
          </div>
          <dl className="kv">
            <dt>Vehicle</dt><dd>{acc.vehicle_id || 'Unknown'}</dd>
            <dt>Device</dt><dd>{acc.device_id || 'Unknown'}</dd>
            <dt>Recorded</dt><dd>{acc.timestamp}</dd>
          </dl>
          {!isRemote ? (
            <div className="no-print">
              <h4 className="section-title" style={{ marginBottom: 8 }}>Share this incident</h4>
              <IncidentShareControl key={acc.id} accident={acc} />
            </div>
          ) : (
            <p className="hint">Share links can only be created from the computer running GuardianPi.</p>
          )}
        </div>
      </details>
    </div>
  );
}
