import React, { useState } from 'react';
import { X, Play, FlaskConical, CheckCircle2, ShieldAlert } from 'lucide-react';
import { simulateAccident } from '../services/api';

export default function SimulationModal({ isOpen, onClose, onSimulationSuccess }) {
  const [loading, setLoading] = useState(false);
  const [successInfo, setSuccessInfo] = useState(null);
  const [error, setError] = useState(null);
  const [confirmRealSms, setConfirmRealSms] = useState(false);

  if (!isOpen) return null;

  const handleSimulate = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await simulateAccident({ confirmRealSms });
      setSuccessInfo(res);
      if (onSimulationSuccess) onSimulationSuccess();
      setTimeout(() => {
        setSuccessInfo(null);
        setConfirmRealSms(false);
        onClose();
      }, 1500);
    } catch (err) {
      setError(err.message || 'Failed to simulate incident');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Simulate Incident" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="card-header" style={{ marginBottom: '0.9rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <FlaskConical size={20} color="#F59E0B" />
            <div>
              <h2 style={{ fontSize: '1.05rem', fontWeight: 700 }}>Incident Simulation Engine</h2>
              <div className="card-subtitle">Demonstration mode for hackathon evaluation</div>
            </div>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close modal">
            <X size={16} />
          </button>
        </div>

        <div className="telemetry-box" style={{ marginBottom: '0.9rem', fontSize: '0.8rem', color: 'var(--text-secondary)', lineHeight: 1.6 }}>
          <div style={{ color: 'var(--text-primary)', fontWeight: 600, marginBottom: '0.35rem' }}>
            Simulation behaviour:
          </div>
          <ul style={{ paddingLeft: '1.15rem' }}>
            <li>Creates a clearly tagged <strong>SIMULATED</strong> incident with a unique <code>GPI-SIM-...</code> ID</li>
            <li>Attaches 5 sample evidence frames in SQLite without altering ESP32 online status</li>
            <li>Logs all events under the <code>SIMULATION</code> source</li>
            <li><strong>Real Twilio SMS is disabled by default</strong> (<code>SKIPPED_SIMULATION</code>)</li>
          </ul>
        </div>

        <label
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: '0.6rem',
            padding: '0.75rem',
            borderRadius: 'var(--radius-sm)',
            border: '1px solid var(--border-color)',
            background: confirmRealSms ? 'var(--color-emergency-bg)' : 'var(--bg-input)',
            marginBottom: '1rem',
            fontSize: '0.78rem',
            color: 'var(--text-secondary)',
            cursor: 'pointer'
          }}
        >
          <input
            type="checkbox"
            checked={confirmRealSms}
            onChange={(e) => setConfirmRealSms(e.target.checked)}
            style={{ marginTop: '0.2rem' }}
          />
          <span>
            <strong style={{ color: 'var(--text-primary)', display: 'inline-flex', alignItems: 'center', gap: '0.3rem' }}>
              <ShieldAlert size={13} color="#EF4444" />
              Also dispatch real Twilio SMS (optional)
            </strong>
            <br />
            Keep unchecked during demos. Requires <code>ENABLE_SIMULATION_SMS=true</code> in backend configuration.
          </span>
        </label>

        {error && (
          <div className="notice-banner danger" style={{ marginBottom: '0.9rem' }}>
            {error}
          </div>
        )}

        {successInfo ? (
          <div className="notice-banner info">
            <CheckCircle2 size={16} color="#10B981" />
            <span>
              Simulated incident <strong className="mono">{successInfo.incident_id}</strong> recorded ({successInfo.sms_status}).
            </span>
          </div>
        ) : (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose} disabled={loading}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={handleSimulate} disabled={loading}>
              <Play size={14} />
              {loading ? 'Running Simulation...' : 'Trigger Simulated Incident'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
