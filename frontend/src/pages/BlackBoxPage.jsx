import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ChevronDown, ExternalLink, FileText, MapPin, MessageSquare, PhoneCall, Siren, ListTree, Cpu, ShieldCheck, AlertTriangle
} from 'lucide-react';
import { PageHeader, Skeleton } from '../components/kit';
import { Banner, Empty, Pill } from '../components/ui';
import RecordList from '../components/evidence/RecordList';
import EvidenceGallery from '../components/evidence/EvidenceGallery';
import SensorPanel from '../components/evidence/SensorPanel';
import EvidenceManagement from '../components/evidence/EvidenceManagement';
import {
  eventDetail, safeText, fixed, frameSlots, fullDateTime, humanizeEvent, newestFirst, num, originOf, referenceRanges, evidenceCount, triggerText, sensorSourceText
} from '../components/evidence/evidenceModel';
import { fetchAccidentDetail } from '../services/api';
import {
  callState, clockTime, eventLabel, incidentState, locationState, mapsLink, messageState, placeName, shortDate, timeAgo, whereHeadline
} from '../utils/labels';
import './blackbox.css';

const POLL_MS = 2500;

function eventTone(log) {
  const s = log.status;
  if (s === 'danger' || s === 'error') return 'bad';
  if (s === 'warning') return 'warn';
  if (s === 'success') return 'ok';
  return 'info';
}

function CommRow({ icon: Icon, title, state, detail }) {
  return (
    <li className="bb-comm">
      <span className={`bb-comm-icon ${state.tone}`} aria-hidden="true"><Icon size={16} /></span>
      <div className="grow">
        <div className="row between start">
          <span className="bb-comm-title">{title}</span>
          <span className={`pill ${state.tone}`}>{state.label}</span>
        </div>
        {state.note && <p className="bb-comm-note">{state.note}</p>}
        {detail && <p className="bb-comm-detail mono">{detail}</p>}
      </div>
    </li>
  );
}

function Fact({ label, children, mono }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={mono ? 'mono' : ''}>{children}</dd>
    </>
  );
}

export default function BlackBoxPage({ ctx }) {
  const { accidents, loaded, isRemote, nowMs, backendOnline, selection, handlers } = ctx;
  const records = useMemo(() => newestFirst(accidents), [accidents]);
  const ranges = useMemo(() => referenceRanges(accidents), [accidents]);

  // Selection: the saved id while it still exists, otherwise the newest record, committed once.
  const newestId = records[0]?.id ?? null;
  const savedId = selection.blackBoxId;
  const savedValid = savedId != null && records.some((r) => r.id === savedId);
  const activeId = savedValid ? savedId : newestId;
  const { setBlackBoxId } = selection;
  useEffect(() => {
    if (records.length > 0 && !savedValid && newestId != null) setBlackBoxId(newestId);
  }, [records.length, savedValid, newestId, setBlackBoxId]);

  const summary = records.find((r) => r.id === activeId) || null;
  const isActive = summary?.status === 'ACTIVE';

  // Detail: only for the open record, polled only while it is live. Stale answers are dropped.
  const [detail, setDetail] = useState(null);
  const [failedId, setFailedId] = useState(null);
  const seq = useRef(0);
  const load = useCallback(async (id) => {
    const mine = ++seq.current;
    try {
      const d = await fetchAccidentDetail(id);
      if (seq.current === mine && d) { setDetail({ id, data: d }); setFailedId(null); }
    } catch {
      if (seq.current === mine) setFailedId(id);
    }
  }, []);
  useEffect(() => {
    if (activeId == null) return undefined;
    const first = setTimeout(() => load(activeId), 0);
    const t = isActive ? setInterval(() => load(activeId), POLL_MS) : null;
    return () => { clearTimeout(first); if (t) clearInterval(t); seq.current += 1; };
  }, [activeId, isActive, load]);

  const detailFailed = failedId === activeId;
  const fresh = detail && detail.id === activeId ? detail.data : null;
  // The 2 s summary is the source of truth for statuses; the detail adds only what the list lacks.
  const acc = useMemo(() => (summary ? {
    ...summary,
    timeline: fresh?.timeline,
    call_request: fresh?.call_request ?? summary.call_request
  } : null), [summary, fresh]);
  const images = (fresh?.images && fresh.images.length > (summary?.images?.length || 0) ? fresh.images : summary?.images) || [];
  const timeline = fresh?.timeline || null;

  // Missing-file state is kept here (keyed by filename) so polling never resets it.
  const [missing, setMissing] = useState({});
  const markMissing = useCallback((filename) => setMissing((m) => (m[filename] ? m : { ...m, [filename]: true })), []);
  const retry = useCallback((filename) => setMissing((m) => { const n = { ...m }; delete n[filename]; return n; }), []);

  const [listOpen, setListOpen] = useState(false);
  const select = (id) => { setBlackBoxId(id); setListOpen(false); };

  const header = (
    <PageHeader
      icon={Archive}
      eyebrow="Workspace"
      title="Digital Black Box"
      description="Recorded evidence for every incident: sensor snapshot, photo frames, location, communication and timeline."
    />
  );

  if (!loaded) {
    return (
      <div className="bb">
        {header}
        <div className="bb-shell"><Skeleton height={420} /><Skeleton height={420} /></div>
      </div>
    );
  }

  if (records.length === 0) {
    return (
      <div className="bb">
        {header}
        <div className="card">
          <Empty icon={Archive} tone="neutral" title="No evidence recorded yet">
            When the motorcycle detects an impact, its photo frames, sensor snapshot and location are stored here.
          </Empty>
        </div>
      </div>
    );
  }

  const st = incidentState(acc);
  const origin = originOf(acc);
  const loc = locationState(acc);
  const maps = mapsLink(acc);
  const place = placeName(acc);
  const msg = messageState(acc);
  const call = callState(acc);
  const slots = frameSlots(images);
  const received = images.length;
  const canManage = !isRemote;

  return (
    <div className="bb">
      {header}

      <div className="bb-shell">
        <aside className="bb-side" aria-label="Evidence records">
          <button type="button" className="bb-side-toggle" aria-expanded={listOpen} aria-controls="bb-side-body" onClick={() => setListOpen((o) => !o)}>
            <span>
              <span className="bb-eyebrow">Open record</span>
              <span className="bb-side-current mono">{acc.incident_id}</span>
            </span>
            <span className="bb-side-switch">Switch record <ChevronDown size={16} aria-hidden="true" /></span>
          </button>
          <div id="bb-side-body" className={`bb-side-body ${listOpen ? 'open' : ''}`}>
            <RecordList records={records} selectedId={activeId} onSelect={select} total={records.length} />
          </div>
        </aside>

        <div className="bb-work">
          {/* Identity */}
          <section className="bb-ident" aria-labelledby="bb-ident-title">
            <div className="bb-ident-main">
              <div className="rule-brass" aria-hidden="true" />
              <div className="bb-eyebrow">Incident record</div>
              <h2 id="bb-ident-title" className="bb-ident-id mono">{acc.incident_id || `Incident ${acc.id}`}</h2>
              <p className="bb-ident-when">
                Detected {fullDateTime(acc.timestamp)}
                <span className="muted"> · {shortDate(acc.timestamp)} {clockTime(acc.timestamp)}{timeAgo(acc.timestamp, nowMs) ? `, ${timeAgo(acc.timestamp, nowMs)}` : ''}</span>
              </p>
              <div className="row-wrap">
                <Pill tone={st.tone} dot>{st.label}</Pill>
                <Pill tone={origin.tone}>{origin.label}</Pill>
                <span className="pill mono">Evidence {evidenceCount(acc)}/5</span>
              </div>
            </div>
            <div className="bb-ident-actions">
              {acc.status === 'ACTIVE' && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => ctx.openIncident(acc.id, 'emergency')}>
                  <Siren size={15} aria-hidden="true" /> Open in Emergency Response
                </button>
              )}
              {canManage && (
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => handlers.printReport(acc.id)}>
                  <FileText size={15} aria-hidden="true" /> Print / Save PDF
                </button>
              )}
            </div>
          </section>

          {!backendOnline && (
            <Banner tone="warn">The server cannot be reached. This record is the last version loaded and may be out of date.</Banner>
          )}
          {backendOnline && detailFailed && !fresh && (
            <Banner tone="warn">The full record could not be loaded yet. Showing the summary only.</Banner>
          )}

          {/* Evidence gallery */}
          <section className="bb-gallery-sec" aria-labelledby="bb-gal-title">
            <div className="bb-sec-head">
              <h2 id="bb-gal-title">Evidence frames</h2>
              <span className="hint mono">{received} of 5 received</span>
            </div>
            <EvidenceGallery
              key={acc.id}
              acc={acc}
              images={images}
              missing={missing}
              onMissing={markMissing}
              onRetry={retry}
              canDownload={canManage}
            />
          </section>

          <SensorPanel acc={acc} ranges={ranges} />

          <div className="bb-grid">
            {/* Identity facts */}
            <section className="bb-panel" aria-labelledby="bb-id-title">
              <h2 id="bb-id-title"><Cpu size={15} aria-hidden="true" /> Motorcycle and device</h2>
              <dl className="kv">
                <Fact label="Incident ID" mono>{acc.incident_id || 'Not recorded'}</Fact>
                <Fact label="Motorcycle ID" mono>{acc.vehicle_id || 'Not recorded'}</Fact>
                <Fact label="Device ID" mono>{acc.device_id || 'Not recorded'}</Fact>
                <Fact label="Detected" mono>{fullDateTime(acc.timestamp)}</Fact>
                <Fact label="Record type">{origin.long}</Fact>
                <Fact label="Trigger">{triggerText(acc)}</Fact>
                <Fact label="Data source">{sensorSourceText(acc)}</Fact>
                <Fact label="Response">{st.label}</Fact>
              </dl>
            </section>

            {/* Location */}
            <section className="bb-panel" aria-labelledby="bb-loc-title">
              <h2 id="bb-loc-title"><MapPin size={15} aria-hidden="true" /> Location snapshot</h2>
              <div className="row-wrap" style={{ marginBottom: 'var(--s-3)' }}>
                <Pill tone={loc.tone}>{loc.label}</Pill>
              </div>
              <p className="bb-place">{place || whereHeadline(acc)}</p>
              <dl className="kv">
                <Fact label="Coordinates" mono>{loc.hasCoords ? `${acc.latitude}, ${acc.longitude}` : 'Not available'}</Fact>
                <Fact label="GPS accuracy" mono>{num(acc.location_accuracy_m) != null ? `±${fixed(acc.location_accuracy_m, 1)} m` : 'Not recorded'}</Fact>
                <Fact label="GPS fix time" mono>{acc.location_timestamp ? fullDateTime(acc.location_timestamp) : 'Not recorded'}</Fact>
                {num(acc.location_age_seconds) != null && <Fact label="Fix age at crash" mono>{`${Math.round(Number(acc.location_age_seconds))} s`}</Fact>}
              </dl>
              {loc.note && <p className="hint bb-loc-note">{loc.note}</p>}
              {acc.location_fallback_reason && <p className="hint">{safeText(acc.location_fallback_reason)}</p>}
              {maps && (
                <a className="btn btn-secondary btn-sm" href={maps} target="_blank" rel="noopener noreferrer">
                  Open in Maps <ExternalLink size={14} aria-hidden="true" />
                </a>
              )}
            </section>

            {/* Communication */}
            <section className="bb-panel" aria-labelledby="bb-comm-title">
              <h2 id="bb-comm-title"><ShieldCheck size={15} aria-hidden="true" /> Emergency communication</h2>
              <ul className="bb-comms">
                <CommRow
                  icon={MessageSquare}
                  title="Text message"
                  state={msg}
                  detail={acc.sms_dispatched_at && ['SENT', 'SUBMITTED', 'DELIVERED'].includes(acc.sms_status) ? `Sent to the SMS service ${fullDateTime(acc.sms_dispatched_at)}` : null}
                />
                <CommRow
                  icon={PhoneCall}
                  title="Phone call"
                  state={call}
                  detail={acc.call_initiated_at ? `Call placed ${fullDateTime(acc.call_initiated_at)}` : null}
                />
              </ul>
              {acc.call_status === 'CALL_INITIATED' && <p className="hint">GuardianPi records that a call was placed. It does not know whether anyone answered.</p>}
              {acc.operator_notes && (
                <div className="bb-notes">
                  <div className="bb-eyebrow">Operator notes</div>
                  <p>{safeText(acc.operator_notes)}</p>
                </div>
              )}
            </section>

            {/* Timeline */}
            <section className="bb-panel" aria-labelledby="bb-tl-title">
              <h2 id="bb-tl-title"><ListTree size={15} aria-hidden="true" /> Incident timeline</h2>
              {timeline == null ? (
                <div className="stack-sm" aria-busy="true"><Skeleton height={14} /><Skeleton height={14} width="70%" /><Skeleton height={14} width="85%" /></div>
              ) : timeline.length === 0 ? (
                <p className="hint">No events have been recorded for this incident.</p>
              ) : (
                <ol className="timeline bb-timeline">
                  {timeline.map((log) => {
                    const label = eventLabel(log);
                    const text = eventDetail(log);
                    return (
                      <li key={log.id} className={`tl-item ${eventTone(log)}`}>
                        <div className="tl-time">{shortDate(log.timestamp)}, {clockTime(log.timestamp) || log.timestamp}</div>
                        <div className="tl-text">{label || humanizeEvent(log.event_type)}</div>
                        {text && <div className="bb-tl-desc">{text}</div>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </section>
          </div>

          {canManage ? (
            <EvidenceManagement acc={acc} frames={slots} missing={missing} onPrint={() => handlers.printReport(acc.id)} />
          ) : (
            <p className="hint bb-remote-note">Secure links, downloads and PDF reports are available only on the local GuardianPi dashboard.</p>
          )}

          <p className="bb-disclaimer">
            <AlertTriangle size={14} aria-hidden="true" /> Informational digital black box record, not certified forensic evidence.
          </p>
        </div>
      </div>
    </div>
  );
}
