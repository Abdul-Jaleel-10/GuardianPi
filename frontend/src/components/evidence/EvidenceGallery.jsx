import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, Download, ImageOff, ImagePlus, RotateCw } from 'lucide-react';
import { getImageUrl } from '../../services/api';
import EvidenceViewer from './EvidenceViewer';
import { clock, dateOnly, downloadFile, frameFileName, frameKey, frameSlots } from './evidenceModel';

/**
 * The five-frame evidence gallery. Slot count is always at least five. A slot with no file record
 * is "Not received"; a slot whose file fails to load is "File missing". Neither is shown as an image.
 * Selection and the viewer live in this component's state, so the 2 s polling cannot reset them.
 */
export default function EvidenceGallery({ acc, images, missing, onMissing, onRetry, canDownload }) {
  const slots = useMemo(() => frameSlots(images), [images]);
  const [pickedN, setSelectedN] = useState(null);
  const [viewerOpen, setViewerOpen] = useState(false);

  const received = slots.filter((s) => s.image);
  const usable = received.filter((s) => !missing[s.image.filename]);
  const total = slots.length;

  // The picked frame if it is a real slot, otherwise the first frame that arrived.
  const pickedSlot = slots.find((x) => x.n === pickedN);
  const selectedN = pickedSlot && pickedSlot.image ? pickedN : received[0]?.n || 1;

  const selected = slots.find((s) => s.n === selectedN) || slots[0];
  const img = selected?.image;
  const isMissing = Boolean(img && missing[img.filename]);

  const step = (delta) => {
    const idx = received.findIndex((s) => s.n === selected.n);
    const next = received[Math.min(received.length - 1, Math.max(0, (idx < 0 ? 0 : idx) + delta))];
    if (next) setSelectedN(next.n);
  };

  const onKeyDown = (e) => {
    if (viewerOpen) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
    if (e.key === 'ArrowRight') { e.preventDefault(); step(1); }
    if (e.key === 'Enter' && e.target === e.currentTarget && img && !isMissing) { e.preventDefault(); setViewerOpen(true); }
  };

  const idx = received.findIndex((s) => s.n === selected.n);
  const stamp = img?.timestamp ? `${dateOnly(img.timestamp)}, ${clock(img.timestamp, true)}` : null;

  return (
    <div className="bb-gallery">
      <div
        className="bb-gal-main"
        tabIndex={0}
        role="group"
        aria-roledescription="gallery"
        aria-label={`Evidence frames, ${received.length} of 5 received. Use left and right arrow keys to change frame.`}
        onKeyDown={onKeyDown}
      >
        <div className="bb-frame">
          {img && !isMissing && (
            <img
              key={img.id ?? img.filename}
              className="bb-frame-img"
              src={getImageUrl(img.filename)}
              alt={`Evidence frame ${selected.n} of ${total}`}
              onError={() => onMissing(img.filename)}
            />
          )}
          {!img && (
            <div className="bb-frame-state" role="status">
              <ImagePlus size={30} aria-hidden="true" />
              <strong>{received.length === 0 ? 'No evidence frames received' : `Frame ${selected.n} not received`}</strong>
              <span>{received.length === 0 ? 'No photo was stored for this incident.' : 'The device did not upload this frame.'}</span>
            </div>
          )}
          {img && isMissing && (
            <div className="bb-frame-state" role="status">
              <ImageOff size={30} aria-hidden="true" />
              <strong>File missing</strong>
              <span>This frame is recorded, but its image file could not be loaded from the server.</span>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onRetry(img.filename)}><RotateCw size={14} aria-hidden="true" /> Try again</button>
            </div>
          )}

          <div className="bb-frame-tag mono">
            <b>{String(selected.n).padStart(2, '0')}</b><span>/ {String(total).padStart(2, '0')}</span>
          </div>
          {stamp && <div className="bb-frame-time mono">{stamp}</div>}

          {img && !isMissing && (
            <div className="bb-frame-tools">
              {canDownload && (
                <button type="button" className="bb-fbtn" aria-label={`Download frame ${selected.n}`} onClick={() => downloadFile(getImageUrl(img.filename), frameFileName(acc, img, selected.n))}>
                  <Download size={16} aria-hidden="true" />
                </button>
              )}
              <button type="button" className="bb-fbtn" aria-label={`Open frame ${selected.n} full screen`} onClick={() => setViewerOpen(true)}>
                <Maximize2 size={16} aria-hidden="true" />
              </button>
            </div>
          )}

          {received.length > 1 && idx > 0 && (
            <button type="button" className="bb-fnav prev" onClick={() => step(-1)} aria-label="Previous frame"><ChevronLeft size={22} aria-hidden="true" /></button>
          )}
          {received.length > 1 && idx >= 0 && idx < received.length - 1 && (
            <button type="button" className="bb-fnav next" onClick={() => step(1)} aria-label="Next frame"><ChevronRight size={22} aria-hidden="true" /></button>
          )}
        </div>
      </div>

      <ol className="bb-thumbs" aria-label="Frame thumbnails">
        {slots.map((s, i) => {
          const m = s.image && missing[s.image.filename];
          const state = !s.image ? 'empty' : m ? 'missing' : 'ready';
          return (
            <li key={frameKey(s.image, i)}>
              <button
                type="button"
                className={`bb-thumb ${state}`}
                aria-current={s.n === selected.n ? 'true' : undefined}
                aria-label={`Frame ${s.n}: ${state === 'empty' ? 'not received' : state === 'missing' ? 'file missing' : 'available'}`}
                onClick={() => setSelectedN(s.n)}
              >
                <span className="bb-thumb-box">
                  {state === 'ready' && <img src={getImageUrl(s.image.filename)} alt="" loading="lazy" onError={() => onMissing(s.image.filename)} />}
                  {state === 'missing' && <><ImageOff size={16} aria-hidden="true" /><em>File missing</em></>}
                  {state === 'empty' && <em>Not received</em>}
                </span>
                <span className="bb-thumb-meta mono">
                  <b>{s.n}</b>
                  <span>{s.image?.timestamp ? clock(s.image.timestamp, true) : '--:--:--'}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      {viewerOpen && usable.length > 0 && (
        <EvidenceViewer
          frames={received}
          currentN={selected.n}
          onSelect={setSelectedN}
          onClose={() => setViewerOpen(false)}
          acc={acc}
          missing={missing}
          onMissing={onMissing}
          onRetry={onRetry}
          canDownload={canDownload}
        />
      )}
    </div>
  );
}
