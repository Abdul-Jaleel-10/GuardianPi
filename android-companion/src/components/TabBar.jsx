import React from 'react';
import { ShieldCheck, Settings } from 'lucide-react';

const TABS = [
  { id: 'status', label: 'Status', Icon: ShieldCheck },
  { id: 'settings', label: 'Settings', Icon: Settings }
];

export default function TabBar({ view, onChange }) {
  return (
    <nav className="tabbar" aria-label="Main">
      {TABS.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className="tab"
          aria-current={view === id ? 'page' : undefined}
          onClick={() => onChange(id)}
        >
          <Icon size={24} aria-hidden="true" />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}
