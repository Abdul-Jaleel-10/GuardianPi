import React, { useMemo, useState } from 'react';
import {
  ArrowRight, ClipboardList, Radio, CircleCheckBig, Images, MessageSquareText, Crosshair, ChevronRight, ImageOff, LayoutDashboard
} from 'lucide-react';
import { PageHeader, SectionHeader, Kpi, Skeleton } from '../components/kit';
import { Pill, Banner } from '../components/ui';
import MotorcycleArt, { MotorcycleIcon } from '../components/art/MotorcycleArt';
import BarChart from '../components/charts/BarChart';
import { Donut, SegmentBar } from '../components/charts/Distribution';
import {
  RANGES, filterByRange, bucketByTime, impactHistogram, localDayKey, fmtEdge
} from '../components/charts/aggregate';
import { getImageUrl } from '../services/api';
import {
  incidentState, messageState, callState, locationState, fmtG, clockTime, shortDate, timeAgo, isDemo, pendingCount
} from '../utils/labels';
import './overview.css';

/* ---------- derived helpers (pure, local to this page) ---------- */

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function secText(sec) {
  if (sec == null) return '';
  const s = Math.round(sec);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} d`;
}

const frameCount = (a) => (Array.isArray(a?.images) ? a.images.length : Number(a?.images_count) || 0);

const TEXT_GROUPS = [
  { key: 'delivered', label: 'Delivered', tone: 'ok', codes: ['DELIVERED'] },
  { key: 'sent', label: 'Sent, delivery pending', tone: 'info', codes: ['SENT', 'SUBMITTED'] },
  { key: 'progress', label: 'In progress', tone: 'warn', codes: ['DISPATCHING', 'PENDING'] },
  { key: 'failed', label: 'Failed', tone: 'bad', codes: ['FAILED'] },
  { key: 'notsent', label: 'Not sent', tone: 'graphite', codes: ['CANCELLED', 'SKIPPED_SIMULATION', 'SKIPPED_TEST_MODE'] },
  { key: 'none', label: 'No record', tone: 'mute', codes: [] }
];

const CALL_GROUPS = [
  { key: 'placed', label: 'Call placed', tone: 'ok', codes: ['CALL_INITIATED'] },
  { key: 'progress', label: 'In progress', tone: 'info', codes: ['CLAIMED', 'NOTIFICATION_TAPPED', 'PENDING'] },
  { key: 'tap', label: 'Phone needs a tap', tone: 'warn', codes: ['USER_INTERACTION_REQUIRED'] },
  { key: 'failed', label: 'Failed, blocked or expired', tone: 'bad', codes: ['CALL_BLOCKED', 'PERMISSION_UNAVAILABLE', 'FAILED', 'EXPIRED'] },
  { key: 'notplaced', label: 'Not placed', tone: 'graphite', codes: ['DISABLED', 'CANCELLED', 'SKIPPED_SIMULATION', 'SKIPPED_TEST_MODE'] },
  { key: 'none', label: 'No record', tone: 'mute', codes: [] }
];

function groupCounts(rows, field, groups) {
  const counts = Object.fromEntries(groups.map((g) => [g.key, 0]));
  rows.forEach(({ a }) => {
    const code = String(a[field] || '').toUpperCase();
    const g = groups.find((x) => x.codes.includes(code)) || groups[groups.length - 1];
    counts[g.key] += 1;
  });
  return groups.map((g) => ({ key: g.key, label: g.label, tone: g.tone, value: counts[g.key] }));
}

const STATUS_ORDER = [
  { key: 'deciding', tone: 'bad' },
  { key: 'new', tone: 'bad' },
  { key: 'seen', tone: 'warn' },
  { key: 'help', tone: 'info' },
  { key: 'resolved', tone: 'ok' },
  { key: 'cancelled', tone: 'graphite' }
];
const STATUS_LABEL = {
  deciding: 'Waiting for cancel', new: 'Needs attention', seen: 'Seen', help: 'Help arranged', resolved: 'Resolved', cancelled: 'False alarm'
};

/* ---------- system health ---------- */

function buildHealth(ctx, lastRealText) {
  const { stats, live, isRemote } = ctx;
  const mob = stats?.mobile_location || {};
  const dev = stats?.device_status || {};
  const verified = live.backendConnected;
  const unverified = (detail = 'Backend unreachable, so this cannot be confirmed.') => ({ state: 'Unverified', tone: '', detail });

  const backend = verified
    ? { state: 'Connected', tone: 'ok', detail: `API reachable, ${ctx.syncText || 'synced'}` }
    : { state: 'Unreachable', tone: 'bad', detail: stats ? 'Showing cached data only.' : 'No data has been received yet.' };

  let esp;
  if (!verified) esp = unverified();
  else if (live.esp32Online) {
    const bits = [`Heartbeat ${secText(live.secondsSince)} ago`];
    if (dev.camera_available === true && dev.mpu_available === true) bits.push('camera and MPU6050 reported ready');
    else if (dev.camera_available === false) bits.push('camera reported not ready');
    else if (dev.mpu_available === false) bits.push('MPU6050 reported not ready');
    esp = { state: 'Online', tone: 'ok', detail: bits.join(', ') };
  } else if (live.esp32Stale) {
    esp = { state: 'No recent heartbeat', tone: 'warn', detail: `Last heard ${secText(live.secondsSince)} ago` };
  } else esp = { state: 'Not seen', tone: '', detail: 'No heartbeat has been received yet.' };

  let phone;
  if (!verified) phone = unverified();
  else if (mob.sharing_active && live.mobIsFresh) {
    const sim = mob.android_sim_ready === true ? 'SIM ready' : mob.android_sim_ready === false ? 'SIM not ready' : 'SIM status not reported';
    phone = { state: 'Sharing location', tone: 'ok', detail: `Auto-call ${mob.auto_call_enabled ? 'enabled' : 'off'} in settings, ${sim}` };
  } else if (mob.sharing_active) phone = { state: 'Location stale', tone: 'warn', detail: 'The phone has not sent a recent GPS fix.' };
  else if (mob.received_at) phone = { state: 'Sharing stopped', tone: '', detail: 'The rider stopped location sharing.' };
  else phone = { state: 'Not connected', tone: '', detail: 'Location sharing has not been started.' };

  let gps;
  if (!verified) gps = unverified();
  else if (live.mobBadge.label === 'ACTIVE_VALID') {
    gps = { state: 'Valid GPS', tone: 'ok', detail: `Accurate to about ${Math.round(Number(mob.accuracy_m))} m, updated ${secText(live.mobAgeSeconds)} ago` };
  } else if (live.mobBadge.label === 'STALE' || live.mobBadge.label === 'POOR_ACCURACY') {
    gps = { state: live.mobBadge.label === 'STALE' ? 'Stale' : 'Poor accuracy', tone: 'warn', detail: mob.reason || '' };
  } else gps = { state: 'Unavailable', tone: '', detail: mob.reason || 'No phone GPS.' };

  let gateway;
  if (isRemote && verified) gateway = { state: 'Serving this session', tone: 'ok', detail: 'This page reached the server through the restricted gateway.' };
  else if (isRemote) gateway = unverified();
  else {
    gateway = {
      state: 'Not verified here', tone: '',
      detail: mob.companion_gateway_port
        ? `Not verified from this computer. Configured on port ${mob.companion_gateway_port}; outside reachability is not tested here.`
        : 'Not verified from this computer. Outside reachability is not tested here.'
    };
  }

  let sms;
  const ref = lastRealText?.incident_id || 'latest incident';
  const when = lastRealText ? timeAgo(lastRealText.timestamp, ctx.nowMs) : '';
  if (!verified) sms = unverified();
  else if (stats?.sms_test_suppressed) sms = { state: 'Off (test mode)', tone: 'warn', detail: 'Emergency texts are suppressed while test mode is on.' };
  else if (lastRealText) {
    const m = messageState(lastRealText);
    if (m.tone === 'ok') sms = { state: m.label, tone: 'ok', detail: `Last real text: ${ref}${when ? `, ${when}` : ''}` };
    else if (m.tone === 'bad') sms = { state: 'Last failed', tone: 'bad', detail: `Last real text: ${ref}${when ? `, ${when}` : ''}` };
    else sms = { state: m.label, tone: m.tone, detail: `Last real text: ${ref}` };
  } else sms = { state: 'No send on record', tone: '', detail: 'No real emergency text has been recorded yet.' };

  return [
    { id: 'backend', name: 'Backend API', basis: 'Live', ...backend },
    { id: 'esp', name: 'ESP32-CAM unit', basis: 'Live', ...esp },
    { id: 'phone', name: 'Android Companion', basis: 'Live', ...phone },
    { id: 'gps', name: 'GPS synchronization', basis: 'Live', ...gps },
    { id: 'gateway', name: 'Restricted gateway', basis: isRemote ? 'Session' : 'Config', ...gateway },
    { id: 'sms', name: 'Emergency text messages', basis: stats?.sms_test_suppressed ? 'Config' : 'Record', ...sms }
  ];
}

/* ---------- small presentational pieces ---------- */

function StateDot({ tone }) {
  return <span className={`dot ${tone || 'off'}`} aria-hidden="true" />;
}

function CommLine({ label, state }) {
  return (
    <div className="ov-comm-line">
      <span className="ov-comm-k">{label}</span>
      <span className="ov-comm-v"><StateDot tone={state.tone} />{state.label}</span>
    </div>
  );
}

function ChartEmpty({ children }) {
  return <div className="ov-chart-empty"><MotorcycleIcon size={18} /><span>{children}</span></div>;
}

function EvidenceImage({ incident, onOpen }) {
  const imgs = Array.isArray(incident.images) ? incident.images : [];
  const first = imgs[0];
  const [failed, setFailed] = useState({});
  const bad = !first || failed[first.filename];
  return (
    <div className="ov-hero-media">
      {!bad ? (
        <button type="button" className="ov-hero-btn" onClick={() => onOpen(first, imgs)} aria-label={`Enlarge evidence frame 1 of ${imgs.length}`}>
          <img src={getImageUrl(first.filename)} alt="First recorded evidence frame" loading="lazy" onError={() => setFailed((f) => ({ ...f, [first.filename]: true }))} />
        </button>
      ) : (
        <div className="ov-hero-missing">
          <ImageOff size={22} aria-hidden="true" />
          <span>{first ? 'The evidence file is missing on the server.' : 'No evidence frames were recorded for this incident.'}</span>
        </div>
      )}
      {imgs.length > 0 && <span className="ov-hero-badge mono">{imgs.length} {imgs.length === 1 ? 'frame' : 'frames'}</span>}
    </div>
  );
}

function FlowStep({ n, title, status, children }) {
  return (
    <li className="ov-step">
      <span className="ov-step-n mono" aria-hidden="true">{n}</span>
      <div>
        <div className="ov-step-title">
          {title}
          {status && <span className={`ov-step-state ${status.tone}`}><span className={`dot ${status.tone || 'off'}`} aria-hidden="true" />{status.state}</span>}
        </div>
        <p>{children}</p>
      </div>
    </li>
  );
}

function LatestIncident({ ctx, incident: a }) {
  const st = incidentState(a);
  const loc = locationState(a);
  const sms = messageState(a);
  const call = callState(a);
  const g = fmtG(a.accel_g);
  const frames = frameCount(a);
  const id = a.incident_id || `Incident ${a.id}`;
  return (
    <>
      <EvidenceImage incident={a} onOpen={ctx.handlers.openImage} />
      <div className="ov-latest-body">
        <div className="ov-eyebrow">Latest incident</div>
        <div className="ov-latest-id">
          <h2 id="ov-latest-h" className="mono">{id}</h2>
          <div className="row-wrap">
            {a.is_simulated && <Pill tone="demo">Demo</Pill>}
            <Pill tone={st.tone} dot>{st.label}</Pill>
          </div>
        </div>
        <dl className="ov-facts">
          <div><dt>Detected</dt><dd className="mono">{a.timestamp || 'Not recorded'}</dd></div>
          <div><dt>Impact</dt><dd className="mono">{g || <span className="muted ov-nr">Not recorded</span>}</dd></div>
          <div><dt>Evidence</dt><dd>{frames ? plural(frames, 'frame') : <span className="muted">None recorded</span>}</dd></div>
          <div><dt>Position</dt><dd><StateDot tone={loc.tone} /> {loc.label}</dd></div>
          <div><dt>Text message</dt><dd><StateDot tone={sms.tone} /> {sms.label}</dd></div>
          <div><dt>SIM call</dt><dd><StateDot tone={call.tone} /> {call.label}</dd></div>
        </dl>
        <div className="ov-latest-actions">
          <button type="button" className="btn btn-primary" onClick={() => ctx.openIncident(a.id, 'blackbox')}>Open Black Box record</button>
          {a.status === 'ACTIVE' && (
            <button type="button" className="btn btn-secondary" onClick={() => ctx.openIncident(a.id, 'emergency')}>Open in Emergency Response</button>
          )}
        </div>
      </div>
    </>
  );
}

/* ---------- page ---------- */

export default function OverviewPage({ ctx }) {
  const { accidents, stats, live, backendOnline, isRemote } = ctx;
  const [rangeId, setRangeId] = useState('30');
  const todayKey = localDayKey(new Date(ctx.nowMs));

  const all = useMemo(() => filterByRange(accidents, 'all', todayKey).rows, [accidents, todayKey]);
  const scoped = useMemo(() => filterByRange(accidents, rangeId, todayKey), [accidents, rangeId, todayKey]);
  const { range, rows } = scoped;

  const agg = useMemo(() => {
    const demo = rows.filter((r) => r.a.is_simulated).length;
    const states = rows.map((r) => incidentState(r.a).key);
    const frames = rows.reduce((s, r) => s + frameCount(r.a), 0);
    const withEvidence = rows.filter((r) => frameCount(r.a) > 0).length;
    const time = bucketByTime(rows, range, scoped.today);
    const hist = impactHistogram(rows);
    const text = groupCounts(rows, 'sms_status', TEXT_GROUPS);
    const calls = groupCounts(rows, 'call_status', CALL_GROUPS);
    const status = STATUS_ORDER.map((s) => ({ key: s.key, label: STATUS_LABEL[s.key], tone: s.tone, value: states.filter((k) => k === s.key).length }));
    return { demo, frames, withEvidence, time, hist, text, calls, status, resolved: states.filter((k) => k === 'resolved').length };
  }, [rows, range, scoped.today]);

  const lastRealText = useMemo(
    () => accidents.find((a) => !a.is_simulated && ['DELIVERED', 'SENT', 'SUBMITTED', 'FAILED', 'DISPATCHING'].includes(a.sms_status)) || null,
    [accidents]
  );
  const health = useMemo(
    () => buildHealth(ctx, lastRealText),
    [stats, live, backendOnline, isRemote, lastRealText, ctx.syncText, ctx.nowMs] // eslint-disable-line
  );
  const healthById = Object.fromEntries(health.map((h) => [h.id, h]));

  const latest = all[0]?.a || null;
  const activeCount = pendingCount(accidents);
  const activeDemo = accidents.filter((a) => a.status === 'ACTIVE' && isDemo(a)).length;
  const deciding = accidents.filter((a) => a.status === 'ACTIVE' && !isDemo(a) && incidentState(a).key === 'deciding').length;

  const noData = !stats && !backendOnline;
  const mob = stats?.mobile_location || {};
  const gpsOk = Boolean(stats) && live.mobIsUsable && mob.accuracy_m != null;
  const gpsReason = !backendOnline ? 'Backend unreachable' : !stats ? '' : (mob.reason || 'No usable phone GPS');
  const textKpi = Object.fromEntries(agg.text.map((s) => [s.key, s.value]));
  const callKpi = Object.fromEntries(agg.calls.map((s) => [s.key, s.value]));
  const periodLabel = range.id === 'all' ? 'All time' : `Last ${range.label}`;

  const header = (
    <PageHeader
      icon={LayoutDashboard}
      eyebrow="Workspace"
      title="Overview"
      description="Rider safety, incident evidence and emergency communications, summarised from recorded data."
      actions={(
        <>
          <div className="seg" role="group" aria-label="Date range">
            {RANGES.map((r) => (
              <button key={r.id} type="button" aria-pressed={rangeId === r.id} onClick={() => setRangeId(r.id)}>{r.label}</button>
            ))}
          </div>
          {stats && (backendOnline ? (
            <span className="chip ok"><span className="dot ok" aria-hidden="true" />{ctx.syncText || 'Live'}</span>
          ) : (
            <span className="chip warn"><span className="dot" aria-hidden="true" />Cached data {ctx.syncText.replace(/^cached\s*/, 'from ')}</span>
          ))}
        </>
      )}
    />
  );

  if (!ctx.loaded && backendOnline) {
    return (
      <div className="ov">
        {header}
        <div className="ov-band card" aria-busy="true">
          {Array.from({ length: 6 }).map((_, i) => <div key={i} className="kpi"><Skeleton width="60%" /><Skeleton height={30} width="40%" /></div>)}
        </div>
        <div className="card ov-skel"><Skeleton height={260} /></div>
      </div>
    );
  }

  const hasHistory = accidents.length > 0;

  return (
    <div className="ov">
      {header}

      {noData && (
        <Banner tone="bad" className="ov-gap">
          <b>No data yet, and the backend cannot be reached.</b> Nothing below is verified. The page fills in as soon as the server responds.
        </Banner>
      )}

      {/* ---- operational summary ---- */}
      <section aria-label="Operational summary" className="ov-band card">
        <Kpi icon={ClipboardList} label="Incidents" value={rows.length} mono unavailable={noData}
          sub={noData ? 'No data' : agg.demo ? `Includes ${agg.demo} demo` : periodLabel} />
        <Kpi icon={Radio} label="Active now" value={activeCount} mono unavailable={noData} tone={activeCount ? 'bad' : ''}
          sub={noData ? 'No data' : activeCount ? (deciding ? 'Cancel window open' : 'Awaiting resolution') : activeDemo ? `${activeDemo} demo active` : 'None active'} />
        <Kpi icon={CircleCheckBig} label="Resolved" value={agg.resolved} mono unavailable={noData} tone={agg.resolved ? 'ok' : ''}
          sub={noData ? 'No data' : periodLabel} />
        <Kpi icon={Images} label="Evidence" value={agg.frames} mono unavailable={noData}
          sub={noData ? 'No data' : `Frames from ${plural(agg.withEvidence, 'incident')}`} />
        <div className="kpi ov-comm">
          <div className="kpi-label"><MessageSquareText size={15} aria-hidden="true" />Emergency contact</div>
          {noData ? <div className="kpi-value mono"><span className="muted">Unavailable</span></div> : (
            <dl className="ov-comm-grid">
              <dt>Texts</dt>
              <dd>
                <b className="mono">{textKpi.delivered + textKpi.sent}</b> delivered <i>/</i> <b className={`mono ${textKpi.failed ? 'bad' : ''}`}>{textKpi.failed}</b> failed <i>/</i> <b className="mono">{textKpi.notsent}</b> not sent
              </dd>
              <dt>Calls</dt>
              <dd>
                <b className="mono">{callKpi.placed}</b> placed <i>/</i> <b className={`mono ${callKpi.failed ? 'bad' : ''}`}>{callKpi.failed}</b> failed <i>/</i> <b className="mono">{callKpi.notplaced}</b> not placed
              </dd>
            </dl>
          )}
        </div>
        <Kpi icon={Crosshair} label="Phone GPS accuracy" mono
          value={gpsOk ? `±${Math.round(Number(mob.accuracy_m))}` : ''} unit={gpsOk ? 'm' : undefined} unavailable={!gpsOk}
          sub={gpsOk ? `Updated ${secText(live.mobAgeSeconds)} ago` : gpsReason} />
      </section>

      {/* ---- analytics + latest incident ---- */}
      <div className="ov-grid">
        <section className="card ov-activity" aria-labelledby="ov-act">
          <div className="ov-card-head">
            <SectionHeader id="ov-act" title="Incident activity" sub={`Incidents recorded per ${agg.time.unit}, ${range.long}`} />
          </div>
          <div className="ov-card-body">
            {rows.length === 0 ? (
              <ChartEmpty>{noData ? 'No cached data. The backend is unreachable.' : hasHistory ? `No incidents in this period. ${plural(accidents.length, 'older record')} exist.` : 'No incidents in this period. None have been recorded yet.'}</ChartEmpty>
            ) : (
              <BarChart
                label={`Incidents per ${agg.time.unit}, ${range.long}`}
                rowHeader={agg.time.unit === 'week' ? 'Week' : 'Day'}
                height={188}
                hideZeroRows
                series={[{ name: 'Recorded incidents', tone: 'blue' }, { name: 'Demo incidents', tone: 'demo' }]}
                data={agg.time.buckets.map((b) => ({ key: b.key, label: b.label, tickLabel: b.tickLabel, values: [b.real, b.demo] }))}
              />
            )}
          </div>
        </section>

        <section className="card ov-latest" aria-labelledby="ov-latest-h">
          {latest ? <LatestIncident ctx={ctx} incident={latest} /> : (
            <div className="ov-latest-empty">
              <MotorcycleArt tone="light" title="Motorcycle" className="ov-art-sm" />
              <h2 id="ov-latest-h">{noData ? 'Waiting for the backend' : 'No incidents recorded yet'}</h2>
              <p>{noData ? 'Incident records appear here once the server responds.' : 'When the motorcycle unit detects a crash, the incident, its evidence frames and the emergency outcome appear here.'}</p>
            </div>
          )}
        </section>

        <div className="ov-trio panel">
          <section aria-labelledby="ov-st">
            <h3 id="ov-st" className="ov-mini-h">Response status</h3>
            <p className="ov-mini-sub">Where each incident stands{agg.demo ? `, includes ${agg.demo} demo` : ''}</p>
            {rows.length ? <Donut size={80} thickness={10} segments={agg.status} centerLabel={rows.length === 1 ? 'incident' : 'incidents'} /> : <ChartEmpty>No incidents in this period</ChartEmpty>}
          </section>
          <section aria-labelledby="ov-imp">
            <h3 id="ov-imp" className="ov-mini-h">Recorded impact</h3>
            <p className="ov-mini-sub">
              {agg.hist.count ? `Peak g, ${plural(agg.hist.count, 'incident')}` : 'Peak acceleration in g'}
              {agg.demo ? `, ${agg.demo} demo excluded` : ''}
            </p>
            {agg.hist.count ? (
              <BarChart
                joined unit="incident" height={128} rowHeader="Impact range (g)"
                label={`Distribution of recorded impact magnitude in g, ${plural(agg.hist.count, 'incident')}`}
                series={[{ name: 'Incidents', tone: 'graphite' }]}
                xTicks={[...agg.hist.bins.map((b, i) => ({ at: i, text: fmtEdge(b.lo, agg.hist.step) })), { at: agg.hist.bins.length, text: fmtEdge(agg.hist.bins[agg.hist.bins.length - 1].hi, agg.hist.step) }]}
                data={agg.hist.bins.map((b) => ({ key: `${b.lo}`, label: `${fmtEdge(b.lo, agg.hist.step)} to ${fmtEdge(b.hi, agg.hist.step)} g`, values: [b.count] }))}
              />
            ) : <ChartEmpty>{rows.length ? 'No measured impacts in this period' : 'No incidents in this period'}</ChartEmpty>}
          </section>
          <section aria-labelledby="ov-com">
            <h3 id="ov-com" className="ov-mini-h">Emergency communication</h3>
            <p className="ov-mini-sub">Outcome of the text and the SIM call</p>
            {rows.length ? (
              <div className="ov-comm-charts">
                <div><div className="ov-mini-k">Text messages</div><SegmentBar segments={agg.text} noun="incidents" /></div>
                <div><div className="ov-mini-k">SIM calls</div><SegmentBar segments={agg.calls} noun="incidents" /></div>
              </div>
            ) : <ChartEmpty>No incidents in this period</ChartEmpty>}
          </section>
        </div>
      </div>

      {/* ---- ecosystem + health ---- */}
      <div className="ov-grid2">
        <section className="instrument ov-eco" aria-labelledby="ov-eco-h">
          <div className="ov-eco-head">
            <div className="rule-brass" />
            <h2 id="ov-eco-h">How GuardianPi protects a ride</h2>
            <p>From impact to emergency contact, with the rider in control of the cancel window.</p>
          </div>
          <div className="ov-eco-body">
            <div className="ov-eco-art"><MotorcycleArt tone="dark" callouts title="Motorcycle with the GuardianPi motorcycle unit and the rider's phone" /></div>
            <ol className="ov-flow">
              <FlowStep n="01" title="Motorcycle unit" status={healthById.esp}>
                The MPU6050 senses impact, rotation and tilt. The ESP32-CAM sends five post-impact frames and the sensor readings over Wi-Fi.
              </FlowStep>
              <FlowStep n="02" title="Rider's phone" status={healthById.phone}>
                The Android companion shares GPS in the background. After a 15-second cancel window it can place the emergency call from the rider's SIM.
              </FlowStep>
              <FlowStep n="03" title="Backend" status={healthById.backend}>
                Stores the digital black box, sends the emergency text and keeps an audit trail of every action.
              </FlowStep>
              <FlowStep n="04" title="Secure incident link">
                The text carries a private link. Contacts see the evidence, the location and nearby hospitals without signing in.
              </FlowStep>
            </ol>
          </div>
          {stats?.prototype_info?.current_prototype && (
            <p className="ov-eco-foot"><span className="mono">PROTOTYPE</span>{stats.prototype_info.current_prototype}</p>
          )}
        </section>

        <section className="panel ov-health" aria-labelledby="ov-health-h">
          <SectionHeader id="ov-health-h" title="System health" sub="Live is measured now. Config is set up, not measured." />
          <ul className="ov-health-list">
            {health.map((h) => (
              <li key={h.id} className="ov-hrow">
                <StateDot tone={h.tone} />
                <div className="ov-hmain">
                  <div className="ov-hname">{h.name}<span className="ov-basis">{h.basis}</span></div>
                  <div className="ov-hdetail">{h.detail}</div>
                </div>
                <Pill tone={h.tone}>{h.state}</Pill>
              </li>
            ))}
          </ul>
          <p className="ov-health-foot">Twilio credentials are never sent to this screen, so text status reflects the last recorded outcome, not a live check.</p>
        </section>
      </div>

      {/* ---- recent incidents ---- */}
      <section className="card ov-recent" aria-labelledby="ov-recent-h">
        <div className="ov-card-head">
          <SectionHeader id="ov-recent-h" title="Recent incidents" sub={`Newest first, ${range.long}`} />
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => ctx.go('history')}>All history <ArrowRight size={14} aria-hidden="true" /></button>
        </div>
        {rows.length === 0 ? (
          <ChartEmpty>{noData ? 'No cached data. The backend is unreachable.' : 'No incidents in this period'}</ChartEmpty>
        ) : (
          <div className="table-wrap">
            <table className="table ov-table">
              <thead>
                <tr>
                  <th scope="col">Incident</th>
                  <th scope="col">Detected</th>
                  <th scope="col">Impact</th>
                  <th scope="col" className="ov-hide-sm">Evidence</th>
                  <th scope="col" className="ov-hide-sm">Communication</th>
                  <th scope="col">Response</th>
                  <th scope="col"><span className="sr-only">Open</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 6).map(({ a }) => {
                  const st = incidentState(a);
                  const g = fmtG(a.accel_g);
                  const id = a.incident_id || `Incident ${a.id}`;
                  return (
                    <tr key={a.id} className="click" onClick={() => ctx.openIncident(a.id, 'blackbox')}>
                      <td>
                        <div className="ov-idcell">
                          <button type="button" className="ov-idbtn mono" aria-label={`Open Black Box record for ${id}`}>{id}</button>
                          {a.is_simulated && <Pill tone="demo">Demo</Pill>}
                        </div>
                      </td>
                      <td className="nowrap"><span className="ov-when">{shortDate(a.timestamp)}</span> <span className="mono">{clockTime(a.timestamp)}</span></td>
                      <td className="mono nowrap">{g || <span className="muted ov-nr">Not recorded</span>}</td>
                      <td className="mono ov-hide-sm">{frameCount(a)}</td>
                      <td className="ov-hide-sm">
                        <CommLine label="Text" state={messageState(a)} />
                        <CommLine label="Call" state={callState(a)} />
                      </td>
                      <td><Pill tone={st.tone}>{st.label}</Pill></td>
                      <td className="ov-chev"><ChevronRight size={16} aria-hidden="true" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {rows.length > 6 && <div className="ov-more">Showing the 6 most recent of {rows.length}.</div>}
      </section>
    </div>
  );
}
