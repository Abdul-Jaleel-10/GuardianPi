import { LayoutDashboard, Siren, HardDrive, History, Cpu, ScrollText, Info } from 'lucide-react';

// Paths: the remote gateway only serves a fixed list of page paths (/dashboard, /emergency,
// /blackbox, /history, /monitoring, /about, ...). Activity has no path of its own there,
// so it lives on /dashboard?view=activity. Legacy /logs still opens Activity.
export const NAV_GROUPS = [
  {
    id: 'workspace',
    label: 'Workspace',
    items: [
      { id: 'overview', label: 'Overview', path: '/dashboard', icon: LayoutDashboard },
      { id: 'emergency', label: 'Emergency Response', path: '/emergency', icon: Siren },
      { id: 'blackbox', label: 'Digital Black Box', path: '/blackbox', icon: HardDrive },
      { id: 'history', label: 'Incident History', path: '/history', icon: History }
    ]
  },
  {
    id: 'system',
    label: 'System',
    items: [
      { id: 'devices', label: 'Device Monitoring', path: '/monitoring', icon: Cpu },
      { id: 'activity', label: 'System Activity', path: '/dashboard?view=activity', icon: ScrollText }
    ]
  },
  {
    id: 'information',
    label: 'Information',
    items: [{ id: 'about', label: 'About GuardianPi', path: '/about', icon: Info }]
  }
];

export const NAV = NAV_GROUPS.flatMap((g) => g.items.map((i) => ({ ...i, group: g.label })));

export function pageFromLocation(pathname, search = '') {
  if (pathname === '/emergency') return 'emergency';
  if (pathname === '/blackbox') return 'blackbox';
  if (pathname === '/history') return 'history';
  if (pathname === '/monitoring') return 'devices';
  if (pathname === '/about') return 'about';
  if (pathname === '/logs') return 'activity';
  if (new URLSearchParams(search).get('view') === 'activity') return 'activity';
  return 'overview';
}
