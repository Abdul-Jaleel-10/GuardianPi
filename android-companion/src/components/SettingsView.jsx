import React from 'react';
import {
  BatteryCharging,
  ExternalLink,
  Link2,
  MapPin,
  PhoneCall,
  TriangleAlert,
  Wrench
} from 'lucide-react';
import ConnectionForm from './ConnectionForm';
import { formatMasked, permissionWords, simWords } from '../utils/plainLanguage';

function SectionHead({ id, Icon, title }) {
  return (
    <div className="section-head">
      <span className="section-icon" aria-hidden="true">
        <Icon size={20} />
      </span>
      <h2 id={id} tabIndex={-1}>
        {title}
      </h2>
    </div>
  );
}

function Item({ label, value, children }) {
  return (
    <div className="item">
      <div className="item-text">
        <div className="item-label">{label}</div>
        <div className="item-value">{value}</div>
      </div>
      {children}
    </div>
  );
}

function Tech({ label, value }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value === undefined || value === null || value === '' ? '\u2014' : String(value)}</dd>
    </>
  );
}

export default function SettingsView({ connection, chipLabel, location, call, tech }) {
  const masked = formatMasked(call.maskedContact);
  const locationAllowed = location.permissionState === 'granted';

  return (
    <div className="page">
      <h1 className="page-title">Settings</h1>

      <section className="section" id="section-connection" aria-labelledby="h-connection">
        <SectionHead id="h-connection" Icon={Link2} title="Connection and pairing" />
        <p className="section-note">
          Status: <strong>{chipLabel}</strong>
        </p>
        <ConnectionForm idPrefix="settings" {...connection} />
      </section>

      <section className="section" id="section-location" aria-labelledby="h-location">
        <SectionHead id="h-location" Icon={MapPin} title="Location" />
        <Item label="Permission" value={permissionWords(location.permissionState)} />
        {!locationAllowed && (
          <>
            <button type="button" className="btn btn-secondary btn-block" onClick={location.onAllow}>
              Allow location
            </button>
            <p className="hint">This also starts safety monitoring.</p>
          </>
        )}
      </section>

      <section className="section" id="section-call" aria-labelledby="h-call">
        <SectionHead id="h-call" Icon={PhoneCall} title="Emergency call" />

        <button
          type="button"
          role="switch"
          aria-checked={call.autoCallEnabled}
          className="switch-row"
          onClick={call.onToggleAutoCall}
        >
          <span className="switch-text">
            <span className="switch-label">Call my emergency contact</span>
            <span className="switch-desc">
              If a crash isn&apos;t cancelled, GuardianPi calls them from this phone&apos;s SIM.
            </span>
          </span>
          <span className="switch-state">{call.autoCallEnabled ? 'On' : 'Off'}</span>
          <span className="switch-track" aria-hidden="true">
            <span className="switch-thumb" />
          </span>
        </button>

        <Item label="Emergency contact" value={masked || 'Not set'} />
        <Item label="Phone permission" value={permissionWords(call.callPermission)}>
          <button type="button" className="btn btn-secondary btn-sm" onClick={call.onRequestPermission}>
            Allow phone calls
          </button>
        </Item>
        <Item label="SIM card" value={simWords(call.capabilities)} />

        {call.callErrorText && (
          <p className="notice danger" role="alert">
            <TriangleAlert size={20} aria-hidden="true" />
            <span>{call.callErrorText}</span>
          </p>
        )}

        <div className="test-call">
          <button
            type="button"
            className="btn btn-danger-outline btn-block"
            disabled={call.testCallDisabled}
            onClick={call.onOpenTestCall}
          >
            <PhoneCall size={20} aria-hidden="true" />
            Make a test call
          </button>
          <p className="hint">
            {!call.nativeAndroid
              ? 'Test calls work in the GuardianPi Android app.'
              : !call.contactConfigured
                ? 'Set an emergency contact on the dashboard first.'
                : `This places a real call to ${masked || 'your emergency contact'}.`}
          </p>
        </div>
      </section>

      <section className="section" id="section-battery" aria-labelledby="h-battery">
        <SectionHead id="h-battery" Icon={BatteryCharging} title="Battery" />
        {call.nativeAndroid ? (
          <>
            <Item label="Battery use" value={call.batteryUnrestricted ? 'Unrestricted' : 'Limited'}>
              <button type="button" className="btn btn-secondary btn-sm" onClick={call.onOpenBattery}>
                Battery settings
              </button>
            </Item>
            <p className="hint">
              Set GuardianPi to unrestricted so Android doesn&apos;t pause it while you ride.
            </p>
          </>
        ) : (
          <p className="hint">Battery settings are available in the GuardianPi Android app.</p>
        )}
      </section>

      <details className="details">
        <summary>
          <Wrench size={18} aria-hidden="true" />
          Advanced technical details
        </summary>
        <dl className="kv">
          <Tech label="Running in" value={tech.runningIn} />
          <Tech label="Monitoring service" value={tech.serviceMode} />
          <Tech label="Service state" value={tech.serviceState} />
          <Tech label="Call check interval" value={tech.pollInterval} />
          <Tech label="GPS state" value={tech.gpsStatus} />
          <Tech label="Device ID" value={tech.deviceId} />
          <Tech label="Vehicle ID" value={tech.vehicleId} />
          <Tech label="Last sync" value={tech.lastSync} />
          <Tech label="Latitude" value={tech.latitude} />
          <Tech label="Longitude" value={tech.longitude} />
          <Tech label="Accuracy" value={tech.accuracy} />
          <Tech label="Last fix" value={tech.lastFix} />
          <Tech label="Call status" value={tech.callStateText} />
          <Tech label="SIM state" value={tech.simState} />
          <Tech label="Call permission" value={tech.callPermission} />
          <Tech label="Location error" value={tech.gpsError} />
          <Tech label="Service error" value={tech.monitoringError} />
          <Tech label="Call error" value={tech.callError} />
          <Tech label="Connection error" value={tech.pairMessage} />
          <Tech label="Last call request" value={tech.lastCallRequestId} />
          <Tech label="Last call incident" value={tech.lastCallIncidentId} />
          <Tech label="Last call result" value={tech.lastCallStatus} />
        </dl>
        {tech.mapsUrl && (
          <a className="btn btn-secondary btn-block" href={tech.mapsUrl} target="_blank" rel="noopener noreferrer">
            Open location in Maps
            <ExternalLink size={18} aria-hidden="true" />
          </a>
        )}
      </details>
    </div>
  );
}
