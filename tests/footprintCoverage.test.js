const { test } = require('node:test');
const assert = require('node:assert/strict');
const { computeCoverage, parseIntervalMs } = require('../utils/footprintCoverage');

const START = 1_790_000_000_000;
const INTERVAL = 30_000;
const at = (i, overrides = {}) => ({ timestamp: START + i * INTERVAL, latitude: 25.7, longitude: 84.2, ...overrides });

test('parses the configured interval strings', () => {
  assert.equal(parseIntervalMs('30 Seconds'), 30_000);
  assert.equal(parseIntervalMs('10 Seconds'), 10_000);
  assert.equal(parseIntervalMs('5 Minutes'), 300_000);
  assert.equal(parseIntervalMs(60), 60_000);
  assert.equal(parseIntervalMs(undefined), 30_000);
  assert.equal(parseIntervalMs('garbage'), 30_000);
});

test('an unbroken shift has full coverage and no gaps', () => {
  const footprints = Array.from({ length: 11 }, (_, i) => at(i));
  const r = computeCoverage(footprints, { intervalMs: INTERVAL });
  assert.equal(r.expectedPings, 11);
  assert.equal(r.receivedPings, 11);
  assert.equal(r.coveragePercent, 100);
  assert.deepEqual(r.gaps, []);
});

test('normal jitter below two intervals is not reported as a gap', () => {
  const footprints = [at(0), { ...at(1), timestamp: at(1).timestamp + 25_000 }, at(3)];
  assert.deepEqual(computeCoverage(footprints, { intervalMs: INTERVAL }).gaps, []);
});

test('a ten-minute outage is reported with the number of missed pings', () => {
  const footprints = [at(0), at(1), at(21), at(22)];
  const r = computeCoverage(footprints, { intervalMs: INTERVAL });
  assert.equal(r.gaps.length, 1);
  assert.equal(r.gaps[0].from, at(1).timestamp);
  assert.equal(r.gaps[0].to, at(21).timestamp);
  assert.equal(r.gaps[0].durationMs, 20 * INTERVAL);
  assert.equal(r.gaps[0].missedPings, 19);
  assert.equal(r.missingDurationMs, 20 * INTERVAL);
});

test('silence after the last ping until clock-out counts as a gap', () => {
  const footprints = [at(0), at(1)];
  const r = computeCoverage(footprints, { intervalMs: INTERVAL, from: START, to: at(10).timestamp });
  assert.equal(r.gaps.length, 1);
  assert.equal(r.gaps[0].from, at(1).timestamp);
  assert.equal(r.gaps[0].to, at(10).timestamp);
  assert.equal(r.expectedPings, 11);
  assert.equal(r.coveragePercent, 18);
});

test('pings without a position count as received and are broken down by reason', () => {
  const footprints = [
    at(0),
    at(1, { latitude: null, longitude: null, trackingMethod: 'GPS_OFF', validationStatus: 'GPS_OFF' }),
    at(2, { latitude: null, longitude: null, validationStatus: 'NO_FIX' }),
    at(3, { latitude: null, longitude: null, validationStatus: 'NO_FIX' }),
  ];
  const r = computeCoverage(footprints, { intervalMs: INTERVAL });
  assert.equal(r.receivedPings, 4);
  assert.equal(r.pingsWithLocation, 1);
  assert.deepEqual(r.noLocationReasons, { GPS_OFF: 1, NO_FIX: 2 });
  assert.deepEqual(r.gaps, []);
});

test('footprints outside the requested window are ignored', () => {
  const footprints = [at(-5), at(0), at(1), at(2), at(50)];
  const r = computeCoverage(footprints, { intervalMs: INTERVAL, from: START, to: at(2).timestamp });
  assert.equal(r.receivedPings, 3);
  assert.deepEqual(r.gaps, []);
});

test('no footprints at all yields an empty report, or one full gap for a given window', () => {
  assert.equal(computeCoverage([], { intervalMs: INTERVAL }).expectedPings, 0);
  const r = computeCoverage([], { intervalMs: INTERVAL, from: START, to: at(4).timestamp });
  assert.equal(r.receivedPings, 0);
  assert.equal(r.gaps.length, 1);
  assert.equal(r.coveragePercent, 0);
});
