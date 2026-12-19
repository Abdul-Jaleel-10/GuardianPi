export function normalizeBaseUrl(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return '';
  try {
    const u = new URL(trimmed);
    return u.origin;
  } catch {
    return trimmed.replace(/\/+$/, '');
  }
}

export function extractUrlAndToken(rawInput) {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) return { baseUrl: '', token: '' };
  try {
    const u = new URL(trimmed);
    return {
      baseUrl: u.origin,
      token: (u.searchParams.get('token') || '').trim()
    };
  } catch {
    return { baseUrl: normalizeBaseUrl(trimmed), token: '' };
  }
}

async function companionRequest(baseUrl, path, token, options = {}) {
  const normalized = normalizeBaseUrl(baseUrl);
  if (!normalized) {
    throw new Error('Configure the HTTPS tunnel base URL first.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs || 10000);

  const headers = {
    ...options.headers
  };
  if (token) {
    headers['X-Pairing-Token'] = token;
  }

  try {
    const resp = await fetch(`${normalized}${path}`, {
      ...options,
      headers,
      signal: controller.signal
    });
    const text = await resp.text();
    let payload = {};
    try {
      payload = text ? JSON.parse(text) : {};
    } catch {
      payload = { error: text || `HTTP ${resp.status}` };
    }
    if (!resp.ok) {
      const err = new Error(payload.error || `HTTP ${resp.status}`);
      err.status = resp.status;
      err.payload = payload;
      throw err;
    }
    return payload;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error('Connection timed out waiting for GuardianPi gateway.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function verifySession(baseUrl, token) {
  return await companionRequest(baseUrl, '/api/mobile-location/session', token, { method: 'GET' });
}

export async function sendLocation(baseUrl, token, payload) {
  return await companionRequest(baseUrl, '/api/mobile-location', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function stopLocation(baseUrl, token) {
  return await companionRequest(baseUrl, '/api/mobile-location/stop', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({})
  });
}

export async function fetchCallConfig(baseUrl, token) {
  return await companionRequest(baseUrl, '/api/mobile-calls/config', token, { method: 'GET' });
}

export async function updateCallSettings(baseUrl, token, payload) {
  return await companionRequest(baseUrl, '/api/mobile-calls/settings', token, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
}

export async function fetchPendingCall(baseUrl, token) {
  return await companionRequest(baseUrl, '/api/mobile-calls/pending', token, { method: 'GET' });
}

export async function claimPendingCall(baseUrl, token, callRequestId) {
  return await companionRequest(
    baseUrl,
    `/api/mobile-calls/${encodeURIComponent(callRequestId)}/claim`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_device: 'android-companion' })
    }
  );
}

export async function ackPendingCall(baseUrl, token, callRequestId, payload) {
  return await companionRequest(
    baseUrl,
    `/api/mobile-calls/${encodeURIComponent(callRequestId)}/ack`,
    token,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }
  );
}
