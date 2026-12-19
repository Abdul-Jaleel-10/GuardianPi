import React from 'react';
import { Info } from 'lucide-react';
import { num, fixed, originOf, triggerText, sensorSourceText } from './evidenceModel';

/** Dot-strip gauge: where this incident sits among every incident recorded in the database. */
function RangeStrip({ value, range, selectedId, unit, decimals }) {
  const max = range?.max;
  if (value == null || !range || range.n < 2 || !(max > 0)) return null;
  const pct = (v) => `${Math.min(100, Math.max(0, (v / max) * 100))}%`;
  const share = Math.round(Math.min(100, (value / max) * 100));
  const label = `${value.toFixed(decimals)} ${unit}. ${share} percent of the highest value recorded across ${range.n} incidents, which is ${max.toFixed(decimals)} ${unit}.`;
  return (
    <div className="bb-strip">
      <div className="bb-strip-track" role="img" aria-label={label}>
        <span className="bb-strip-fill" style={{ width: pct(value) }} />
        {range.points.filter((p) => p.id !== selectedId).map((p) => (
          <i key={p.id} className={`bb-strip-dot ${p.demo ? 'demo' : ''}`} style={{ left: pct(p.value) }} />
        ))}
        <b className="bb-strip-mark" style={{ left: pct(value) }} />
      </div>
      <div className="bb-strip-scale mono" aria-hidden="true">
        <span>0</span>
        <span>{max.toFixed(decimals)} {unit}</span>
      </div>
    </div>
  );
}

function rangeNote(range, hasValue) {
  if (!hasValue) return null;
  if (!range || range.n < 2) return 'Comparison needs at least two incidents with this reading.';
  const demo = range.demoCount ? `, ${range.demoCount} of them demo` : '';
  return `Relative to ${range.n} recorded incidents${demo}. The right-hand end is the highest recorded. Not a safety threshold.`;
}

function Tile({ label, children, className = '' }) {
  return (
    <section className={`bb-tile ${className}`} aria-label={label}>
      <h3 className="bb-tile-label">{label}</h3>
      {children}
    </section>
  );
}

function NotRecorded() {
  return <div className="bb-readout"><span className="bb-none">Not recorded</span></div>;
}

/** Half dial 0 to 180 degrees with the baseline marked. Estimated angle only: no side, no lean claim. */
function TiltDial({ value }) {
  const cx = 110;
  const cy = 104;
  const r = 82;
  const rad = (d) => (d * Math.PI) / 180;
  const pt = (deg, radius = r) => [cx - radius * Math.cos(rad(deg)), cy - radius * Math.sin(rad(deg))];
  const mag = Math.abs(value);
  const shown = Math.min(180, mag);
  const [px, py] = pt(shown);
  const [nx, ny] = pt(shown, r - 14);
  const [bx0, by0] = pt(0, r - 10);
  const [bx1, by1] = pt(0, r + 10);
  const ticks = [0, 30, 60, 90, 120, 150, 180];
  return (
    <svg className="bb-dial" viewBox="0 0 220 130" role="img" aria-label={`Estimated tilt ${value.toFixed(1)} degrees relative to the recorded baseline, on a dial from 0 to 180 degrees.`}>
      <path d={`M ${pt(0)[0]} ${pt(0)[1]} A ${r} ${r} 0 0 1 ${pt(180)[0]} ${pt(180)[1]}`} className="bb-dial-rail" />
      {ticks.map((t) => {
        const [x0, y0] = pt(t, r - (t % 90 === 0 ? 8 : 5));
        const [x1, y1] = pt(t, r + 1);
        const [lx, ly] = pt(t, r + 14);
        return (
          <g key={t}>
            <line x1={x0} y1={y0} x2={x1} y2={y1} className="bb-dial-tick" />
            {t % 90 === 0 && <text x={lx} y={ly + 3} textAnchor="middle" className="bb-dial-label">{t}°</text>}
          </g>
        );
      })}
      {shown > 0 && <path d={`M ${pt(0)[0]} ${pt(0)[1]} A ${r} ${r} 0 0 1 ${px} ${py}`} className="bb-dial-arc" />}
      <line x1={bx0} y1={by0} x2={bx1} y2={by1} className="bb-dial-base" />
      <line x1={cx} y1={cy} x2={nx} y2={ny} className="bb-dial-needle" />
      <circle cx={cx} cy={cy} r="4" className="bb-dial-hub" />
      <circle cx={px} cy={py} r="4.5" className="bb-dial-dot" />
      <text x={bx0 - 2} y={cy + 20} textAnchor="start" className="bb-dial-cap">baseline</text>
    </svg>
  );
}

/**
 * Sensor intelligence. Every figure is the single reading stored with the incident
 * (no time series exists in the data, so nothing here is drawn as a waveform).
 */
export default function SensorPanel({ acc, ranges }) {
  const accel = num(acc.accel_g);
  const ms2 = num(acc.accel_ms2);
  const gyro = num(acc.gyro_dps);
  const tilt = num(acc.tilt_deg);
  const delta = num(acc.impact_delta_g);
  const none = accel == null && gyro == null && tilt == null && delta == null && ms2 == null;
  const origin = originOf(acc);

  return (
    <section className="instrument bb-sensor" aria-labelledby="bb-sensor-title">
      <header className="bb-sensor-head">
        <div>
          <div className="bb-eyebrow">Sensor intelligence</div>
          <h2 id="bb-sensor-title">Incident-time motion snapshot</h2>
        </div>
        <span className="bb-sensor-chip mono">MPU6050 · single reading</span>
      </header>

      {none && (
        <div className="bb-sensor-legacy" role="note">
          <Info size={16} aria-hidden="true" />
          <span>
            {origin.key === 'legacy'
              ? 'This record was uploaded before sensor readings were attached. The values below were never recorded.'
              : 'No sensor readings were stored with this incident.'}
          </span>
        </div>
      )}

      <div className="bb-sensor-grid">
        <Tile label="Acceleration magnitude">
          {accel == null ? <NotRecorded /> : (
            <>
              <div className="bb-readout"><span className="bb-big mono">{fixed(accel, 2)}</span><span className="bb-unit">g</span></div>
              <div className="bb-sub mono">{ms2 != null ? `${ms2.toFixed(2)} m/s²` : 'm/s² not recorded'}</div>
              <RangeStrip value={accel} range={ranges.accel_g} selectedId={acc.id} unit="g" decimals={2} />
              <p className="bb-note">{rangeNote(ranges.accel_g, true)}</p>
            </>
          )}
        </Tile>

        <Tile label="Angular velocity">
          {gyro == null ? <NotRecorded /> : (
            <>
              <div className="bb-readout"><span className="bb-big mono">{fixed(gyro, 1)}</span><span className="bb-unit">deg/s</span></div>
              <div className="bb-sub">Rotation rate at detection</div>
              <RangeStrip value={gyro} range={ranges.gyro_dps} selectedId={acc.id} unit="deg/s" decimals={1} />
              <p className="bb-note">{rangeNote(ranges.gyro_dps, true)}</p>
            </>
          )}
        </Tile>

        <Tile label="Estimated tilt" className="bb-tile-tilt">
          {tilt == null ? <NotRecorded /> : (
            <div className="bb-tilt">
              <TiltDial value={tilt} />
              <div>
                <div className="bb-readout"><span className="bb-big mono">{fixed(tilt, 1)}</span><span className="bb-unit">deg</span></div>
                <p className="bb-note">Estimated, relative to the recorded baseline. It is not a riding lean angle and does not show which way the motorcycle fell.</p>
              </div>
            </div>
          )}
        </Tile>

        <Tile label="Sudden impact delta">
          {delta == null ? <NotRecorded /> : (
            <>
              <div className="bb-readout"><span className="bb-big mono">{fixed(delta, 2)}</span><span className="bb-unit">g</span></div>
              <div className="bb-sub">Sudden change in acceleration</div>
              <RangeStrip value={delta} range={ranges.impact_delta_g} selectedId={acc.id} unit="g" decimals={2} />
              <p className="bb-note">{rangeNote(ranges.impact_delta_g, true)}</p>
            </>
          )}
        </Tile>

        <Tile label="Detection trigger" className="bb-tile-wide">
          <div className="bb-trigger">{triggerText(acc)}</div>
          <dl className="bb-trigger-meta">
            <div><dt>Data source</dt><dd>{sensorSourceText(acc)}</dd></div>
            <div><dt>Record type</dt><dd>{origin.long}</dd></div>
          </dl>
        </Tile>
      </div>

      <footer className="bb-sensor-foot">
        These are the values stored at the moment of detection. GuardianPi does not record a continuous sensor trace, so no waveform is shown.
      </footer>
    </section>
  );
}
