const { test } = require('node:test');
const assert = require('node:assert/strict');
const { evaluateFootprint, captureFixAgeMs } = require('../utils/footprintValidation');

const CAPTURE = 1_790_000_000_000;
const TRUE_POS = { latitude: 25.749165, longitude: 84.252267 };
const FROZEN_POS = { latitude: 25.748266, longitude: 84.248129 };

const footprint = (overrides = {}) => ({
  userId: 'EMP001',
  timestamp: CAPTURE,
  trackingMethod: 'GPS',
  locationSource: 'GPS',
  ...TRUE_POS,
  accuracy: 8,
  fixTimestamp: CAPTURE - 2000,
  fixAgeMs: 2000,
  validationStatus: 'ACCEPTED',
  ...overrides,
});

test('fresh accurate fix keeps its coordinates', () => {
  const r = evaluateFootprint(footprint());
  assert.equal(r.status, 'ACCEPTED');
  assert.equal(r.keepCoordinates, true);
});

test('stale fix (device-reported age) loses its coordinates', () => {
  const r = evaluateFootprint(footprint({ ...FROZEN_POS, fixAgeMs: 90 * 60_000, fixTimestamp: CAPTURE - 90 * 60_000 }));
  assert.equal(r.status, 'REJECTED_STALE');
  assert.equal(r.keepCoordinates, false);
});

test('stale fix is caught from fixTimestamp when fixAgeMs is absent (iOS / Expo clients)', () => {
  const r = evaluateFootprint(footprint({ fixAgeMs: undefined, fixTimestamp: CAPTURE - 10 * 60_000 }));
  assert.equal(r.status, 'REJECTED_STALE');
});

test('low-accuracy fix at the incident position loses its coordinates', () => {
  const r = evaluateFootprint(footprint({ ...FROZEN_POS, accuracy: 420 }));
  assert.equal(r.status, 'REJECTED_LOW_ACCURACY');
  assert.equal(r.keepCoordinates, false);
});

test('fix without accuracy is rejected', () => {
  assert.equal(evaluateFootprint(footprint({ accuracy: null })).status, 'REJECTED_NO_ACCURACY');
});

test('repeated cached fix rejected on the device stays rejected on the server', () => {
  const r = evaluateFootprint(footprint({ validationStatus: 'REJECTED_REPEATED_FIX' }));
  assert.equal(r.status, 'REJECTED_REPEATED_FIX');
  assert.equal(r.keepCoordinates, false);
});

test('network delay: a fix fresh at capture is accepted even when uploaded hours later', () => {
  // Offline queue drained 3 h after capture: only capture-time age matters, not server time.
  const realNow = Date.now;
  Date.now = () => CAPTURE + 3 * 3_600_000;
  try {
    const r = evaluateFootprint(footprint({ fixAgeMs: 5000 }));
    assert.equal(r.status, 'ACCEPTED');
  } finally {
    Date.now = realNow;
  }
});

test('service restart: duplicate upload of the same record evaluates identically', () => {
  const item = footprint();
  assert.deepEqual(evaluateFootprint(item), evaluateFootprint({ ...item }));
});

test('mock fix keeps coordinates but is flagged for audit', () => {
  const r = evaluateFootprint(footprint({ isMockLocation: true }));
  assert.equal(r.status, 'MOCK_FLAGGED');
  assert.equal(r.keepCoordinates, true);
});

test('stale mock fix is still rejected', () => {
  assert.equal(evaluateFootprint(footprint({ isMockLocation: true, fixAgeMs: 600_000 })).status, 'REJECTED_STALE');
});

test('GPS to network transition: Wi-Fi grade kept, cell grade dropped', () => {
  assert.equal(evaluateFootprint(footprint({ locationSource: 'NETWORK', captureSource: 'FUSED_BALANCED', accuracy: 45 })).status, 'ACCEPTED');
  assert.equal(evaluateFootprint(footprint({ locationSource: 'NETWORK', captureSource: 'FUSED_BALANCED', accuracy: 900, ...FROZEN_POS })).status, 'REJECTED_LOW_ACCURACY');
});

test('older app versions without fix time are still accuracy-checked', () => {
  const legacy = { userId: 'EMP001', timestamp: CAPTURE, trackingMethod: 'GPS', ...FROZEN_POS, accuracy: 1000 };
  assert.equal(evaluateFootprint(legacy).status, 'REJECTED_LOW_ACCURACY');
  assert.equal(evaluateFootprint({ ...legacy, accuracy: 12 }).status, 'ACCEPTED');
});

test('GPS_OFF is classified only by trackingMethod', () => {
  assert.equal(evaluateFootprint({ trackingMethod: 'GPS_OFF' }).status, 'GPS_OFF');
});

test('cellular ping without coordinates is NOT treated as GPS off', () => {
  // Older native builds send locationEnabled=false for every cellular ping.
  const r = evaluateFootprint({ trackingMethod: 'CELLULAR', locationSource: 'CELLULAR', locationEnabled: false, cellId: 1234 });
  assert.equal(r.status, 'NO_FIX');
  assert.notEqual(r.status, 'GPS_OFF');
});

test('invalid coordinates are rejected', () => {
  assert.equal(evaluateFootprint(footprint({ latitude: 0, longitude: 0 })).status, 'REJECTED_INVALID_COORDINATES');
  assert.equal(evaluateFootprint(footprint({ latitude: 91 })).status, 'REJECTED_INVALID_COORDINATES');
});

test('fix age falls back to unknown when clocks disagree', () => {
  assert.equal(captureFixAgeMs({ timestamp: CAPTURE, fixTimestamp: CAPTURE + 60_000 }), null);
  assert.equal(captureFixAgeMs({ timestamp: CAPTURE, fixTimestamp: CAPTURE - 1500 }), 1500);
  assert.equal(captureFixAgeMs({ timestamp: CAPTURE }), null);
});
