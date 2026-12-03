const TOKEN_KEY = 'orbit_portal_token';
const USER_KEY = 'orbit_portal_user';

function getApiBase() {
  return (window.ORBIT_CONFIG && window.ORBIT_CONFIG.API_BASE_URL) || `${window.location.origin}/api`;
}

function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

function setSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

async function apiRequest(endpoint, method = 'GET', body = null) {
  const headers = { Accept: 'application/json' };
  const token = getAuthToken();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const options = { method, headers };
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(body);
  } else if (body instanceof FormData) {
    options.body = body;
  }

  const res = await fetch(`${getApiBase()}${endpoint}`, options);
  if (res.status === 401) {
    clearSession();
    window.dispatchEvent(new CustomEvent('orbit:unauthorized'));
  }

  if (res.status === 204 || res.status === 304) {
    return null;
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.message || data.error || `Request failed (${res.status})`);
  }
  return data;
}

window.orbitApi = {
  getApiBase,
  getAuthToken,
  setSession,
  clearSession,
  getStoredUser,
  apiRequest,
};
