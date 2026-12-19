import React, { useEffect, useState } from 'react';
import useMeasure from './useMeasure';
import { niceTicks } from './ticks';
import './charts.css';

const M = { l: 28, r: 4, t: 8, b: 24 };

/**
 * Stacked column chart drawn in real pixels.
 * data:   [{ key, label, tickLabel?, values: number[], note? }]
 * series: [{ name, tone }]            (one tone class per stacked value)
 * xTicks: optional [{ at, text }] in band units (0..n) to label bin edges instead of band centres.
 * The chart is one keyboard stop (arrow keys inspect columns); a hidden table carries the data.
 */
export default function BarChart({
  data, series, label, rowHeader = 'Period', height = 190, xTicks, joined = false, maxBar = 34, hideZeroRows = false, unit = 'incident'
}) {
  const [ref, w] = useMeasure();
  const [active, setActive] = useState(-1);
  const [animate, setAnimate] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setAnimate(false), 450);
    return () => clearTimeout(t);
  }, []);

  const n = data.length;
  const totals = data.map((d) => d.values.reduce((a, b) => a + b, 0));
  const ticks = niceTicks(Math.max(0, ...totals));
  const top = ticks[ticks.length - 1];
  const pw = Math.max(0, w - M.l - M.r);
  const ph = height - M.t - M.b;
  const band = n ? pw / n : 0;
  const bw = joined ? Math.max(1, band - 2) : Math.min(maxBar, Math.max(2, band * 0.68));
  const y = (v) => M.t + ph - (v / top) * ph;
  const bx = (i) => M.l + band * i + (band - bw) / 2;

  const labelEvery = Math.max(1, Math.ceil(46 / Math.max(band, 1)));
  const edgeEvery = Math.max(1, Math.ceil(34 / Math.max(band, 1)));
  const xLabels = xTicks
    ? xTicks.filter((_, i) => i % edgeEvery === 0).map((t) => ({ x: M.l + band * t.at, text: t.text }))
    : data.map((d, i) => ({ i, x: M.l + band * (i + 0.5), text: d.tickLabel ?? d.label })).filter((t) => (n - 1 - t.i) % labelEvery === 0);

  const onKey = (e) => {
    if (!n) return;
    const k = e.key;
    if (k === 'ArrowRight' || k === 'ArrowLeft' || k === 'Home' || k === 'End') {
      e.preventDefault();
      setActive((cur) => {
        if (k === 'Home') return 0;
        if (k === 'End') return n - 1;
        const base = cur < 0 ? n - 1 : cur;
        return Math.min(n - 1, Math.max(0, base + (k === 'ArrowRight' ? 1 : -1)));
      });
    } else if (k === 'Escape') setActive(-1);
  };

  const a = active >= 0 && active < n ? data[active] : null;
  const tipLeft = a ? Math.min(Math.max(M.l + band * (active + 0.5), 70), Math.max(70, w - 70)) : 0;
  const tipBottom = a ? Math.min(height - y(totals[active]) + 8, height - 56) : 0;

  const rows = hideZeroRows ? data.filter((_, i) => totals[i] > 0) : data;

  return (
    <div>
      {series.length > 1 && (
        <div className="ch-legend" aria-hidden="true">
          {series.map((s) => <span key={s.name} className={`ch-t-${s.tone}`}><i />{s.name}</span>)}
        </div>
      )}
      <div
        ref={ref}
        className="ch-wrap"
        style={{ height }}
        role="group"
        tabIndex={0}
        aria-label={`${label}. Use the left and right arrow keys to inspect each column.`}
        onKeyDown={onKey}
        onFocus={() => setActive((c) => (c < 0 ? n - 1 : c))}
        onBlur={() => setActive(-1)}
        onMouseLeave={() => setActive(-1)}
      >
        {w > 0 && (
          <svg className="ch-svg" width={w} height={height} aria-hidden="true" focusable="false">
            {ticks.map((t) => (
              <g key={t}>
                <line className={`ch-grid ${t === 0 ? 'base' : ''}`} x1={M.l} x2={w - M.r} y1={y(t)} y2={y(t)} />
                <text className="ch-tick" x={M.l - 7} y={y(t) + 3.5} textAnchor="end">{t}</text>
              </g>
            ))}
            {a && <rect className="ch-hover" x={M.l + band * active} y={M.t} width={band} height={ph} rx="3" />}
            {data.map((d, i) => {
              let acc = 0;
              return (
                <g key={d.key}>
                  {d.values.map((v, si) => {
                    if (!v) return null;
                    const y1 = y(acc + v);
                    const h = y(acc) - y1;
                    acc += v;
                    return (
                      <rect
                        key={si}
                        className={`ch-bar ch-t-${series[si].tone} ${animate ? 'draw' : ''} ${active >= 0 && active !== i ? 'dim' : ''}`}
                        x={bx(i)} y={y1} width={bw} height={Math.max(h, 1)} rx={joined ? 1.5 : 2}
                      />
                    );
                  })}
                </g>
              );
            })}
            {xLabels.map((t) => (
              <text key={`${t.x}-${t.text}`} className="ch-tick" x={t.x} y={height - 6} textAnchor="middle">{t.text}</text>
            ))}
            {data.map((d, i) => (
              <rect key={d.key} className="ch-hit" x={M.l + band * i} y={M.t} width={band} height={ph} onMouseEnter={() => setActive(i)} />
            ))}
          </svg>
        )}
        {a && (
          <div className="ch-tip" style={{ left: tipLeft, bottom: tipBottom }} aria-hidden="true">
            <b>{a.label}</b>
            {series.map((s, si) => (a.values[si] || series.length === 1) ? (
              <div key={s.name} className={`ch-t-${s.tone}`}><i /><span className="mono">{a.values[si]}</span> {series.length > 1 ? s.name.toLowerCase() : `${unit}${a.values[si] === 1 ? '' : 's'}`}</div>
            ) : null)}
            {a.note && <div style={{ color: 'var(--text-inv-2)' }}>{a.note}</div>}
          </div>
        )}
      </div>
      <div className="sr-only"><table>
        <caption>{label}</caption>
        <thead><tr><th scope="col">{rowHeader}</th>{series.map((s) => <th key={s.name} scope="col">{s.name}</th>)}</tr></thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.key}><th scope="row">{d.label}</th>{d.values.map((v, i) => <td key={i}>{v}</td>)}</tr>
          ))}
        </tbody>
      </table></div>
    </div>
  );
}
