import React, { useRef, useState } from 'react';
import { Check, Share2 } from 'lucide-react';

/**
 * Shares a Maps link for the rider's position. Uses the phone's share sheet when there is one,
 * otherwise copies the link. Browser APIs are only touched inside the click handler.
 */
export default function ShareLocationButton({ url, className = 'btn btn-secondary btn-block' }) {
  const [canShare] = useState(() => typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  const [note, setNote] = useState('');
  const timer = useRef(null);

  const flash = (text) => {
    setNote(text);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setNote(''), 3500);
  };

  const onClick = async () => {
    try {
      if (canShare) {
        await navigator.share({ title: 'Motorcycle accident location', text: 'Motorcycle accident location (GuardianPi)', url });
        return;
      }
      await navigator.clipboard.writeText(url);
      flash('Link copied. Paste it into a message.');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      flash('Could not share from here. Use Open in Maps, then share from Maps.');
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={onClick}>
        {note.startsWith('Link copied') ? <Check size={18} aria-hidden="true" /> : <Share2 size={18} aria-hidden="true" />}
        {canShare ? 'Share location' : 'Copy location link'}
      </button>
      <span className="si-share-note" role="status" aria-live="polite">{note}</span>
    </>
  );
}
