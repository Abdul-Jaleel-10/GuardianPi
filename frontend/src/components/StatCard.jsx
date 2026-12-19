import React from 'react';

export default function StatCard({ title, value, subtext, icon: Icon, color = 'red' }) {
  return (
    <div className="stat-card">
      <div className={`stat-card-accent ${color}`}></div>
      <div className="stat-info">
        <span className="stat-title">{title}</span>
        <span className={`stat-value ${color === 'green' ? 'green' : ''}`}>
          {value}
        </span>
        {subtext && <span className="stat-subtext">{subtext}</span>}
      </div>
      <div className={`stat-icon-wrapper ${color}`}>
        {Icon && <Icon size={24} />}
      </div>
    </div>
  );
}
