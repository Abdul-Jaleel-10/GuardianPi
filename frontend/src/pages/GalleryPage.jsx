import React, { useState } from 'react';
import { Camera, Download, Maximize2, Filter, AlertOctagon, Image as ImageIcon } from 'lucide-react';
import { getImageUrl } from '../services/api';

export default function GalleryPage({ accidents = [], onImageClick }) {
  const [selectedAccidentFilter, setSelectedAccidentFilter] = useState('ALL');

  const allImages = accidents.flatMap((acc) =>
    (acc.images || []).map((img) => ({
      ...img,
      accident_id: acc.id,
      incident_id: acc.incident_id,
      is_simulated: acc.is_simulated,
      location_name: acc.location_name
    }))
  );

  const filteredImages = selectedAccidentFilter === 'ALL'
    ? allImages
    : allImages.filter((img) => String(img.accident_id) === String(selectedAccidentFilter));

  const handleDownload = (e, img) => {
    e.stopPropagation();
    const url = getImageUrl(img.filename);
    const link = document.createElement('a');
    link.href = url;
    link.download = img.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h2 style={{ fontFamily: 'var(--font-display)', fontSize: '1.4rem', color: '#fff', display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <Camera size={24} color="#0ea5e9" />
            Accident Image Repository
          </h2>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', marginTop: '0.2rem' }}>
            ESP32-CAM digital black box frames preserved across all hardware and simulated incidents.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', background: 'var(--bg-card)', padding: '0.35rem 0.75rem', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border-color)' }}>
          <Filter size={14} color="var(--text-muted)" />
          <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 600 }}>FILTER:</span>
          <select
            value={selectedAccidentFilter}
            onChange={(e) => setSelectedAccidentFilter(e.target.value)}
            style={{
              background: 'transparent',
              border: 'none',
              color: '#fff',
              fontSize: '0.8rem',
              fontWeight: 600,
              outline: 'none',
              cursor: 'pointer'
            }}
          >
            <option value="ALL" style={{ background: 'var(--bg-card)', color: '#fff' }}>All Incidents ({allImages.length} images)</option>
            {accidents.map((acc) => (
              <option key={acc.id} value={acc.id} style={{ background: 'var(--bg-card)', color: '#fff' }}>
                {acc.incident_id || `#${String(acc.id).padStart(3, '0')}`} {acc.is_simulated ? '[SIM]' : ''} ({acc.images ? acc.images.length : 0} frames)
              </option>
            ))}
          </select>
        </div>
      </div>

      {filteredImages.length === 0 ? (
        <div className="section-card" style={{ textAlign: 'center', padding: '4rem 1.5rem', color: 'var(--text-muted)' }}>
          <ImageIcon size={42} style={{ margin: '0 auto 1rem', opacity: 0.4 }} />
          <p style={{ fontSize: '1rem', fontWeight: 500 }}>No captured frames available.</p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '1.25rem' }}>
          {filteredImages.map((img, index) => (
            <div
              key={img.id || index}
              className="section-card"
              style={{ padding: 0, overflow: 'hidden', cursor: 'pointer', transition: 'all 0.2s ease' }}
              onClick={() => onImageClick(img, filteredImages)}
            >
              <div style={{ position: 'relative', width: '100%', aspectRatio: '4/3', background: '#000' }}>
                <img
                  src={getImageUrl(img.filename)}
                  alt={img.filename}
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  loading="lazy"
                />

                <div style={{ position: 'absolute', top: '8px', left: '8px', display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                  <span className="badge-pill danger" style={{ fontSize: '0.65rem', backdropFilter: 'blur(4px)' }}>
                    <AlertOctagon size={11} />
                    {img.incident_id || `#${String(img.accident_id).padStart(3, '0')}`}
                  </span>
                  {img.is_simulated && (
                    <span className="badge-pill warning" style={{ fontSize: '0.62rem', backdropFilter: 'blur(4px)' }}>
                      SIMULATED
                    </span>
                  )}
                </div>

                <button
                  className="btn-icon"
                  style={{
                    position: 'absolute',
                    top: '8px',
                    right: '8px',
                    width: '30px',
                    height: '30px',
                    background: 'rgba(0,0,0,0.65)',
                    backdropFilter: 'blur(4px)'
                  }}
                  onClick={(e) => handleDownload(e, img)}
                  title="Download Image"
                >
                  <Download size={14} />
                </button>
              </div>

              <div style={{ padding: '0.85rem' }}>
                <div style={{ fontSize: '0.8rem', fontFamily: 'var(--font-mono)', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {img.filename}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.4rem', fontSize: '0.725rem', color: 'var(--text-muted)' }}>
                  <span>{img.timestamp}</span>
                  <span style={{ color: 'var(--accent-info)', display: 'flex', alignItems: 'center', gap: '0.2rem' }}>
                    <Maximize2 size={12} />
                    Preview
                  </span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
