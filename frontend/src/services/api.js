// API Service for GuardianPi Backend

const API_BASE = import.meta.env.VITE_API_URL || '';

let _csrfToken = '';
let _unauthorizedHandler = null;

export function setCsrfToken(token) {
  _csrfToken = token ? String(token) : '';
}

export function setUnauthorizedHandler(fn) {
  _unauthorizedHandler = typeof fn === 'function' ? fn : null;
}

async function requestJson(url, options = {}) {
  const { timeoutMs, skipUnauthorizedNotify, ...fetchOpts } = options;
  const method = String(fetchOpts.method || 'GET').toUpperCase();
  const headers = { ...(fetchOpts.headers || {}) };
  if (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS' && _csrfToken && !headers['X-CSRF-Token']) {
    headers['X-CSRF-Token'] = _csrfToken;
  }
  fetchOpts.headers = headers;
  fetchOpts.credentials = fetchOpts.credentials || 'same-origin';

  let controller = null;
  let timer = null;
  if (timeoutMs) {
    controller = new AbortController();
    fetchOpts.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  try {
    const res = await fetch(`${API_BASE}${url}`, fetchOpts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && !skipUnauthorizedNotify && !url.startsWith('/api/auth/login') && _unauthorizedHandler) {
        _csrfToken = '';
        _unauthorizedHandler(data.reason || 'UNAUTHORIZED', data.error || data.message);
      }
      const err = new Error(data.error || data.message || `HTTP error! status: ${res.status}`);
      err.status = res.status;
      err.reason = data.reason;
      throw err;
    }
    return data;
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Request timed out while waiting for Overpass API response.');
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchAuthSession() {
  const data = await requestJson('/api/auth/session', { skipUnauthorizedNotify: true });
  setCsrfToken(data?.authenticated ? data.csrf_token : '');
  return data;
}

export async function loginOperator(username, password) {
  const data = await requestJson('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    skipUnauthorizedNotify: true
  });
  setCsrfToken(data?.csrf_token || '');
  return data;
}

export async function logoutOperator() {
  try {
    return await requestJson('/api/auth/logout', {
      method: 'POST',
      skipUnauthorizedNotify: true
    });
  } finally {
    setCsrfToken('');
  }
}

export async function setupInitialOperator(username, password) {
  return await requestJson('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    skipUnauthorizedNotify: true
  });
}

export async function fetchStats() {
  const data = await requestJson('/api/stats');
  data._receivedAtMs = Date.now();
  return data;
}

export async function fetchAccidents() {
  const data = await requestJson('/api/accidents');
  return data.accidents || [];
}

export async function fetchAccidentDetail(id) {
  const data = await requestJson(`/api/accidents/${id}`);
  return data.accident;
}

export async function fetchImages() {
  const data = await requestJson('/api/images');
  return data.images || [];
}

export async function fetchLogs(params = {}) {
  const query = new URLSearchParams(params).toString();
  const url = `/api/logs${query ? `?${query}` : ''}`;
  const data = await requestJson(url);
  return data.logs || [];
}

export async function fetchDeviceStatus() {
  return await requestJson('/api/device/status');
}

export async function fetchNearbyHospitals(lat, lon, forceRefresh = false) {
  const params = new URLSearchParams();
  if (lat !== undefined && lat !== null) params.set('lat', lat);
  if (lon !== undefined && lon !== null) params.set('lon', lon);
  if (forceRefresh) params.set('refresh', '1');
  const qs = params.toString();
  return await requestJson(`/api/hospitals${qs ? `?${qs}` : ''}`, { timeoutMs: 70000 });
}

export async function fetchAccidentHospitals(accidentId, forceRefresh = false, facilityType = null) {
  const params = new URLSearchParams();
  if (forceRefresh) params.set('refresh', '1');
  if (facilityType) params.set('type', facilityType);
  const qs = params.toString();
  return await requestJson(`/api/accidents/${accidentId}/hospitals${qs ? `?${qs}` : ''}`, { timeoutMs: 70000 });
}

export async function uploadIncidentPhoto(accidentId, file) {
  const form = new FormData();
  form.append('image', file);
  return await requestJson(`/api/accidents/${accidentId}/images`, {
    method: 'POST',
    body: form,
    timeoutMs: 35000
  });
}

export async function analyzeIncidentSeverity(accidentId, note = '') {
  return await requestJson(`/api/accidents/${accidentId}/analyze-severity`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(note ? { note } : {}),
    timeoutMs: 35000
  });
}

export async function overrideIncidentSeverity(accidentId, severityLevel, note = '', recommendedAction = null) {
  const body = { severity_level: severityLevel, note: note || '' };
  if (recommendedAction) body.recommended_action = recommendedAction;
  return await requestJson(`/api/accidents/${accidentId}/severity-override`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    timeoutMs: 20000
  });
}

export async function cancelAccidentAlert(accidentId, reason = '') {
  return await requestJson(`/api/accidents/${accidentId}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason })
  });
}

export async function sendSosImmediately(accidentId) {
  return await requestJson(`/api/accidents/${accidentId}/send-sos`, {
    method: 'POST'
  });
}

export async function verifyAccidentSms(accidentId) {
  return await requestJson(`/api/accidents/${accidentId}/verify-sms`, {
    method: 'POST'
  });
}

export async function acknowledgeAccident(accidentId, notes = '') {
  return await requestJson(`/api/accidents/${accidentId}/acknowledge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: notes || null })
  });
}

export async function assistanceArranged(accidentId, notes = '') {
  return await requestJson(`/api/accidents/${accidentId}/assistance-arranged`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: notes || null })
  });
}

export async function resolveAccident(accidentId, notes = '') {
  return await requestJson(`/api/accidents/${accidentId}/resolve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: notes || null })
  });
}

export async function simulateAccident(options = {}) {
  return await requestJson('/api/simulate-accident', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      confirm_real_sms: Boolean(options.confirmRealSms)
    })
  });
}

export async function verifyMobileSession(token) {
  return await requestJson('/api/mobile-location/session', {
    method: 'GET',
    headers: { 'X-Pairing-Token': token }
  });
}

export async function sendMobileLocation(token, payload) {
  return await requestJson('/api/mobile-location', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Pairing-Token': token
    },
    body: JSON.stringify(payload)
  });
}

export async function stopMobileLocation(token) {
  return await requestJson('/api/mobile-location/stop', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Pairing-Token': token
    },
    body: JSON.stringify({})
  });
}

export async function fetchLocationStatus() {
  return await requestJson('/api/location/status');
}

export async function rotateLocationToken() {
  return await requestJson('/api/location/rotate-token', {
    method: 'POST'
  });
}

export async function savePublicBaseUrl(publicBaseUrl) {
  return await requestJson('/api/location/public-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ public_base_url: publicBaseUrl })
  });
}

export async function checkPublicBaseUrl() {
  return await requestJson('/api/location/public-url/check');
}

export async function generateTestShareLink(payload = {}) {
  return await requestJson('/api/test/incident-share-link', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm_test_link: true, ...payload })
  });
}

export async function revokeAccidentShareTokens(accidentId) {
  return await requestJson(`/api/accidents/${accidentId}/revoke-share-tokens`, {
    method: 'POST'
  });
}

export async function createAccidentShareLink(accidentId, expiryHours) {
  const payload = expiryHours ? { expiry_hours: expiryHours } : {};
  return await requestJson(`/api/accidents/${accidentId}/share-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function fetchSharedIncident(token) {
  return await requestJson(`/api/shared-incidents/${encodeURIComponent(token)}`);
}

export async function fetchSharedIncidentHospitals(token, refresh = false, facilityType = null) {
  const params = new URLSearchParams();
  if (refresh) params.set('refresh', '1');
  if (facilityType) params.set('type', facilityType);
  const qs = params.toString();
  return await requestJson(`/api/shared-incidents/${encodeURIComponent(token)}/hospitals${qs ? `?${qs}` : ''}`, {
    timeoutMs: 65000
  });
}

export function getImageUrl(filename) {
  return `${API_BASE}/images/${filename}`;
}
