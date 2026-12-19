import React, { useState } from 'react';
import { FlaskConical, Printer, HardDrive, Cpu, FileClock, WifiOff } from 'lucide-react';
import { incidentState, incidentTitle, isDemo, timeAgo } from '../../utils/labels';
import ActionPanel from './ActionPanel';
import SeverityPanel from './SeverityPanel';
import TelemetryPanel from './TelemetryPanel';
import LocationPanel from './LocationPanel';
import CommsPanel from './CommsPanel';
import EvidencePanel from './EvidencePanel';
import HospitalsPanel from './HospitalsPanel';
import ResponseTimeline from './ResponseTimeline';
import AccessPanel from './AccessPanel';
import { useHospitals, useIncidentDetail } from './useIncidentDetail';
import { fullStamp, num, severityBadgeMeta, sourceInfo } from './model';

/**
 * The selected incident: heading, next step, severity assessment, then location, communication,
 * facilities, evidence, telemetry and the response timeline.
 */
export default function IncidentWorkspace({ acc, ctx, note, onNote }) {
  const active = acc.status === 'ACTIVE';
  const { detail, failed, reload } = useIncidentDetail(acc.id, active);
  const [facilityOverride, setFacilityOverride] = useState({ id: null, type: null });
  const defaultFacility = acc.recommended_facility_type || 'hospital';
  const facilityType = facilityOverride.id === acc.id && facilityOverride.type ? facilityOverride.type : defaultFacility;
  const hospitals = useHospitals(acc.id, facilityType);

  const state = incidentState(acc);
  const sevBadge = severityBadgeMeta(acc);
  const src = sourceInfo(acc);
  const demo = isDemo(acc);
  const g = num(acc.accel_g, 1);
  const SrcIcon = src.key === 'sim' ? FlaskConical : src.key === 'legacy' ? FileClock : Cpu;
  const images = acc.images || detail?.images || [];
  const timeline = detail ? detail.timeline : null;

  return (
    <div className="em-work-inner">
      <header className="em-head">
        <div className="em-head-top">
          <div className="em-head-ids">
            <span className="em-id id">{acc.incident_id || `#${acc.id}`}</span>
            <span className={`pill ${state.tone}`}><span className="dot" aria-hidden="true" />{state.label}</span>
            {sevBadge.key !== 'unassessed' && (
              <span className={`pill ${sevBadge.tone}`}>{sevBadge.label}</span>
            )}
            {demo
              ? <span className="pill demo"><FlaskConical size={12} aria-hidden="true" /> Demo incident</span>
              : <span className="pill"><SrcIcon size={12} aria-hidden="true" /> {src.short}</span>}
          </div>
          <div className="em-head-tools no-print">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => ctx.openIncident(acc.id, 'blackbox')}>
              <HardDrive size={14} aria-hidden="true" /> Black box
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => ctx.handlers.printReport(acc.id)}>
              <Printer size={14} aria-hidden="true" /> Print incident report
            </button>
          </div>
        </div>
        <h2 className="em-title-h">{incidentTitle(acc)}</h2>
        <dl className="em-head-meta">
          <div>
            <dt>Detected</dt>
            <dd><span className="id num">{fullStamp(acc.timestamp)}</span>{active && <span className="em-ago-line">{timeAgo(acc.timestamp, ctx.nowMs)}</span>}</dd>
          </div>
          <div><dt>Motorcycle</dt><dd className="id">{acc.vehicle_id || 'Unknown'}</dd></div>
          <div><dt>Device</dt><dd className="id">{acc.device_id || 'Unknown'}</dd></div>
          <div><dt>Peak impact</dt><dd className="id num">{g ? `${g} g` : 'Not recorded'}</dd></div>
        </dl>
      </header>

      {failed && ctx.backendOnline && (
        <div className="banner warn" role="status">
          <WifiOff size={16} aria-hidden="true" />
          <span>The timeline is not refreshing right now. Showing the last information received.</span>
        </div>
      )}

      <div className="em-actions no-print">
        <ActionPanel
          acc={acc}
          ctx={ctx}
          note={note}
          onNote={onNote}
          afterAction={reload}
          serverReceivedAtMs={ctx.stats?._receivedAtMs}
        />
      </div>

      <div className="em-grid">
        <div className="em-sev-wrap">
          <SeverityPanel acc={acc} detail={detail} ctx={ctx} onUpdated={reload} />
        </div>
        <div className="em-pair">
          <LocationPanel acc={acc} />
          <CommsPanel acc={acc} afterCheck={() => { ctx.handlers.refresh(true); return reload(); }} disabled={ctx.busy || !ctx.backendOnline} />
        </div>
        <div className="em-cols">
          <div className="em-col">
            <div className="em-o1">
              <EvidencePanel
                acc={acc}
                images={images}
                onOpen={ctx.handlers.openImage}
                disabled={!ctx.backendOnline}
                onUploaded={() => Promise.all([ctx.handlers.refresh(true), reload()])}
              />
            </div>
            <div className="em-o2"><TelemetryPanel acc={acc} /></div>
            <div className="em-o4">
              <HospitalsPanel
                acc={acc}
                hospitals={hospitals.data}
                loading={hospitals.loading}
                facilityType={facilityType}
                onTypeChange={(type) => setFacilityOverride({ id: acc.id, type })}
                onRefresh={() => hospitals.reload(facilityType)}
              />
            </div>
            {!ctx.isRemote && <div className="em-o5 no-print"><AccessPanel key={acc.id} acc={acc} disabled={!ctx.backendOnline} /></div>}
          </div>
          <div className="em-col">
            <div className="em-o3"><ResponseTimeline acc={acc} timeline={timeline} images={images} loading={!detail && !failed} /></div>
          </div>
        </div>
      </div>
    </div>
  );
}
