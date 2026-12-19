import React, { useEffect, useState } from 'react';
import { X, ChevronLeft, ChevronRight, Download, ImageOff } from 'lucide-react';
import { getImageUrl } from '../services/api';
import { formatDateTimeString } from '../utils/formatters';

export default function ImageLightbox({ image, imagesList = [], onClose, onNavigate }) {
  const [failedSrc, setFailedSrc] = useState(null);

  const currentIndex = image
    ? imagesList.findIndex((item) => (item.id && image.id ? item.id === image.id : item.filename === image.filename))
    : -1;

  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < imagesList.length - 1;

  useEffect(() => {
    if (!image) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && hasPrev) onNavigate(imagesList[currentIndex - 1]);
      if (e.key === 'ArrowRight' && hasNext) onNavigate(imagesList[currentIndex + 1]);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [image, currentIndex, hasPrev, hasNext, imagesList, onClose, onNavigate]);

  if (!image) return null;

  const label = image.filename || `evidence-frame-${image.id || currentIndex + 1}.jpg`;
  const src = image.url || getImageUrl(image.filename);
  const isMissing = failedSrc === src;

  const handleDownload = () => {
    const link = document.createElement('a');
    link.href = src;
    link.download = label;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Evidence Image Viewer" onClick={onClose}>
      <div className="lightbox-panel" onClick={(e) => e.stopPropagation()}>
        <div
          style={{
            padding: '0.85rem 1.15rem',
            borderBottom: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '1rem',
            background: 'var(--bg-sidebar)'
          }}
        >
          <div>
            <div className="mono" style={{ fontWeight: 600, fontSize: '0.85rem' }}>
              {image.filename || `Evidence Frame ${currentIndex + 1}`}
            </div>
            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
              Captured: {formatDateTimeString(image.timestamp, 'Unknown')} • Frame {currentIndex + 1} of {imagesList.length}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            {!isMissing && (
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownload}>
                <Download size={14} />
                Download
              </button>
            )}
            <button type="button" className="btn-icon" onClick={onClose} aria-label="Close image viewer">
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="lightbox-stage">
          {isMissing ? (
            <div className="evidence-missing">
              <ImageOff size={36} />
              <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>
                Image file not found on server disk
              </div>
              <div>SQLite metadata preserved for {label}. Unrelated images are never substituted.</div>
            </div>
          ) : (
            <img
              src={src}
              alt={`Evidence frame ${label}`}
              onError={() => setFailedSrc(src)}
            />
          )}
        </div>

        <div
          style={{
            padding: '0.75rem 1.15rem',
            borderTop: '1px solid var(--border-color)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            background: 'var(--bg-sidebar)'
          }}
        >
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!hasPrev}
            onClick={() => hasPrev && onNavigate(imagesList[currentIndex - 1])}
          >
            <ChevronLeft size={15} />
            Previous
          </button>

          <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
            Use Left / Right arrows to navigate, Esc to close
          </span>

          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={!hasNext}
            onClick={() => hasNext && onNavigate(imagesList[currentIndex + 1])}
          >
            Next
            <ChevronRight size={15} />
          </button>
        </div>
      </div>
    </div>
  );
}
