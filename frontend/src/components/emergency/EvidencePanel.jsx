import React, { useRef, useState } from 'react';
import { Camera, ImageOff, Upload } from 'lucide-react';
import { getImageUrl, uploadIncidentPhoto } from '../../services/api';
import { useToast } from '../useToast';
import { FRAME_TARGET, clockSeconds } from './model';

/** Five evidence slots plus follow-up photo upload. Real frames open the shared lightbox. */
export default function EvidencePanel({ acc, images, onOpen, onUploaded, disabled = false }) {
  const toast = useToast();
  const fileRef = useRef(null);
  const [missing, setMissing] = useState({});
  const [uploading, setUploading] = useState(false);
  const list = images || [];
  const slots = Math.max(FRAME_TARGET, list.length);
  const key = (img) => `${acc.id}:${img.id ?? img.filename}`;

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const res = await uploadIncidentPhoto(acc.id, file);
      toast?.push?.(
        res.reanalysis_triggered
          ? 'Photo uploaded. Re-running severity check…'
          : 'Photo uploaded.',
        'ok'
      );
      if (onUploaded) await onUploaded();
    } catch (err) {
      toast?.push?.(err.message || 'Could not upload photo.', 'bad');
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="em-sec" aria-labelledby="em-evid-title">
      <div className="em-sec-head">
        <h3 id="em-evid-title"><Camera size={15} aria-hidden="true" /> Evidence frames</h3>
        <div className="em-evid-head-actions">
          <span className="em-count num"><b>{list.length}</b> of {FRAME_TARGET} stored</span>
          {onUploaded && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                onChange={handleUpload}
              />
              <button
                type="button"
                className="btn btn-secondary btn-sm no-print"
                disabled={disabled || uploading}
                onClick={() => fileRef.current?.click()}
              >
                <Upload size={13} aria-hidden="true" />
                {uploading ? 'Uploading…' : 'Upload photo'}
              </button>
            </>
          )}
        </div>
      </div>
      <ul className="em-frames">
        {Array.from({ length: slots }).map((_, i) => {
          const img = list[i];
          if (!img) {
            return (
              <li key={`empty-${i}`} className="em-frame empty">
                <span className="em-frame-void"><ImageOff size={18} aria-hidden="true" /><span>Frame {i + 1}<br />not received</span></span>
              </li>
            );
          }
          const gone = missing[key(img)];
          return (
            <li key={key(img)} className="em-frame">
              {gone ? (
                <span className="em-frame-void"><ImageOff size={18} aria-hidden="true" /><span>Frame {i + 1}<br />file missing</span></span>
              ) : (
                <button
                  type="button"
                  className="em-frame-btn"
                  onClick={() => onOpen({ ...img, accident_id: acc.id }, list.map((x) => ({ ...x, accident_id: acc.id })))}
                  aria-label={`Open evidence frame ${i + 1}, stored ${clockSeconds(img.timestamp)}`}
                >
                  <img
                    src={getImageUrl(img.filename)}
                    alt={`Evidence frame ${i + 1} of ${list.length}`}
                    loading="lazy"
                    onError={() => setMissing((m) => ({ ...m, [key(img)]: true }))}
                  />
                </button>
              )}
              <span className="em-frame-n">{i + 1}</span>
              {!gone && img.timestamp && <span className="em-frame-t">{clockSeconds(img.timestamp)}</span>}
            </li>
          );
        })}
      </ul>
      <p className="hint em-disclaimer">Informational evidence from the motorcycle camera. It is not certified forensic evidence.</p>
    </section>
  );
}
