import React from 'react';
import { ShieldCheck, CircleCheck, CircleAlert, LoaderCircle, Circle } from 'lucide-react';

const CHIP_ICON = {
  ok: CircleCheck,
  danger: CircleAlert,
  info: LoaderCircle,
  neutral: Circle
};

export default function AppHeader({ chip }) {
  const Icon = chip ? CHIP_ICON[chip.tone] || Circle : null;
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark" aria-hidden="true">
          <ShieldCheck size={22} />
        </span>
        <span className="brand-name">GuardianPi</span>
      </div>
      {chip && (
        <span className={`chip chip-${chip.tone}`}>
          <Icon size={16} aria-hidden="true" className={chip.tone === 'info' ? 'spin' : undefined} />
          {chip.label}
        </span>
      )}
    </header>
  );
}
