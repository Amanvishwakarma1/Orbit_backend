const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { calculateShiftMetrics, parseTimeToMinutes } = require('../services/ShiftEngine');

test('ShiftEngine parses 24h and 12h time strings accurately', () => {
  assert.equal(parseTimeToMinutes('08:30'), 510);
  assert.equal(parseTimeToMinutes('06:15 PM'), 1095);
  assert.equal(parseTimeToMinutes('12:00 AM'), 0);
});

test('ShiftEngine computes full day, half day, cross-day, and open session status', () => {
  const inProgress = calculateShiftMetrics('08:35', null);
  assert.equal(inProgress.status, 'MISSING_PUNCH_OUT');
  assert.equal(inProgress.isLate, false);

  const fullDay = calculateShiftMetrics('08:30', '18:00');
  assert.equal(fullDay.status, 'PRESENT');
  assert.equal(fullDay.workingMinutes, 570);
  assert.equal(fullDay.isOvertime, true);
  assert.equal(fullDay.overtimeMinutes, 90);

  const crossDay = calculateShiftMetrics('22:00', '06:00', { allowCrossDay: true });
  assert.equal(crossDay.workingMinutes, 480);
  assert.equal(crossDay.status, 'PRESENT');
});

test('Web portal bundle contains no hardcoded legacy IP and renders Orbit Command', () => {
  const htmlPath = path.join(__dirname, '..', 'public', 'index.html');
  const content = fs.readFileSync(htmlPath, 'utf8');
  assert.match(content, /Orbit Command/i);
  assert.equal(/45\.122\.121\.237/.test(content), false);
});

test('MongoDB and Cloudinary configs contain no hardcoded live credentials', () => {
  const dbCfg = fs.readFileSync(path.join(__dirname, '..', 'config', 'database.js'), 'utf8');
  const cloudCfg = fs.readFileSync(path.join(__dirname, '..', 'config', 'cloudinary.js'), 'utf8');
  assert.equal(/mongodb\+srv:\/\/.+:.+@/i.test(dbCfg), false);
  assert.equal(/neon\.tech/i.test(dbCfg), false);
  assert.match(dbCfg, /process\.env\.MONGODB_URI/);
  assert.match(cloudCfg, /process\.env\.CLOUDINARY_CLOUD_NAME/);
});

test('Mongoose models initialize cleanly without PostgreSQL dependencies', () => {
  const models = require('../models');
  assert.ok(models.Employee);
  assert.ok(models.Attendance);
  assert.ok(models.Footprint);
  assert.ok(models.Media);
  assert.ok(models.Geofence);
  assert.ok(models.SystemSettings);
  assert.ok(models.AuditLog);
});
