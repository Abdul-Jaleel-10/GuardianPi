import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Maximize, Download, ImageOff, RotateCw } from 'lucide-react';
import { getImageUrl } from '../../services/api';
import { clock, dateOnly, downloadFile, frameFileName } from './evidenceModel';

const MIN_Z = 1;
const MAX_Z = 6;
const clampZ = (z) => Math.min(MAX_Z, Math.max(MIN_Z, z));

/**
 * Full-screen evidence viewer: previous/next, zoom (buttons, +/- keys, wheel, double click),
 * drag to pan when zoomed, download, Esc to close. Rendered in a portal so polling cannot close it.
 */
export default function EvidenceViewer({ frames, currentN, onSelect, onClose, acc, missing, onMissing, onRetry, canDownload }) {
  const stageRef = useRef(null);
  const imgRef = useRef(null);
  const dialogRef = useRef(null);
  const dragRef = useRef(null);
  const [z, setZ] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);

  const pos = Math.max(0, frames.findIndex((f) => f.n === currentN));
  const frame = frames[pos];
  const image = frame?.image;
  const src = image ? getImageUrl(image.filename) : '';
  const isMissing = Boolean(image && missing[image.filename]);
  const hasPrev = pos > 0;
  const hasNext = pos < frames.length - 1;

  const limits = useCallback((zoom) => {
    const img = imgRef.current;
    const stage = stageRef.current;
    if (!img || !stage) return { x: 0, y: 0 };
    // The element fills the stage; the picture inside it is letterboxed (object-fit: contain).
    const nw = img.naturalWidth || img.clientWidth;
    const nh = img.naturalHeight || img.clientHeight;
    const fit = Math.min(img.clientWidth / nw, img.clientHeight / nh);
    return {
      x: Math.max(0, (nw * fit * zoom - stage.clientWidth) / 2),
      y: Math.max(0, (nh * fit * zoom - stage.clientHeight) / 2)
    };
  }, []);

  const clampPan = useCallback((p, zoom) => {
    const lim = limits(zoom);
    return { x: Math.min(lim.x, Math.max(-lim.x, p.x)), y: Math.min(lim.y, Math.max(-lim.y, p.y)) };
  }, [limits]);

  const setZoom = useCallback((next) => {
    setZ((cur) => {
      const nz = clampZ(typeof next === 'function' ? next(cur) : next);
      setPan((p) => (nz === 1 ? { x: 0, y: 0 } : clampPan(p, nz)));
      return nz;
    });
  }, [clampPan]);

  // A new frame always opens fitted (state derived during render, not in an effect).
  const [shownN, setShownN] = useState(currentN);
  if (shownN !== currentN) {
    setShownN(currentN);
    setZ(1);
    setPan({ x: 0, y: 0 });
  }

  const go = useCallback((delta) => {
    const target = frames[pos + delta];
    if (target) onSelect(target.n);
  }, [frames, pos, onSelect]);

  const download = useCallback(() => {
    if (image && !isMissing) downloadFile(src, frameFileName(acc, image, frame.n));
  }, [image, isMissing, src, acc, frame]);

  // Keyboard: arrows, Esc, +/-, 0, Tab trap.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); return; }
      if (e.key === 'ArrowLeft') { e.preventDefault(); go(-1); return; }
      if (e.key === 'ArrowRight') { e.preventDefault(); go(1); return; }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom((c) => c * 1.25); return; }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); setZoom((c) => c / 1.25); return; }
      if (e.key === '0') { e.preventDefault(); setZoom(1); return; }
      if (e.key === 'Tab' && dialogRef.current) {
        const f = Array.from(dialogRef.current.querySelectorAll('button:not(:disabled), a[href]'));
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
        else if (!dialogRef.current.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [go, onClose, setZoom]);

  // Focus in, focus back out, and no page scroll behind the viewer.
  useEffect(() => {
    const prev = document.activeElement;
    dialogRef.current?.querySelector('[data-autofocus]')?.focus();
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      if (prev && typeof prev.focus === 'function') prev.focus();
    };
  }, []);

  // Wheel zoom needs a non-passive listener.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      setZoom((c) => c * (e.deltaY < 0 ? 1.15 : 1 / 1.15));
    };
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, [setZoom]);

  const onPointerDown = (e) => {
    if (z <= 1 || e.button > 0) return;
    dragRef.current = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    setDragging(true);
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = dragRef.current;
    if (!d) return;
    setPan(clampPan({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y }, z));
  };
  const endDrag = () => { dragRef.current = null; setDragging(false); };

  if (!frame) return null;

  const stamp = image?.timestamp ? `${dateOnly(image.timestamp)}, ${clock(image.timestamp, true)}` : 'Frame time not recorded';

  return createPortal(
    <div className="bb-viewer" role="dialog" aria-modal="true" aria-label={`Evidence viewer, frame ${frame.n} of ${frames.length}`} ref={dialogRef}>
      <div className="bb-viewer-bar">
        <div className="bb-viewer-title">
          <span className="bb-viewer-count mono">Frame {frame.n} <span>of {frames.length}</span></span>
          <span className="bb-viewer-meta mono">{acc?.incident_id} · {stamp}</span>
        </div>
        <div className="bb-viewer-tools" role="toolbar" aria-label="Viewer controls">
          <button type="button" className="bb-vbtn" onClick={() => setZoom((c) => c / 1.25)} disabled={z <= MIN_Z || isMissing} aria-label="Zoom out" data-tip="Zoom out (-)"><ZoomOut size={18} aria-hidden="true" /></button>
          <span className="bb-zoom mono" aria-live="polite">{Math.round(z * 100)}%</span>
          <button type="button" className="bb-vbtn" onClick={() => setZoom((c) => c * 1.25)} disabled={z >= MAX_Z || isMissing} aria-label="Zoom in" data-tip="Zoom in (+)"><ZoomIn size={18} aria-hidden="true" /></button>
          <button type="button" className="bb-vbtn" onClick={() => setZoom(1)} disabled={z === 1} aria-label="Fit to screen" data-tip="Fit (0)"><Maximize size={18} aria-hidden="true" /></button>
          {canDownload && (
            <button type="button" className="bb-vbtn" onClick={download} disabled={isMissing} aria-label="Download this frame" data-tip="Download"><Download size={18} aria-hidden="true" /></button>
          )}
          <span className="bb-vsep" aria-hidden="true" />
          <button type="button" className="bb-vbtn" onClick={onClose} aria-label="Close viewer (Esc)" data-autofocus><X size={20} aria-hidden="true" /></button>
        </div>
      </div>

      <div
        className={`bb-viewer-stage ${z > 1 ? 'zoomed' : ''} ${dragging ? 'dragging' : ''}`}
        ref={stageRef}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => !isMissing && setZoom(z > 1 ? 1 : 2.5)}
      >
        {isMissing ? (
          <div className="bb-viewer-missing" role="status">
            <ImageOff size={36} aria-hidden="true" />
            <strong>File missing</strong>
            <span>This frame is listed in the record, but its image file could not be loaded from the server.</span>
            <button type="button" className="bb-vbtn text" onClick={() => onRetry(image.filename)}><RotateCw size={15} aria-hidden="true" /> Try again</button>
          </div>
        ) : (
          <img
            key={image.id ?? image.filename}
            ref={imgRef}
            className="bb-viewer-img"
            src={src}
            alt={`Evidence frame ${frame.n} for incident ${acc?.incident_id || ''}`}
            draggable="false"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${z})` }}
            onError={() => onMissing(image.filename)}
          />
        )}
        {hasPrev && (
          <button type="button" className="bb-vnav prev" onClick={() => go(-1)} aria-label="Previous frame"><ChevronLeft size={24} aria-hidden="true" /></button>
        )}
        {hasNext && (
          <button type="button" className="bb-vnav next" onClick={() => go(1)} aria-label="Next frame"><ChevronRight size={24} aria-hidden="true" /></button>
        )}
      </div>

      <div className="bb-viewer-strip" role="group" aria-label="Frames">
        {frames.map((f) => {
          const m = missing[f.image.filename];
          return (
            <button key={f.image.id ?? f.image.filename} type="button" className="bb-vthumb" aria-current={f.n === frame.n ? 'true' : undefined} aria-label={`Show frame ${f.n}${m ? ' (file missing)' : ''}`} onClick={() => onSelect(f.n)}>
              {m ? <ImageOff size={14} aria-hidden="true" /> : <img src={getImageUrl(f.image.filename)} alt="" />}
              <span className="mono">{f.n}</span>
            </button>
          );
        })}
        <span className="bb-viewer-hint">Arrow keys change frame · + and − zoom · drag to pan · Esc closes</span>
      </div>
    </div>,
    document.body
  );
}
