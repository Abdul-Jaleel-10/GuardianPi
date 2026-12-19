import React, { useState } from 'react';
import { Play, CheckCircle2 } from 'lucide-react';
import { simulateAccident } from '../services/api';
import { Banner, Dialog } from './ui';

export default function SimulationModal({ isOpen, onClose, onSimulationSuccess }) {
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(null);
  const [error, setError] = useState(null);
  const [sendReal, setSendReal] = useState(false);

  if (!isOpen) return null;

  const close = () => {
    setDone(null);
    setError(null);
    setSendReal(false);
    onClose();
  };

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await simulateAccident({ confirmRealSms: sendReal });
      setDone(res);
      onSimulationSuccess?.();
      setTimeout(close, 1400);
    } catch (err) {
      setError(err.message || 'Could not start the demo incident.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog
      title="Run a demo incident"
      onClose={close}
      footer={
        done ? null : (
          <>
            <button type="button" className="btn btn-secondary" onClick={close} disabled={loading}>Cancel</button>
            <button type="button" className="btn btn-primary" onClick={run} disabled={loading} data-autofocus>
              <Play size={16} />
              {loading ? 'Starting…' : 'Start demo'}
            </button>
          </>
        )
      }
    >
      <p style={{ color: 'var(--text-2)' }}>
        Creates a labelled demo incident with sample photos so you can practise the response. No real text message or call is sent.
      </p>

      {error && <Banner tone="bad" style={{ marginTop: 14 }}>{error}</Banner>}
      {done && (
        <Banner tone="ok" icon={CheckCircle2} style={{ marginTop: 14 }}>
          Demo incident <span className="id">{done.incident_id}</span> started.
        </Banner>
      )}

      {!done && (
        <details style={{ marginTop: 16 }}>
          <summary style={{ cursor: 'pointer', color: 'var(--text-2)', fontWeight: 600 }}>Advanced</summary>
          <label className="check" style={{ marginTop: 12 }}>
            <input type="checkbox" checked={sendReal} onChange={(e) => setSendReal(e.target.checked)} />
            <span>
              <strong>Also send a real text message</strong>
              <br />
              <span className="hint">This costs messaging credit and texts the emergency contact. Leave it off for demos.</span>
            </span>
          </label>
        </details>
      )}
    </Dialog>
  );
}
