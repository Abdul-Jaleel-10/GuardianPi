import React, { useEffect, useState } from 'react';
import {
  ShieldAlert,
  Cpu,
  ArrowRight,
  CheckCircle2,
  Rocket,
  Clock,
  Camera,
  Radio,
  MapPin,
  Server
} from 'lucide-react';
import { fetchAccidentDetail } from '../services/api';
import { computeTimelineMilestones } from '../utils/formatters';

const PROTOTYPE_FEATURES = [
  'ESP32-CAM AI-Thinker capture module',
  'MPU6050 accelerometer & gyroscope impact/tilt detection',
  'Local GPIO 12 hardware alert buzzer (1.5s pulse)',
  'Five post-impact JPEG frames uploaded per incident',
  'Wi-Fi connectivity to local Flask telemetry server',
  'Twilio emergency SMS dispatch with delivery verification',
  'Incident-time sensor telemetry (g, m/s², °/s, tilt)',
  'SQLite Digital Black Box & printable incident reports',
  'Emergency Response workspace with 15s cancellation window',
  'Static preconfigured demonstration location'
];

const PRODUCTION_FEATURES = [
  'Raspberry Pi 5 onboard edge compute unit',
  'Continuous circular video ring buffer',
  '15 seconds of pre-accident buffered video',
  '15 seconds of post-accident recorded video',
  'Real-time onboard GPS receiver (live coordinates)',
  'Independent 4G/LTE cellular modem (no phone hotspot dependency)'
];

export default function AboutPage({ accidents = [] }) {
  const hardwareIncidents = accidents.filter((a) => !a.is_simulated);
  const [selectedId, setSelectedId] = useState(
    hardwareIncidents.find((a) => a.accel_g != null)?.id || hardwareIncidents[0]?.id || null
  );
  const [observedDetail, setObservedDetail] = useState(null);

  const activeId =
    hardwareIncidents.some((a) => a.id === selectedId)
      ? selectedId
      : hardwareIncidents[0]?.id || null;

  useEffect(() => {
    if (!activeId) return;
    let active = true;
    fetchAccidentDetail(activeId)
      .then((data) => {
        if (active) setObservedDetail(data);
      })
      .catch(() => {
        if (active) setObservedDetail(null);
      });
    return () => {
      active = false;
    };
  }, [activeId]);

  const milestones = observedDetail
    ? computeTimelineMilestones(observedDetail, observedDetail.timeline || []).filter((m) => m.timestamp)
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {/* Problem & Solution */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <ShieldAlert size={18} color="#EF4444" />
              Problem Statement
            </div>
            <span className="badge danger">IIT Madras Hackathon 2027 — Theme 03</span>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', lineHeight: 1.65 }}>
            Motorcycle accidents can leave riders unable to request assistance, resulting in delayed emergency notification and limited accident evidence.
          </p>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <CheckCircle2 size={18} color="#10B981" />
              Our Solution — GuardianPi 2.0
            </div>
            <span className="badge success">Verified Hardware Prototype</span>
          </div>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.88rem', lineHeight: 1.65 }}>
            GuardianPi automatically detects potential accidents, captures evidence, notifies configured emergency contacts and provides an emergency response dashboard.
          </p>
        </div>
      </div>

      {/* Current Working Prototype vs Proposed Final Product */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Cpu size={17} color="#10B981" />
              Current Working Prototype
            </div>
            <span className="badge success">Implemented &amp; Tested</span>
          </div>
          <ul style={{ paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', color: 'var(--text-secondary)', fontSize: '0.83rem' }}>
            {PROTOTYPE_FEATURES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Rocket size={17} color="#38BDF8" />
              Proposed Final Product Architecture
            </div>
            <span className="badge info">Roadmap (Not Yet Implemented)</span>
          </div>
          <ul style={{ paddingLeft: '1.15rem', display: 'flex', flexDirection: 'column', gap: '0.45rem', color: 'var(--text-secondary)', fontSize: '0.83rem', marginBottom: '0.9rem' }}>
            {PRODUCTION_FEATURES.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
          <div className="notice-banner info">
            Note: Continuous 30-second video buffering, live GPS, and independent cellular hardware belong to the proposed Raspberry Pi 5 product roadmap and are not implemented in the current ESP32-CAM prototype.
          </div>
        </div>
      </div>

      {/* Architecture Diagrams */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Current Working Prototype Architecture (Implemented)</div>
            <div className="card-subtitle">ESP32-CAM + MPU6050 → Wi-Fi → Flask + SQLite → Command Centre + Twilio SMS</div>
          </div>
        </div>

        <div className="arch-diagram">
          <div className="arch-node">
            <span className="badge info" style={{ width: 'fit-content' }}>1. Vehicle Edge</span>
            <strong style={{ fontSize: '0.86rem' }}>ESP32-CAM + MPU6050</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Measures g-force, angular velocity &amp; tilt; sounds GPIO 12 buzzer; captures 5 JPEG frames; sends 8s heartbeat.
            </span>
          </div>
          <div className="arch-arrow"><ArrowRight size={18} /></div>
          <div className="arch-node">
            <span className="badge info" style={{ width: 'fit-content' }}>2. Transport</span>
            <strong style={{ fontSize: '0.86rem' }}>Wi-Fi HTTP POST</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Registers unique Incident ID and uploads 5 frames to Flask port 5000 independently of SMS timer.
            </span>
          </div>
          <div className="arch-arrow"><ArrowRight size={18} /></div>
          <div className="arch-node">
            <span className="badge success" style={{ width: 'fit-content' }}>3. Backend Core</span>
            <strong style={{ fontSize: '0.86rem' }}>Flask + SQLite</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Stores Digital Black Box records, runs 15s cancellation watchdog, queries OSM Overpass hospitals.
            </span>
          </div>
          <div className="arch-arrow"><ArrowRight size={18} /></div>
          <div className="arch-node">
            <span className="badge warning" style={{ width: 'fit-content' }}>4. Dispatch &amp; UI</span>
            <strong style={{ fontSize: '0.86rem' }}>Twilio + React UI</strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Dispatches SMS after 15s window, verifies delivery SID, and supports operator response tracking.
            </span>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">Proposed Production Architecture (Raspberry Pi 5 Roadmap)</div>
            <div className="card-subtitle">Future standalone deployment — not implemented in current ESP32 prototype</div>
          </div>
          <span className="badge muted">Proposed Design</span>
        </div>

        <div className="arch-diagram">
          <div className="arch-node">
            <span className="badge muted" style={{ width: 'fit-content' }}>1. Edge Compute</span>
            <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Camera size={14} color="#38BDF8" />
              Raspberry Pi 5 + IMU
            </strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Maintains a continuous 30-second video ring buffer (15s pre-crash + 15s post-crash).
            </span>
          </div>
          <div className="arch-arrow"><ArrowRight size={18} /></div>
          <div className="arch-node">
            <span className="badge muted" style={{ width: 'fit-content' }}>2. Positioning</span>
            <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <MapPin size={14} color="#10B981" />
              Real-Time GPS
            </strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Attaches live latitude/longitude coordinates and speed metadata to crash events.
            </span>
          </div>
          <div className="arch-arrow"><ArrowRight size={18} /></div>
          <div className="arch-node">
            <span className="badge muted" style={{ width: 'fit-content' }}>3. Uplink</span>
            <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Radio size={14} color="#F59E0B" />
              4G/LTE Cellular
            </strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Independent cellular communication without relying on rider phone Wi-Fi hotspot.
            </span>
          </div>
          <div className="arch-arrow"><ArrowRight size={18} /></div>
          <div className="arch-node">
            <span className="badge muted" style={{ width: 'fit-content' }}>4. Cloud Response</span>
            <strong style={{ fontSize: '0.86rem', display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
              <Server size={14} color="#EF4444" />
              Emergency Gateway
            </strong>
            <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
              Central command platform with video clip archival, SMS/voice dispatch, and responder coordination.
            </span>
          </div>
        </div>
      </div>

      {/* Prototype Performance — Observed from Real Stored Hardware Timestamps */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Clock size={17} color="#38BDF8" />
              Prototype Test Observations (Measured Incident Timestamps)
            </div>
            <div className="card-subtitle">
              Individual prototype test observation from stored SQLite timestamps — not guaranteed emergency response performance
            </div>
          </div>

          {hardwareIncidents.length > 0 && (
            <select
              className="input"
              value={activeId || ''}
              onChange={(e) => setSelectedId(Number(e.target.value))}
              aria-label="Select hardware incident for observed timing"
            >
              {hardwareIncidents.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.incident_id} ({acc.sms_status})
                </option>
              ))}
            </select>
          )}
        </div>

        {!observedDetail || milestones.length === 0 ? (
          <div className="notice-banner">
            No hardware-generated incident selected or timestamps unavailable.
          </div>
        ) : (
          <div className="telemetry-grid">
            {milestones.map((m) => (
              <div key={m.key} className="telemetry-box">
                <div className="telemetry-label">{m.label}</div>
                <div className="telemetry-value" style={{ color: '#38BDF8' }}>
                  {m.elapsed || '+0s'}
                </div>
                <div className="telemetry-sub mono">{m.timestamp}</div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
