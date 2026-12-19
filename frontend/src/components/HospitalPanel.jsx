import React from 'react';
import {
  Hospital,
  RefreshCw,
  MapPin,
  ExternalLink,
  AlertTriangle,
  Clock,
  Phone,
  ShieldAlert,
  Navigation
} from 'lucide-react';
import { getLocationSourceMeta } from '../utils/formatters';

export default function HospitalPanel({
  hospitalsData,
  loading,
  accident,
  latitude,
  longitude,
  onRefresh
}) {
  const rawLat = accident?.latitude ?? hospitalsData?.query_location?.latitude ?? latitude ?? null;
  const rawLon = accident?.longitude ?? hospitalsData?.query_location?.longitude ?? longitude ?? null;
  const hasCoords = rawLat != null && rawLon != null && String(rawLat).trim() !== '' && String(rawLon).trim() !== '';
  const lat = hasCoords ? rawLat : null;
  const lon = hasCoords ? rawLon : null;
  const locMeta = getLocationSourceMeta(
    accident || hospitalsData?.location_meta || null
  );

  const fallbackMapsUrl =
    hospitalsData?.google_maps_search_url ||
    (hasCoords ? `https://www.google.com/maps/search/hospital/@${lat},${lon},14z` : null);

  const hospitals = hospitalsData?.hospitals || [];
  const hasHospitals = Boolean(hospitalsData?.available) && hospitals.length > 0;
  const noHospitalsFound = Boolean(hospitalsData?.available) && hospitals.length === 0;
  const apiUnavailable = hospitalsData && !hospitalsData.available;
  const radiusKm = hospitalsData?.query_location?.radius_m
    ? Math.round(hospitalsData.query_location.radius_m / 1000)
    : null;

  return (
    <div className="card">
      <div className="card-header">
        <div>
          <div className="card-title">
            <Hospital size={17} color="#10B981" />
            Nearby Hospitals (OpenStreetMap Overpass)
          </div>
          <div className="card-subtitle" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', marginTop: '0.25rem' }}>
            <span className={`badge ${locMeta.tone}`}>{locMeta.label}</span>
            <span>
              Search origin:{' '}
              {hasCoords ? (
                <>
                  <span className="mono">{lat}, {lon}</span>
                  {radiusKm ? ` • Radius ${radiusKm} km` : ''}
                </>
              ) : (
                <span style={{ color: '#FCA5A5' }}>Coordinates unavailable</span>
              )}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
          {hospitalsData?.stale_cache && (
            <span className="badge warning">Cached Fallback</span>
          )}
          {hospitalsData?.cached && !hospitalsData?.stale_cache && (
            <span className="badge info">Cached Result</span>
          )}
          {hospitalsData?.available && !hospitalsData?.cached && !hospitalsData?.stale_cache && (
            <span className="badge success">Live Overpass</span>
          )}
          {hospitalsData?.fetched_at && (
            <span className="badge muted" title="Last updated timestamp">
              <Clock size={11} />
              {hospitalsData.fetched_at}
            </span>
          )}
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onRefresh}
            disabled={loading}
          >
            <RefreshCw size={13} />
            {loading ? 'Refreshing...' : 'Retry / Refresh'}
          </button>
        </div>
      </div>

      {!locMeta.isMobileGps && (
        <div className="notice-banner warning" style={{ marginBottom: '0.85rem' }}>
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            Showing hospitals around <strong>{locMeta.label}</strong> coordinates ({locMeta.detail}), not live rider GPS.
          </span>
        </div>
      )}

      {hospitalsData?.warning && (
        <div className="notice-banner warning" style={{ marginBottom: '0.85rem' }}>
          <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>{hospitalsData.warning}</span>
        </div>
      )}

      {loading && hospitals.length > 0 && (
        <div className="notice-banner info" style={{ marginBottom: '0.85rem' }}>
          Refreshing nearby hospitals from OpenStreetMap Overpass (may take up to 25s)...
        </div>
      )}

      {loading && hospitals.length === 0 ? (
        <div className="notice-banner info">
          Querying OpenStreetMap Overpass around incident coordinates (5 km, expanding to 10 km if needed)...
        </div>
      ) : hasHospitals ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {hospitals.map((h, idx) => {
            const emergTone =
              h.emergency_available === true
                ? 'success'
                : h.emergency_available === false
                  ? 'danger'
                  : 'muted';

            return (
              <div
                key={`${h.name}-${idx}`}
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  gap: '0.85rem',
                  padding: '0.8rem 0.95rem',
                  background: 'var(--bg-input)',
                  border: '1px solid var(--border-color)',
                  borderRadius: 'var(--radius-sm)',
                  flexWrap: 'wrap'
                }}
              >
                <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, color: 'var(--text-primary)', fontSize: '0.9rem' }}>
                      {idx + 1}. {h.name}
                    </span>
                    <span className="badge info mono">~{h.distance_km} km</span>
                    <span className={`badge ${emergTone}`}>
                      <ShieldAlert size={11} />
                      {h.emergency_label || 'Emergency Dept Not Listed in OSM'}
                    </span>
                  </div>

                  {h.address && (
                    <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)' }}>
                      Address: {h.address}
                    </div>
                  )}

                  <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)', display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
                    <span>
                      Contact:{' '}
                      {h.phone ? (
                        <strong className="mono" style={{ color: 'var(--text-primary)' }}>{h.phone}</strong>
                      ) : (
                        <span style={{ color: 'var(--text-muted)' }}>Not listed in OSM</span>
                      )}
                    </span>
                    {h.opening_hours && (
                      <span>Hours: <span className="mono">{h.opening_hours}</span></span>
                    )}
                  </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                  {h.tel_href && (
                    <a
                      href={h.tel_href}
                      className="btn btn-operational btn-sm"
                      title="Manual phone call to hospital (no automatic call or ambulance dispatch)"
                    >
                      <Phone size={13} />
                      Call Hospital
                    </a>
                  )}
                  <a
                    href={h.navigation_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-primary btn-sm"
                  >
                    <Navigation size={13} />
                    Directions
                    <ExternalLink size={12} />
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      ) : noHospitalsFound ? (
        <div
          style={{
            padding: '0.95rem',
            background: 'var(--bg-input)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem'
          }}
        >
          <div style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            No hospitals were returned within 10 km of ({lat}, {lon}) in OpenStreetMap data.
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh} disabled={loading || !hasCoords}>
              <RefreshCw size={13} />
              Retry Lookup
            </button>
            {fallbackMapsUrl && (
              <a
                href={fallbackMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                <MapPin size={14} />
                Open Nearby Hospitals in Google Maps
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
      ) : (
        <div
          style={{
            padding: '0.95rem',
            background: 'var(--bg-input)',
            border: '1px solid var(--color-emergency-border)',
            borderRadius: 'var(--radius-sm)',
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem'
          }}
        >
          <div style={{ fontSize: '0.82rem', color: '#FCA5A5' }}>
            {apiUnavailable
              ? hospitalsData.error
              : 'Nearby hospital data from OpenStreetMap Overpass is currently unavailable.'}
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onRefresh} disabled={loading || !hasCoords}>
              <RefreshCw size={13} />
              Retry Lookup
            </button>
            {fallbackMapsUrl && (
              <a
                href={fallbackMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-primary btn-sm"
              >
                <MapPin size={14} />
                Open Nearby Hospitals in Google Maps
                <ExternalLink size={12} />
              </a>
            )}
          </div>
        </div>
      )}

      <p style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '0.75rem', lineHeight: 1.45 }}>
        {hospitalsData?.disclaimer ||
          'Data © OpenStreetMap contributors (Overpass API). Approximate straight-line distances from stored incident coordinates. Hospital bed availability, emergency department readiness, and ambulance availability are not verified. Contacting a hospital is a manual operator action.'}
      </p>
    </div>
  );
}
