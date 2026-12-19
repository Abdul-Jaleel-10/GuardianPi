import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { fetchAccidentDetail } from '../../services/api';
import { useToast } from '../useToast';
import IncidentReport from './IncidentReport';
import './print-report.css';

const IMAGE_TIMEOUT_MS = 6000;
const BODY_CLASS = 'printing-report';

/** Resolve once every image in the report has loaded or failed (or the timeout passes). */
function imagesReady(root) {
  const imgs = Array.from(root.querySelectorAll('img'));
  const waits = imgs.map((img) => (
    img.complete
      ? Promise.resolve()
      : new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      })
  ));
  const timeout = new Promise((resolve) => setTimeout(resolve, IMAGE_TIMEOUT_MS));
  return Promise.race([Promise.all(waits), timeout]);
}

/**
 * Fetches the incident, renders the A4 report off-screen, waits for its photos, opens the print dialog
 * once and calls onDone afterwards. `onDone` is read from a ref so a new function identity on every
 * dashboard refresh cannot restart the job.
 */
export default function PrintHost({ accidentId, onDone }) {
  const toast = useToast();
  const [acc, setAcc] = useState(null);
  const [generatedAt, setGeneratedAt] = useState(null);
  const rootRef = useRef(null);
  const doneRef = useRef(onDone);
  const toastRef = useRef(toast);
  useEffect(() => { doneRef.current = onDone; toastRef.current = toast; });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchAccidentDetail(accidentId);
        if (cancelled) return;
        setGeneratedAt(new Date().toISOString());
        setAcc(data);
      } catch (err) {
        if (cancelled) return;
        toastRef.current?.push?.(`Could not prepare the report. ${err?.message || ''}`.trim(), 'bad');
        doneRef.current?.();
      }
    })();
    return () => { cancelled = true; };
  }, [accidentId]);

  useEffect(() => {
    if (!acc) return undefined;
    let cancelled = false;
    let finished = false;
    const mq = window.matchMedia ? window.matchMedia('print') : null;

    const finish = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('afterprint', finish);
      mq?.removeEventListener?.('change', onMq);
      document.body.classList.remove(BODY_CLASS);
      doneRef.current?.();
    };
    function onMq(e) { if (!e.matches) finish(); }

    (async () => {
      document.body.classList.add(BODY_CLASS);
      if (rootRef.current) await imagesReady(rootRef.current);
      // Let React swap any failed image for its "file missing" placeholder before printing. (Timer, not
      // requestAnimationFrame: background tabs never run animation frames.)
      await new Promise((r) => setTimeout(r, 120));
      if (cancelled) return;
      window.addEventListener('afterprint', finish);
      mq?.addEventListener?.('change', onMq);
      window.print();
    })();

    return () => {
      cancelled = true;
      window.removeEventListener('afterprint', finish);
      mq?.removeEventListener?.('change', onMq);
      document.body.classList.remove(BODY_CLASS);
    };
  }, [acc]);

  if (!acc) return null;
  return createPortal(
    <div className="rp-root" ref={rootRef} aria-hidden="true">
      <IncidentReport acc={acc} generatedAt={generatedAt} />
    </div>,
    document.body
  );
}
