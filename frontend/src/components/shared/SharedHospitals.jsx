import React, { useState } from 'react';
import { MapPin, Navigation, Phone, RefreshCw } from 'lucide-react';
import { Banner } from '../ui';
import { locationState } from '../../utils/labels';

const TEL_RE = /^tel:[+\d\s()-]{3,32}$/;

function httpsOnly(url) {
  const u = typeof url === 'string' ? url : '';
  return u.startsWith('https://') ? u : null;
}

/**
 * Nearby hospitals for the shared incident page: distance first, one-tap call and directions.
 * Availability, beds and ambulances are never checked, and nobody is contacted automatically.
 */
export default function SharedHospitals({ data, loading, incident, onRefresh }) {
  const [showAll, setShowAll] = useState(false);
  const lat = incident?.latitude;
  const lon = incident?.longitude;
  const loc = locationState(incident);
  const all = (Array.isArray(data?.hospitals) ? data.hospitals : []).slice(0, 5);
  const shown = showAll ? all : all.slice(0, 3);
  const available = Boolean(data?.available);
  const ftype = data?.facility_type || incident?.recommended_facility_type || 'hospital';
  const noun = ftype === 'police' ? 'police stations' : ftype === 'clinic' ? 'trauma clinics' : 'hospitals';
  const mapsQuery = ftype === 'police' ? 'police+station' : ftype === 'clinic' ? 'trauma+clinic' : 'hospital';
  const mapsSearch = httpsOnly(data?.google_maps_search_url) || `https://www.google.com/maps/search/${mapsQuery}/@${encodeURIComponent(lat)},${encodeURIComponent(lon)},14z`;
  const errorText = typeof data?.error === 'string' && data.error ? data.error : `Nearby ${noun} information is not available right now.`;

  return (
    <div className="si-hosp">
      {!loc.precise && (
        <Banner tone="warn">
          Searching around the <strong>{loc.label.toLowerCase()}</strong>, not a live GPS fix.
        </Banner>
      )}

      {loading && all.length === 0 && (
        <p className="si-muted" role="status">
          <RefreshCw size={15} className="spin" aria-hidden="true" /> Looking for {noun} nearby…
        </p>
      )}

      {available && shown.length > 0 && (
        <ul className="si-hosp-list">
          {shown.map((h, i) => {
            const tel = typeof h?.tel_href === 'string' && TEL_RE.test(h.tel_href) ? h.tel_href : null;
            const directions = httpsOnly(h?.navigation_url);
            const dist = h?.distance_km != null && Number.isFinite(Number(h.distance_km)) ? Number(h.distance_km) : null;
            return (
              <li key={`${h?.name}-${i}`} className="si-hosp-item">
                <div className="si-hosp-main">
                  <div className="si-hosp-dist" aria-label={dist != null ? `About ${dist} kilometres away` : undefined}>
                    {dist != null ? (
                      <>
                        <b>{dist}</b>
                        <span>km</span>
                      </>
                    ) : (
                      <span>–</span>
                    )}
                  </div>
                  <div className="si-hosp-text">
                    <div className="si-hosp-name">{String(h?.name || 'Hospital')}</div>
                    {h?.address && <div className="si-muted">{String(h.address)}</div>}
                    {h?.emergency_available === true && <div className="si-muted">Listed with an emergency department</div>}
                  </div>
                </div>
                {(tel || directions) && (
                  <div className="si-hosp-actions">
                    {tel && (
                      <a href={tel} className="btn btn-secondary">
                        <Phone size={17} aria-hidden="true" /> Call
                      </a>
                    )}
                    {directions && (
                      <a href={directions} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
                        <Navigation size={17} aria-hidden="true" /> Directions
                      </a>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {available && all.length > 3 && (
        <button type="button" className="btn btn-ghost" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
          {showAll ? 'Show fewer' : `Show ${all.length - 3} more`}
        </button>
      )}

      {available && all.length === 0 && !loading && <p className="si-muted">No {noun} were found within 10 km.</p>}

      {!available && !loading && data && <Banner tone="warn">{errorText}</Banner>}

      <div className="si-hosp-tools">
        {onRefresh && (
          <button type="button" className="btn btn-ghost" onClick={onRefresh} disabled={loading}>
            <RefreshCw size={16} aria-hidden="true" className={loading ? 'spin' : ''} /> {loading ? 'Searching…' : 'Search again'}
          </button>
        )}
        <a href={mapsSearch} target="_blank" rel="noopener noreferrer" className="btn btn-ghost">
          <MapPin size={16} aria-hidden="true" /> Search hospitals in Maps
        </a>
      </div>

      <p className="si-fine">
        GuardianPi has not contacted any hospital. Distances are in a straight line from the crash position. Beds, emergency readiness and ambulances are not checked. Map data from OpenStreetMap contributors.
      </p>
    </div>
  );
}
