import { Radio, Archive, Settings2, ScrollText } from 'lucide-react';

export const NAV = [
  { id: 'live', label: 'Live', path: '/dashboard', icon: Radio },
  { id: 'incidents', label: 'Incidents', path: '/history', icon: Archive },
  { id: 'setup', label: 'Setup', path: '/monitoring', icon: Settings2 },
  { id: 'activity', label: 'Activity', path: '/dashboard?view=activity', icon: ScrollText }
];
