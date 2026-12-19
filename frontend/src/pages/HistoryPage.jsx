import React, { useState } from 'react';
import {
  Search,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Camera,
  RotateCcw
} from 'lucide-react';
import {
  formatDateTime,
  getIncidentOrigin,
  getLocationSourceMeta,
  getResponseTone,
  getSmsTone
} from '../utils/formatters';

const PAGE_SIZE = 10;

export default function HistoryPage({ accidents = [], onSelectIncident }) {
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [smsFilter, setSmsFilter] = useState('ALL');
  const [responseFilter, setResponseFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('NEWEST');
  const [page, setPage] = useState(1);

  const filtered = accidents.filter((acc) => {
    const q = searchTerm.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (acc.incident_id && acc.incident_id.toLowerCase().includes(q)) ||
      (acc.vehicle_id && acc.vehicle_id.toLowerCase().includes(q)) ||
      (acc.location_name && acc.location_name.toLowerCase().includes(q)) ||
      (acc.timestamp && acc.timestamp.toLowerCase().includes(q));

    const matchesDate = !dateFilter || (acc.timestamp && acc.timestamp.startsWith(dateFilter));
    const origin = getIncidentOrigin(acc);
    const matchesSource = sourceFilter === 'ALL' || origin === sourceFilter;
    const matchesSms = smsFilter === 'ALL' || acc.sms_status === smsFilter;
    const matchesResp =
      responseFilter === 'ALL' ||
      (acc.response_status || 'UNACKNOWLEDGED') === responseFilter;

    return matchesSearch && matchesDate && matchesSource && matchesSms && matchesResp;
  });

  const sorted = [...filtered].sort((a, b) => {
    if (sortBy === 'OLDEST') return a.id - b.id;
    if (sortBy === 'HIGHEST_IMPACT') return (b.accel_g ?? -1) - (a.accel_g ?? -1);
    return b.id - a.id;
  });

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const resetFilters = () => {
    setSearchTerm('');
    setDateFilter('');
    setSourceFilter('ALL');
    setSmsFilter('ALL');
    setResponseFilter('ALL');
    setSortBy('NEWEST');
    setPage(1);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
      {/* Filters Toolbar */}
      <div className="card" style={{ padding: '1rem' }}>
        <div style={{ display: 'flex', gap: '0.65rem', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ position: 'relative', flex: '1 1 210px' }}>
            <Search size={14} color="#64748B" style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              className="input"
              placeholder="Search Incident ID, vehicle, location..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setPage(1);
              }}
              style={{ width: '100%', paddingLeft: '2rem' }}
            />
          </div>

          <input
            type="date"
            className="input"
            value={dateFilter}
            onChange={(e) => {
              setDateFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by date"
          />

          <select
            className="input"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by source"
          >
            <option value="ALL">All Sources</option>
            <option value="HARDWARE">Hardware</option>
            <option value="LEGACY">Legacy Upload</option>
            <option value="SIMULATED">Simulated</option>
          </select>

          <select
            className="input"
            value={smsFilter}
            onChange={(e) => {
              setSmsFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by SMS status"
          >
            <option value="ALL">All SMS Statuses</option>
            <option value="PENDING">PENDING</option>
            <option value="SUBMITTED">SUBMITTED</option>
            <option value="DELIVERED">DELIVERED</option>
            <option value="SENT">SENT (Legacy)</option>
            <option value="CANCELLED">CANCELLED</option>
            <option value="FAILED">FAILED</option>
            <option value="SKIPPED_SIMULATION">SKIPPED_SIMULATION</option>
          </select>

          <select
            className="input"
            value={responseFilter}
            onChange={(e) => {
              setResponseFilter(e.target.value);
              setPage(1);
            }}
            aria-label="Filter by response status"
          >
            <option value="ALL">All Responses</option>
            <option value="UNACKNOWLEDGED">UNACKNOWLEDGED</option>
            <option value="ACKNOWLEDGED">ACKNOWLEDGED</option>
            <option value="ASSISTANCE_ARRANGED">ASSISTANCE_ARRANGED</option>
            <option value="RESOLVED">RESOLVED</option>
            <option value="FALSE_ALARM_CANCELLED">FALSE_ALARM_CANCELLED</option>
          </select>

          <select
            className="input"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            aria-label="Sort incidents"
          >
            <option value="NEWEST">Sort: Newest First</option>
            <option value="OLDEST">Sort: Oldest First</option>
            <option value="HIGHEST_IMPACT">Sort: Highest Impact (g)</option>
          </select>

          <button type="button" className="btn btn-secondary btn-sm" onClick={resetFilters}>
            <RotateCcw size={13} />
            Reset
          </button>
        </div>
      </div>

      {/* Table Card */}
      <div className="card" style={{ padding: 0 }}>
        {pageItems.length === 0 ? (
          <div style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-muted)' }}>
            No incidents match the active filters.
          </div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Incident ID</th>
                  <th>Date &amp; Time</th>
                  <th>Vehicle ID</th>
                  <th>Source</th>
                  <th>Location</th>
                  <th>Measured Impact</th>
                  <th>Evidence</th>
                  <th>SMS Status</th>
                  <th>Response Status</th>
                  <th style={{ textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {pageItems.map((acc) => {
                  const origin = getIncidentOrigin(acc);
                  const dt = formatDateTime(acc.timestamp);
                  const hasTelemetry = acc.accel_g != null;
                  return (
                    <tr
                      key={acc.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => onSelectIncident(acc.id)}
                    >
                      <td className="mono nowrap" style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        {acc.incident_id}
                      </td>
                      <td className="nowrap">
                        <div>{dt.date}</div>
                        <div className="mono" style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                          {dt.time}
                        </div>
                      </td>
                      <td className="mono nowrap">{acc.vehicle_id || 'N/A'}</td>
                      <td>
                        <span className={`badge ${origin === 'SIMULATED' ? 'warning' : origin === 'LEGACY' ? 'muted' : 'info'}`}>
                          {origin}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${getLocationSourceMeta(acc).tone}`}>
                          {getLocationSourceMeta(acc).label}
                        </span>
                      </td>
                      <td className="mono nowrap">
                        {hasTelemetry ? (
                          <span style={{ color: '#F59E0B', fontWeight: 600 }}>
                            {Number(acc.accel_g).toFixed(2)} g
                          </span>
                        ) : (
                          <span style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-sans)' }}>
                            Legacy (No Telemetry)
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="badge muted">
                          <Camera size={11} />
                          {acc.images_count ?? acc.images?.length ?? 0}/5
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${getSmsTone(acc.sms_status)}`}>
                          {acc.sms_status}
                        </span>
                      </td>
                      <td>
                        <span className={`badge ${getResponseTone(acc.response_status)}`}>
                          {acc.response_status || 'UNACKNOWLEDGED'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="btn btn-secondary btn-sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectIncident(acc.id);
                          }}
                        >
                          View Details
                          <ExternalLink size={12} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Bar */}
        <div
          style={{
            padding: '0.75rem 1rem',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            fontSize: '0.78rem',
            color: 'var(--text-secondary)',
            flexWrap: 'wrap',
            gap: '0.5rem'
          }}
        >
          <span>
            Showing {pageItems.length} of {sorted.length} matching incidents ({accidents.length} total)
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              <ChevronLeft size={14} />
              Prev
            </button>
            <span className="mono" style={{ padding: '0 0.4rem' }}>
              Page {safePage} / {totalPages}
            </span>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            >
              Next
              <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
