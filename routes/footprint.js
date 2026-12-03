const express = require('express');
const { Footprint, Employee, Attendance } = require('../models');
const { evaluateFootprint } = require('../utils/footprintValidation');
const { summarizeCoverage } = require('../utils/footprintCoverage');
const { emitLiveUpdate } = require('../sockets/socketGateway');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function normalizeTimestampDate(ts) {
  if (!ts) return new Date();
  if (typeof ts === 'number' || /^\d+$/.test(String(ts))) {
    const num = Number(ts);
    const d = new Date(num);
    if (!isNaN(d.getTime())) return d;
  }
  const parsed = new Date(ts);
  return isNaN(parsed.getTime()) ? new Date() : parsed;
}

function serializeFootprint(fp, nameMap = null) {
  const plain = fp.toObject ? fp.toObject() : fp;
  const resolvedName = (nameMap && nameMap.get(plain.employeeId)) || plain.employeeName || plain.employeeId;
  return {
    id: String(plain._id || plain.id),
    clientId: plain.clientId,
    employeeId: plain.employeeId,
    employee_id: plain.employeeId,
    userId: plain.employeeId,
    name: resolvedName,
    employeeName: resolvedName,
    latitude: plain.latitude,
    longitude: plain.longitude,
    accuracy: plain.accuracy,
    altitude: plain.altitude,
    speed: plain.speed,
    bearing: plain.bearing,
    timestamp: plain.timestamp instanceof Date ? plain.timestamp.toISOString() : plain.timestamp,
    fixTimestamp: plain.fixTimestamp,
    fixAgeMs: plain.fixAgeMs,
    date: plain.date,
    provider: plain.locationSource || plain.trackingMethod || 'GPS',
    location_type: plain.trackingMethod || plain.locationSource || 'GPS',
    trackingMethod: plain.trackingMethod,
    locationSource: plain.locationSource,
    captureSource: plain.captureSource,
    validationStatus: plain.validationStatus,
    isMockLocation: Boolean(plain.isMockLocation),
    cellId: plain.cellId,
    lac: plain.lac,
    mcc: plain.mcc,
    mnc: plain.mnc,
    batteryLevel: plain.batteryLevel,
    address: plain.address,
  };
}

async function processSingleFootprint(item) {
  const employeeId = String(item.userId || item.employeeId || '').trim();
  if (!employeeId) return { skipped: true };

  const validation = evaluateFootprint(item);
  const captureDate = normalizeTimestampDate(item.timestamp);
  const dateOnly = item.date || captureDate.toISOString().split('T')[0];
  const clientId = item.id ? String(item.id) : null;

  if (clientId) {
    const existing = await Footprint.findOne({ clientId, employeeId });
    if (existing) {
      return { record: existing, uploadedId: clientId, validation };
    }
  }

  const record = await Footprint.create({
    clientId,
    employeeId,
    employeeName: item.userName || item.employeeName || null,
    latitude: validation.keepCoordinates ? Number(item.latitude) : null,
    longitude: validation.keepCoordinates ? Number(item.longitude) : null,
    accuracy: item.accuracy !== undefined && item.accuracy !== null ? Number(item.accuracy) : null,
    altitude: item.altitude !== undefined && item.altitude !== null ? Number(item.altitude) : null,
    speed: item.speed !== undefined && item.speed !== null ? Number(item.speed) : null,
    bearing: item.bearing !== undefined && item.bearing !== null ? Number(item.bearing) : null,
    timestamp: captureDate,
    fixTimestamp: item.fixTimestamp ? normalizeTimestampDate(item.fixTimestamp) : null,
    fixAgeMs: item.fixAgeMs !== undefined && item.fixAgeMs !== null ? Math.round(Number(item.fixAgeMs)) : null,
    date: dateOnly,
    trackingMethod: String(item.trackingMethod || item.location_type || 'GPS'),
    locationSource: String(item.locationSource || item.provider || item.trackingMethod || 'GPS'),
    captureSource: item.captureSource ? String(item.captureSource) : null,
    validationStatus: validation.status,
    isMockLocation: Boolean(item.isMockLocation),
    cellId: item.cellId ? String(item.cellId) : null,
    lac: item.lac ? String(item.lac) : null,
    mcc: item.mcc ? String(item.mcc) : null,
    mnc: item.mnc ? String(item.mnc) : null,
    batteryLevel: item.batteryLevel !== undefined && item.batteryLevel !== null ? Number(item.batteryLevel) : null,
    address: item.address || null,
  });

  if (validation.keepCoordinates && record.latitude && record.longitude) {
    emitLiveUpdate('footprint:live', serializeFootprint(record));
  }

  return { record, uploadedId: clientId || String(record._id), validation };
}

async function handleDailyRoute(req, res, targetEmployeeId) {
  try {
    const employeeId = String(targetEmployeeId || '').trim();
    const date = String(req.query.date || new Date().toISOString().split('T')[0]).split('T')[0];

    const rows = await Footprint.find({ employeeId, date }).sort({ timestamp: 1, _id: 1 }).lean();
    const emp = await Employee.findOne({ id: employeeId }).select('name').lean();
    const nameMap = emp ? new Map([[emp.id, emp.name]]) : null;

    const formatted = rows.map((r) => serializeFootprint(r, nameMap));
    const validPoints = formatted.filter(
      (p) => p.latitude !== null && p.longitude !== null && Number(p.latitude) !== 0 && Number(p.longitude) !== 0
    );

    const coverage = summarizeCoverage ? summarizeCoverage(formatted) : null;

    return res.json({
      employeeId,
      date,
      totalRaw: formatted.length,
      validCount: validPoints.length,
      footprints: validPoints,
      allPoints: formatted,
      coverage,
    });
  } catch (err) {
    console.error('[Footprint] Daily route replay error:', err);
    return res.status(500).json({ message: 'Failed to load daily tracking route.' });
  }
}

// GET /api/footprints?userId=...&limit=...
router.get('/', authenticateToken, async (req, res) => {
  try {
    const filter = {};
    const targetUser = req.query.userId || req.query.employeeId;
    if (targetUser) filter.employeeId = String(targetUser).trim();
    if (req.query.date) filter.date = String(req.query.date).split('T')[0];
    const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 150));

    const rows = await Footprint.find(filter).sort({ timestamp: -1, _id: -1 }).limit(limit).lean();
    const empIds = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))];
    const emps = empIds.length ? await Employee.find({ id: { $in: empIds } }).select('id name').lean() : [];
    const nameMap = new Map(emps.map((e) => [e.id, e.name]));

    return res.json(rows.map((r) => serializeFootprint(r, nameMap)));
  } catch (err) {
    console.error('[Footprint] List error:', err);
    return res.status(500).json({ message: 'Failed to load footprints.' });
  }
});

// POST /api/footprints/batch
router.post('/batch', async (req, res) => {
  try {
    const items = Array.isArray(req.body)
      ? req.body
      : Array.isArray(req.body?.locations)
      ? req.body.locations
      : Array.isArray(req.body?.footprints)
      ? req.body.footprints
      : [];

    const uploadedIds = [];
    let accepted = 0;
    let rejected = 0;

    for (const item of items) {
      const result = await processSingleFootprint(item);
      if (result.skipped) continue;
      if (result.uploadedId) uploadedIds.push(result.uploadedId);
      if (result.validation.keepCoordinates) accepted++;
      else rejected++;
    }

    return res.status(200).json({
      success: true,
      uploadedIds,
      accepted,
      rejected,
      total: uploadedIds.length,
    });
  } catch (err) {
    console.error('[Footprint] Batch ingest error:', err);
    return res.status(500).json({ message: 'Failed to ingest location batch.' });
  }
});

// POST /api/footprints
router.post('/', async (req, res) => {
  try {
    const result = await processSingleFootprint(req.body || {});
    if (result.skipped) {
      return res.status(400).json({ message: 'userId / employeeId is required.' });
    }
    return res.status(201).json(serializeFootprint(result.record));
  } catch (err) {
    console.error('[Footprint] Single ingest error:', err);
    return res.status(500).json({ message: 'Failed to record footprint.' });
  }
});

// DELETE /api/footprints?userId=...
router.delete('/', authenticateToken, async (req, res) => {
  try {
    const userId = String(req.query.userId || req.user?.id || '').trim();
    if (!userId) return res.status(400).json({ message: 'userId query parameter is required.' });
    const isSelf = req.user?.id === userId;
    const isAdmin = String(req.user?.role || '').toUpperCase() === 'ADMIN';
    if (!isSelf && !isAdmin) return res.status(403).json({ message: 'Forbidden.' });

    const result = await Footprint.deleteMany({ employeeId: userId });
    return res.json({ success: true, deleted: result.deletedCount || 0 });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to clear footprints.' });
  }
});

// GET /api/footprints/live
router.get('/live', authenticateToken, async (req, res) => {
  try {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const rows = await Footprint.find({
      timestamp: { $gte: cutoff },
      latitude: { $ne: null },
      longitude: { $ne: null },
    })
      .sort({ timestamp: -1 })
      .limit(1000)
      .lean();

    const empIds = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))];
    const emps = empIds.length ? await Employee.find({ id: { $in: empIds } }).select('id name').lean() : [];
    const nameMap = new Map(emps.map((e) => [e.id, e.name]));

    const latestByUser = new Map();
    for (const row of rows) {
      if (!latestByUser.has(row.employeeId)) {
        latestByUser.set(row.employeeId, serializeFootprint(row, nameMap));
      }
    }

    const today = new Date().toISOString().split('T')[0];
    const activeSessions = await Attendance.find({ date: today, checkOutTime: null })
      .select('employeeId')
      .lean();
    const activeSet = new Set(activeSessions.map((a) => a.employeeId));

    const result = Array.from(latestByUser.values()).map((u) => ({
      ...u,
      is_checked_in: activeSet.has(u.employeeId),
    }));

    return res.json(result);
  } catch (err) {
    console.error('[Footprint] Live map fetch error:', err);
    return res.status(500).json({ message: 'Failed to load live tracking data.' });
  }
});

// GET /api/footprints/employee/:employeeId/daily?date=YYYY-MM-DD
router.get('/employee/:employeeId/daily', authenticateToken, (req, res) => {
  return handleDailyRoute(req, res, req.params.employeeId);
});

// GET /api/footprints/daily?employeeId=...&date=YYYY-MM-DD
router.get('/daily', authenticateToken, (req, res) => {
  const employeeId = String(req.query.employeeId || req.query.userId || req.user?.id || '');
  return handleDailyRoute(req, res, employeeId);
});

module.exports = router;
