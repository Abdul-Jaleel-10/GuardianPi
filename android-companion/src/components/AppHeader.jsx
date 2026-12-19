import React from 'react';
import { CircleCheck, CircleAlert, LoaderCircle, Circle } from 'lucide-react';
import Logo from './Brand';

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
      <Logo size={34} />
      {chip && (
        <span className={`chip chip-${chip.tone}`}>
          <Icon size={16} aria-hidden="true" className={chip.tone === 'info' ? 'spin' : undefined} />
          {chip.label}
        </span>
      )}
    </header>
  );
}
