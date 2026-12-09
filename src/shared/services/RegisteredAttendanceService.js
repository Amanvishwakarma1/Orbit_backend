const { Op } = require('../../core/database/mongoOperators');
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const PayrollRun = require('../models/PayrollRun');
const ShiftEngine = require('./ShiftEngine');
const LeaveBalanceService = require('../../modules/hrms/leave/services/LeaveBalanceService');

const { parseDateParts, toISO } = LeaveBalanceService;

const STANDARD_DAY_MINUTES = 480;   // 8 hours
const FULL_DAY_MIN_MINUTES = 470;   // 7 hours 50 minutes
const THREE_QUARTER_MIN_MINUTES = 240; // 4 hours
const HALF_DAY_MIN_MINUTES = 120;   // 2 hours
const LOCKED_RUN_STATUSES = ['APPROVED', 'PAID'];

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const lower = (v) => String(v || '').trim().toLowerCase();
const text = (v, max = 500) => (v === null || v === undefined ? '' : String(v).trim().slice(0, max));

const istDate = (ms = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));

const isoOf = (v) => {
  const p = parseDateParts(v);
  return p ? toISO(p) : null;
};

function parseDurationToSeconds(val) {
  if (val === null || val === undefined || val === '' || val === '-') return null;
  if (typeof val === 'number' && !isNaN(val)) return Math.max(0, Math.round(val * 3600));
  const str = String(val).trim();
  if (/^0s$/i.test(str)) return 0;

  const hmsMatch = str.match(/^(\d{1,3}):(\d{2})(?::(\d{2}))?$/);
  if (hmsMatch) {
    return parseInt(hmsMatch[1], 10) * 3600 + parseInt(hmsMatch[2], 10) * 60 + parseInt(hmsMatch[3] || '0', 10);
  }

  const hMatch = str.match(/(\d+)\s*h/i);
  const mMatch = str.match(/(\d+)\s*m/i);
  const sMatch = str.match(/(\d+)\s*s/i);
  if (hMatch || mMatch || sMatch) {
    const h = hMatch ? parseInt(hMatch[1], 10) : 0;
    const m = mMatch ? parseInt(mMatch[1], 10) : 0;
    const s = sMatch ? parseInt(sMatch[1], 10) : 0;
    return h * 3600 + m * 60 + s;
  }
  return null;
}

function formatSecondsToHHMMSS(totalSeconds) {
  if (totalSeconds == null || isNaN(totalSeconds)) return '00:00:00';
  const safe = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseMonth(month) {
  const raw = String(month || istDate().slice(0, 7)).trim();
  const m = /^(\d{4})-(\d{2})$/.exec(raw);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) {
    const err = new Error('month must be YYYY-MM.');
    err.status = 400;
    err.code = 'INVALID_MONTH';
    throw err;
  }
  return { month: raw, year: Number(m[1]), mon: Number(m[2]) };
}

/**
 * Computes automatic Registered Attendance credit from total worked minutes and overtime approval:
 * - < 2h (< 120m): 0
 * - 2h to < 4h (120m..239m): 0.5
 * - 4h to < 7h 50m (240m..469m): 0.75
 * - >= 7h 50m (>= 470m): 1
 * - Approved overtime (>8h): 1 + (overtimeMinutes / 480) rounded to 2 decimals
 */
function computeAutoAttendanceCredit({ totalMinutes = 0, overtimeStatus = 'NONE', overtimeMinutes = 0 } = {}) {
  const mins = Math.max(0, Number(totalMinutes) || 0);
  const otStatus = String(overtimeStatus || '').trim().toUpperCase();
  const otMins = Math.max(0, Number(overtimeMinutes) || 0);

  if (otStatus === 'APPROVED' && otMins > 0) {
    return round2(1 + otMins / STANDARD_DAY_MINUTES);
  }
  if (mins >= FULL_DAY_MIN_MINUTES) return 1;
  if (mins >= THREE_QUARTER_MIN_MINUTES) return 0.75;
  if (mins >= HALF_DAY_MIN_MINUTES) return 0.5;
  return 0;
}

/**
 * Merges multiple same-day sessions into non-overlapping interval seconds + handles field hours.
 */
function resolveDayDurationSeconds(rows, emp, date) {
  if (!rows || rows.length === 0) return { totalSeconds: 0, overtimeStatus: 'NONE', overtimeMinutes: 0, isActiveOpenToday: false, isSyntheticPresent: false };

  const anyEdited = rows.find((r) => r.registeredAttendance !== null && r.registeredAttendance !== undefined);
  const allMethods = rows.map((r) => String(r.checkInMethod || '').toUpperCase());
  const isSynthetic = allMethods.some((m) => m === 'ADMIN_REGISTER' || m === 'REGULARIZED') && rows.every((r) => !r.checkOut);
  const isField = rows.some((r) => ShiftEngine.isFieldCalculationApplicable(r, emp));

  // Detect overtime approval across any session on the day
  const approvedRow = rows.find((r) => String(r.overtimeStatus || '').toUpperCase() === 'APPROVED' && Number(r.overtimeMinutes || 0) > 0);
  const pendingOrOtherStatus = rows.find((r) => r.overtimeStatus && r.overtimeStatus !== 'NONE')?.overtimeStatus || 'NONE';

  const today = istDate();
  const hasClosedRow = rows.some((r) => r.checkIn && r.checkOut);
  const hasOpenRow = rows.some((r) => r.checkIn && !r.checkOut);
  const isActiveOpenToday = date >= today && hasOpenRow && !hasClosedRow;

  if (isField) {
    // Field staff: authoritative duration is stored in workingHours / geofence+travel+lunch fields
    let bestSecs = 0;
    for (const r of rows) {
      const hasComponents = Number(r.geofenceWorkHours || 0) > 0 || Number(r.firstSiteTravelHours || 0) > 0 || Number(r.lastSiteTravelHours || 0) > 0;
      if (hasComponents) {
        const compSecs = Math.round((
          Number(r.firstSiteTravelHours || 0) +
          Number(r.geofenceWorkHours || 0) +
          Number(r.interSiteTravelHours || 0) +
          Number(r.lastSiteTravelHours || 0) +
          Number(r.lunchHours || 0)
        ) * 3600);
        if (compSecs > bestSecs) bestSecs = compSecs;
      } else {
        const storedSecs = parseDurationToSeconds(r.workingHours);
        if (storedSecs != null && storedSecs > bestSecs) bestSecs = storedSecs;
      }
    }
    const totalMinutes = Math.floor(bestSecs / 60);
    const overtimeMinutes = approvedRow
      ? Number(approvedRow.overtimeMinutes || Math.max(0, totalMinutes - STANDARD_DAY_MINUTES))
      : Math.max(0, totalMinutes - STANDARD_DAY_MINUTES);
    return {
      totalSeconds: bestSecs,
      overtimeStatus: approvedRow ? 'APPROVED' : pendingOrOtherStatus,
      overtimeMinutes,
      isActiveOpenToday,
      isSyntheticPresent: isSynthetic,
      editedRow: anyEdited || null
    };
  }

  // Office staff: sum unique non-overlapping closed check-in -> check-out intervals; fallback to stored workingHours if needed
  const intervals = [];
  let maxStoredSecs = 0;
  for (const r of rows) {
    const stored = parseDurationToSeconds(r.workingHours);
    if (stored != null && stored > maxStoredSecs) maxStoredSecs = stored;

    if (!r.checkIn || !r.checkOut) continue;
    const inSecs = ShiftEngine.parseTimeToSeconds(r.checkIn);
    const outSecs = ShiftEngine.parseTimeToSeconds(r.checkOut);
    if (inSecs == null || outSecs == null) continue;
    let start = inSecs;
    let end = outSecs;
    if (end === start) continue;
    if (end < start) {
      if (Math.floor(start / 60) >= 19 * 60 && Math.floor(end / 60) <= 12 * 60) {
        end += 86400;
      } else {
        continue; // inverted punch adds 0
      }
    }
    intervals.push([start, end]);
  }

  let totalSeconds = 0;
  if (intervals.length > 0) {
    intervals.sort((a, b) => a[0] - b[0]);
    let [curS, curE] = intervals[0];
    for (let i = 1; i < intervals.length; i++) {
      const [s, e] = intervals[i];
      if (s <= curE) curE = Math.max(curE, e);
      else {
        totalSeconds += curE - curS;
        curS = s;
        curE = e;
      }
    }
    totalSeconds += curE - curS;
  } else if (isSynthetic) {
    totalSeconds = maxStoredSecs || FULL_DAY_MIN_MINUTES * 60;
  } else if (hasClosedRow) {
    totalSeconds = maxStoredSecs;
  }

  // When admin explicitly rejected overtime (>8h), cap working display/minutes at 8h
  const hasRejected = rows.some((r) => String(r.overtimeStatus || '').toUpperCase() === 'REJECTED');
  if (!approvedRow && hasRejected && totalSeconds > STANDARD_DAY_MINUTES * 60) {
    totalSeconds = STANDARD_DAY_MINUTES * 60;
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  const overtimeMinutes = approvedRow
    ? Number(approvedRow.overtimeMinutes || Math.max(0, totalMinutes - STANDARD_DAY_MINUTES))
    : Math.max(0, totalMinutes - STANDARD_DAY_MINUTES);

  return {
    totalSeconds,
    overtimeStatus: approvedRow ? 'APPROVED' : pendingOrOtherStatus,
    overtimeMinutes,
    isActiveOpenToday,
    isSyntheticPresent: isSynthetic,
    editedRow: anyEdited || null
  };
}

/**
 * Resolves day attendance credit & exception state for one (employee, date) group of attendance rows.
 */
function resolveDayMetrics(rows, emp, date) {
  const plainRows = rows.map((r) => (r.get ? r.get({ plain: true }) : r));
  const duration = resolveDayDurationSeconds(plainRows, emp, date);
  const totalMinutes = Math.floor(duration.totalSeconds / 60);

  const autoCredit = duration.isActiveOpenToday
    ? 1
    : (duration.isSyntheticPresent && duration.totalSeconds === 0
      ? 1
      : computeAutoAttendanceCredit({
          totalMinutes,
          overtimeStatus: duration.overtimeStatus,
          overtimeMinutes: duration.overtimeMinutes
        }));

  const editedRow = duration.editedRow;
  const hasManualEdit = Boolean(editedRow && editedRow.registeredAttendance !== null && editedRow.registeredAttendance !== undefined && !isNaN(Number(editedRow.registeredAttendance)));
  const effectiveCredit = hasManualEdit ? round2(Math.max(0, Number(editedRow.registeredAttendance))) : autoCredit;

  return {
    date,
    totalSeconds: duration.totalSeconds,
    totalMinutes,
    workingHours: formatSecondsToHHMMSS(duration.totalSeconds),
    overtimeStatus: duration.overtimeStatus,
    overtimeMinutes: duration.overtimeMinutes,
    autoAttendance: autoCredit,
    registeredAttendance: effectiveCredit,
    isEdited: hasManualEdit,
    isActiveOpenToday: duration.isActiveOpenToday,
    isException: !duration.isActiveOpenToday && effectiveCredit !== 1,
    editedBy: editedRow?.registeredAttendanceEditedBy || null,
    editedAt: editedRow?.registeredAttendanceEditedAt || null,
    note: editedRow?.registeredAttendanceNote || null,
    attendanceIds: plainRows.map((r) => r.id)
  };
}

async function lockFor(month, transaction) {
  const runs = await PayrollRun.findAll({ where: { month }, attributes: ['id', 'status', 'lopSource'], transaction });
  const locking = runs.find((r) => r.lopSource === 'REGISTER' && LOCKED_RUN_STATUSES.includes(r.status));
  return locking ? { runId: locking.id, status: locking.status } : null;
}

async function loadActiveEmployeesAndIndex() {
  const employees = await Employee.findAll({
    where: {
      [Op.and]: [
        { [Op.or]: [{ status: { [Op.in]: ['ACTIVE', 'Active', 'active'] } }, { status: null }] },
        { [Op.or]: [{ isSystemAccount: false }, { isSystemAccount: null }] }
      ]
    },
    order: [['name', 'ASC']]
  });
  const empByKey = new Map();
  const empByName = new Map();
  for (const e of employees) {
    empByKey.set(lower(e.id), e);
    if (e.empCode) empByKey.set(lower(e.empCode), e);
    if (e.name) empByName.set(lower(e.name), e);
  }
  const findEmp = (userId, userName) => empByKey.get(lower(userId)) || empByName.get(lower(userName)) || null;
  return { employees, findEmp };
}

/**
 * Returns month exception rows where registeredAttendance !== 1 (0, 0.5, 0.75, or >1 approved overtime).
 */
async function getMonthExceptions({ month = null, search = '', includeOnes = false, transaction = null } = {}) {
  const span = parseMonth(month);
  const mm = String(span.mon).padStart(2, '0');
  const today = istDate();

  const [{ findEmp }, rows, locked] = await Promise.all([
    loadActiveEmployeesAndIndex(),
    Attendance.findAll({
      where: {
        [Op.or]: [
          { date: { [Op.like]: `${span.year}-${mm}-%` } },
          { date: { [Op.like]: `%-${mm}-${span.year}` } }
        ]
      },
      order: [['date', 'DESC'], ['createdAt', 'ASC']],
      transaction
    }),
    lockFor(span.month, transaction)
  ]);

  const byEmpDate = new Map();
  for (const row of rows) {
    const emp = findEmp(row.userId, row.userName);
    if (!emp) continue;
    const date = isoOf(row.date);
    if (!date || date > today) continue;
    const key = `${emp.id}|${date}`;
    if (!byEmpDate.has(key)) byEmpDate.set(key, { emp, date, rows: [] });
    byEmpDate.get(key).rows.push(row);
  }

  const q = lower(search);
  const items = [];
  for (const group of byEmpDate.values()) {
    const metrics = resolveDayMetrics(group.rows, group.emp, group.date);
    if (metrics.isActiveOpenToday) continue;
    if (!includeOnes && metrics.registeredAttendance === 1) continue;

    if (q) {
      const hay = `${group.emp.name || ''} ${group.emp.empCode || ''} ${group.emp.department || ''} ${group.date}`.toLowerCase();
      if (!hay.includes(q)) continue;
    }

    items.push({
      id: `${group.emp.id}_${group.date}`,
      attendanceId: metrics.attendanceIds[0],
      attendanceIds: metrics.attendanceIds,
      employeeId: group.emp.id,
      empCode: group.emp.empCode || group.emp.id,
      employeeName: group.emp.name,
      department: group.emp.department || null,
      designation: group.emp.designation || null,
      date: group.date,
      workingHours: metrics.workingHours,
      totalMinutes: metrics.totalMinutes,
      overtimeStatus: metrics.overtimeStatus,
      overtimeMinutes: metrics.overtimeMinutes,
      autoAttendance: metrics.autoAttendance,
      registeredAttendance: metrics.registeredAttendance,
      isEdited: metrics.isEdited,
      editedBy: metrics.editedBy,
      editedAt: metrics.editedAt,
      note: metrics.note
    });
  }

  items.sort((a, b) => b.date.localeCompare(a.date) || String(a.employeeName || '').localeCompare(String(b.employeeName || '')));

  return {
    month: span.month,
    locked,
    count: items.length,
    items
  };
}

/**
 * Updates registeredAttendance on an employee's attendance record(s) for a given date.
 */
async function updateDayRegisteredAttendance({ employeeId, date, registeredAttendance, note = null } = {}, actor = 'admin') {
  const cleanDate = isoOf(date);
  if (!employeeId || !cleanDate) {
    const err = new Error('employeeId and date (YYYY-MM-DD) are required.');
    err.status = 400;
    err.code = 'INVALID_INPUT';
    throw err;
  }

  const numVal = Number(registeredAttendance);
  if (registeredAttendance === null || registeredAttendance === undefined || registeredAttendance === '' || isNaN(numVal) || numVal < 0 || numVal > 5) {
    const err = new Error('registeredAttendance must be a valid number between 0 and 5.');
    err.status = 400;
    err.code = 'INVALID_ATTENDANCE_VALUE';
    throw err;
  }
  const roundedVal = round2(numVal);

  const locked = await lockFor(cleanDate.slice(0, 7));
  if (locked) {
    const err = new Error(`Payroll for ${cleanDate.slice(0, 7)} is already ${locked.status.toLowerCase()}, so registered attendance cannot be modified.`);
    err.status = 400;
    err.code = 'PAYROLL_LOCKED';
    throw err;
  }

  const emp = await Employee.findOne({
    where: { [Op.or]: [{ id: employeeId }, { empCode: employeeId }] }
  });
  if (!emp) {
    const err = new Error('Employee not found.');
    err.status = 404;
    err.code = 'EMPLOYEE_NOT_FOUND';
    throw err;
  }

  const [y, m, d] = cleanDate.split('-');
  const dateVariants = [cleanDate, `${d}-${m}-${y}`];
  const userIds = [emp.id, emp.empCode, emp.name].filter(Boolean);

  const dayRows = await Attendance.findAll({
    where: {
      date: { [Op.in]: dateVariants },
      [Op.or]: [
        { userId: { [Op.in]: userIds } },
        ...(emp.name ? [{ userName: emp.name }] : [])
      ]
    },
    order: [['createdAt', 'ASC']]
  });

  if (!dayRows.length) {
    const err = new Error(`No attendance record found for ${emp.name} on ${cleanDate}.`);
    err.status = 404;
    err.code = 'ATTENDANCE_NOT_FOUND';
    throw err;
  }

  const now = new Date();
  const cleanNote = text(note, 500) || null;
  const cleanActor = text(actor, 200) || 'admin';

  // Store authoritative override on the first row and mirror onto any sibling same-day sessions
  for (const row of dayRows) {
    row.registeredAttendance = roundedVal;
    row.registeredAttendanceEditedBy = cleanActor;
    row.registeredAttendanceEditedAt = now;
    row.registeredAttendanceNote = cleanNote;
    await row.save();
  }

  const metrics = resolveDayMetrics(dayRows, emp, cleanDate);
  return {
    id: `${emp.id}_${cleanDate}`,
    attendanceId: dayRows[0].id,
    employeeId: emp.id,
    empCode: emp.empCode || emp.id,
    employeeName: emp.name,
    date: cleanDate,
    workingHours: metrics.workingHours,
    totalMinutes: metrics.totalMinutes,
    overtimeStatus: metrics.overtimeStatus,
    overtimeMinutes: metrics.overtimeMinutes,
    autoAttendance: metrics.autoAttendance,
    registeredAttendance: metrics.registeredAttendance,
    isEdited: metrics.isEdited,
    editedBy: cleanActor,
    editedAt: now.toISOString(),
    note: cleanNote
  };
}

module.exports = {
  STANDARD_DAY_MINUTES,
  FULL_DAY_MIN_MINUTES,
  THREE_QUARTER_MIN_MINUTES,
  HALF_DAY_MIN_MINUTES,
  computeAutoAttendanceCredit,
  resolveDayDurationSeconds,
  resolveDayMetrics,
  getMonthExceptions,
  updateDayRegisteredAttendance,
  parseMonth,
  istDate
};
