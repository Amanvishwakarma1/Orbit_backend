const express = require('express');
const { Attendance, Employee, SystemSettings } = require('../models');
const { calculateShiftMetrics, parseTimeToMinutes } = require('../services/ShiftEngine');
const { emitLiveUpdate } = require('../sockets/socketGateway');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function toHHMM(value) {
  if (!value) return '';
  const str = String(value).trim();
  if (/^\d{1,2}:\d{2}/.test(str)) {
    const mins = parseTimeToMinutes(str);
    const h = Math.floor(mins / 60) % 24;
    const m = mins % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  return '';
}

function serializeAttendance(row, nameMap = null) {
  const plain = row.toObject ? row.toObject() : row;
  const totalHrs = plain.totalHours || 0;
  const hrsInt = Math.floor(totalHrs);
  const minsInt = Math.round((totalHrs - hrsInt) * 60);
  const workingHoursLabel =
    plain.checkOutTime && totalHrs > 0
      ? `${String(hrsInt).padStart(2, '0')}h ${String(minsInt).padStart(2, '0')}m`
      : plain.checkOutTime
      ? '00h 00m'
      : 'In Progress';

  const resolvedName = (nameMap && nameMap.get(plain.employeeId)) || plain.employeeName || plain.employeeId;

  return {
    id: String(plain._id || plain.id),
    employeeId: plain.employeeId,
    empCode: plain.employeeId,
    userId: plain.employeeId,
    userName: resolvedName,
    employeeName: resolvedName,
    date: plain.date,
    checkIn: plain.checkInTime,
    checkOut: plain.checkOutTime,
    checkInTime: plain.checkInTime,
    check_in_time: plain.checkInTime,
    checkOutTime: plain.checkOutTime,
    check_out_time: plain.checkOutTime,
    workingHours: workingHoursLabel,
    totalHours: totalHrs,
    total_hours: totalHrs,
    workingMinutes: plain.workingMinutes,
    overtimeMinutes: plain.overtimeMinutes,
    lateMinutes: plain.lateMinutes,
    isLate: plain.isLate,
    isHalfDay: plain.isHalfDay,
    status: plain.status,
    workMode: (plain.workMode || 'field').toLowerCase(),
    work_mode: (plain.workMode || 'FIELD').toUpperCase(),
    attendance_type: (plain.workMode || 'FIELD').toUpperCase(),
    checkInLat: plain.checkInLat,
    checkInLng: plain.checkInLng,
    checkOutLat: plain.checkOutLat,
    checkOutLng: plain.checkOutLng,
    autoCheckedOut: plain.autoCheckedOut,
    remarks: plain.remarks,
  };
}

async function buildNameMap(rows) {
  const ids = [...new Set(rows.map((r) => r.employeeId).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const emps = await Employee.find({ id: { $in: ids } }).select('id name').lean();
  const map = new Map();
  emps.forEach((e) => map.set(e.id, e.name));
  return map;
}

// GET /api/attendance
router.get('/', authenticateToken, async (req, res) => {
  try {
    const filter = {};
    if (req.query.date) filter.date = String(req.query.date).split('T')[0];
    if (req.query.employeeId || req.query.userId) {
      filter.employeeId = String(req.query.employeeId || req.query.userId).trim();
    }
    const rows = await Attendance.find(filter).sort({ date: -1, _id: -1 }).limit(500).lean();
    const nameMap = await buildNameMap(rows);
    return res.json(rows.map((r) => serializeAttendance(r, nameMap)));
  } catch (err) {
    console.error('[Attendance] List error:', err);
    return res.status(500).json({ message: 'Failed to load tracking sessions.' });
  }
});

// GET /api/attendance/employee/:employeeId
router.get('/employee/:employeeId', authenticateToken, async (req, res) => {
  try {
    const rows = await Attendance.find({ employeeId: req.params.employeeId })
      .sort({ date: -1, _id: -1 })
      .limit(120)
      .lean();
    const nameMap = await buildNameMap(rows);
    return res.json(rows.map((r) => serializeAttendance(r, nameMap)));
  } catch (err) {
    console.error('[Attendance] Employee history error:', err);
    return res.status(500).json({ message: 'Failed to fetch tracking history.' });
  }
});

// GET /api/attendance/status/:employeeId
router.get('/status/:employeeId', authenticateToken, async (req, res) => {
  try {
    const today = String(req.query.date || new Date().toISOString().split('T')[0]).split('T')[0];
    const record = await Attendance.findOne({ employeeId: req.params.employeeId, date: today })
      .sort({ _id: -1 })
      .lean();
    if (!record) {
      return res.json({ status: 'Not Started', isCheckedIn: false, record: null });
    }
    return res.json({
      status: record.checkOutTime ? 'Completed' : 'Checked In',
      isCheckedIn: Boolean(record.checkInTime && !record.checkOutTime),
      record: serializeAttendance(record),
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to fetch session status.' });
  }
});

// POST /api/attendance/switch-mode
router.post('/switch-mode', authenticateToken, async (req, res) => {
  try {
    const employeeId = String(req.body?.userId || req.body?.employeeId || req.user?.id || '').trim();
    const targetMode = String(req.body?.targetMode || 'field').toUpperCase();
    const today = new Date().toISOString().split('T')[0];

    if (employeeId) {
      const openRecord = await Attendance.findOne({
        employeeId,
        date: today,
        checkOutTime: null,
      }).sort({ _id: -1 });
      if (openRecord) {
        openRecord.workMode = targetMode;
        await openRecord.save();
      }
    }
    return res.json({ success: true, targetMode });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to switch tracking mode.' });
  }
});

// POST /api/attendance
router.post('/', authenticateToken, async (req, res) => {
  try {
    const employeeId = String(req.body?.userId || req.body?.employeeId || req.body?.empCode || req.user?.id || '').trim();
    if (!employeeId) {
      return res.status(400).json({ message: 'userId / employeeId is required.' });
    }

    const now = new Date();
    const rawDate =
      req.body?.date ||
      (req.body?.timestamp ? new Date(req.body.timestamp).toISOString().split('T')[0] : now.toISOString().split('T')[0]);
    const dateOnly = String(rawDate).split('T')[0];

    const rawCheckIn = req.body?.checkInTime || req.body?.checkIn || '';
    const rawCheckOut = req.body?.checkOutTime || req.body?.checkOut || '';
    const isCheckOut = Boolean(rawCheckOut || req.body?.action === 'CHECK_OUT');

    const workMode = String(req.body?.workMode || req.body?.attendanceType || req.body?.workType || 'FIELD').toUpperCase();
    const coords = req.body?.coords || {};
    const lat = req.body?.latitude ?? coords.lat ?? null;
    const lng = req.body?.longitude ?? coords.lon ?? coords.lng ?? null;

    const settings = await SystemSettings.findOne().sort({ _id: -1 }).lean();
    const shiftRules = settings
      ? {
          shiftStart: settings.punch_in_start,
          shiftEnd: settings.punch_out_time,
          graceMinutes: settings.grace_minutes,
          halfDayMinutes: settings.half_day_minutes,
          fullDayMinutes: settings.full_day_minutes,
          minWorkingMinutes: settings.min_working_minutes,
          maxWorkingMinutes: settings.max_working_minutes,
          overtimeThresholdMinutes: settings.overtime_threshold_minutes,
          allowCrossDay: settings.allow_cross_day,
        }
      : {};

    const empDoc = await Employee.findOne({ id: employeeId }).select('name').lean();
    const empName = req.body?.userName || empDoc?.name || employeeId;

    let record = await Attendance.findOne(
      isCheckOut ? { employeeId, checkOutTime: null } : { employeeId, date: dateOnly }
    ).sort({ _id: -1 });

    if (isCheckOut) {
      const checkOutVal = rawCheckOut || now.toISOString();
      if (!record) {
        const checkInVal = rawCheckIn || checkOutVal;
        const metrics = calculateShiftMetrics(toHHMM(checkInVal), toHHMM(checkOutVal), shiftRules);
        record = await Attendance.create({
          employeeId,
          employeeName: empName,
          date: dateOnly,
          checkInTime: checkInVal,
          checkOutTime: checkOutVal,
          workingMinutes: metrics.workingMinutes,
          totalHours: Number((metrics.workingMinutes / 60).toFixed(2)),
          overtimeMinutes: metrics.overtimeMinutes,
          lateMinutes: metrics.lateMinutes,
          isLate: metrics.isLate,
          isHalfDay: metrics.isHalfDay,
          workMode,
          status: metrics.status === 'INVALID_MIN_HOURS' ? 'COMPLETED' : metrics.status,
          checkOutLat: lat,
          checkOutLng: lng,
        });
      } else {
        const metrics = calculateShiftMetrics(
          toHHMM(record.checkInTime || rawCheckIn || checkOutVal),
          toHHMM(checkOutVal),
          shiftRules
        );
        const totalHours = Number((metrics.workingMinutes / 60).toFixed(2));
        record.checkOutTime = checkOutVal;
        record.workingMinutes = metrics.workingMinutes;
        record.totalHours = totalHours;
        record.overtimeMinutes = metrics.overtimeMinutes;
        record.lateMinutes = metrics.lateMinutes;
        record.isLate = metrics.isLate;
        record.isHalfDay = metrics.isHalfDay;
        record.status = metrics.status === 'INVALID_MIN_HOURS' ? 'COMPLETED' : metrics.status;
        if (lat !== null && lat !== undefined) record.checkOutLat = lat;
        if (lng !== null && lng !== undefined) record.checkOutLng = lng;
        await record.save();
      }
      const serialized = serializeAttendance(record);
      emitLiveUpdate('attendance:updated', { employeeId, action: 'CHECK_OUT', record: serialized });
      return res.json(serialized);
    }

    // Check-In flow
    if (record && !record.checkOutTime) {
      return res.json(serializeAttendance(record));
    }

    const checkInVal = rawCheckIn || now.toISOString();
    const metrics = calculateShiftMetrics(toHHMM(checkInVal), null, shiftRules);

    record = await Attendance.create({
      employeeId,
      employeeName: empName,
      date: dateOnly,
      checkInTime: checkInVal,
      workMode,
      status: 'ACTIVE',
      isLate: metrics.isLate,
      lateMinutes: metrics.lateMinutes,
      checkInLat: lat,
      checkInLng: lng,
    });

    const serialized = serializeAttendance(record);
    emitLiveUpdate('attendance:updated', { employeeId, action: 'CHECK_IN', record: serialized });
    return res.status(201).json(serialized);
  } catch (err) {
    console.error('[Attendance] Save session error:', err);
    return res.status(500).json({ message: 'Failed to save tracking session.' });
  }
});

// DELETE /api/attendance?userId=...
router.delete('/', authenticateToken, async (req, res) => {
  try {
    const userId = String(req.query.userId || req.user?.id || '').trim();
    if (!userId) return res.status(400).json({ message: 'userId query parameter is required.' });
    const isSelf = req.user?.id === userId;
    const isAdmin = String(req.user?.role || '').toUpperCase() === 'ADMIN';
    if (!isSelf && !isAdmin) return res.status(403).json({ message: 'Forbidden.' });

    const result = await Attendance.deleteMany({ employeeId: userId });
    return res.json({ success: true, deleted: result.deletedCount || 0 });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to clear session records.' });
  }
});

module.exports = router;
module.exports.serializeAttendance = serializeAttendance;
