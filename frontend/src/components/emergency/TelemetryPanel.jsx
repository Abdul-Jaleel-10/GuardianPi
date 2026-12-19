import React from 'react';
import { Activity, Info } from 'lucide-react';
import { sourceInfo, num, triggerLabel } from './model';

/** Half-dial for the estimated tilt. 0 deg is the recorded baseline, not an upright riding angle. */
function TiltDial({ deg }) {
  const clamped = Math.max(0, Math.min(90, Math.abs(Number(deg))));
  const a = (Math.PI * (180 - (clamped / 90) * 90)) / 180; // 0..90 deg mapped onto the left quarter to the top
  const R = 30;
  const cx = 38;
  const cy = 38;
  const x = cx + R * Math.cos(a);
  const y = cy - R * Math.sin(a);
  return (
    <svg className="em-dial" width="76" height="46" viewBox="0 0 76 46" role="img" aria-label={`Estimated tilt ${Math.round(Number(deg))} degrees from the recorded baseline`}>
      <path d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${cx + R} ${cy}`} fill="none" stroke="rgba(255,255,255,0.14)" strokeWidth="3" strokeLinecap="round" />
      <path d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)}`} fill="none" stroke="#b8924a" strokeWidth="3" strokeLinecap="round" />
      <line x1={cx} y1={cy} x2={x.toFixed(2)} y2={y.toFixed(2)} stroke="#dbe2ee" strokeWidth="1.6" strokeLinecap="round" />
      <circle cx={cx} cy={cy} r="2.6" fill="#dbe2ee" />
      <line x1={cx - R - 5} y1={cy} x2={cx - R + 5} y2={cy} stroke="rgba(255,255,255,0.4)" strokeWidth="1" />
    </svg>
  );
}

function Cell({ label, value, unit, sub, children, wide }) {
  const missing = value == null;
  return (
    <div className={`em-cell ${wide ? 'wide' : ''}`}>
      <div className="em-cell-label">{label}</div>
      <div className="em-cell-value">
        {missing ? <span className="em-na">Not recorded</span> : <><span className="num">{value}</span>{unit && <small>{unit}</small>}</>}
        {!missing && children}
      </div>
      {sub && <div className="em-cell-sub">{sub}</div>}
    </div>
  );
}

/** Graphite instrument panel: values exactly as the sensors recorded them. */
export default function TelemetryPanel({ acc }) {
  const src = sourceInfo(acc);
  const g = num(acc.accel_g, 2);
  const ms2 = num(acc.accel_ms2, 1);
  const gyro = num(acc.gyro_dps, 0);
  const tilt = num(acc.tilt_deg, 0);
  const delta = num(acc.impact_delta_g, 2);
  const trigger = triggerLabel(acc.trigger_reason);
  const none = g == null && gyro == null && tilt == null && delta == null;

  return (
    <section className="em-sec em-instrument instrument" aria-labelledby="em-tele-title">
      <div className="em-instrument-head">
        <h3 id="em-tele-title"><Activity size={15} aria-hidden="true" /> Impact telemetry</h3>
        <span className="em-instrument-tag">{src.key === 'sim' ? 'Simulated readings' : src.key === 'legacy' ? 'No sensor data' : 'Recorded at detection'}</span>
      </div>

      {none ? (
        <p className="em-instrument-empty">
          No sensor readings were recorded for this incident{src.key === 'legacy' ? ', which came from an image upload' : ''}.
        </p>
      ) : (
        <div className="em-cells">
          <Cell label="Peak acceleration" value={g} unit="g" sub={ms2 != null ? `${ms2} m/s²` : null} wide />
          <Cell label="Rotation rate" value={gyro} unit="°/s" sub="Gyroscope" />
          <Cell label="Estimated tilt" value={tilt} unit="°" sub="Relative to the recorded baseline">
            {tilt != null && <TiltDial deg={acc.tilt_deg} />}
          </Cell>
          <Cell label="Impact delta" value={delta} unit="g" />
        </div>
      )}

      <dl className="em-instrument-facts">
        <div><dt>Trigger</dt><dd>{trigger || 'Not recorded'}</dd></div>
        <div><dt>Source</dt><dd>{src.label}</dd></div>
      </dl>
      <p className="em-instrument-foot"><Info size={12} aria-hidden="true" /> Readings are shown as recorded, not as a medical or injury rating.</p>
    </section>
  );
}
