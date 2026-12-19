import React from 'react';
import { RefreshCw, Phone, Navigation, MapPin } from 'lucide-react';
import { Banner } from './ui';
import { locationState } from '../utils/labels';

/** Nearby hospitals. Used on the operator case view and on the shared page. */
export default function HospitalPanel({ hospitalsData, loading, accident, latitude, longitude, onRefresh, bare = false }) {
  const rawLat = accident?.latitude ?? hospitalsData?.query_location?.latitude ?? latitude ?? null;
  const rawLon = accident?.longitude ?? hospitalsData?.query_location?.longitude ?? longitude ?? null;
  const hasCoords = rawLat != null && rawLon != null && String(rawLat).trim() !== '' && String(rawLon).trim() !== '';
  const loc = locationState(accident || { latitude: rawLat, longitude: rawLon });

  const mapsSearch =
    hospitalsData?.google_maps_search_url ||
    (hasCoords ? `https://www.google.com/maps/search/hospital/@${rawLat},${rawLon},14z` : null);

  const hospitals = (hospitalsData?.hospitals || []).slice(0, 5);
  const available = Boolean(hospitalsData?.available);

  const body = (
    <>
      {!loc.precise && hasCoords && (
        <Banner tone="warn" style={{ marginBottom: 14 }}>
          Searching around the <strong>{loc.label.toLowerCase()}</strong>, not a live GPS fix.
        </Banner>
      )}

      {loading && hospitals.length === 0 && (
        <p className="hint" role="status"><RefreshCw size={14} className="spin" style={{ verticalAlign: '-2px' }} /> Looking for hospitals nearby…</p>
      )}

      {available && hospitals.length > 0 && (
        <ul className="list" style={{ border: '1px solid var(--line)', borderRadius: 12, overflow: 'hidden', listStyle: 'none' }}>
          {hospitals.map((h, i) => (
            <li key={`${h.name}-${i}`} className="list-item" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              <div className="grow" style={{ minWidth: 200 }}>
                <div style={{ fontWeight: 600 }}>{h.name}</div>
                <div className="hint">
                  About {h.distance_km} km away
                  {h.emergency_available === true ? ', has an emergency department' : ''}
                </div>
                {h.address && <div className="hint">{h.address}</div>}
              </div>
              <div className="row-wrap">
                {h.tel_href && (
                  <a href={h.tel_href} className="btn btn-secondary btn-sm">
                    <Phone size={14} aria-hidden="true" /> Call
                  </a>
                )}
                <a href={h.navigation_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm">
                  <Navigation size={14} aria-hidden="true" /> Directions
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}

      {available && hospitals.length === 0 && !loading && <p className="hint">No hospitals were found within 10 km.</p>}

      {!available && !loading && hospitalsData && (
        <Banner tone="warn">
          {hospitalsData.error || 'Hospital information is not available right now.'}
        </Banner>
      )}

      <div className="row-wrap" style={{ marginTop: 14 }}>
        {onRefresh && (
          <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading || !hasCoords}>
            <RefreshCw size={14} aria-hidden="true" className={loading ? 'spin' : ''} /> {loading ? 'Searching…' : 'Search again'}
          </button>
        )}
        {mapsSearch && (
          <a href={mapsSearch} target="_blank" rel="noopener noreferrer" className="btn btn-ghost btn-sm">
            <MapPin size={14} aria-hidden="true" /> Open hospital search in Maps
          </a>
        )}
      </div>

      <p className="hint" style={{ marginTop: 12 }}>
        Distances are in a straight line from the crash position. Beds, emergency readiness and ambulances are not checked. Map data from OpenStreetMap contributors.
      </p>
    </>
  );

  if (bare) return body;
  return (
    <section className="card" aria-labelledby="hosp-title">
      <div className="card-head">
        <h3 id="hosp-title">Nearby hospitals</h3>
      </div>
      <div className="card-body">{body}</div>
    </section>
  );
}
