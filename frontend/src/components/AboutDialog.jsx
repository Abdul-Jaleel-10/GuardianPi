import React from 'react';
import { Dialog } from './ui';

export default function AboutDialog({ onClose }) {
  return (
    <Dialog
      title="About GuardianPi"
      onClose={onClose}
      footer={<button type="button" className="btn btn-primary" onClick={onClose} data-autofocus>Close</button>}
    >
      <p className="muted">GuardianPi notices when a motorcycle crashes and gets help moving quickly.</p>
      <ol className="stack-sm" style={{ paddingLeft: 20, marginTop: 14 }}>
        <li>A unit on the bike senses the impact and takes up to five photos.</li>
        <li>You get 15 seconds to cancel a false alarm.</li>
        <li>If nobody cancels, the emergency contact gets a text message with a map link, and a phone call.</li>
        <li>They can open a page with the position, the photos and nearby hospitals.</li>
      </ol>
      <p className="hint" style={{ marginTop: 16 }}>
        GuardianPi 2.0 is a prototype built for the IIT Madras Road Safety Hackathon 2027 (Theme 03). It is not certified safety equipment, and hospital information is not checked for availability.
      </p>
    </Dialog>
  );
}
