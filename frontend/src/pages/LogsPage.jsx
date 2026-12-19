import React, { useState } from 'react';
import {
  Search,
  RefreshCw,
  Pause,
  Play,
  ShieldCheck,
  ScrollText
} from 'lucide-react';
import { maskSensitiveText } from '../utils/formatters';

function getLogCategory(log) {
  const et = (log.event_type || '').toUpperCase();
  const src = (log.source || '').toUpperCase();
  if (src === 'SIMULATION' || et.includes('SIMULATION')) return 'SIMULATION';
  if (src === 'OPERATOR_MANUAL' || et.includes('OPERATOR') || et.includes('ASSISTANCE') || et.includes('RESOLVED') || et.includes('CANCELLED')) {
    return 'OPERATOR';
  }
  if (et.includes('SMS') || src === 'AUTOMATIC_TWILIO') return 'SMS';
  if (et.includes('CALL_') || src === 'ANDROID_COMPANION') return 'CALL';
  if (log.status === 'error' || log.status === 'warning' || et.includes('ERROR') || et.includes('EXPIRED') || et.includes('BUZZER')) {
    return 'WARNINGS_ERRORS';
  }
  if (src === 'AUTOMATIC_SENSOR' || et.includes('ACCIDENT') || et.includes('IMAGE')) return 'SENSOR';
  return 'SYSTEM';
}

function getLogTone(log) {
  const et = (log.event_type || '').toUpperCase();
  if (log.status === 'error' || et.includes('FAILED') || et.includes('ERROR')) return 'danger';
  if (log.status === 'danger' || et.includes('ACCIDENT')) return 'danger';
  if (log.status === 'warning' || et.includes('BUZZER') || et.includes('COUNTDOWN') || et.includes('EXPIRED')) return 'warning';
  if (log.source === 'OPERATOR_MANUAL') return 'info';
  if (log.status === 'success' || et.includes('SMS_DELIVERED') || et.includes('SMS_SUBMITTED') || et.includes('SMS_SENT') || et === 'CALL_INITIATED') return 'success';
  return 'info';
}

export default function LogsPage({
  logs = [],
  accidents = [],
  autoRefreshPaused,
  onTogglePause,
  onManualRefresh
}) {
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [incidentFilter, setIncidentFilter] = useState('ALL');

  const accidentMap = new Map(accidents.map((a) => [a.id, a.incident_id]));

  const filteredLogs = logs.filter((log) => {
    const maskedDesc = maskSensitiveText(log.description);
    const incLabel = log.accident_id ? (accidentMap.get(log.accident_id) || `#${log.accident_id}`) : '';
    const q = searchTerm.trim().toLowerCase();

    const matchesSearch =
      !q ||
      maskedDesc.toLowerCase().includes(q) ||
      (log.event_type && log.event_type.toLowerCase().includes(q)) ||
      (log.source && log.source.toLowerCase().includes(q)) ||
      incLabel.toLowerCase().includes(q) ||
      (log.timestamp && log.timestamp.includes(q));

    const matchesIncident =
      incidentFilter === 'ALL' ||
      String(log.accident_id || '') === String(incidentFilter);

    const cat = getLogCategory(log);
    const matchesCategory =
      categoryFilter === 'ALL' ||
      (categoryFilter === 'WARNINGS_ERRORS'
        ? log.status === 'warning' || log.status === 'error' || log.status === 'danger'
        : cat === categoryFilter);

    return matchesSearch && matchesIncident && matchesCategory;
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Privacy & Refresh Controls Bar */}
      <div className="card" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '0.85rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <ScrollText size={17} color="#38BDF8" />
            <span style={{ fontWeight: 700 }}>Audit &amp; System Event Stream</span>
            <span className="badge info">
              <ShieldCheck size={12} />
              Phone &amp; SID Masking Active
            </span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm ${autoRefreshPaused ? 'btn-primary' : 'btn-secondary'}`}
              onClick={onTogglePause}
            >
              {autoRefreshPaused ? <Play size={13} /> : <Pause size={13} />}
              {autoRefreshPaused ? 'Resume Auto-Refresh' : 'Pause Auto-Refresh'}
            </button>

            <button type="button" className="btn btn-secondary btn-sm" onClick={onManualRefresh}>
              <RefreshCw size={13} />
              Refresh Now
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 220px' }}>
            <Search size={14} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              className="input"
              placeholder="Search event type, description, timestamp..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              style={{ width: '100%', paddingLeft: '2rem' }}
            />
          </div>

          <select
            className="input"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by event category"
          >
            <option value="ALL">All Categories</option>
            <option value="SENSOR">Sensor &amp; Camera Events</option>
            <option value="SMS">Twilio SMS Events</option>
            <option value="CALL">Android Voice Call Events</option>
            <option value="OPERATOR">Operator Actions</option>
            <option value="WARNINGS_ERRORS">Warnings &amp; Errors</option>
            <option value="SIMULATION">Simulation Events</option>
          </select>

          <select
            className="input"
            value={incidentFilter}
            onChange={(e) => setIncidentFilter(e.target.value)}
            aria-label="Filter by incident"
          >
            <option value="ALL">All Incidents</option>
            {accidents.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.incident_id}
              </option>
            ))}
          </select>
        </div>

        {autoRefreshPaused && (
          <div className="notice-banner info" style={{ marginTop: '0.75rem' }}>
            Auto-refresh is paused for unobstructed reading. Click <strong>Resume Auto-Refresh</strong> or <strong>Refresh Now</strong> to load newer events.
          </div>
        )}
      </div>

      {/* Logs Table */}
      <div className="card" style={{ padding: 0 }}>
        {filteredLogs.length === 0 ? (
          <div style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            No system logs match the active filters.
          </div>
        ) : (
          <div className="table-wrap" style={{ maxHeight: '70vh', overflowY: 'auto' }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: '165px' }}>Timestamp</th>
                  <th style={{ width: '175px' }}>Event Type</th>
                  <th style={{ width: '155px' }}>Incident ID</th>
                  <th style={{ width: '150px' }}>Event Source</th>
                  <th>Description</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => {
                  const tone = getLogTone(log);
                  const incidentIdLabel = log.accident_id
                    ? (accidentMap.get(log.accident_id) || `#${String(log.accident_id).padStart(3, '0')}`)
                    : null;

                  return (
                    <tr key={log.id}>
                      <td className="mono nowrap" style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        {log.timestamp}
                      </td>
                      <td>
                        <span className={`badge ${tone}`}>{log.event_type}</span>
                      </td>
                      <td className="mono nowrap" style={{ fontSize: '0.75rem' }}>
                        {incidentIdLabel || <span style={{ color: 'var(--text-muted)' }}>System</span>}
                      </td>
                      <td>
                        <span className={`badge ${log.source === 'OPERATOR_MANUAL' ? 'info' : 'muted'}`}>
                          {log.source || 'SYSTEM'}
                        </span>
                      </td>
                      <td style={{ fontSize: '0.8rem', color: 'var(--text-primary)' }}>
                        {maskSensitiveText(log.description)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
