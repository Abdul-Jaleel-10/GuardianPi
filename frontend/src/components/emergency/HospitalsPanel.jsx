import React from 'react';
import { RefreshCw, Phone, Navigation, MapPin, Building2 } from 'lucide-react';
import { locationState } from '../../utils/labels';

/** Nearby hospitals from OpenStreetMap. Distances are straight-line and nothing is verified. */
export default function HospitalsPanel({ acc, hospitals, loading, onRefresh }) {
  const hasCoords = acc.latitude != null && acc.longitude != null;
  const loc = locationState(acc);
  const list = (hospitals?.hospitals || []).slice(0, 4);
  const available = Boolean(hospitals?.available);
  const mapsSearch = hospitals?.google_maps_search_url || (hasCoords ? `https://www.google.com/maps/search/hospital/@${acc.latitude},${acc.longitude},14z` : null);

  return (
    <section className="em-sec" aria-labelledby="em-hosp-title">
      <div className="em-sec-head">
        <h3 id="em-hosp-title"><Building2 size={15} aria-hidden="true" /> Nearby hospitals</h3>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRefresh} disabled={loading || !hasCoords}>
          <RefreshCw size={13} aria-hidden="true" className={loading ? 'spin' : ''} /> {loading ? 'Searching' : 'Search again'}
        </button>
      </div>

      {!hasCoords && <p className="em-note-line">No GPS position was recorded, so hospitals cannot be searched. Contact the rider directly.</p>}
      {hasCoords && !loc.precise && (
        <p className="em-note-line warn">Searching around the {loc.label.toLowerCase()}, not a live GPS fix.</p>
      )}

      {loading && list.length === 0 && hasCoords && <p className="hint" role="status">Looking for hospitals nearby…</p>}

      {available && list.length > 0 && (
        <ul className="em-hospitals">
          {list.map((h, i) => (
            <li key={`${h.name}-${i}`} className="em-hospital">
              <div className="em-hospital-main">
                <div className="em-hospital-name">{h.name}</div>
                <div className="em-hospital-sub">
                  <span className="num">About {h.distance_km} km</span> in a straight line
                  {h.emergency_available === true ? ' · emergency department listed' : ''}
                </div>
                {h.address && <div className="em-hospital-sub">{h.address}</div>}
              </div>
              <div className="em-hospital-actions">
                {h.tel_href && <a href={h.tel_href} className="btn btn-secondary btn-sm"><Phone size={13} aria-hidden="true" /> Call</a>}
                <a href={h.navigation_url} target="_blank" rel="noopener noreferrer" className="btn btn-secondary btn-sm"><Navigation size={13} aria-hidden="true" /> Directions</a>
              </div>
            </li>
          ))}
        </ul>
      )}

      {available && list.length === 0 && !loading && <p className="em-note-line">No hospitals were found within 10 km of the recorded position.</p>}
      {!available && !loading && hospitals && hasCoords && (
        <p className="em-note-line warn">{hospitals.error || 'Hospital information is not available right now.'}</p>
      )}
      {(hospitals?.cached || hospitals?.stale_cache) && available && <p className="hint">Showing saved results{hospitals.stale_cache ? ', which may be out of date' : ''}.</p>}

      <p className="hint em-disclaimer">
        Straight-line distances from the recorded position. Beds, emergency readiness and ambulance availability are not verified. Map data © OpenStreetMap contributors.
      </p>
      {mapsSearch && (
        <a href={mapsSearch} target="_blank" rel="noopener noreferrer" className="em-link em-hosp-maps"><MapPin size={13} aria-hidden="true" /> Open hospital search in Maps</a>
      )}
    </section>
  );
}
