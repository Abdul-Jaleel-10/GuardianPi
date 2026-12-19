import React from 'react';
import Logo from '../components/brand/Logo';
import MotorcycleArt from '../components/art/MotorcycleArt';
import './auth.css';

const PROMISES = [
  'Incident evidence and the digital black box',
  'Emergency response with a full audit trail',
  'Rider phone and motorcycle unit status'
];

/**
 * Shared frame for the sign-in and unauthorized screens: a graphite brand panel on the left
 * (collapses to a compact band on small screens) and the working area on the right.
 */
export default function AuthShell({ children, remote = false }) {
  return (
    <main className="au-page">
      <aside className="au-brand" aria-label="GuardianPi">
        <div className="au-brand-top">
          <Logo size={40} tone="light" version />
          <p className="au-brand-sub">Intelligent Motorcycle Safety &amp; Emergency Response</p>
        </div>

        <div className="au-art" aria-hidden="true">
          <MotorcycleArt tone="dark" callouts title="" />
        </div>

        <div className="au-brand-bottom">
          <div className="au-rule" aria-hidden="true" />
          <p className="au-tagline">Every Ride. Protected.</p>
          <ul className="au-promises">
            {PROMISES.map((p) => <li key={p}>{p}</li>)}
          </ul>
          <p className="au-fine">GuardianPi 2.0 · IIT Madras Road Safety Hackathon 2027</p>
        </div>
      </aside>

      <div className="au-main">
        <div className="au-main-inner">
          {remote && <p className="au-remote">Secure remote access</p>}
          {children}
        </div>
      </div>
    </main>
  );
}
