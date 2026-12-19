import React, { useEffect, useState } from 'react';
import { X, ChevronLeft, ChevronRight, Download, ImageOff } from 'lucide-react';
import { getImageUrl } from '../services/api';
import { clockTime, shortDate } from '../utils/labels';

export default function ImageLightbox({ image, imagesList = [], onClose, onNavigate }) {
  const [failedSrc, setFailedSrc] = useState(null);

  const currentIndex = image
    ? imagesList.findIndex((item) => (item.id && image.id ? item.id === image.id : item.filename === image.filename))
    : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < imagesList.length - 1;

  useEffect(() => {
    if (!image) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft' && hasPrev) onNavigate(imagesList[currentIndex - 1]);
      if (e.key === 'ArrowRight' && hasNext) onNavigate(imagesList[currentIndex + 1]);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image, currentIndex, hasPrev, hasNext, imagesList, onClose, onNavigate]);

  if (!image) return null;

  const src = image.url || getImageUrl(image.filename);
  const missing = failedSrc === src;
  const name = image.filename || `photo-${currentIndex + 1}.jpg`;

  const download = () => {
    const a = document.createElement('a');
    a.href = src;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo viewer">
      <div className="lightbox-bar">
        <div>
          <div style={{ fontWeight: 600 }}>
            Photo {currentIndex + 1} of {imagesList.length}
          </div>
          {image.timestamp && (
            <div style={{ fontSize: '0.86rem', color: '#cbd5e1' }}>
              {shortDate(image.timestamp)}, {clockTime(image.timestamp)}
            </div>
          )}
        </div>
        <div className="row">
          {!missing && (
            <button type="button" className="btn btn-icon" onClick={download} aria-label="Download photo">
              <Download size={18} />
            </button>
          )}
          <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close" data-autofocus>
            <X size={20} />
          </button>
        </div>
      </div>

      <div className="lightbox-stage" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
        {hasPrev && (
          <button type="button" className="btn btn-icon lightbox-nav prev" onClick={() => onNavigate(imagesList[currentIndex - 1])} aria-label="Previous photo">
            <ChevronLeft size={22} />
          </button>
        )}
        {missing ? (
          <div style={{ color: '#cbd5e1', textAlign: 'center' }}>
            <ImageOff size={40} />
            <p style={{ marginTop: 8 }}>This photo file is missing from the server.</p>
          </div>
        ) : (
          <img src={src} alt={`Crash scene photo ${currentIndex + 1}`} onError={() => setFailedSrc(src)} />
        )}
        {hasNext && (
          <button type="button" className="btn btn-icon lightbox-nav next" onClick={() => onNavigate(imagesList[currentIndex + 1])} aria-label="Next photo">
            <ChevronRight size={22} />
          </button>
        )}
      </div>
    </div>
  );
}
