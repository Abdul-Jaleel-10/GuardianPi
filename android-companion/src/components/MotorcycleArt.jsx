import React from 'react';

const BRASS = '#b8924a';

/**
 * Original side-profile motorcycle (a generic classic roadster) in a fine technical line style.
 * No brand, no model. Decorative only.
 */
export default function MotorcycleArt({ tone = 'light', className = '' }) {
  const ink = tone === 'dark' ? '#dbe2ee' : '#17212e';
  const soft = tone === 'dark' ? 'rgba(219,226,238,0.32)' : 'rgba(23,33,46,0.26)';
  const faint = tone === 'dark' ? 'rgba(219,226,238,0.14)' : 'rgba(23,33,46,0.09)';
  const fill = tone === 'dark' ? 'rgba(255,255,255,0.045)' : 'rgba(36,85,214,0.055)';
  const hub = tone === 'dark' ? '#14243c' : '#fff';

  const wheel = (cx, front) => (
    <g>
      <circle cx={cx} cy="238" r="63" fill="none" stroke={ink} strokeWidth="6" />
      <circle cx={cx} cy="238" r="53" fill="none" stroke={soft} strokeWidth="1.4" />
      <circle cx={cx} cy="238" r="45" fill="none" stroke={ink} strokeWidth="2.2" />
      {Array.from({ length: 16 }).map((_, i) => (
        <line
          key={i}
          x1={cx}
          y1="238"
          x2={cx}
          y2="193"
          stroke={faint}
          strokeWidth="1.2"
          transform={`rotate(${i * 22.5} ${cx} 238)`}
        />
      ))}
      <circle cx={cx} cy="238" r="9" fill={hub} stroke={ink} strokeWidth="2.6" />
      <circle cx={cx} cy="238" r="3" fill={BRASS} />
      {front && <circle cx={cx} cy="238" r="26" fill="none" stroke={ink} strokeWidth="2" />}
    </g>
  );

  return (
    <svg className={className} viewBox="0 0 640 330" aria-hidden="true" focusable="false">
      <line x1="16" y1="301" x2="624" y2="301" stroke={soft} strokeWidth="1" strokeDasharray="2 7" />
      {wheel(148, false)}
      {wheel(512, true)}
      <path d="M98 214c6-34 40-52 82-50" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />
      <path d="M148 238 266 226" fill="none" stroke={ink} strokeWidth="8" strokeLinecap="round" />
      <path
        d="M400 190c34 12 44 44 14 56-34 8-86 8-140-6"
        fill="none"
        stroke={ink}
        strokeWidth="9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M214 232 204 231" fill="none" stroke={BRASS} strokeWidth="5" strokeLinecap="round" />
      <path d="M452 140 322 164" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M452 146 330 222 266 226" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M322 164 266 226" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M312 146 214 142" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />
      <path d="M322 214c0-18 20-26 44-24l44 4c16 2 20 20 12 32-12 14-72 14-92 4z" fill={fill} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
      <path d="M336 178 394 168l6 28-58 8z" fill={fill} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
      <circle cx="362" cy="222" r="3.5" fill={BRASS} />
      <path d="M306 150c2-22 30-38 68-38 28 0 52 8 74 22l-8 18c-34 8-84 10-134-2z" fill={fill} stroke={ink} strokeWidth="4.5" strokeLinejoin="round" />
      <path d="M318 132c16-14 38-20 62-18 20 2 40 8 58 18" fill="none" stroke={BRASS} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M308 142 196 138c-14-1-28 6-30 16l-2 6 52-2 92 2z" fill={ink} stroke={ink} strokeWidth="3" strokeLinejoin="round" />
      <path d="M232 226 224 148" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
      <path d="M458 144 512 238" fill="none" stroke={ink} strokeWidth="9" strokeLinecap="round" />
      <path d="M470 196c16-12 50-12 70 8" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M452 134 432 118" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M418 118h28" fill="none" stroke={ink} strokeWidth="7" strokeLinecap="round" />
      <circle cx="488" cy="154" r="19" fill={fill} stroke={ink} strokeWidth="4" />
      <circle cx="488" cy="154" r="3" fill={BRASS} />
    </svg>
  );
}

/**
 * Heavier, simplified silhouette for small sizes (inside the status ring).
 * Same machine, fewer lines, thicker strokes so it stays legible at ~100px wide.
 */
export function MotorcycleMark({ className = '' }) {
  const ink = '#17212e';
  return (
    <svg className={className} viewBox="70 96 500 190" aria-hidden="true" focusable="false">
      <circle cx="148" cy="238" r="52" fill="none" stroke={ink} strokeWidth="13" />
      <circle cx="512" cy="238" r="52" fill="none" stroke={ink} strokeWidth="13" />
      <circle cx="148" cy="238" r="8" fill={BRASS} />
      <circle cx="512" cy="238" r="8" fill={BRASS} />
      <path d="M148 238 266 226" fill="none" stroke={ink} strokeWidth="14" strokeLinecap="round" />
      <path d="M452 146 330 222 266 226" fill="none" stroke={ink} strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M322 214c0-18 20-26 44-24l44 4c16 2 20 20 12 32-12 14-72 14-92 4z" fill={ink} />
      <path d="M306 150c2-22 30-38 68-38 28 0 52 8 74 22l-8 18c-34 8-84 10-134-2z" fill="#eef1f5" stroke={ink} strokeWidth="9" strokeLinejoin="round" />
      <path d="M322 134c16-12 36-17 58-15 18 2 36 7 52 15" fill="none" stroke={BRASS} strokeWidth="5" strokeLinecap="round" />
      <path d="M308 142 196 138c-14-1-28 6-30 16l-2 6 52-2 92 2z" fill={ink} stroke={ink} strokeWidth="6" strokeLinejoin="round" />
      <path d="M458 144 512 238" fill="none" stroke={ink} strokeWidth="14" strokeLinecap="round" />
      <path d="M452 134 432 118h22" fill="none" stroke={ink} strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="488" cy="154" r="17" fill="#fff" stroke={ink} strokeWidth="8" />
    </svg>
  );
}
