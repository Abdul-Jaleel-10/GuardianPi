import { useEffect } from 'react';

// Placeholder. The Black Box work replaces this with the printable A4 incident report.
export default function PrintHost({ onDone }) {
  useEffect(() => { onDone?.(); }, [onDone]);
  return null;
}
