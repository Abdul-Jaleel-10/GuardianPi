import { useSyncExternalStore } from 'react';

export const THEMES = [
  { id: 'graphite', label: 'Graphite', colors: ['#17212e', '#b8924a'], lightSidebar: false, themeColor: '#ffffff' },
  { id: 'heritage', label: 'Heritage', colors: ['#0f2038', '#c9a45c'], lightSidebar: false, themeColor: '#fffdf9' },
  { id: 'precision', label: 'Precision', colors: ['#f4f4f5', '#18181b'], lightSidebar: true, themeColor: '#ffffff' },
  { id: 'night', label: 'Night', colors: ['#080d13', '#3f7df0'], lightSidebar: false, themeColor: '#131b26' }
];

const KEY = 'gp.theme';
const listeners = new Set();
const valid = (id) => THEMES.some((t) => t.id === id);

function read() {
  try {
    const fromUrl = new URLSearchParams(window.location.search).get('theme');
    if (valid(fromUrl)) { localStorage.setItem(KEY, fromUrl); return fromUrl; }
    const saved = localStorage.getItem(KEY);
    if (valid(saved)) return saved;
  } catch { /* storage may be unavailable */ }
  return 'graphite';
}

let current = 'graphite';

export function applyTheme(id) {
  current = valid(id) ? id : 'graphite';
  document.documentElement.dataset.theme = current;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEMES.find((t) => t.id === current).themeColor);
  try { localStorage.setItem(KEY, current); } catch { /* ignore */ }
  listeners.forEach((l) => l());
}

export function initTheme() {
  applyTheme(read());
}

export function useTheme() {
  const id = useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb); }, () => current, () => 'graphite');
  return { id, meta: THEMES.find((t) => t.id === id), set: applyTheme };
}
