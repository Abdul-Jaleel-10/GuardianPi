import React, { useState } from 'react';
import {
  Cpu,
  Server,
  Camera,
  Activity,
  Wifi,
  Clock,
  Volume2,
  Upload,
  Info,
  Navigation,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  Globe,
  Link2
} from 'lucide-react';
import { evaluateLiveDeviceSnapshot, formatRelativeAge, getRssiQuality } from '../utils/formatters';
import {
  savePublicBaseUrl,
  checkPublicBaseUrl,
  generateTestShareLink
} from '../services/api';

function AvailabilityBadge({ value }) {
  if (value === true) {
    return <span className="badge success">Available</span>;
  }
  if (value === false) {
    return <span className="badge danger">Unavailable</span>;
  }
  return <span className="badge muted">Not Reported</span>;
}

export default function DeviceMonitoringPage({
  stats,
  backendOnline = true,
  nowMs = null,
  onRotatePairingToken,
  isRemoteScope = false,
  busy
}) {
  const [tunnelBaseUrl, setTunnelBaseUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [publicUrlInput, setPublicUrlInput] = useState('');
  const [publicUrlBusy, setPublicUrlBusy] = useState(false);
  const [publicUrlNotice, setPublicUrlNotice] = useState(null);
  const [reachabilityState, setReachabilityState] = useState(null);
  const [testShareBusy, setTestShareBusy] = useState(false);
  const [testShareResult, setTestShareResult] = useState(null);
  const [testShareError, setTestShareError] = useState(null);
  const [copiedShareUrl, setCopiedShareUrl] = useState(false);

  const dev = stats?.device_status || {};
  const mob = stats?.mobile_location || {};
  const liveState = evaluateLiveDeviceSnapshot(stats, backendOnline, nowMs);
  const backendConnected = liveState.backendConnected;
  const esp32Online = liveState.esp32Online;
  const threshold = liveState.threshold;
  const secondsSince = liveState.secondsSince;
  const isStale = liveState.esp32Stale;
  const rssiInfo = getRssiQuality(dev.wifi_rssi);
  const mobBadge = liveState.mobBadge;

  const companionPath = mob.companion_path || '/location-companion';
  const cleanedTunnelBase = tunnelBaseUrl.trim().replace(/\/+$/, '');
  const localOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';
  const fullCompanionUrl = `${cleanedTunnelBase || localOrigin}${companionPath}`;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(fullCompanionUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt('Copy the mobile companion URL:', fullCompanionUrl);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {/* Top Connectivity Banner */}
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Cpu size={18} color={esp32Online ? '#10B981' : '#EF4444'} />
              ESP32-CAM Hardware Status
            </div>
            <span className={`badge ${esp32Online ? 'success' : !backendConnected ? 'warning' : isStale ? 'warning' : 'danger'}`}>
              <span className="status-dot" />
              {!backendConnected
                ? 'UNVERIFIED (BACKEND OFFLINE)'
                : esp32Online
                  ? 'ONLINE'
                  : isStale
                    ? 'OFFLINE (STALE HEARTBEAT)'
                    : 'OFFLINE'}
            </span>
          </div>

          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '0.85rem' }}>
            {!backendConnected
              ? `Backend API is unreachable; cached ESP32 telemetry${liveState.lastSyncClock ? ` from ${liveState.lastSyncClock}` : ''} cannot be verified live.`
              : esp32Online
                ? `Active heartbeat received within the ${threshold}-second monitoring threshold.`
                : dev.last_communication
                  ? `No heartbeat received for ${secondsSince ?? '>' + threshold}s (threshold: ${threshold}s). Device is marked offline independently of Flask.`
                  : 'No ESP32 heartbeat or upload has been received yet.'}
          </p>

          <div className="telemetry-grid">
            <div className="telemetry-box">
              <div className="telemetry-label">Device ID</div>
              <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
                {dev.device_id || 'Not Reported'}
              </div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Vehicle ID</div>
              <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
                {dev.vehicle_id || 'Not Reported'}
              </div>
            </div>
            <div className="telemetry-box">
              <div className="telemetry-label">Firmware Version</div>
              <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
                {dev.firmware_version || 'Not Reported'}
              </div>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Server size={18} color={backendConnected ? '#10B981' : '#EF4444'} />
              Flask Backend Connectivity
            </div>
            <span className={`badge ${backendConnected ? 'success' : 'danger'}`}>
              <span className="status-dot" />
              {backendConnected ? 'CONNECTED' : 'UNREACHABLE'}
            </span>
          </div>

          <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)', marginBottom: '0.85rem' }}>
            Flask API reachability is tracked separately from physical ESP32 hardware status so a running server never falsely reports an offline device as online.
          </p>

          <div className="telemetry-grid">
            <div className="telemetry-box">
              <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                <Clock size={12} />
                Last Heartbeat
              </div>
              <div className="telemetry-value" style={{ fontSize: '0.85rem' }}>
                {dev.last_communication || 'Never'}
              </div>
              <div className="telemetry-sub">
                {dev.last_communication ? formatRelativeAge(dev.last_communication) : 'Awaiting heartbeat'}
              </div>
            </div>

            <div className="telemetry-box">
              <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
                <Upload size={12} />
                Last Image Upload
              </div>
              <div className="telemetry-value" style={{ fontSize: '0.85rem' }}>
                {dev.last_image_upload || 'Never'}
              </div>
              <div className="telemetry-sub">
                {dev.last_image_upload ? formatRelativeAge(dev.last_image_upload) : 'No uploads recorded'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Mobile GPS Location Companion Section */}
      <div className="card">
        <div className="card-header">
          <div>
            <div className="card-title">
              <Navigation size={17} color="#38BDF8" />
              Mobile GPS Location Companion
            </div>
            <div className="card-subtitle">
              Paired to {mob.device_id || 'ESP32-CAM-01'} ({mob.vehicle_id || 'TN-01-GP-2027'}) • Max age {mob.max_age_seconds ?? 30}s, max accuracy ±{mob.max_accuracy_meters ?? 100}m
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <span className={`badge ${mobBadge.tone}`}>
              <span className="status-dot" />
              {mobBadge.text}
            </span>
            <a
              href={companionPath}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn-primary btn-sm"
            >
              Open Location Companion
              <ExternalLink size={12} />
            </a>
          </div>
        </div>

        <div className="telemetry-grid" style={{ marginBottom: '0.9rem' }}>
          <div className="telemetry-box">
            <div className="telemetry-label">Sharing Status</div>
            <div style={{ marginTop: '0.35rem' }}>
              <span className={`badge ${mob.sharing_active ? 'success' : 'muted'}`}>
                {mob.sharing_active ? 'Active' : 'Inactive / Stopped'}
              </span>
            </div>
            <div className="telemetry-sub">{mob.reason || 'Awaiting phone GPS'}</div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label">Latest Coordinates</div>
            <div className="telemetry-value" style={{ fontSize: '0.86rem' }}>
              {mob.latitude != null && mob.longitude != null
                ? `${Number(mob.latitude).toFixed(6)}, ${Number(mob.longitude).toFixed(6)}`
                : 'Unavailable'}
            </div>
            <div className="telemetry-sub">
              {liveState.mobIsUsable
                ? 'Used for crash snapshot'
                : !backendConnected
                  ? 'Cached — backend unreachable'
                  : 'Last Known / Unavailable on crash'}
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label">Estimated Accuracy</div>
            <div className="telemetry-value" style={{ fontSize: '0.92rem', color: mob.is_accurate ? '#10B981' : '#F59E0B' }}>
              {mob.accuracy_m != null ? `±${Number(mob.accuracy_m).toFixed(1)} m` : 'N/A'}
            </div>
            <div className="telemetry-sub">
              {mob.accuracy_m != null
                ? (mob.is_accurate ? 'Within 100m threshold' : 'Exceeds 100m threshold')
                : 'No GPS reading'}
            </div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label">Last Update &amp; Freshness</div>
            <div className="telemetry-value" style={{ fontSize: '0.84rem' }}>
              {mob.received_at || 'Never'}
            </div>
            <div className="telemetry-sub">
              {liveState.mobAgeSeconds != null
                ? `${liveState.mobAgeSeconds}s old (${liveState.mobIsFresh ? 'Fresh' : !backendConnected ? 'Cached / Unverified' : 'Stale'})`
                : 'No updates received'}
            </div>
          </div>
        </div>

        {isRemoteScope ? (
          <div className="notice-banner info" style={{ marginTop: '0.25rem', fontSize: '0.78rem' }}>
            <Info size={15} style={{ flexShrink: 0, marginTop: '2px' }} />
            <span>
              Remote Scope B view: pairing tokens, mobile companion pairing URLs, public tunnel configuration, and local test tools are hidden and restricted to the local laptop dashboard.
            </span>
          </div>
        ) : (
        <>
        {/* Mobile Companion URL Builder & Copy */}
        <div
          style={{
            display: 'flex',
            gap: '0.6rem',
            flexWrap: 'wrap',
            alignItems: 'center',
            padding: '0.75rem',
            background: 'var(--bg-input)',
            border: '1px solid var(--border-color)',
            borderRadius: 'var(--radius-sm)'
          }}
        >
          <input
            type="text"
            className="input"
            value={tunnelBaseUrl}
            onChange={(e) => setTunnelBaseUrl(e.target.value)}
            placeholder="Optional HTTPS tunnel base URL (e.g. https://xxxx.lhr.life)"
            style={{ flex: '1 1 260px' }}
          />
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyUrl}>
            {copied ? <Check size={13} color="#10B981" /> : <Copy size={13} />}
            {copied ? 'Copied URL' : 'Copy Mobile Companion URL'}
          </button>
          {onRotatePairingToken && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={onRotatePairingToken}
              title="Invalidate current pairing token and generate a new one"
            >
              <RefreshCw size={13} />
              Rotate Token
            </button>
          )}
        </div>
        <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '0.45rem' }}>
          For mobile GPS, run the restricted companion gateway + HTTPS tunnel and paste the tunnel base URL above before copying to your phone.
        </div>

        {/* Trusted Public Base URL for Emergency SMS Incident Links */}
        <div style={{ marginTop: '0.85rem', paddingTop: '0.8rem', borderTop: '1px solid var(--border-color)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.45rem' }}>
            <div style={{ fontSize: '0.8rem', fontWeight: 600, display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              <Globe size={14} color="#38BDF8" />
              Trusted Public Base URL (for SMS Incident Links)
            </div>
            <span className={`badge ${mob.public_base_url_configured ? 'success' : 'warning'}`}>
              {mob.public_base_url_configured ? 'Public URL Configured' : 'Public URL Not Set'}
            </span>
          </div>

          <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.5rem' }}>
            Saved URL:{' '}
            <span className="mono" style={{ color: 'var(--text-primary)' }}>
              {mob.public_base_url || 'Not configured (SMS will omit incident link and keep Google Maps URL)'}
            </span>
          </div>

          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
            <input
              type="url"
              className="input mono"
              placeholder={mob.public_base_url || tunnelBaseUrl || 'https://your-quick-tunnel.trycloudflare.com'}
              value={publicUrlInput}
              onChange={(e) => setPublicUrlInput(e.target.value)}
              style={{ flex: '1 1 260px', minWidth: 0, fontSize: '0.78rem' }}
            />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={publicUrlBusy}
              onClick={async () => {
                const candidate = (publicUrlInput || tunnelBaseUrl || '').trim();
                setPublicUrlBusy(true);
                setPublicUrlNotice(null);
                try {
                  const res = await savePublicBaseUrl(candidate);
                  setReachabilityState(res.reachability || null);
                  setPublicUrlNotice({
                    tone: res.configured ? 'success' : 'warning',
                    text: res.configured
                      ? `Saved trusted PUBLIC_BASE_URL (${res.public_base_url}).`
                      : 'Cleared PUBLIC_BASE_URL. Emergency SMS will continue without incident links.'
                  });
                } catch (err) {
                  setPublicUrlNotice({ tone: 'danger', text: err.message });
                } finally {
                  setPublicUrlBusy(false);
                }
              }}
            >
              <Link2 size={13} />
              Save Public URL
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={publicUrlBusy}
              onClick={async () => {
                setPublicUrlBusy(true);
                setPublicUrlNotice(null);
                try {
                  const res = await checkPublicBaseUrl();
                  setReachabilityState(res);
                  if (!res.configured) {
                    setPublicUrlNotice({ tone: 'warning', text: 'No PUBLIC_BASE_URL configured yet.' });
                  } else if (res.reachable) {
                    setPublicUrlNotice({ tone: 'success', text: `Gateway reachable at ${res.public_base_url} (HTTP ${res.status_code}).` });
                  } else {
                    setPublicUrlNotice({ tone: 'danger', text: `Reachability check failed: ${res.error || 'Unreachable'}` });
                  }
                } catch (err) {
                  setPublicUrlNotice({ tone: 'danger', text: err.message });
                } finally {
                  setPublicUrlBusy(false);
                }
              }}
            >
              <RefreshCw size={13} />
              Verify Reachability
            </button>
          </div>

          {publicUrlNotice && (
            <div className={`notice-banner ${publicUrlNotice.tone}`} style={{ marginTop: '0.55rem', fontSize: '0.76rem' }}>
              {publicUrlNotice.text}
            </div>
          )}

          {reachabilityState && reachabilityState.configured && !publicUrlNotice && (
            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: '0.35rem' }}>
              Gateway probe: {reachabilityState.reachable ? `Reachable (HTTP ${reachabilityState.status_code})` : `Not reachable (${reachabilityState.error})`}
            </div>
          )}

          {/* Local Credit-Free Incident Share Link Test */}
          <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px dashed var(--border-color)' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-secondary)' }}>
                <strong>Credit-Free Test Link:</strong>{' '}
                {mob.share_link_test_enabled
                  ? 'Generate a scoped incident URL without sending Twilio SMS or placing SIM calls.'
                  : 'Disabled by default. Start Flask with ENABLE_SHARE_LINK_TEST=true or --enable-share-test to generate a test link.'}
              </div>
              {mob.share_link_test_enabled && (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={testShareBusy}
                  onClick={async () => {
                    setTestShareBusy(true);
                    setTestShareError(null);
                    setCopiedShareUrl(false);
                    try {
                      const res = await generateTestShareLink();
                      setTestShareResult(res);
                    } catch (err) {
                      setTestShareError(err.message);
                    } finally {
                      setTestShareBusy(false);
                    }
                  }}
                >
                  <Link2 size={13} />
                  {testShareBusy ? 'Generating...' : 'Generate Test Incident Link'}
                </button>
              )}
            </div>

            {testShareError && (
              <div className="notice-banner danger" style={{ marginTop: '0.5rem', fontSize: '0.75rem' }}>
                {testShareError}
              </div>
            )}

            {testShareResult && (
              <div
                style={{
                  marginTop: '0.55rem',
                  padding: '0.65rem',
                  borderRadius: '0.45rem',
                  border: '1px solid var(--border-color)',
                  background: 'rgba(15, 23, 42, 0.45)',
                  fontSize: '0.76rem'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <span>
                    Incident <strong className="mono">{testShareResult.incident_id}</strong>
                  </span>
                  <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-secondary btn-sm"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(testShareResult.share_url || testShareResult.share_path);
                          setCopiedShareUrl(true);
                          setTimeout(() => setCopiedShareUrl(false), 2500);
                        } catch {
                          setCopiedShareUrl(false);
                        }
                      }}
                    >
                      {copiedShareUrl ? <Check size={12} /> : <Copy size={12} />}
                      {copiedShareUrl ? 'Copied' : 'Copy Link'}
                    </button>
                    <a
                      href={testShareResult.share_url || testShareResult.share_path}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-secondary btn-sm"
                      style={{ textDecoration: 'none' }}
                    >
                      <ExternalLink size={12} />
                      Open
                    </a>
                  </div>
                </div>
                <div className="mono" style={{ marginTop: '0.35rem', wordBreak: 'break-all', color: '#38BDF8' }}>
                  {testShareResult.share_url || testShareResult.share_path}
                </div>
                {testShareResult.sms_metrics && (
                  <div style={{ marginTop: '0.3rem', color: 'var(--text-muted)' }}>
                    SMS preview length: {testShareResult.sms_metrics.body_length ?? testShareResult.sms_metrics.char_count ?? 0} chars • Trial estimated segments: {testShareResult.sms_metrics.estimated_segments}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
        </>
        )}
      </div>

      {/* Subsystems Health */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">Reported Peripheral &amp; Network Telemetry</div>
          <span className="card-subtitle">Only actual backend-reported values are displayed</span>
        </div>

        <div className="telemetry-grid">
          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Camera size={12} />
              Camera Availability
            </div>
            <div style={{ marginTop: '0.45rem' }}>
              <AvailabilityBadge value={dev.camera_available} />
            </div>
            <div className="telemetry-sub">AI-Thinker OV2640 sensor</div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Activity size={12} />
              MPU6050 Availability
            </div>
            <div style={{ marginTop: '0.45rem' }}>
              <AvailabilityBadge value={dev.mpu_available} />
            </div>
            <div className="telemetry-sub">I2C SDA GPIO 13 / SCL GPIO 14</div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
              <Wifi size={12} />
              Wi-Fi Signal Strength
            </div>
            <div className="telemetry-value" style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
              <span>{dev.wifi_rssi != null ? `${dev.wifi_rssi} dBm` : 'Not Reported'}</span>
              {dev.wifi_rssi != null && <span className={`badge ${rssiInfo.tone}`}>{rssiInfo.label}</span>}
            </div>
            <div className="telemetry-sub">Device IP: <span className="mono">{dev.ip_address || 'N/A'}</span></div>
          </div>

          <div className="telemetry-box">
            <div className="telemetry-label">Heartbeat Readings</div>
            <div className="telemetry-value" style={{ fontSize: '0.9rem' }}>
              {dev.live_accel_g != null ? `${Number(dev.live_accel_g).toFixed(2)} g` : 'N/A'} |{' '}
              {dev.live_tilt_deg != null ? `${Number(dev.live_tilt_deg).toFixed(1)}°` : 'N/A'}
            </div>
            <div className="telemetry-sub">Latest heartbeat snapshot (not continuous stream)</div>
          </div>
        </div>
      </div>

      {/* Local Buzzer Architecture Notice */}
      <div className="card">
        <div className="card-header" style={{ marginBottom: '0.6rem' }}>
          <div className="card-title">
            <Volume2 size={17} color="#F59E0B" />
            Local Vehicle Buzzer Architecture (GPIO 12)
          </div>
          <span className="badge muted">Local Hardware Control Only</span>
        </div>
        <div className="notice-banner">
          <Info size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
          <span>
            The vehicle buzzer on <strong>GPIO 12</strong> is controlled strictly locally on the ESP32: when an impact threshold is exceeded, it sounds a 1.5-second local alert pulse and turns off automatically. The current Wi-Fi upload architecture does not provide a remote command channel to mute or trigger the buzzer from the web dashboard, so remote buzzer buttons are intentionally omitted.
          </span>
        </div>
      </div>
    </div>
  );
}
