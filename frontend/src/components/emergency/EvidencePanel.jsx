import React, { useState } from 'react';
import { Camera, ImageOff } from 'lucide-react';
import { getImageUrl } from '../../services/api';
import { FRAME_TARGET, clockSeconds } from './model';

/** Five evidence slots. Real frames open the shared lightbox; empty slots say so plainly. */
export default function EvidencePanel({ acc, images, onOpen }) {
  const [missing, setMissing] = useState({});
  const list = images || [];
  const slots = Math.max(FRAME_TARGET, list.length);
  const key = (img) => `${acc.id}:${img.id ?? img.filename}`;

  return (
    <section className="em-sec" aria-labelledby="em-evid-title">
      <div className="em-sec-head">
        <h3 id="em-evid-title"><Camera size={15} aria-hidden="true" /> Evidence frames</h3>
        <span className="em-count num"><b>{list.length}</b> of {FRAME_TARGET} stored</span>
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
