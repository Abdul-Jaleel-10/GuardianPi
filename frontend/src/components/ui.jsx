import React, { useEffect, useRef } from 'react';
import { X, AlertTriangle, Info, CheckCircle2, ShieldAlert } from 'lucide-react';

export function Pill({ tone = '', dot = false, children, title }) {
  return (
    <span className={`pill ${tone}`} title={title}>
      {dot && <span className="dot" aria-hidden="true" />}
      {children}
    </span>
  );
}

const BANNER_ICON = { info: Info, warn: AlertTriangle, bad: AlertTriangle, ok: CheckCircle2, '': Info };

export function Banner({ tone = '', icon, children, className = '', style }) {
  const Icon = icon === false ? null : icon || BANNER_ICON[tone] || Info;
  return (
    <div className={`banner ${tone} ${className}`} role={tone === 'bad' ? 'alert' : undefined} style={style}>
      {Icon && <Icon size={18} aria-hidden="true" />}
      <div style={{ minWidth: 0 }}>{children}</div>
    </div>
  );
}

export function Empty({ icon: Icon, title, children, tone = 'ok', action }) {
  return (
    <div className="empty">
      {Icon && (
        <span className={`empty-icon ${tone === 'ok' ? '' : 'neutral'}`}>
          <Icon size={26} aria-hidden="true" />
        </span>
      )}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action && <div style={{ marginTop: 16 }}>{action}</div>}
    </div>
  );
}

export function Brand({ small = false }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true">
        <ShieldAlert size={small ? 16 : 18} />
      </span>
      GuardianPi
    </span>
  );
}

export function Dialog({ title, onClose, children, footer, labelledBy = 'dlg-title', className = '', dismissible = true }) {
  const ref = useRef(null);
  useEffect(() => {
    const prev = document.activeElement;
    const first = ref.current?.querySelector('[data-autofocus]') || ref.current?.querySelector('button, input, a[href]');
    first?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissible && onClose) onClose();
      if (e.key === 'Tab' && ref.current) {
        const f = ref.current.querySelectorAll('button:not(:disabled), input, select, textarea, a[href]');
        if (!f.length) return;
        const a = f[0];
        const b = f[f.length - 1];
        if (e.shiftKey && document.activeElement === a) { e.preventDefault(); b.focus(); }
        else if (!e.shiftKey && document.activeElement === b) { e.preventDefault(); a.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); prev?.focus?.(); };
  }, [onClose, dismissible]);

  return (
    <div className="scrim" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && dismissible && onClose) onClose(); }}>
      <div ref={ref} className={`dialog ${className}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy}>
        <div className="dialog-head">
          <h2 id={labelledBy} style={{ fontSize: '1.2rem' }}>{title}</h2>
          {onClose && dismissible && (
            <button type="button" className="btn btn-icon" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="dialog-body">{children}</div>
        {footer && <div className="dialog-foot">{footer}</div>}
      </div>
    </div>
  );
}
