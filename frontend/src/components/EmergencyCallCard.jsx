import React from 'react';
import { PhoneCall, AlertTriangle, Info } from 'lucide-react';
import { getCallStatusMeta, maskSensitiveText } from '../utils/formatters';

export default function EmergencyCallCard({ accident }) {
  if (!accident) return null;
  const meta = getCallStatusMeta(accident);
  const req = accident.call_request || null;
  const failureReason = accident.call_error || req?.failure_reason || null;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">
            <PhoneCall size={17} color="#38BDF8" />
            Emergency Voice Call (Android SIM)
          </div>
          <div className="card-subtitle">
            Automated outgoing SIM intent via paired Android Companion (no Twilio Voice / paid voice API)
          </div>
        </div>
        <span className={`badge ${meta.tone}`}>{meta.status}</span>
      </div>

      <div className={`notice-banner ${meta.tone === 'danger' ? 'danger' : meta.tone === 'warning' ? 'warning' : 'info'}`} style={{ marginBottom: '0.85rem' }}>
        {meta.tone === 'danger' || meta.tone === 'warning' ? (
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
        ) : (
          <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
        )}
        <span>{maskSensitiveText(meta.note)}</span>
      </div>

      <div className="telemetry-grid">
        <div className="telemetry-box">
          <div className="telemetry-label">Call Status</div>
          <div className="telemetry-value" style={{ fontSize: '0.92rem' }}>
            {meta.label}
          </div>
          <div className="telemetry-sub mono">{meta.status}</div>
        </div>

        <div className="telemetry-box">
          <div className="telemetry-label">Call Request ID</div>
          <div className="telemetry-value mono" style={{ fontSize: '0.85rem' }}>
            {accident.call_request_id || req?.call_request_id || 'None'}
          </div>
          <div className="telemetry-sub">
            Incident: <span className="mono">{accident.incident_id}</span>
          </div>
        </div>

        <div className="telemetry-box">
          <div className="telemetry-label">Recipient (Masked)</div>
          <div className="telemetry-value mono" style={{ fontSize: '0.9rem' }}>
            {accident.call_recipient_masked || req?.recipient_masked || 'Not recorded'}
          </div>
          <div className="telemetry-sub">Configured &amp; consented emergency contact</div>
        </div>

        <div className="telemetry-box">
          <div className="telemetry-label">Call Timestamps</div>
          <div className="telemetry-sub mono" style={{ marginTop: '0.2rem', lineHeight: 1.55 }}>
            <div>Req: {accident.call_requested_at || req?.created_at || '—'}</div>
            <div>Claimed: {accident.call_claimed_at || req?.claimed_at || '—'}</div>
            <div>Intent: {accident.call_initiated_at || req?.initiated_at || '—'}</div>
            {req?.expires_at && <div>Expires: {req.expires_at}</div>}
          </div>
        </div>
      </div>

      {failureReason && meta.status === 'FAILED' && (
        <div className="notice-banner danger" style={{ marginTop: '0.85rem' }}>
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>Failure detail: {maskSensitiveText(failureReason)}</span>
        </div>
      )}
    </div>
  );
}
