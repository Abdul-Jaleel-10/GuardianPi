import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ImageOff, X } from 'lucide-react';
import { clockTime } from '../../utils/labels';

/** Full-screen photo viewer for the shared page: 48px controls, swipe, arrow keys, focus kept inside. */
export default function PhotoViewer({ image, images, onClose, onNavigate }) {
  const [failedSrc, setFailedSrc] = useState(null);
  const closeRef = useRef(null);
  const rootRef = useRef(null);
  const touchX = useRef(null);

  const index = image ? images.findIndex((item) => (item.id != null && image.id != null ? item.id === image.id : item.url === image.url)) : -1;
  const prev = index > 0 ? images[index - 1] : null;
  const next = index >= 0 && index < images.length - 1 ? images[index + 1] : null;

  const isOpen = Boolean(image);
  useEffect(() => {
    if (!isOpen) return undefined;
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      opener?.focus?.();
    };
  }, [isOpen]);

  useEffect(() => {
    if (!image) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowLeft' && prev) onNavigate(prev);
      else if (e.key === 'ArrowRight' && next) onNavigate(next);
      else if (e.key === 'Tab' && rootRef.current) {
        const items = rootRef.current.querySelectorAll('button:not(:disabled)');
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [image, prev, next, onClose, onNavigate]);

  if (!image) return null;

  const src = String(image.url || '');
  const missing = !src || failedSrc === src;
  const taken = image.timestamp ? clockTime(image.timestamp) : '';

  const onTouchEnd = (e) => {
    if (touchX.current == null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (dx > 60 && prev) onNavigate(prev);
    else if (dx < -60 && next) onNavigate(next);
  };

  return (
    <div ref={rootRef} className="si-viewer" role="dialog" aria-modal="true" aria-label="Accident photo">
      <div className="si-viewer-bar">
        <div>
          <div className="si-viewer-title">{`Photo ${index + 1} of ${images.length}`}</div>
          {taken && <div className="si-viewer-sub">{`Taken at ${taken}`}</div>}
        </div>
        <button ref={closeRef} type="button" className="si-viewer-btn" onClick={onClose} aria-label="Close photo">
          <X size={22} aria-hidden="true" />
        </button>
      </div>

      <div
        className="si-viewer-stage"
        onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={onTouchEnd}
      >
        {missing ? (
          <div className="si-viewer-missing">
            <ImageOff size={36} aria-hidden="true" />
            <p>This photo could not be loaded.</p>
          </div>
        ) : (
          <img src={src} alt={`Accident photo ${index + 1}`} onError={() => setFailedSrc(src)} />
        )}
      </div>

      {(prev || next) && (
        <div className="si-viewer-nav">
          <button type="button" className="si-viewer-btn" onClick={() => prev && onNavigate(prev)} disabled={!prev} aria-label="Previous photo">
            <ChevronLeft size={24} aria-hidden="true" />
          </button>
          <button type="button" className="si-viewer-btn" onClick={() => next && onNavigate(next)} disabled={!next} aria-label="Next photo">
            <ChevronRight size={24} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
