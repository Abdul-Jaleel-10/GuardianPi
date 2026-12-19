import React, { useRef, useState } from 'react';
import {
  Activity, AlertTriangle, Building2, ChevronDown, ChevronUp,
  RefreshCw, ShieldAlert, ShieldCheck, Upload, Zap
} from 'lucide-react';
import {
  analyzeIncidentSeverity, overrideIncidentSeverity, uploadIncidentPhoto
} from '../../services/api';
import { useToast } from '../useToast';
import { fullStamp, severityBadgeMeta } from './model';

const ACTION_META = {
  EMERGENCY_HOSPITAL: {
    label: 'Emergency hospital / Ambulance',
    hint: 'Immediate emergency medical care is recommended.'
  },
  TRAUMA_CLINIC: {
    label: 'Trauma clinic / Urgent care',
    hint: 'Prompt medical assessment recommended; hospitals and police tabs remain available.'
  },
  POLICE_STATION: {
    label: 'Police station / Minor report',
    hint: 'Appears minor property or roadside incident; contact a clinic or hospital if any injury is suspected.'
  }
};

/**
 * Photo + sensor AI severity triage panel.
 * Supports safe 2-tier model (MEDIUM | HIGH), later photo uploads, manual re-analysis,
 * and operator overrides (never allows LOW suppression).
 */
export default function SeverityPanel({ acc, detail, ctx, onUpdated }) {
  const toast = useToast();
  const fileRef = useRef(null);
  const [working, setWorking] = useState('');
  const [showOverride, setShowOverride] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [overrideNote, setOverrideNote] = useState('');
  const [overrideLevel, setOverrideLevel] = useState('HIGH');
  const [overrideAction, setOverrideAction] = useState('TRAUMA_CLINIC');

  const offline = !ctx.backendOnline;
  const disabled = offline || Boolean(working);
  const badge = severityBadgeMeta(acc);
  const level = String(acc.severity_level || 'UNASSESSED').toUpperCase();
  const actionMeta = ACTION_META[acc.recommended_action] || (level === 'MEDIUM' ? ACTION_META.TRAUMA_CLINIC : ACTION_META.EMERGENCY_HOSPITAL);
  const fastTracked = acc.severity_policy_applied === 'HIGH_FAST_TRACK_SOS';
  const floorApplied = Boolean(acc.severity_sensor_floor_applied);
  const history = Array.isArray(detail?.severity_assessments) ? detail.severity_assessments : [];
  const latest = history[0] || null;
  const clues = Array.isArray(latest?.findings?.visual_clues) ? latest.findings.visual_clues : [];
  const uncertainties = Array.isArray(latest?.findings?.uncertainties) ? latest.findings.uncertainties : [];
  const confPct = acc.severity_confidence != null && Number.isFinite(Number(acc.severity_confidence))
    ? `${Math.round(Number(acc.severity_confidence) * 100)}%`
    : null;
  const hasImages = (acc.images?.length ?? acc.images_count ?? 0) > 0;

  const afterChange = async () => {
    await Promise.all([
      ctx.handlers.refresh(true),
      onUpdated ? onUpdated() : Promise.resolve()
    ]);
  };

  const handleUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setWorking('upload');
    try {
      const res = await uploadIncidentPhoto(acc.id, file);
      toast?.push?.(
        res.reanalysis_triggered
          ? 'Photo uploaded. Running severity check…'
          : 'Photo uploaded.',
        'ok'
      );
      await afterChange();
    } catch (err) {
      toast?.push?.(err.message || 'Could not upload photo.', 'bad');
    } finally {
      setWorking('');
    }
  };

  const handleReanalyze = async () => {
    setWorking('analyze');
    try {
      await analyzeIncidentSeverity(acc.id);
      toast?.push?.('Severity analysis updated.', 'ok');
      await afterChange();
    } catch (err) {
      toast?.push?.(err.message || 'Could not run severity analysis.', 'bad');
    } finally {
      setWorking('');
    }
  };

  const handleOverride = async (e) => {
    e.preventDefault();
    setWorking('override');
    try {
      const action = overrideLevel === 'MEDIUM' ? overrideAction : 'EMERGENCY_HOSPITAL';
      const res = await overrideIncidentSeverity(acc.id, overrideLevel, overrideNote, action);
      toast?.push?.(
        res.fast_tracked
          ? 'Severity set to HIGH — emergency alert dispatched immediately.'
          : `Severity updated to ${overrideLevel}.`,
        'ok'
      );
      setShowOverride(false);
      setOverrideNote('');
      await afterChange();
    } catch (err) {
      toast?.push?.(err.message || 'Could not override severity.', 'bad');
    } finally {
      setWorking('');
    }
  };

  const BadgeIcon = level === 'HIGH' || level === 'FAILED_FALLBACK'
    ? ShieldAlert
    : level === 'MEDIUM'
      ? AlertTriangle
      : ShieldCheck;

  return (
    <section className="em-sec em-sev-card" aria-labelledby="em-sev-title">
      <div className="em-sec-head">
        <h3 id="em-sev-title"><Activity size={15} aria-hidden="true" /> Severity assessment</h3>
        <span className={`pill ${badge.tone}`}>
          <BadgeIcon size={12} aria-hidden="true" /> {badge.label}
        </span>
      </div>

      {fastTracked && (
        <div className="banner bad em-sev-banner" role="status">
          <Zap size={15} aria-hidden="true" />
          <span>HIGH severity skipped the remaining 15-second cancel window and dispatched the alert immediately.</span>
        </div>
      )}

      {floorApplied && (
        <div className="banner warn em-sev-banner" role="status">
          <AlertTriangle size={15} aria-hidden="true" />
          <span>Sensor safety floor enforced HIGH severity due to extreme impact force.</span>
        </div>
      )}

      {acc.severity_stale && (
        <div className="banner info em-sev-banner" role="status">
          <RefreshCw size={14} aria-hidden="true" />
          <span>New photo(s) were added after the last check. Re-analyze to update severity.</span>
        </div>
      )}

      <div className="em-sev-body">
        <div className="em-sev-decision">
          <Building2 size={16} aria-hidden="true" />
          <div>
            <b>Recommended: {level === 'UNASSESSED' || level === 'PENDING' ? 'Emergency hospital (default until assessed)' : actionMeta.label}</b>
            <p className="hint">{actionMeta.hint} GuardianPi never dispatches services automatically.</p>
          </div>
        </div>

        {acc.severity_summary ? (
          <p className="em-sev-summary">{acc.severity_summary}</p>
        ) : (
          <p className="hint">
            {level === 'PENDING'
              ? 'Evaluating crash photos and sensor readings…'
              : hasImages
                ? 'No severity assessment has run yet. Run one now to classify this incident as MEDIUM or HIGH.'
                : 'No photos attached yet. Upload a scene photo to run severity detection (fail-safe defaults to HIGH).'}
          </p>
        )}

        {(confPct || acc.severity_model || acc.severity_analyzed_at) && (
          <div className="em-sev-meta">
            {confPct && <span>Confidence: <b className="num">{confPct}</b></span>}
            {acc.severity_model && <span className="id">{acc.severity_model}</span>}
            {acc.severity_source === 'OPERATOR_OVERRIDE' && <span className="pill">Manual override</span>}
            {acc.severity_source === 'FAIL_SAFE_FALLBACK' && <span className="pill bad">Fail-safe</span>}
            {acc.severity_analyzed_at && <span className="id num">{fullStamp(acc.severity_analyzed_at)}</span>}
          </div>
        )}

        {(clues.length > 0 || uncertainties.length > 0) && (
          <div className="em-sev-clues">
            {clues.length > 0 && <div><span className="hint">Visual clues: </span>{clues.join(' · ')}</div>}
            {uncertainties.length > 0 && <div><span className="hint">Notes / limits: </span>{uncertainties.join(' · ')}</div>}
          </div>
        )}

        <div className="em-sev-actions no-print">
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            onChange={handleUpload}
          />
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={disabled}
            onClick={() => fileRef.current?.click()}
          >
            <Upload size={13} aria-hidden="true" />
            {working === 'upload' ? 'Uploading…' : 'Upload later photo'}
          </button>
          <button
            type="button"
            className={`btn btn-sm ${acc.severity_stale ? 'btn-primary' : 'btn-secondary'}`}
            disabled={disabled || !hasImages}
            onClick={handleReanalyze}
          >
            <RefreshCw size={13} aria-hidden="true" className={working === 'analyze' ? 'spin' : ''} />
            {working === 'analyze' ? 'Analyzing…' : 'Re-analyze severity'}
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            disabled={disabled}
            onClick={() => setShowOverride((v) => !v)}
          >
            Override severity
          </button>
        </div>

        {showOverride && (
          <form className="em-sev-override no-print" onSubmit={handleOverride}>
            <div className="em-sev-override-row">
              <label>
                <span className="hint">Severity level</span>
                <select className="select" value={overrideLevel} onChange={(e) => setOverrideLevel(e.target.value)}>
                  <option value="HIGH">HIGH — Emergency hospital / skip wait</option>
                  <option value="MEDIUM">MEDIUM — Clinic or police check</option>
                </select>
              </label>
              {overrideLevel === 'MEDIUM' && (
                <label>
                  <span className="hint">Recommended response</span>
                  <select className="select" value={overrideAction} onChange={(e) => setOverrideAction(e.target.value)}>
                    <option value="TRAUMA_CLINIC">Trauma clinic</option>
                    <option value="POLICE_STATION">Police station (minor report)</option>
                  </select>
                </label>
              )}
            </div>
            <label>
              <span className="hint">Reason (optional, saved to audit log)</span>
              <input
                type="text"
                className="input"
                value={overrideNote}
                onChange={(e) => setOverrideNote(e.target.value)}
                placeholder="e.g., Rider confirmed bike tipped while parked"
                maxLength={200}
              />
            </label>
            <div className="em-sev-actions">
              <button type="submit" className="btn btn-primary btn-sm" disabled={disabled}>
                {working === 'override' ? 'Saving…' : 'Save override'}
              </button>
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowOverride(false)}>
                Cancel
              </button>
            </div>
          </form>
        )}

        {history.length > 0 && (
          <div className="em-sev-history-wrap">
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => setShowHistory((v) => !v)}
              aria-expanded={showHistory}
            >
              {showHistory ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
              Assessment history ({history.length})
            </button>
            {showHistory && (
              <ul className="em-sev-history">
                {history.map((item) => (
                  <li key={item.id}>
                    <span className={`pill ${item.severity_level === 'HIGH' || item.severity_level === 'FAILED_FALLBACK' ? 'bad' : 'warn'}`}>
                      {item.severity_level === 'FAILED_FALLBACK' ? 'HIGH*' : item.severity_level}
                    </span>
                    <span className="em-sev-hist-text">
                      {item.summary || item.recommended_action}
                      <span className="hint"> · {item.source} · {fullStamp(item.created_at)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
