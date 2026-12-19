// Small display helpers for the device monitoring screen.

/** "42 s", "7 min", "3 h 05 min", "2 d". Returns null when the age is unknown. */
export function ageText(seconds) {
  if (seconds == null || Number.isNaN(Number(seconds))) return null;
  const s = Math.max(0, Math.round(Number(seconds)));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${String(m % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} d`;
}

/** Clock time from a millisecond epoch (24 h, local). */
export function clockFromMs(ms) {
  if (ms == null) return null;
  return new Date(ms).toLocaleTimeString('en-IN', { hour12: false });
}

/** Device uptime in a short form. The value belongs to the last heartbeat; it is not ticked forward. */
export function uptimeText(ms) {
  if (ms == null || Number.isNaN(Number(ms))) return null;
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  if (total < 60) return `${total} s`;
  const min = Math.floor(total / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ${String(min % 60).padStart(2, '0')} min`;
  return `${Math.floor(h / 24)} d ${h % 24} h`;
}

/** Hide the pairing token in anything that is rendered as text. Copy and open use the real value. */
export function maskPairingLink(url) {
  return String(url || '').replace(/([?&]token=)[^&#\s]+/gi, '$1••••••••');
}

/** Show only the start and end of a share link, for example https://host/i/abcd…wxyz. */
export function maskShareLink(url) {
  return String(url || '').replace(/(\/i\/)([A-Za-z0-9_-]{8,})/g, (_, p, t) => `${p}${t.slice(0, 4)}…${t.slice(-4)}`);
}

export function isHttpsUrl(value) {
  try {
    return new URL(String(value).trim()).protocol === 'https:';
  } catch {
    return false;
  }
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
