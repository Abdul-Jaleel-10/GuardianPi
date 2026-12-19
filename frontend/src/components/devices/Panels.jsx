import React from 'react';
import { Cpu, Camera, Activity, Volume2, Smartphone, MapPin, ExternalLink, Info } from 'lucide-react';
import { Pill } from '../ui';
import { STATE_META } from '../topology/model';
import { StateGlyph } from '../topology/TopologyDiagram';
import { ageText, uptimeText } from './format';
import { formatDateTimeString, getRssiQuality } from '../../utils/formatters';
import { timeAgo } from '../../utils/labels';

const TONE = { success: 'ok', info: 'info', warning: 'warn', danger: 'bad', muted: '' };

function Row({ label, children, note }) {
  return (
    <div className="dv-row">
      <dt>{label}</dt>
      <dd>{children}{note && <span className="dv-row-note">{note}</span>}</dd>
    </div>
  );
}

function StatePill({ state }) {
  const m = STATE_META[state];
  return (
    <span className={`pill ${m.tone}`}>
      <StateGlyph state={state} size={14} light />
      {m.label}
    </span>
  );
}

function SignalBars({ level }) {
  return (
    <span className="dv-bars" aria-hidden="true">
      {[1, 2, 3, 4].map((i) => <i key={i} className={i <= level ? 'on' : ''} style={{ height: 4 + i * 3 }} />)}
    </span>
  );
}

const BARS = { Strong: 4, Fair: 3, Weak: 2, Poor: 1, Unknown: 0 };

function Availability({ value, stale }) {
  if (value == null) return <Pill>Not reported</Pill>;
  return (
    <>
      {value ? <Pill tone="ok" dot>Working</Pill> : <Pill tone="bad" dot>Not working</Pill>}
      {stale && <span className="dv-row-note">As last reported; the unit is not reporting now.</span>}
    </>
  );
}

function Snapshot({ label, value, unit, note }) {
  const missing = value == null;
  return (
    <div className="dv-snap">
      <div className="dv-snap-label">{label}</div>
      <div className="dv-snap-value">{missing ? <span className="muted">Not recorded</span> : <>{value}<small>{unit}</small></>}</div>
      {note && <div className="dv-snap-note">{note}</div>}
    </div>
  );
}

export function HardwarePanel({ ctx, model }) {
  const { stats, live, backendOnline, nowMs } = ctx;
  const dev = stats?.device_status || {};
  const node = model.nodes.esp32;
  const rssi = getRssiQuality(dev.wifi_rssi);
  const online = node.state === 'online';
  const hbAge = ageText(live?.secondsSince);
  const accel = dev.live_accel_g != null ? Number(dev.live_accel_g).toFixed(2) : null;
  const tilt = dev.live_tilt_deg != null ? Number(dev.live_tilt_deg).toFixed(1) : null;
  const snapshotCaption = online
    ? `Taken at the last heartbeat${hbAge ? `, ${hbAge} ago` : ''}. A single reading, not a continuous stream.`
    : 'Last heartbeat reading. The unit is not reporting, so these may be out of date.';

  let intro;
  if (!stats) intro = 'No reading from the backend yet.';
  else if (!backendOnline) intro = `The backend is unreachable. These are cached readings${live?.lastSyncClock ? ` from ${live.lastSyncClock}` : ''} and cannot be verified live.`;
  else if (online) intro = `The unit is sending heartbeats within the ${live.threshold} s monitoring threshold.`;
  else if (dev.last_communication) intro = `No heartbeat for ${hbAge ?? 'a while'} (threshold ${live.threshold} s). The unit is marked offline independently of the backend.`;
  else intro = 'No heartbeat or crash photo has been received from the unit yet.';

  return (
    <section className="card dv-panel" aria-labelledby="dv-hw-title">
      <div className="card-head">
        <div className="dv-panel-title">
          <Cpu size={18} aria-hidden="true" />
          <div>
            <h2 id="dv-hw-title">Motorcycle unit</h2>
            <div className="sub">ESP32-CAM with MPU6050</div>
          </div>
        </div>
        <StatePill state={node.state} />
      </div>
      <div className="card-body stack">
        <p className="dv-intro">{intro}</p>
        <dl className="dv-rows">
          <Row label="Device ID">{dev.device_id ? <span className="mono">{dev.device_id}</span> : <span className="muted">Not reported</span>}</Row>
          <Row label="Vehicle ID">{dev.vehicle_id ? <span className="mono">{dev.vehicle_id}</span> : <span className="muted">Not reported</span>}</Row>
          <Row label="Firmware">{dev.firmware_version ? <span className="mono">{dev.firmware_version}</span> : <span className="muted">Not reported</span>}</Row>
          <Row label="Uptime" note={dev.uptime_ms != null ? 'As of the last heartbeat; not counted forward.' : undefined}>
            {dev.uptime_ms != null ? <span className="mono">{uptimeText(dev.uptime_ms)}</span> : <span className="muted">Not reported</span>}
          </Row>
          <Row label="Device IP">{dev.ip_address ? <span className="mono">{dev.ip_address}</span> : <span className="muted">Not reported</span>}</Row>
          <Row label="Wi-Fi signal">
            {dev.wifi_rssi != null ? (
              <span className="dv-signal">
                <SignalBars level={BARS[rssi.label] ?? 0} />
                <span className="mono">{dev.wifi_rssi} dBm</span>
                <Pill tone={TONE[rssi.tone] || ''}>{rssi.label}</Pill>
              </span>
            ) : <span className="muted">Not reported</span>}
          </Row>
          <Row label="Last heartbeat" note="Also the last successful sync with the backend.">
            {dev.last_communication ? (
              <>
                <b className="num">{hbAge ? `${hbAge} ago` : 'Unknown'}</b>
                <span className="mono dv-abs">{formatDateTimeString(dev.last_communication)}</span>
              </>
            ) : <span className="muted">Never</span>}
          </Row>
          <Row label="Last crash photo upload">
            {dev.last_image_upload ? (
              <>
                <b>{timeAgo(dev.last_image_upload, nowMs)}</b>
                <span className="mono dv-abs">{formatDateTimeString(dev.last_image_upload)}</span>
              </>
            ) : <span className="muted">No upload recorded</span>}
          </Row>
        </dl>

        <div>
          <h3 className="dv-subhead">Peripherals</h3>
          <dl className="dv-rows">
            <Row label={<span className="dv-ico"><Camera size={15} aria-hidden="true" /> Camera</span>}><Availability value={dev.camera_available} stale={stats && !online && dev.camera_available != null} /></Row>
            <Row label={<span className="dv-ico"><Activity size={15} aria-hidden="true" /> MPU6050</span>}><Availability value={dev.mpu_available} stale={stats && !online && dev.mpu_available != null} /></Row>
            <Row label={<span className="dv-ico"><Volume2 size={15} aria-hidden="true" /> Buzzer output</span>}>
              {dev.buzzer_pin_ready == null ? <Pill>Not reported</Pill> : dev.buzzer_pin_ready ? <Pill tone="ok" dot>Ready</Pill> : <Pill tone="bad" dot>Not ready</Pill>}
            </Row>
          </dl>
        </div>

        <div>
          <h3 className="dv-subhead">Latest heartbeat snapshot</h3>
          <div className="dv-snaps">
            <Snapshot label="Acceleration" value={accel} unit=" g" />
            <Snapshot label="Tilt" value={tilt} unit="°" note="Relative to the recorded baseline" />
          </div>
          <p className="hint">{snapshotCaption}</p>
        </div>

        <p className="dv-footnote"><Info size={14} aria-hidden="true" /> The buzzer sounds for 1.5 seconds on impact. It runs on the unit itself and cannot be controlled from this dashboard.</p>
      </div>
    </section>
  );
}

export function CompanionPanel({ ctx, model }) {
  const { stats, live, backendOnline, nowMs, isRemote } = ctx;
  const mob = stats?.mobile_location || {};
  const node = model.nodes.phone;
  const gpsAge = ageText(live?.mobAgeSeconds);
  const maxAge = live?.maxAgeSeconds ?? mob.max_age_seconds ?? 30;
  const maxAcc = mob.max_accuracy_meters ?? 100;
  const tone = TONE[live?.mobBadge?.tone] ?? '';
  const connectedBefore = Boolean(mob.received_at || mob.last_call_poll_at);
  const perm = String(mob.android_call_permission || 'unknown').toLowerCase();
  const callReady = Boolean(stats) && Boolean(mob.auto_call_enabled) && perm === 'granted' && mob.android_sim_ready === true && mob.server_auto_call_enabled !== false && mob.device_auto_call_enabled !== false;
  const hasCoords = mob.latitude != null && mob.longitude != null;

  return (
    <section className="card dv-panel" aria-labelledby="dv-ph-title">
      <div className="card-head">
        <div className="dv-panel-title">
          <Smartphone size={18} aria-hidden="true" />
          <div>
            <h2 id="dv-ph-title">Rider&apos;s phone</h2>
            <div className="sub">Android companion</div>
          </div>
        </div>
        <StatePill state={node.state} />
      </div>
      <div className="card-body stack">
        <p className="dv-intro">
          {!stats ? 'No reading from the backend yet.'
            : !backendOnline ? `The backend is unreachable. This is the last cached GPS reading${live?.lastSyncClock ? ` from ${live.lastSyncClock}` : ''}, and its age keeps counting.`
              : mob.reason || 'Waiting for phone GPS.'}
        </p>
        <dl className="dv-rows">
          <Row label="Pairing" note={connectedBefore ? undefined : 'Pair the phone from the Configuration center.'}>
            {!stats ? <span className="muted">Unavailable</span> : connectedBefore ? <Pill tone="ok" dot>Phone has connected</Pill> : <Pill tone="warn" dot>No phone connected yet</Pill>}
          </Row>
          <Row label="GPS sharing">{!stats ? <span className="muted">Unavailable</span> : mob.sharing_active ? <Pill tone="ok" dot>Sharing</Pill> : <Pill dot>Not sharing</Pill>}</Row>
          <Row label="GPS status">{stats ? <Pill tone={tone}>{live.mobBadge.text}</Pill> : <span className="muted">Unavailable</span>}</Row>
          <Row label="GPS accuracy" note={mob.accuracy_m != null ? `Accepted up to ±${maxAcc} m` : undefined}>
            {mob.accuracy_m != null ? (
              <><b className="mono">±{Number(mob.accuracy_m).toFixed(1)} m</b>{mob.is_accurate ? <Pill tone="ok">Within limit</Pill> : <Pill tone="warn">Above limit</Pill>}</>
            ) : <span className="muted">No GPS reading</span>}
          </Row>
          <Row label="GPS fix age" note={`Fresh within ${maxAge} s`}>
            {live?.mobAgeSeconds != null ? (
              <>
                <b className="mono num">{gpsAge}</b>
                {!backendOnline ? <Pill tone="warn">Cached, unverified</Pill> : live.mobIsFresh ? <Pill tone="ok">Fresh</Pill> : <Pill tone="warn">Stale</Pill>}
              </>
            ) : <span className="muted">No GPS received</span>}
          </Row>
          <Row label="Last successful sync">
            {mob.received_at ? <><b>{timeAgo(mob.received_at, nowMs) || 'Unknown'}</b><span className="mono dv-abs">{formatDateTimeString(mob.received_at)}</span></> : <span className="muted">Never</span>}
          </Row>
          <Row label="Latest position" note={hasCoords && !backendOnline ? 'Cached; the backend is unreachable.' : undefined}>
            {hasCoords ? <span className="mono"><MapPin size={13} aria-hidden="true" /> {Number(mob.latitude).toFixed(5)}, {Number(mob.longitude).toFixed(5)}</span> : <span className="muted">Unavailable</span>}
          </Row>
          <Row label="Automatic calling" note="Details are in Emergency contact and calling.">
            {!stats ? <span className="muted">Unavailable</span> : callReady ? <Pill tone="ok" dot>Ready</Pill> : <Pill tone="warn" dot>Not ready</Pill>}
          </Row>
          <Row label="Emergency contact"><Pill>Configured on the phone</Pill></Row>
        </dl>
        {!isRemote && (
          <div>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!mob.companion_path} onClick={() => window.open(mob.companion_path, '_blank', 'noopener,noreferrer')}>
              Open location companion <ExternalLink size={14} aria-hidden="true" />
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
