import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, '..');

async function withViteSsr(fn) {
  const vite = await createServer({
    root: frontendRoot,
    logLevel: 'silent',
    server: { middlewareMode: true },
    appType: 'custom'
  });
  try {
    return await fn(vite);
  } finally {
    await vite.close();
  }
}

test('formatDateTimeString safely flattens {date, time} objects and missing timestamps', async () => {
  await withViteSsr(async (vite) => {
    const { formatDateTime, formatDateTimeString } = await vite.ssrLoadModule('/src/utils/formatters.js');

    const objResult = formatDateTime('2026-12-19 14:05:30');
    assert.equal(typeof objResult, 'object');
    assert.ok('date' in objResult && 'time' in objResult);

    const rendered = formatDateTimeString('2026-12-19 14:05:30');
    assert.equal(typeof rendered, 'string');
    assert.ok(rendered.length > 0);
    assert.ok(!rendered.includes('[object Object]'));

    assert.equal(formatDateTimeString({ date: '19 Dec 2026', time: '14:05:30' }), '19 Dec 2026, 14:05:30');
    assert.equal(formatDateTimeString(null, 'Fallback'), 'Fallback');

    const { maskSensitiveText } = await vite.ssrLoadModule('/src/utils/formatters.js');
    assert.equal(maskSensitiveText('expires 2026-12-19 18:45:01 for GPI-20261219-0007'), 'expires 2026-12-19 18:45:01 for GPI-20261219-0007');
    assert.ok(!maskSensitiveText('call +91 98765 43210 now').includes('98765'), 'phone numbers must still be masked');
    assert.ok(!maskSensitiveText('number 9876543210').includes('9876543210'), 'plain 10 digit numbers must still be masked');
    assert.equal(formatDateTimeString(undefined, 'Fallback'), 'Fallback');
  });
});

test('SharedIncidentContent renders full backend incident response without Error #31 or [object Object]', async () => {
  await withViteSsr(async (vite) => {
    const { SharedIncidentContent } = await vite.ssrLoadModule('/src/pages/SharedIncidentPage.jsx');

    const sampleIncident = {
      incident_id: 'GPI-20261219-0022',
      timestamp: '2026-12-19 13:45:10',
      vehicle_id: 'TN-01-GP-2027',
      status: 'ACTIVE',
      is_simulated: false,
      latitude: 13.0798239,
      longitude: 80.2317734,
      location_name: 'Kilpauk, Chennai (Mobile GPS)',
      location_source: 'MOBILE_GPS',
      location_accuracy_m: 14.2,
      location_timestamp: '2026-12-19 13:45:02',
      location_fallback_reason: null,
      maps_url: 'https://www.google.com/maps?q=13.0798239,80.2317734',
      accel_g: 4.18,
      accel_ms2: 41.0,
      gyro_dps: 220.4,
      tilt_deg: 68.5,
      impact_delta_g: 3.18,
      trigger_reason: 'ACCEL_THRESHOLD_EXCEEDED',
      sensor_data_source: 'MPU6050',
      sms_status: 'SUBMITTED',
      sms_status_note: 'Emergency SMS submitted to Twilio.',
      call_status: 'CALL_INITIATED',
      call_recipient_masked: '+91******4321',
      call_initiated_at: '2026-12-19 13:45:28',
      call_status_note: 'SIM call intent launched from companion phone.',
      images_count: 2,
      images: [
        { id: 101, timestamp: '2026-12-19 13:45:11', url: '/api/shared-incidents/testtok/images/101' },
        { id: 102, timestamp: '2026-12-19 13:45:12', url: '/api/shared-incidents/testtok/images/102' }
      ],
      expires_at: '2026-12-21 13:45:25',
      server_time: '2026-12-19 14:10:00',
      read_only: true
    };

    const sampleHospitals = {
      available: true,
      cached: false,
      stale_cache: false,
      fetched_at: '2026-12-19 13:45:30',
      query_location: { latitude: 13.0798239, longitude: 80.2317734, radius_m: 5000 },
      hospitals: [
        {
          name: 'Kilpauk Medical College Hospital',
          distance_km: 0.9,
          address: 'Poonamallee High Road, Kilpauk',
          phone: '+914426412979',
          tel_href: 'tel:+914426412979',
          navigation_url: 'https://www.google.com/maps/dir/?api=1&destination=13.077,80.242',
          emergency_available: true,
          emergency_label: 'Emergency Dept Listed in OSM'
        }
      ]
    };

    const html = renderToStaticMarkup(
      React.createElement(SharedIncidentContent, {
        incident: sampleIncident,
        loading: false,
        errorState: null,
        hospitalsData: sampleHospitals,
        hospitalsLoading: false
      })
    );

    assert.ok(!html.includes('[object Object]'), 'Rendered HTML must not stringify objects');
    assert.ok(html.includes('GPI-20261219-0022'));
    assert.ok(html.includes('TN-01-GP-2027'));
    assert.ok(html.includes('13.0798239, 80.2317734'));
    assert.ok(html.includes('Kilpauk Medical College Hospital'));
    assert.ok(html.includes('/api/shared-incidents/testtok/images/101'));
    assert.ok(html.includes('+91******4321'));
    assert.ok(html.includes('Open in Maps'));
    assert.equal((html.match(/<h1[ >]/g) || []).length, 1, 'exactly one h1');
    for (const jargon of ['Twilio', 'SIM call', 'CALL_INITIATED', 'SUBMITTED', 'ACCEL_THRESHOLD_EXCEEDED', 'MPU6050', 'MOBILE_GPS']) {
      assert.ok(!html.includes(jargon), `Rendered HTML must not show "${jargon}"`);
    }
    assert.ok(html.includes('Needs attention'));
  });
});

test('SharedIncidentContent handles credit-free test incident without GPS, images, or hospital data', async () => {
  await withViteSsr(async (vite) => {
    const { SharedIncidentContent } = await vite.ssrLoadModule('/src/pages/SharedIncidentPage.jsx');

    const minimalTestIncident = {
      incident_id: 'GPI-20261219-TEST01',
      timestamp: '2026-12-19 14:00:00',
      vehicle_id: 'TN-01-GP-2027',
      status: 'ACTIVE',
      is_simulated: false,
      latitude: null,
      longitude: null,
      location_name: 'Location Unavailable',
      location_source: 'LOCATION_UNAVAILABLE',
      location_accuracy_m: null,
      location_timestamp: null,
      location_fallback_reason: 'No mobile GPS location recorded',
      maps_url: null,
      accel_g: null,
      accel_ms2: null,
      gyro_dps: null,
      tilt_deg: null,
      impact_delta_g: null,
      trigger_reason: null,
      sensor_data_source: null,
      sms_status: 'SKIPPED_TEST_MODE',
      sms_status_note: 'Credit-free incident link test.',
      call_status: 'SKIPPED_TEST_MODE',
      call_recipient_masked: null,
      call_initiated_at: null,
      call_status_note: 'Skipped - Test Mode (credit-free incident link test suppressed SIM calling).',
      images_count: 0,
      images: [],
      expires_at: null,
      read_only: true
    };

    const html = renderToStaticMarkup(
      React.createElement(SharedIncidentContent, {
        incident: minimalTestIncident,
        loading: false,
        errorState: null,
        hospitalsData: { available: false, error: 'Skipped without GPS', hospitals: [] },
        hospitalsLoading: false
      })
    );

    assert.ok(!html.includes('[object Object]'));
    assert.ok(!html.includes('None,None'));
    assert.ok(html.includes('GPI-20261219-TEST01'));
    assert.ok(!html.includes('Open in Maps'), 'no map button without coordinates');
    assert.ok(html.includes('Not sent (test mode)'));
    assert.ok(html.includes('No GPS position was available. Call the rider.'));
    assert.ok(html.includes('No photos arrived.'));
    assert.ok(html.includes('Hospitals cannot be looked up because there is no GPS position for this incident.'));
  });
});

test('SharedIncidentContent renders LAST_KNOWN_GPS label and timestamp clearly', async () => {
  await withViteSsr(async (vite) => {
    const { SharedIncidentContent } = await vite.ssrLoadModule('/src/pages/SharedIncidentPage.jsx');

    const staleIncident = {
      incident_id: 'GPI-20261219-STALE01',
      timestamp: '2026-12-19 14:25:00',
      vehicle_id: 'TN-01-GP-2027',
      status: 'ACTIVE',
      is_simulated: false,
      latitude: '13.0798022',
      longitude: '80.2317722',
      location_name: 'Last Known Location (Mobile GPS)',
      location_source: 'LAST_KNOWN_GPS',
      location_accuracy_m: 9.1,
      location_timestamp: '2026-12-19 08:59:59',
      location_fallback_reason: 'Mobile GPS stale (120s old > 30s limit); using last known location',
      maps_url: 'https://www.google.com/maps?q=13.0798022,80.2317722',
      sms_status: 'SUBMITTED',
      call_status: 'PENDING',
      images: []
    };

    const html = renderToStaticMarkup(
      React.createElement(SharedIncidentContent, {
        incident: staleIncident,
        loading: false,
        errorState: null,
        hospitalsData: null,
        hospitalsLoading: false
      })
    );

    assert.ok(html.includes('The phone was not sending GPS at the time of the crash'));
    assert.ok(html.includes('13.0798022, 80.2317722'));
    assert.ok(html.includes('Last position recorded'));
  });
});

test('SharedIncidentErrorBoundary catches unexpected render errors and renders fallback UI', async () => {
  await withViteSsr(async (vite) => {
    const { SharedIncidentErrorBoundary } = await vite.ssrLoadModule('/src/pages/SharedIncidentPage.jsx');

    const boundary = new SharedIncidentErrorBoundary({
      fallbackTitle: 'Fallback Title',
      fallbackMessage: 'Fallback recovery message',
      children: null
    });
    boundary.state = SharedIncidentErrorBoundary.getDerivedStateFromError(new Error('Simulated React crash'));

    const html = renderToStaticMarkup(boundary.render());
    assert.ok(html.includes('Fallback Title'));
    assert.ok(html.includes('Fallback recovery message'));
  });
});

test('LoginPage and UnauthorizedPage render authentication, session expiry, and remote setup states cleanly', async () => {
  await withViteSsr(async (vite) => {
    const { default: LoginPage } = await vite.ssrLoadModule('/src/pages/LoginPage.jsx');
    const { default: UnauthorizedPage } = await vite.ssrLoadModule('/src/pages/UnauthorizedPage.jsx');

    const remoteSetupHtml = renderToStaticMarkup(
      React.createElement(LoginPage, {
        setupRequired: true,
        remoteMode: true,
        noticeReason: null
      })
    );
    assert.ok(remoteSetupHtml.includes('first account has to be created on the computer'));
    assert.ok(remoteSetupHtml.includes('python server.py --setup-user'));
    assert.ok(remoteSetupHtml.includes('Every Ride. Protected.'));
    assert.ok(!remoteSetupHtml.includes('type="password"'), 'no password field while remote setup is pending');

    const expiredLoginHtml = renderToStaticMarkup(
      React.createElement(LoginPage, {
        setupRequired: false,
        remoteMode: true,
        noticeReason: 'SESSION_EXPIRED'
      })
    );
    assert.ok(expiredLoginHtml.includes('Your session ended'));
    assert.ok(expiredLoginHtml.includes('Sign in'));
    assert.ok(expiredLoginHtml.includes('aria-label="Show password"'));
    assert.equal((expiredLoginHtml.match(/<h1[ >]/g) || []).length, 1, 'exactly one h1');

    const unauthHtml = renderToStaticMarkup(
      React.createElement(UnauthorizedPage, {
        message: 'Authentication required for dashboard.'
      })
    );
    assert.ok(unauthHtml.includes('Sign in to continue'));
    assert.ok(unauthHtml.includes('Authentication required for dashboard.'));
  });
});

test('evaluateLiveDeviceSnapshot, Setup and Live pages flag cached data honestly when backend is offline', async () => {
  await withViteSsr(async (vite) => {
    const { evaluateLiveDeviceSnapshot, getCallStatusMeta } = await vite.ssrLoadModule('/src/utils/formatters.js');
    const { default: DevicesPage } = await vite.ssrLoadModule('/src/pages/DevicesPage.jsx');
    const { default: OverviewPage } = await vite.ssrLoadModule('/src/pages/OverviewPage.jsx');

    const tapMeta = getCallStatusMeta({ call_status: 'NOTIFICATION_TAPPED' });
    assert.equal(tapMeta.label, 'Notification Tapped');
    assert.equal(tapMeta.tone, 'info');

    const baseNow = 1766130000000;
    const cachedStats = {
      backend_connected: true,
      _receivedAtMs: baseNow - 45000,
      device_status: {
        esp32_online: true,
        seconds_since_last_seen: 3,
        offline_threshold_seconds: 25,
        last_communication: '2026-12-19 15:00:00'
      },
      mobile_location: {
        status_label: 'ACTIVE_VALID',
        is_fresh: true,
        is_usable: true,
        age_seconds: 4,
        max_age_seconds: 30,
        latitude: 13.08,
        longitude: 80.23
      }
    };

    const offlineEval = evaluateLiveDeviceSnapshot(cachedStats, false, baseNow);
    assert.equal(offlineEval.backendConnected, false);
    assert.equal(offlineEval.esp32Online, false);
    assert.equal(offlineEval.mobIsFresh, false);
    assert.equal(offlineEval.mobIsUsable, false);
    assert.equal(offlineEval.mobAgeSeconds, 49);
    assert.equal(offlineEval.mobBadge.text, 'Last Known (Cached — Backend Offline)');

    const ctx = {
      page: 'devices',
      stats: cachedStats,
      live: offlineEval,
      loaded: true,
      accidents: [],
      logs: [],
      nowMs: baseNow,
      backendOnline: false,
      isRemote: true,
      busy: false,
      testMode: null,
      syncText: 'cached 15:00',
      handlers: { refresh() {}, openImage() {}, printReport() {}, toast() {} },
      selection: {},
      go() {},
      openIncident() {}
    };

    const devicesHtml = renderToStaticMarkup(React.createElement(DevicesPage, { ctx }));
    assert.ok(devicesHtml.includes('Unverified'), 'devices page must say the status is unverified while the backend is unreachable');
    assert.ok(!devicesHtml.includes('Responding'), 'must not claim the backend is responding while it is unreachable');

    const overviewHtml = renderToStaticMarkup(React.createElement(OverviewPage, { ctx: { ...ctx, page: 'overview' } }));
    assert.ok(/[Cc]ached/.test(overviewHtml), 'overview must label cached data');
    assert.ok(!overviewHtml.includes('>Connected<'), 'overview must not claim the backend is connected');
  });
});
