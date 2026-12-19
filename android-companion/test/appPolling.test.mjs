import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { createServer } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('Android Companion validates once, displays Paired, avoids redundant settings POSTs, polls /pending every 3s, and excludes experimental voice UI', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://localhost/?url=https://demo.trycloudflare.com&token=TEST_TOKEN_DO_NOT_LOG',
    pretendToBeVisual: true
  });

  // Pre-seed obsolete voice keys to verify clean purge on mount
  dom.window.localStorage.setItem('guardianpi_android_voice_enabled', 'true');
  dom.window.localStorage.setItem('guardianpi_android_voice_message', 'old');

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true
  });
  globalThis.localStorage = dom.window.localStorage;
  globalThis.URL = dom.window.URL;
  globalThis.URLSearchParams = dom.window.URLSearchParams;
  globalThis.AbortController = dom.window.AbortController;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const counts = {
    session: 0,
    config: 0,
    settings: 0,
    pending: 0
  };
  let failPending = false;

  globalThis.fetch = async (url, init = {}) => {
    const parsed = new URL(String(url));
    const p = parsed.pathname;
    if (p.endsWith('/api/mobile-location/session')) {
      counts.session += 1;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            valid: true,
            device_id: 'ESP32-CAM-01',
            vehicle_id: 'TN-01-GP-2027',
            max_accuracy_meters: 100,
            android_call_permission: 'prompt',
            android_sim_ready: false
          })
      };
    }
    if (p.endsWith('/api/mobile-calls/config')) {
      counts.config += 1;
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            auto_call_enabled: true,
            device_auto_call_enabled: true,
            contact_configured: true,
            emergency_contact_masked: '+91******0000'
          })
      };
    }
    if (p.endsWith('/api/mobile-calls/settings')) {
      counts.settings += 1;
      const body = init.body ? JSON.parse(init.body) : {};
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            device_auto_call_enabled: Boolean(body.auto_call_enabled),
            auto_call_enabled: Boolean(body.auto_call_enabled)
          })
      };
    }
    if (p.endsWith('/api/mobile-calls/pending')) {
      counts.pending += 1;
      if (failPending) {
        throw new Error('Failed to resolve Cloudflare DNS');
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            auto_call_enabled: false,
            call_request: null
          })
      };
    }
    throw new Error(`Unexpected fetch path: ${p}`);
  };

  const vite = await createServer({
    root: rootDir,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    ssr: { external: true },
    optimizeDeps: { noDiscovery: true }
  });

  let root = null;
  try {
    const App = (await vite.ssrLoadModule('/src/App.jsx')).default;

    await act(async () => {
      root = createRoot(dom.window.document.getElementById('root'));
      root.render(React.createElement(App));
    });
    await act(async () => {
      await sleep(150);
    });

    const bodyTextInitial = dom.window.document.body.textContent;
    assert.ok(bodyTextInitial.includes('Paired'), 'Expected Paired badge immediately after session check');
    assert.ok(!bodyTextInitial.includes('Checking'), 'Expected Checking badge to clear after session check');
    assert.equal(counts.session, 1, 'Expected exactly 1 /session call on connect');
    assert.equal(counts.config, 1, 'Expected exactly 1 /config call on connect');
    assert.equal(counts.settings, 1, 'Expected exactly 1 initial /settings sync when local/server auto-call state differed');
    assert.equal(counts.pending, 1, 'Expected 1 immediate /pending poll on connect');

    // Verify obsolete voice UI & localStorage keys are removed and normal Test Call remains
    assert.ok(!bodyTextInitial.includes('Automated Voice Playback'));
    assert.ok(!bodyTextInitial.includes('Preview Voice Message'));
    assert.ok(!bodyTextInitial.includes('Test Voice Call (Experimental)'));
    assert.ok(bodyTextInitial.includes('Test Call'));
    assert.equal(dom.window.localStorage.getItem('guardianpi_android_voice_enabled'), null);
    assert.equal(dom.window.localStorage.getItem('guardianpi_android_voice_message'), null);

    // Observe over 6.6 seconds: should fire ~2 more /pending polls (3s, 6s) and ZERO extra /session, /config, or /settings
    await act(async () => {
      await sleep(6600);
    });

    const bodyTextSteady = dom.window.document.body.textContent;
    assert.ok(bodyTextSteady.includes('Paired'), 'Connection status must stay Paired across background polls');
    assert.ok(!bodyTextSteady.includes('Checking'), 'Connection status must never revert to Checking');
    assert.equal(counts.session, 1, 'Session must not re-validate in a loop');
    assert.equal(counts.config, 1, 'Config must not re-fetch in a loop');
    assert.equal(counts.settings, 1, 'Settings must not repeatedly POST when unchanged');
    assert.ok(
      counts.pending >= 2 && counts.pending <= 4,
      `Expected ~3 pending polls over 6.6s (3s cadence), observed ${counts.pending}`
    );

    // Inject temporary network/DNS failure -> must keep Paired and back off to 6s
    const countBeforeError = counts.pending;
    failPending = true;
    await act(async () => {
      await sleep(3200);
    });
    const countAfterError = counts.pending;
    assert.equal(countAfterError, countBeforeError + 1, 'Expected 1 failed poll after 3s');
    const bodyTextError = dom.window.document.body.textContent;
    assert.ok(bodyTextError.includes('Paired'), 'Must stay Paired on transient poll failure');
    assert.ok(bodyTextError.includes('retrying in 6s'), 'Expected bounded 6s backoff notice on network error');

    await act(async () => {
      await sleep(3300);
    });
    assert.equal(counts.pending, countAfterError, 'Expected poll to wait for 6s backoff delay');

    failPending = false;
    await act(async () => {
      await sleep(3200);
    });
    assert.equal(counts.pending, countAfterError + 1, 'Expected backed-off retry to recover');
    assert.ok(dom.window.document.body.textContent.includes('Paired'));
  } finally {
    if (root) {
      await act(async () => {
        root.unmount();
      });
    }
    await vite.close();
    dom.window.close();
  }
});

test('Native Android Foreground Service takes over GPS and 3s polling without duplicate JS polls', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://localhost/?url=https://demo.trycloudflare.com&token=TEST_NATIVE_TOK',
    pretendToBeVisual: true
  });

  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true
  });
  globalThis.localStorage = dom.window.localStorage;
  globalThis.URL = dom.window.URL;
  globalThis.URLSearchParams = dom.window.URLSearchParams;
  globalThis.AbortController = dom.window.AbortController;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  let pendingCount = 0;
  let startServiceCalls = 0;
  let stopServiceCalls = 0;
  let listenerCb = null;

  globalThis.fetch = async (url) => {
    const p = new URL(String(url)).pathname;
    if (p.endsWith('/api/mobile-location/session')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            valid: true,
            device_id: 'ESP32-CAM-01',
            vehicle_id: 'TN-01-GP-2027',
            max_accuracy_meters: 100,
            android_call_permission: 'granted',
            android_sim_ready: true
          })
      };
    }
    if (p.endsWith('/api/mobile-calls/config')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            success: true,
            auto_call_enabled: true,
            device_auto_call_enabled: true,
            contact_configured: true,
            emergency_contact_masked: '+91******0000'
          })
      };
    }
    if (p.endsWith('/api/mobile-calls/settings')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ success: true }) };
    }
    if (p.endsWith('/api/mobile-calls/pending')) {
      pendingCount += 1;
      return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, call_request: null }) };
    }
    throw new Error(`Unexpected path: ${p}`);
  };

  const vite = await createServer({
    root: rootDir,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
    ssr: { external: true },
    optimizeDeps: { noDiscovery: true }
  });

  let root = null;
  try {
    const capMod = await vite.ssrLoadModule('@capacitor/core');
    const origIsNative = capMod.Capacitor.isNativePlatform;
    const origGetPlatform = capMod.Capacitor.getPlatform;
    const origPlugins = capMod.Capacitor.Plugins;

    const nativeMock = {
      async getCallCapabilities() {
        return {
          nativePlugin: true,
          supported: true,
          simReady: true,
          simState: 'READY',
          callPermission: 'granted',
          notificationPermission: 'granted',
          locationPermission: 'granted',
          isAppForeground: true,
          isScreenLocked: false,
          batteryOptimizationIgnored: true
        };
      },
      async requestCallPermissions() {
        return this.getCallCapabilities();
      },
      async getMonitoringStatus() {
        return {
          serviceActive: false,
          gpsStatus: 'STOPPED',
          callMonitorStatus: 'Stopped',
          networkConnected: true,
          gpsPermission: 'granted',
          notificationPermission: 'granted',
          callPermission: 'granted',
          batteryOptimizationIgnored: true
        };
      },
      async startSafetyMonitoring(opts) {
        startServiceCalls += 1;
        assert.equal(opts.baseUrl, 'https://demo.trycloudflare.com');
        const nextSt = {
          serviceActive: true,
          gpsStatus: 'ACTIVE',
          callMonitorStatus: 'Active — 3s background poll connected',
          networkConnected: true,
          gpsPermission: 'granted',
          latitude: 13.0798,
          longitude: 80.2317,
          accuracyM: 8.5,
          gpsLocalTime: '15:30:00',
          lastBackendSyncAt: '15:30:00'
        };
        if (listenerCb) listenerCb(nextSt);
        return nextSt;
      },
      async stopSafetyMonitoring() {
        stopServiceCalls += 1;
        return { serviceActive: false, gpsStatus: 'STOPPED', callMonitorStatus: 'Stopped', networkConnected: true };
      },
      async updateMonitoringConfig() {
        return { serviceActive: startServiceCalls > stopServiceCalls };
      },
      async openBatteryOptimizationSettings() {
        return { opened: true };
      },
      async addListener(evt, cb) {
        if (evt === 'monitoringStatusChanged') listenerCb = cb;
        return { remove: async () => {} };
      }
    };

    const geoMock = {
      async checkPermissions() {
        return { location: 'granted', coarseLocation: 'granted' };
      }
    };

    capMod.Capacitor.isNativePlatform = () => true;
    capMod.Capacitor.getPlatform = () => 'android';
    capMod.Capacitor.Plugins = {
      ...(origPlugins || {}),
      Geolocation: geoMock
    };
    const pluginMod = await vite.ssrLoadModule('/src/plugins/emergencyCall.js');
    pluginMod.setEmergencyCallPluginForTests(nativeMock);

    const App = (await vite.ssrLoadModule('/src/App.jsx')).default;
    await act(async () => {
      root = createRoot(dom.window.document.getElementById('root'));
      root.render(React.createElement(App));
    });
    await act(async () => {
      await sleep(150);
    });

    const buttons = Array.from(dom.window.document.querySelectorAll('button'));
    const startBtn = buttons.find((b) => b.textContent.includes('Start Safety Monitoring'));
    assert.ok(startBtn, 'Expected Start Safety Monitoring button on native Android UI');

    const pendingBeforeStart = pendingCount;
    await act(async () => {
      startBtn.click();
    });
    await act(async () => {
      await sleep(100);
    });

    assert.equal(startServiceCalls, 1, 'Expected native foreground service start call');
    const txtAfterStart = dom.window.document.body.textContent;
    assert.ok(txtAfterStart.includes('Service: Active (Foreground)'));
    assert.ok(txtAfterStart.includes('Foreground Service'));

    // Wait 3.3s and verify JS poll loop stays paused while native service is active (zero duplicate JS polls)
    await act(async () => {
      await sleep(3300);
    });
    assert.equal(pendingCount, pendingBeforeStart, 'JS polling must stay paused while Foreground Service is active');

    const stopBtn = Array.from(dom.window.document.querySelectorAll('button')).find((b) =>
      b.textContent.includes('Stop Safety Monitoring')
    );
    assert.ok(stopBtn && !stopBtn.disabled, 'Stop Safety Monitoring button must be enabled');
    await act(async () => {
      stopBtn.click();
    });
    assert.equal(stopServiceCalls, 1, 'Expected native foreground service stop call');

    pluginMod.setEmergencyCallPluginForTests(null);
    capMod.Capacitor.isNativePlatform = origIsNative;
    capMod.Capacitor.getPlatform = origGetPlatform;
    capMod.Capacitor.Plugins = origPlugins;
  } finally {
    if (root) {
      await act(async () => {
        root.unmount();
      });
    }
    await vite.close();
    dom.window.close();
  }
});
