import {
  Radar, Camera, HardDrive, Smartphone, Timer, MessageSquareText, PhoneCall, Link2, Hospital,
  ShieldCheck, ScrollText, WifiOff
} from 'lucide-react';

/** Facts for the About page. Everything here describes the working prototype or is marked as future scope. */

export const SECTIONS = [
  { id: 'problem', label: 'Problem' },
  { id: 'capabilities', label: 'Capabilities' },
  { id: 'architecture', label: 'Architecture' },
  { id: 'workflow', label: 'Response workflow' },
  { id: 'blackbox', label: 'Black box' },
  { id: 'remote', label: 'Remote access' },
  { id: 'stack', label: 'Technology' },
  { id: 'project', label: 'Project' },
  { id: 'scope', label: 'Limits and roadmap' }
];

export const HERO_FACTS = [
  { value: '5', label: 'post-impact frames captured per incident' },
  { value: '15 s', label: 'to cancel a false alarm before anyone is alerted' },
  { value: 'SMS + call', label: 'notification of the emergency contact' },
  { value: 'Read-only', label: 'secure incident link for the contact' }
];

export const PROBLEM_MAP = [
  { problem: 'The rider cannot ask for help', answer: 'GuardianPi detects the impact on its own.' },
  { problem: 'Emergency notification is delayed', answer: 'The emergency contact is texted and called automatically.' },
  { problem: 'Accident evidence is limited', answer: 'Photos and sensor readings are kept in a digital black box.' }
];

export const CAPABILITIES = [
  { icon: Radar, title: 'Impact detection and telemetry', text: 'An MPU6050 on the motorcycle unit measures acceleration, angular velocity and tilt. The readings at the moment of impact are stored with the incident.' },
  { icon: Camera, title: 'Five-frame evidence capture', text: 'The ESP32-CAM takes five post-impact frames and uploads them to the incident record.' },
  { icon: HardDrive, title: 'Digital black box', text: 'Each incident is one record: sensors, frames, location, message and call status, and a timeline. It can be printed as an incident report.' },
  { icon: Smartphone, title: 'Rider GPS from the phone', text: 'The Android companion shares the phone’s position and keeps monitoring in the background and on a locked screen.' },
  { icon: Timer, title: '15-second cancellation window', text: 'A false alarm can be cancelled before any message or call goes out.' },
  { icon: MessageSquareText, title: 'Emergency SMS', text: 'If nobody cancels, Twilio sends a text message to the emergency contact.' },
  { icon: PhoneCall, title: 'Automatic emergency call', text: 'The companion starts a SIM call when the app is in the foreground. In the background or on a locked screen, a notification offers tap-to-call.' },
  { icon: Link2, title: 'Secure incident links', text: 'The SMS carries a link that opens the position, photos and nearby hospitals for the contact, without an account.' },
  { icon: Hospital, title: 'Nearby hospitals', text: 'Hospitals near the incident are looked up from OpenStreetMap, with navigation in Google Maps.' },
  { icon: ShieldCheck, title: 'Authenticated remote dashboard', text: 'The rider and operator sign in through a restricted gateway to acknowledge, arrange assistance for and resolve incidents.' },
  { icon: ScrollText, title: 'Audit log', text: 'Actions on incidents and system events are recorded in a system activity log.' },
  { icon: WifiOff, title: 'Offline and stale-data handling', text: 'When the server or a device cannot be reached, the interface says so and labels older data as cached instead of live.' }
];

export const INTEGRATION = [
  {
    kicker: 'On the motorcycle',
    title: 'Sensing unit',
    items: [
      'ESP32-CAM (AI-Thinker) captures five post-impact JPEG frames',
      'MPU6050 measures g-force, angular velocity and tilt',
      'Local alert buzzer on GPIO 12, a 1.5 s pulse',
      'Wi-Fi HTTP POST to the Flask server, with a periodic heartbeat'
    ]
  },
  {
    kicker: 'With the rider',
    title: 'Android companion',
    items: [
      'Native Android app built with Capacitor and Java',
      'Background GPS monitoring, including a locked screen',
      'Cancellation window and emergency call handling',
      'Duplicate-call and expired-request protection'
    ]
  },
  {
    kicker: 'On the server',
    title: 'Flask backend',
    items: [
      'SQLite stores incidents, frames, telemetry and the activity log',
      'A 15-second cancellation watchdog runs for every alert',
      'Twilio delivers the emergency SMS',
      'Nearby hospitals are looked up from OpenStreetMap'
    ]
  }
];

export const WORKFLOW = [
  { title: 'Impact detected', text: 'The MPU6050 reading crosses the impact threshold. The motorcycle unit sounds its local buzzer and registers a new incident with the server.' },
  { title: 'Evidence captured', text: 'The ESP32-CAM uploads five post-impact frames together with the sensor readings from the moment of impact.' },
  { title: 'Fifteen seconds to cancel', text: 'The rider can cancel a false alarm. Nothing is sent while the window is open.' },
  { title: 'Emergency SMS', text: 'If the window closes without a cancellation, Twilio texts the emergency contact a secure incident link.' },
  { title: 'Emergency call', text: 'The companion phone starts the call over its SIM, or shows a tap-to-call notification when it is in the background or locked.' },
  { title: 'Contact reviews the incident', text: 'The link shows the recorded position, the photos, the incident status and nearby hospitals with navigation.' },
  { title: 'Response tracked', text: 'The operator acknowledges the incident, records assistance and resolves it. Each step is written to the timeline and the audit log.' }
];

export const RECORD_FIELDS = [
  ['Incident ID and time', 'A unique identifier and the moment the incident was registered.'],
  ['Location', 'Where the rider was, labelled by source: live phone GPS, last known position, or unavailable.'],
  ['Sensor telemetry', 'g-force, m/s², angular velocity and tilt relative to the recorded baseline.'],
  ['Trigger', 'What the unit measured that raised the incident.'],
  ['Message and call status', 'What was sent, to whom (masked) and what the system knows about it.'],
  ['Timeline', 'Every state change from detection to resolution.'],
  ['Operator notes', 'Acknowledgement, assistance and resolution notes.']
];

export const REMOTE_LAYERS = [
  { title: 'Browser', text: 'The rider or operator opens the dashboard; an emergency contact opens a shared link.' },
  { title: 'Cloudflare Tunnel', text: 'Remote traffic reaches GuardianPi through a secure tunnel.' },
  { title: 'Restricted gateway', text: 'Only a fixed list of routes is served. Pairing, share-link creation and test tools stay on the local computer.' },
  { title: 'GuardianPi server', text: 'Flask and SQLite, on the computer that runs the system.' }
];

export const REMOTE_POINTS = [
  { title: 'Signed-in dashboard', text: 'Remote access requires an account. Sessions expire and repeated failed attempts are rate limited.' },
  { title: 'Read-only incident links', text: 'Emergency contacts see one incident and cannot change it. Links can expire or be revoked.' },
  { title: 'Local-only controls', text: 'Device pairing and the pairing token are never offered over the remote connection.' }
];

export const STACK = [
  { group: 'Dashboard', note: 'Operator and rider interface', items: ['React'] },
  { group: 'Server', note: 'Incident logic and storage', items: ['Python', 'Flask', 'SQLite'] },
  { group: 'Rider phone', note: 'Companion application', items: ['Capacitor', 'Native Android (Java)'] },
  { group: 'Hardware', note: 'Motorcycle unit', items: ['ESP32-CAM', 'MPU6050'] },
  { group: 'Services', note: 'Delivery and access', items: ['Twilio', 'Cloudflare Tunnel', 'OpenStreetMap', 'Google Maps'] }
];

export const LIMITATIONS = [
  'The motorcycle unit is an ESP32-CAM proof of concept. It captures five still frames, not video, and reaches the server over Wi-Fi.',
  'Location comes from the rider’s phone. When its GPS is stale the last known position is shown and labelled, and when there is none the location is marked unavailable.',
  'Hospital information comes from OpenStreetMap. Availability and emergency capability are not verified.',
  'GuardianPi records that a call was started or a notification tapped. It cannot tell whether anyone answered.',
  'Evidence is informational and is not certified forensic evidence. Tilt is relative to the recorded baseline, not a riding lean angle.',
  'GuardianPi 2.0 is a prototype and is not certified safety equipment.'
];

export const FUTURE_PROPOSED =
  'Raspberry Pi 5 production unit: continuous 30s video ring buffer (15s pre-crash + 15s post-crash), live GPS module, independent 4G/LTE cellular connectivity.';

export const FUTURE = [
  'Raspberry Pi 5 on-board edge compute unit',
  'Continuous circular video ring buffer',
  '15 seconds of pre-accident and 15 seconds of post-accident video',
  'On-board GPS receiver with live coordinates',
  'Independent 4G/LTE modem, with no dependence on a phone hotspot',
  'Central emergency gateway with video clip archival, SMS and voice dispatch, and responder coordination'
];
