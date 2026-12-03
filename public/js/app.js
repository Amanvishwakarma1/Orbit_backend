document.addEventListener('DOMContentLoaded', () => {
  const { apiRequest, setSession, clearSession, getAuthToken, getStoredUser } = window.orbitApi;

  let liveMap = null;
  let liveLayer = null;
  let replayMap = null;
  let replayLayer = null;
  let geofenceMap = null;
  let geofenceLayer = null;

  let replayPoints = [];
  let replayIdx = 0;
  let replayTimer = null;

  const todayStr = new Date().toISOString().split('T')[0];
  document.getElementById('replay-date').value = todayStr;
  document.getElementById('photos-date-filter').value = '';
  document.getElementById('api-endpoint-badge').textContent = window.location.origin;

  function showDashboard() {
    document.getElementById('login-screen').classList.add('hidden');
    document.getElementById('dashboard-screen').classList.remove('hidden');
    const u = getStoredUser();
    if (u) {
      document.getElementById('admin-name').textContent = u.name || 'Orbit Admin';
      document.getElementById('admin-role').textContent = u.role || 'ADMIN';
    }
    refreshOverview();
    populateUserDropdowns();
  }

  function showLogin() {
    document.getElementById('dashboard-screen').classList.add('hidden');
    document.getElementById('login-screen').classList.remove('hidden');
  }

  window.addEventListener('orbit:unauthorized', () => {
    clearSession();
    showLogin();
  });

  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('login-error');
    errEl.classList.add('hidden');
    try {
      const email = document.getElementById('login-email').value.trim();
      const password = document.getElementById('login-password').value;
      const data = await apiRequest('/auth/login', 'POST', { email, password });
      if (String(data.user?.role || '').toUpperCase() !== 'ADMIN') {
        throw new Error('Admin privileges are required for the Web Command Portal.');
      }
      setSession(data.token, data.user);
      showDashboard();
    } catch (err) {
      errEl.textContent = err.message || 'Sign in failed';
      errEl.classList.remove('hidden');
    }
  });

  document.getElementById('logout-btn').addEventListener('click', () => {
    clearSession();
    showLogin();
  });

  function navigateTo(viewId) {
    document.querySelectorAll('.nav-item').forEach((n) => n.classList.remove('active'));
    document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));

    const activeNav = document.querySelector(`.nav-item[data-view="${viewId}"]`);
    if (activeNav) activeNav.classList.add('active');
    const targetView = document.getElementById(viewId);
    if (targetView) targetView.classList.remove('hidden');

    const titles = {
      'overview-view': 'Overview',
      'live-map-view': 'Live Fleet Map',
      'replay-view': 'Route Replay',
      'sessions-view': 'Tracking Sessions',
      'photos-view': 'Geo-Tagged Photos',
      'geofence-view': 'Geofence Zones',
      'users-view': 'Orbit Users',
      'settings-view': 'System Settings',
    };
    document.getElementById('view-title').textContent = titles[viewId] || 'Orbit Portal';

    if (viewId === 'overview-view') refreshOverview();
    if (viewId === 'live-map-view') loadLiveMap();
    if (viewId === 'replay-view') initReplayMap();
    if (viewId === 'sessions-view') loadSessions();
    if (viewId === 'photos-view') loadPhotos();
    if (viewId === 'geofence-view') loadGeofences();
    if (viewId === 'users-view') loadUsers();
    if (viewId === 'settings-view') loadSettingsView();
  }

  document.querySelectorAll('.nav-item').forEach((link) => {
    link.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo(link.getAttribute('data-view'));
    });
  });

  async function populateUserDropdowns() {
    try {
      const users = await apiRequest('/employees');
      const replaySel = document.getElementById('replay-user');
      const photoSel = document.getElementById('photos-user-filter');
      replaySel.innerHTML = users.map((u) => `<option value="${u.id}">${u.name} (${u.id})</option>`).join('');
      photoSel.innerHTML =
        '<option value="">All Users</option>' +
        users.map((u) => `<option value="${u.id}">${u.name} (${u.id})</option>`).join('');
    } catch (_) {}
  }

  function renderPhotoCard(p) {
    const imgSrc = p.cloudinaryUrl || p.fileUrl || '';
    const dateLabel = p.timestamp ? new Date(Number(p.timestamp)).toLocaleString() : p.date || '';
    const coords = p.latitude && p.longitude ? `${Number(p.latitude).toFixed(5)}, ${Number(p.longitude).toFixed(5)}` : 'No GPS';
    return `
      <div class="photo-card">
        <a href="${imgSrc}" target="_blank" rel="noopener"><img src="${imgSrc}" alt="Geo Photo" /></a>
        <div class="photo-meta">
          <strong>${p.userName || p.employeeId}</strong>
          <span><i class="fa-solid fa-location-dot" style="color:#2563eb"></i> ${coords}</span>
          <span style="color:#64748b">${p.address || 'Coordinates verified'}</span>
          <span style="color:#94a3b8">${dateLabel}</span>
          <button class="btn btn-danger" style="margin-top:6px;justify-content:center" onclick="window.orbitPortal.deletePhoto('${p.id}')">Delete</button>
        </div>
      </div>
    `;
  }

  async function refreshOverview() {
    try {
      const [users, live, photos, zones] = await Promise.all([
        apiRequest('/employees').catch(() => []),
        apiRequest('/footprints/live').catch(() => []),
        apiRequest('/media').catch(() => []),
        apiRequest('/geofences').catch(() => []),
      ]);
      document.getElementById('stat-users').textContent = users.length;
      document.getElementById('stat-live').textContent = live.length;
      document.getElementById('stat-photos').textContent = photos.length;
      document.getElementById('stat-zones').textContent = zones.length;
      document.getElementById('overview-recent-photos').innerHTML =
        photos.slice(0, 8).map(renderPhotoCard).join('') || '<p>No geotagged photos uploaded yet.</p>';
    } catch (_) {}
  }

  async function loadLiveMap() {
    if (!liveMap) {
      liveMap = L.map('live-map').setView([20, 0], 2);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(liveMap);
      liveLayer = L.layerGroup().addTo(liveMap);
    }
    setTimeout(() => liveMap.invalidateSize(), 150);

    try {
      const points = await apiRequest('/footprints/live');
      document.getElementById('live-count-pill').textContent = `${points.length} tracked`;
      liveLayer.clearLayers();
      const bounds = [];
      points.forEach((p) => {
        if (!p.latitude || !p.longitude) return;
        const latlng = [Number(p.latitude), Number(p.longitude)];
        bounds.push(latlng);
        L.marker(latlng)
          .bindPopup(`<strong>${p.name}</strong><br/>${p.provider} • ${new Date(p.timestamp).toLocaleTimeString()}`)
          .addTo(liveLayer);
      });
      if (bounds.length > 0) liveMap.fitBounds(bounds, { padding: [40, 40], maxZoom: 15 });
    } catch (_) {}
  }

  function initReplayMap() {
    if (!replayMap) {
      replayMap = L.map('replay-map').setView([20, 0], 2);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(replayMap);
      replayLayer = L.layerGroup().addTo(replayMap);
    }
    setTimeout(() => replayMap.invalidateSize(), 150);
  }

  function drawReplayFrame() {
    if (!replayLayer || replayPoints.length === 0) return;
    replayLayer.clearLayers();
    const slice = replayPoints.slice(0, replayIdx + 1).map((p) => [Number(p.latitude), Number(p.longitude)]);
    if (slice.length > 1) {
      L.polyline(slice, { color: '#2563eb', weight: 4 }).addTo(replayLayer);
    }
    const curr = slice[slice.length - 1];
    const currPt = replayPoints[replayIdx];
    L.circleMarker(slice[0], { radius: 7, color: '#10b981', fillOpacity: 1 }).bindPopup('Start').addTo(replayLayer);
    L.circleMarker(curr, { radius: 8, color: '#ea580c', fillOpacity: 1 })
      .bindPopup(`${new Date(currPt.timestamp).toLocaleTimeString()} (${currPt.provider || 'GPS'})`)
      .addTo(replayLayer);
  }

  async function loadReplay(overrideUserId, overrideDate) {
    initReplayMap();
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
    }
    const uid = overrideUserId || document.getElementById('replay-user').value;
    const date = overrideDate || document.getElementById('replay-date').value;
    if (overrideUserId) document.getElementById('replay-user').value = overrideUserId;
    if (overrideDate) document.getElementById('replay-date').value = overrideDate;

    try {
      const data = await apiRequest(`/footprints/employee/${uid}/daily?date=${date}`);
      replayPoints = data.footprints || [];
      replayIdx = Math.max(0, replayPoints.length - 1);
      document.getElementById('replay-stats').textContent = `${replayPoints.length} valid waypoints`;
      replayLayer.clearLayers();
      if (replayPoints.length > 0) {
        drawReplayFrame();
        const coords = replayPoints.map((p) => [Number(p.latitude), Number(p.longitude)]);
        replayMap.fitBounds(coords, { padding: [40, 40], maxZoom: 16 });
      }
    } catch (_) {}
  }

  function toggleReplayPlay() {
    if (replayPoints.length < 2) return;
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
      document.getElementById('replay-play-btn').innerHTML = '<i class="fa-solid fa-play"></i> Play';
      return;
    }
    if (replayIdx >= replayPoints.length - 1) replayIdx = 0;
    document.getElementById('replay-play-btn').innerHTML = '<i class="fa-solid fa-pause"></i> Pause';
    replayTimer = setInterval(() => {
      if (replayIdx >= replayPoints.length - 1) {
        clearInterval(replayTimer);
        replayTimer = null;
        document.getElementById('replay-play-btn').innerHTML = '<i class="fa-solid fa-play"></i> Play';
        return;
      }
      replayIdx++;
      drawReplayFrame();
    }, 350);
  }

  function resetReplay() {
    if (replayTimer) {
      clearInterval(replayTimer);
      replayTimer = null;
    }
    replayIdx = 0;
    drawReplayFrame();
    document.getElementById('replay-play-btn').innerHTML = '<i class="fa-solid fa-play"></i> Play';
  }

  async function loadSessions() {
    const date = document.getElementById('sessions-date-filter').value;
    const qs = date ? `?date=${date}` : '';
    const rows = await apiRequest(`/attendance${qs}`);
    document.getElementById('sessions-tbody').innerHTML =
      rows
        .map(
          (r) => `
      <tr>
        <td>${r.date}</td>
        <td>${r.userName} (${r.userId})</td>
        <td><span class="badge-status badge-approved">${r.work_mode || 'FIELD'}</span></td>
        <td>${r.checkIn || '-'}</td>
        <td>${r.checkOut || '-'}</td>
        <td>${r.workingHours || '-'}</td>
        <td>${r.status}</td>
        <td><button class="btn btn-outline" onclick="window.orbitPortal.openReplay('${r.userId}','${r.date}')">Replay</button></td>
      </tr>`
        )
        .join('') || '<tr><td colspan="8">No tracking sessions recorded.</td></tr>';
  }

  async function loadPhotos() {
    const uid = document.getElementById('photos-user-filter').value;
    const date = document.getElementById('photos-date-filter').value;
    const params = new URLSearchParams();
    if (uid) params.set('userId', uid);
    if (date) params.set('date', date);
    const photos = await apiRequest(`/media${params.toString() ? '?' + params.toString() : ''}`);
    document.getElementById('photos-grid').innerHTML =
      photos.map(renderPhotoCard).join('') || '<p>No geotagged photos match these filters.</p>';
  }

  async function deletePhoto(id) {
    if (!confirm('Delete this geotagged photo?')) return;
    await apiRequest(`/media/${id}`, 'DELETE');
    loadPhotos();
    refreshOverview();
  }

  async function loadGeofences() {
    if (!geofenceMap) {
      geofenceMap = L.map('geofence-map').setView([20, 0], 2);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(geofenceMap);
      geofenceLayer = L.layerGroup().addTo(geofenceMap);
      geofenceMap.on('click', (e) => {
        document.getElementById('gf-lat').value = e.latlng.lat.toFixed(6);
        document.getElementById('gf-lng').value = e.latlng.lng.toFixed(6);
      });
    }
    setTimeout(() => geofenceMap.invalidateSize(), 150);

    const zones = await apiRequest('/geofences');
    geofenceLayer.clearLayers();
    const bounds = [];
    zones.forEach((z) => {
      const pt = [Number(z.latitude), Number(z.longitude)];
      bounds.push(pt);
      L.marker(pt).bindPopup(`<strong>${z.name}</strong> (${z.radius}m)`).addTo(geofenceLayer);
      L.circle(pt, { radius: Number(z.radius), color: '#2563eb' }).addTo(geofenceLayer);
    });
    if (bounds.length > 0) geofenceMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });

    document.getElementById('geofence-list').innerHTML =
      zones
        .map(
          (z) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:12px 0;border-bottom:1px solid #f1f5f9">
        <div><strong>${z.name}</strong><div style="font-size:12px;color:#64748b">${Number(z.latitude).toFixed(5)}, ${Number(z.longitude).toFixed(5)} • ${z.radius}m</div></div>
        <button class="btn btn-danger" onclick="window.orbitPortal.deleteGeofence('${z.id}')">Delete</button>
      </div>`
        )
        .join('') || '<p>No geofence zones configured yet.</p>';
  }

  document.getElementById('geofence-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await apiRequest('/geofences', 'POST', {
      name: document.getElementById('gf-name').value.trim(),
      latitude: Number(document.getElementById('gf-lat').value),
      longitude: Number(document.getElementById('gf-lng').value),
      radius: Number(document.getElementById('gf-radius').value),
    });
    document.getElementById('gf-name').value = '';
    loadGeofences();
  });

  async function deleteGeofence(id) {
    await apiRequest(`/geofences/${id}`, 'DELETE');
    loadGeofences();
  }

  async function loadUsers() {
    const users = await apiRequest('/employees');
    document.getElementById('users-tbody').innerHTML = users
      .map(
        (u) => `
      <tr>
        <td>${u.id}</td>
        <td><strong>${u.name}</strong></td>
        <td>${u.email}</td>
        <td><span class="badge-status ${u.role === 'ADMIN' ? 'badge-pending' : 'badge-approved'}">${u.role}</span></td>
        <td>${u.jobTitle || 'FIELD'}</td>
        <td>${u.location || '-'}</td>
        <td style="display:flex;gap:8px">
          <button class="btn btn-outline" onclick='window.orbitPortal.openUserModal(${JSON.stringify(u).replace(/'/g, "&#39;")})'>Edit</button>
          <button class="btn btn-danger" onclick="window.orbitPortal.deleteUser('${u.id}')">Delete</button>
        </td>
      </tr>`
      )
      .join('');
    populateUserDropdowns();
  }

  function openUserModal(existing = null) {
    document.getElementById('user-modal').classList.remove('hidden');
    document.getElementById('user-modal-title').textContent = existing ? 'Edit Orbit User' : 'Add Orbit User';
    document.getElementById('usr-edit-id').value = existing ? existing.id : '';
    document.getElementById('usr-name').value = existing ? existing.name : '';
    document.getElementById('usr-email').value = existing ? existing.email : '';
    document.getElementById('usr-password').value = '';
    document.getElementById('usr-password').required = !existing;
    document.getElementById('usr-pass-label').textContent = existing ? 'New Password (optional)' : 'Password *';
    document.getElementById('usr-role').value = existing ? existing.role : 'EMPLOYEE';
    document.getElementById('usr-mode').value = existing ? existing.jobTitle || 'FIELD' : 'FIELD';
    document.getElementById('usr-location').value = existing ? existing.location || '' : '';
  }

  function closeUserModal() {
    document.getElementById('user-modal').classList.add('hidden');
  }

  document.getElementById('user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const editId = document.getElementById('usr-edit-id').value;
    const payload = {
      name: document.getElementById('usr-name').value.trim(),
      email: document.getElementById('usr-email').value.trim(),
      role: document.getElementById('usr-role').value,
      jobTitle: document.getElementById('usr-mode').value,
      designation: document.getElementById('usr-mode').value,
      location: document.getElementById('usr-location').value.trim(),
    };
    const pass = document.getElementById('usr-password').value;
    if (pass) payload.password = pass;

    if (editId) {
      await apiRequest(`/employees/${editId}`, 'PUT', payload);
    } else {
      await apiRequest('/employees', 'POST', payload);
    }
    closeUserModal();
    loadUsers();
  });

  async function deleteUser(id) {
    if (!confirm(`Delete user ${id}?`)) return;
    try {
      await apiRequest(`/employees/${id}`, 'DELETE');
      loadUsers();
    } catch (err) {
      alert(err.message);
    }
  }

  async function loadSettingsView() {
    const data = await apiRequest('/settings');
    if (data) {
      document.getElementById('set-punch-in-start').value = data.punch_in_start || '08:30';
      document.getElementById('set-punch-in-end').value = data.punch_in_end || '10:00';
      document.getElementById('set-punch-out-time').value = data.punch_out_time || '18:00';
      document.getElementById('set-grace-minutes').value = data.grace_minutes ?? 15;
      document.getElementById('set-location-provider').value = data.location_provider || 'GPS Preferred';
      document.getElementById('set-location-interval').value = data.location_update_interval || '30 Seconds';
      document.getElementById('set-gps-ratio').value = data.gps_ratio_count ?? 1;
      document.getElementById('set-cellular-ratio').value = data.cellular_ratio_count ?? 2;
      document.getElementById('set-half-day-minutes').value = data.half_day_minutes ?? 240;
      document.getElementById('set-full-day-minutes').value = data.full_day_minutes ?? 480;
      document.getElementById('set-min-working-minutes').value = data.min_working_minutes ?? 240;
      document.getElementById('set-max-working-minutes').value = data.max_working_minutes ?? 720;
      document.getElementById('set-overtime-threshold').value = data.overtime_threshold_minutes ?? 480;
    }
  }

  document.getElementById('settings-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const alertEl = document.getElementById('settings-alert');
    const btn = document.getElementById('save-settings-btn');
    btn.disabled = true;
    try {
      const res = await apiRequest('/settings', 'PUT', {
        punch_in_start: document.getElementById('set-punch-in-start').value.trim(),
        punch_in_end: document.getElementById('set-punch-in-end').value.trim(),
        punch_out_time: document.getElementById('set-punch-out-time').value.trim(),
        grace_minutes: Number(document.getElementById('set-grace-minutes').value),
        location_provider: document.getElementById('set-location-provider').value,
        location_update_interval: document.getElementById('set-location-interval').value,
        gps_ratio_count: Number(document.getElementById('set-gps-ratio').value),
        cellular_ratio_count: Number(document.getElementById('set-cellular-ratio').value),
        half_day_minutes: Number(document.getElementById('set-half-day-minutes').value),
        full_day_minutes: Number(document.getElementById('set-full-day-minutes').value),
        min_working_minutes: Number(document.getElementById('set-min-working-minutes').value),
        max_working_minutes: Number(document.getElementById('set-max-working-minutes').value),
        overtime_threshold_minutes: Number(document.getElementById('set-overtime-threshold').value),
      });
      alertEl.style.display = 'block';
      alertEl.style.background = 'rgba(16,185,129,0.12)';
      alertEl.style.color = '#059669';
      alertEl.textContent = `Settings saved live at config v${res.config_version}.`;
    } catch (err) {
      alertEl.style.display = 'block';
      alertEl.style.background = 'rgba(239,68,68,0.12)';
      alertEl.style.color = '#dc2626';
      alertEl.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  window.orbitPortal = {
    refreshOverview,
    loadLiveMap,
    loadReplay,
    toggleReplayPlay,
    resetReplay,
    openReplay: (uid, date) => {
      navigateTo('replay-view');
      loadReplay(uid, date);
    },
    loadSessions,
    loadPhotos,
    deletePhoto,
    deleteGeofence,
    openUserModal,
    closeUserModal,
    deleteUser,
  };

  if (getAuthToken()) {
    showDashboard();
  } else {
    showLogin();
  }
});
