import React, { useMemo, useState } from 'react';
import { Search, FolderOpen, X } from 'lucide-react';
import { Pill } from '../ui';
import { fmtG, incidentState, shortDate, clockTime } from '../../utils/labels';
import { evidenceCount, originOf } from './evidenceModel';

function Frames({ n }) {
  return (
    <span className="bb-frames" role="img" aria-label={`${n} of 5 evidence frames`}>
      <span className="bb-frames-dots" aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => <i key={i} className={i < n ? 'on' : ''} />)}
      </span>
      <span className="mono">{n}/5</span>
    </span>
  );
}

/** Searchable list of every incident record. Selection is controlled by the page. */
export default function RecordList({ records, selectedId, onSelect, total }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();

  const shown = useMemo(() => {
    if (!q) return records;
    return records.filter((a) =>
      [a.incident_id, a.vehicle_id, a.device_id, a.location_name, a.timestamp, originOf(a).label, incidentState(a).label]
        .filter(Boolean).join(' ').toLowerCase().includes(q));
  }, [records, q]);

  const selectedHidden = Boolean(q) && selectedId != null && !shown.some((a) => a.id === selectedId);

  return (
    <div className="bb-list">
      <div className="bb-list-head">
        <div className="bb-eyebrow">Evidence records</div>
        <span className="bb-count mono">{q ? `${shown.length} of ${total}` : total}</span>
      </div>
      <div className="search">
        <Search size={16} aria-hidden="true" />
        <label htmlFor="bb-search" className="sr-only">Search evidence records</label>
        <input id="bb-search" className="input" type="search" placeholder="Search ID, motorcycle, place, date" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
      </div>
      {selectedHidden && <p className="bb-list-note">The open record is hidden by this search.</p>}

      {shown.length === 0 ? (
        <div className="bb-list-empty">
          <FolderOpen size={22} aria-hidden="true" />
          <p>{total === 0 ? 'No incidents have been recorded yet.' : 'No record matches this search.'}</p>
          {q && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setQuery('')}><X size={14} aria-hidden="true" /> Clear search</button>}
        </div>
      ) : (
        <ul className="bb-records" aria-label="Evidence records">
          {shown.map((a) => {
            const st = incidentState(a);
            const origin = originOf(a);
            const g = fmtG(a.accel_g);
            return (
              <li key={a.id}>
                <button
                  type="button"
                  className="bb-rec"
                  aria-current={a.id === selectedId ? 'true' : undefined}
                  onClick={() => onSelect(a.id)}
                >
                  <span className="bb-rec-top">
                    <span className="bb-rec-id mono">{a.incident_id || `Incident ${a.id}`}</span>
                    <Pill tone={origin.tone}>{origin.label}</Pill>
                  </span>
                  <span className="bb-rec-when">{shortDate(a.timestamp)}, {clockTime(a.timestamp) || a.timestamp}</span>
                  <span className="bb-rec-bottom">
                    <Frames n={evidenceCount(a)} />
                    <span className="bb-rec-g mono">{g || 'No reading'}</span>
                    <span className={`bb-rec-state ${st.tone}`}>{st.label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
