import React from 'react';

/**
 * GuardianPi mark: a protective crest holding a motorcycle front wheel and fork,
 * with a signal arc for the connected safety layer. Brass is the single detail colour.
 */
export function LogoMark({ size = 32, tone = 'dark', title }) {
  const crest = tone === 'light' ? '#ffffff' : '#14243c';
  const line = tone === 'light' ? '#14243c' : '#ffffff';
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : 'true'} focusable="false">
      <path d="M20 2.5 34.5 8.4v11C34.5 28 28.4 34.4 20 37.5 11.6 34.4 5.5 28 5.5 19.4v-11z" fill={crest} />
      <path d="M20 2.5 34.5 8.4v11C34.5 28 28.4 34.4 20 37.5 11.6 34.4 5.5 28 5.5 19.4v-11z" fill="none" stroke="#b8924a" strokeWidth="1.1" />
      <circle cx="19" cy="23" r="6.6" fill="none" stroke={line} strokeWidth="2" />
      <circle cx="19" cy="23" r="1.5" fill={line} />
      <path d="M19 23 25.4 11.6l3.6-.9" fill="none" stroke="#b8924a" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M11.2 14.6a11.4 11.4 0 0 1 8.2-4.4" fill="none" stroke={line} strokeOpacity="0.55" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M14.2 17.4a7.2 7.2 0 0 1 4.2-2.6" fill="none" stroke={line} strokeOpacity="0.85" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Wordmark({ tone = 'dark', version = false }) {
  return (
    <span className={`wordmark ${tone}`}>
      <span className="wordmark-name">Guardian<b>Pi</b></span>
      {version && <span className="wordmark-ver">2.0</span>}
    </span>
  );
}

export default function Logo({ size = 32, tone = 'dark', wordmark = true, version = false }) {
  return (
    <span className={`logo ${tone}`}>
      <LogoMark size={size} tone={tone === 'dark' ? 'dark' : 'light'} />
      {wordmark && <Wordmark tone={tone} version={version} />}
    </span>
  );
}
