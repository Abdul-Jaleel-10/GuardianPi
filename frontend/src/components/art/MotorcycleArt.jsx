import React from 'react';

/**
 * Original side-profile motorcycle (a generic classic roadster), drawn in a technical line style.
 * No brand, no model. `callouts` adds labelled dashed leaders that point at the general area of
 * the machine; it deliberately does not claim exact mounting positions for any hardware.
 */
export default function MotorcycleArt({ tone = 'light', callouts = false, className = '', title = 'Motorcycle' }) {
  const ink = tone === 'dark' ? '#dbe2ee' : '#17212e';
  const soft = tone === 'dark' ? 'rgba(219,226,238,0.32)' : 'rgba(23,33,46,0.26)';
  const faint = tone === 'dark' ? 'rgba(219,226,238,0.14)' : 'rgba(23,33,46,0.09)';
  const fill = tone === 'dark' ? 'rgba(255,255,255,0.045)' : 'rgba(36,85,214,0.055)';
  const brass = '#b8924a';

  const renderWheel = (cx, front) => (
    <g>
      <circle cx={cx} cy="238" r="63" fill="none" stroke={ink} strokeWidth="6" />
      <circle cx={cx} cy="238" r="53" fill="none" stroke={soft} strokeWidth="1.4" />
      <circle cx={cx} cy="238" r="45" fill="none" stroke={ink} strokeWidth="2.2" />
      {Array.from({ length: 16 }).map((_, i) => (
        <line key={i} x1={cx} y1="238" x2={cx} y2="193" stroke={faint} strokeWidth="1.2" transform={`rotate(${i * 22.5} ${cx} 238)`} />
      ))}
      <circle cx={cx} cy="238" r="9" fill={tone === 'dark' ? '#17212e' : '#fff'} stroke={ink} strokeWidth="2.6" />
      <circle cx={cx} cy="238" r="3" fill={brass} />
      {front && (
        <g>
          <circle cx={cx} cy="238" r="26" fill="none" stroke={ink} strokeWidth="2" />
          <circle cx={cx} cy="238" r="21" fill="none" stroke={soft} strokeWidth="1" strokeDasharray="2 4" />
          <path d={`M${cx - 30} 214a14 14 0 0 1 22-6l-4 10z`} fill={brass} opacity="0.9" />
        </g>
      )}
    </g>
  );

  return (
    <svg className={className} viewBox="0 0 640 330" role="img" aria-label={title} focusable="false">
      <title>{title}</title>
      <line x1="16" y1="301" x2="624" y2="301" stroke={soft} strokeWidth="1" strokeDasharray="2 7" />
      <ellipse cx="322" cy="303" rx="250" ry="5" fill={faint} />

      {renderWheel(148, false)}
      {renderWheel(512, true)}

      {/* Rear fender and tail */}
      <path d="M98 214c6-34 40-52 82-50" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />

      {/* Swingarm */}
      <path d="M148 238 266 226" fill="none" stroke={ink} strokeWidth="8" strokeLinecap="round" />
      <path d="M152 231 262 220" fill="none" stroke={soft} strokeWidth="1.2" />

      {/* Exhaust */}
      <path d="M400 190c34 12 44 44 14 56-34 8-86 8-140-6" fill="none" stroke={ink} strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M400 190c34 12 44 44 14 56-34 8-86 8-140-6" fill="none" stroke={tone === 'dark' ? '#17212e' : '#fff'} strokeWidth="3.4" strokeLinecap="round" opacity="0.85" />
      <path d="M262 236 214 232" fill="none" stroke={ink} strokeWidth="14" strokeLinecap="round" />
      <path d="M214 232 204 231" fill="none" stroke={brass} strokeWidth="5" strokeLinecap="round" />

      {/* Frame */}
      <path d="M452 140 322 164" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M452 146 330 222 266 226" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M322 164 266 226" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M312 146 214 142" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />
      <path d="M266 226 214 144" fill="none" stroke={soft} strokeWidth="2" strokeLinecap="round" />

      {/* Engine */}
      <path d="M322 214c0-18 20-26 44-24l44 4c16 2 20 20 12 32-12 14-72 14-92 4z" fill={fill} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
      <path d="M336 178 394 168l6 28-58 8z" fill={fill} stroke={ink} strokeWidth="4" strokeLinejoin="round" />
      {[0, 1, 2, 3].map((i) => (
        <path key={i} d={`M${340 + i * 1.5} ${183 + i * 6.2} 397 ${173 + i * 6.2}`} fill="none" stroke={soft} strokeWidth="1.8" />
      ))}
      <circle cx="362" cy="222" r="10" fill="none" stroke={soft} strokeWidth="2" />
      <circle cx="362" cy="222" r="3.5" fill={brass} />

      {/* Fuel tank and seat */}
      <path d="M306 150c2-22 30-38 68-38 28 0 52 8 74 22l-8 18c-34 8-84 10-134-2z" fill={fill} stroke={ink} strokeWidth="4.5" strokeLinejoin="round" />
      <path d="M318 132c16-14 38-20 62-18 20 2 40 8 58 18" fill="none" stroke={brass} strokeWidth="2.2" strokeLinecap="round" />
      <path d="M308 142 196 138c-14-1-28 6-30 16l-2 6 52-2 92 2z" fill={ink} stroke={ink} strokeWidth="3" strokeLinejoin="round" />

      {/* Rear shock */}
      <path d="M232 226 224 148" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
      <path d="M229 215l-5-3 8-3-5-3 8-3-5-3" fill="none" stroke={brass} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />

      {/* Front fork, fender, bars, light */}
      <path d="M458 144 512 238" fill="none" stroke={ink} strokeWidth="9" strokeLinecap="round" />
      <path d="M451 148 505 240" fill="none" stroke={soft} strokeWidth="1.5" />
      <path d="M470 196c16-12 50-12 70 8" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M452 134 432 118" fill="none" stroke={ink} strokeWidth="5" strokeLinecap="round" />
      <path d="M418 118h28" fill="none" stroke={ink} strokeWidth="7" strokeLinecap="round" />
      <circle cx="488" cy="154" r="19" fill={fill} stroke={ink} strokeWidth="4" />
      <circle cx="488" cy="154" r="8" fill="none" stroke={soft} strokeWidth="1.6" />
      <circle cx="488" cy="154" r="3" fill={brass} />

      {callouts && (
        <g fontFamily="var(--mono)" fontSize="11" fill={ink}>
          <g>
            <path d="M372 112V50h54" fill="none" stroke={brass} strokeWidth="1.3" strokeDasharray="3 3" />
            <circle cx="372" cy="112" r="3.5" fill={brass} />
            <text x="432" y="54" fontWeight="600">Motorcycle unit</text>
            <text x="432" y="68" fill={tone === 'dark' ? '#aab5c5' : '#66738a'}>ESP32-CAM + MPU6050</text>
          </g>
          <g>
            <path d="M214 142V92H132" fill="none" stroke={brass} strokeWidth="1.3" strokeDasharray="3 3" />
            <circle cx="214" cy="142" r="3.5" fill={brass} />
            <text x="22" y="96" fontWeight="600">Rider's phone</text>
            <text x="22" y="110" fill={tone === 'dark' ? '#aab5c5' : '#66738a'}>Android companion</text>
          </g>
        </g>
      )}
    </svg>
  );
}

export function MotorcycleIcon({ size = 20, strokeWidth = 1.8 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <circle cx="5" cy="16.5" r="3.5" />
      <circle cx="19" cy="16.5" r="3.5" />
      <path d="M8.5 16.5 11 10h5l3 6.5M11 10 9 7H7M16 10l1.5-3H20" />
      <path d="M5 16.5 9 12h2" />
    </svg>
  );
}
