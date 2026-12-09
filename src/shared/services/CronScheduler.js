const { Op } = require('../../core/database/mongoOperators');
const fs = require('fs');
const path = require('path');
const Attendance = require('../models/Attendance');
const Employee = require('../models/Employee');
const DeviceToken = require('../models/DeviceToken');
const Footprint = require('../models/Footprint');
const ShiftEngine = require('./ShiftEngine');
const HeartbeatMonitorService = require('./HeartbeatMonitorService');
const WorkdayCalendarService = require('./WorkdayCalendarService');

const getAuthoritativeISTDate = (d = new Date()) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(d));
  } catch {
    return new Date().toISOString().split('T')[0];
  }
};

const getISTTimeParts = (d = new Date()) => {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).formatToParts(new Date(d));
    const HH = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
    const MM = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
    return { HH, MM };
  } catch {
    const now = new Date();
    return { HH: now.getHours(), MM: now.getMinutes() };
  }
};

class CronScheduler {
  static _io = null;

  static start(io = null) {
    if (io) this._io = io;
    console.log('[CronScheduler] Initializing zero-dependency intelligent cron scheduler...');
    
    // Auto-close stale past sessions on boot
    this.autoCloseStaleSessions().catch(err => console.error('[CronScheduler Init Auto-Close Error]:', err.message));

    let lastClockInFiredDate = null;

    setInterval(async () => {
      try {
        const now = new Date();
        const todayStr = getAuthoritativeISTDate(now);
        const { HH, MM } = getISTTimeParts(now);

        // 0. Periodic check to auto-close any unclosed past sessions from previous dates
        if (MM === 0 || MM === 30) {
          await this.autoCloseStaleSessions();
        }

        // 1. Targeted Clock-In Reminder (Trigger at 09:30 AM IST once per day)
        // Only sends to employees who are NOT clocked in, and NOT on holiday, weekly-off, or leave!
        if (HH === 9 && MM === 30 && lastClockInFiredDate !== todayStr) {
          lastClockInFiredDate = todayStr;
          await this.runTargetedClockInReminder(todayStr);
        }

        // 2. Office 7:00 PM Auto Clock-Out + Phone Alarm (runs at/after 19:00 IST)
        // Rings office employees' phones at 7:00 PM if still clocked in and clocks them out.
        // If they clock in again after 7:00 PM for overtime, they remain clocked in.
        if (HH >= 19) {
          await this.runOffice7pmAutoClockOut(todayStr);
        }

        // 3. Clock-Out Repeating Loop (Every 5 minutes from 17:30 to 23:59 IST)
        // Skips office employees doing overtime (clocked in at/after 19:00 or re-clocked in after AUTO_OFFICE_7PM).
        const isClockOutWindow = (HH > 17 || (HH === 17 && MM >= 30)) && HH <= 23;
        if (isClockOutWindow && (MM % 5 === 0)) {
          await this.run5MinClockOutReminderLoop(todayStr);
        }

        // 2b. Day activities past their planned time: ring the employee's phone asking for extra time
        try {
          const { rang } = await require('../../modules/hrms/activity/services/ActivityService').runOverdueReminders(now.getTime());
          if (rang) console.log(`[CronScheduler] Day activities: rang ${rang} phone(s) about activities past their time.`);
        } catch (activityErr) {
          console.error('[CronScheduler Day Activities Error]:', activityErr.message);
        }

        // 3. 1st of the month: Auto-increment allowed leaves
        if (now.getDate() === 1 && HH === 0 && MM < 5) {
          const os = require('os');
          const flagDir = path.join(os.tmpdir(), 'hydro-hrms');
          const leaveFlagFile = path.join(flagDir, `leaves_incremented_${todayStr.slice(0, 7)}.flag`);
          if (!fs.existsSync(leaveFlagFile)) {
            await this.incrementMonthlyLeaves();
            try {
              if (!fs.existsSync(flagDir)) fs.mkdirSync(flagDir, { recursive: true });
              fs.writeFileSync(leaveFlagFile, new Date().toISOString(), 'utf8');
            } catch (e) {}
          }
        }
      } catch (cronErr) {
        console.error('[CronScheduler Loop Error]:', cronErr.message);
      }
    }, 60 * 1000);
  }

  /**
   * Clock-In Reminder:
   * - Evaluates each active employee's workday status (Holiday, Sunday, Approved Leave).
   * - If working day and NOT clocked in, sends a targeted notification.
   * - If already clocked in, skips.
   */
  static async runTargetedClockInReminder(dateStr) {
    try {
      console.log(`[CronScheduler] Running targeted Clock-In check for date: ${dateStr}...`);
      
      // 1. Get all employees who have already clocked in today
      const todayAttendance = await Attendance.findAll({
        where: { date: dateStr }
      });

      const clockedInUserIds = new Set(
        todayAttendance
          .filter(a => a.checkIn && a.checkIn !== 'null' && a.checkIn !== '-' && String(a.checkIn).trim() !== '')
          .map(a => String(a.userId || '').toLowerCase().trim())
      );

      // 2. Fetch all active employees
      const activeEmployees = await Employee.findAll({
        where: {
          status: 'ACTIVE',
          role: 'EMPLOYEE'
        }
      });

      let sentCount = 0;
      let skippedCount = 0;

      for (const emp of activeEmployees) {
        const uid = String(emp.id || '').toLowerCase().trim();
        const ucode = String(emp.empCode || '').toLowerCase().trim();

        // Guard: Skip if already clocked in today
        if (clockedInUserIds.has(uid) || (ucode && clockedInUserIds.has(ucode))) {
          continue;
        }

        // Guard: Skip if today is Holiday, Sunday/Weekly Off, or Approved Leave
        const workdayStatus = await WorkdayCalendarService.evaluateEmployeeDay(emp, dateStr);
        if (!workdayStatus.isWorkDay) {
          console.log(`[Clock-In Reminder] Skipped ${emp.name} (${emp.id}): ${workdayStatus.details}`);
          skippedCount++;
          continue;
        }

        // Send targeted reminder to employee's device
        if (emp.fcmToken) {
          const success = await HeartbeatMonitorService.sendPushNotification(
            emp.fcmToken,
            '⏰ Clock-In Reminder',
            `Good morning ${emp.name}! You haven't clocked in for your shift today. Please punch in now.`,
            { action: 'open_attendance', type: 'CLOCK_IN_REMINDER' }
          );
          if (success) {
            console.log(`[Clock-In Reminder] Sent to ${emp.name} (${emp.id})`);
            sentCount++;
          }
        }
      }

      console.log(`[CronScheduler] Clock-In check complete: Sent ${sentCount}, Skipped ${skippedCount} (holiday/off/leave).`);
    } catch (err) {
      console.error('[CronScheduler] Failed running targeted clock-in job:', err.message);
    }
  }

  static isBlankCheckOut(val) {
    if (val === null || val === undefined) return true;
    const s = String(val).trim().toLowerCase();
    return s === '' || s === 'null' || s === '-' || s === 'undefined';
  }

  static dateVariants(iso) {
    if (!iso || !String(iso).includes('-')) return [iso].filter(Boolean);
    const parts = String(iso).split('-');
    if (parts.length !== 3) return [iso];
    return Array.from(new Set([iso, `${parts[2]}-${parts[1]}-${parts[0]}`]));
  }

  static async buildEmployeeIndex() {
    const employees = await Employee.findAll({ raw: true });
    const empMap = new Map();
    employees.forEach(e => {
      if (e.id) empMap.set(String(e.id).trim().toLowerCase(), e);
      if (e.empCode) empMap.set(String(e.empCode).trim().toLowerCase(), e);
      if (e.emp_code) empMap.set(String(e.emp_code).trim().toLowerCase(), e);
      if (e.name) empMap.set(String(e.name).trim().toLowerCase(), e);
    });
    return empMap;
  }

  static resolveEmployeeFromIndex(empMap, session) {
    if (!empMap || !session) return null;
    const keys = [session.userId, session.empCode, session.userName]
      .filter(Boolean)
      .map(v => String(v).trim().toLowerCase());
    for (const k of keys) {
      if (empMap.has(k)) return empMap.get(k);
    }
    return null;
  }

  static async ringEmployeePhones(emp, session, title, body, payload) {
    const lookupIds = Array.from(new Set([
      emp?.id,
      emp?.empCode,
      emp?.emp_code,
      session?.userId
    ].filter(Boolean).map(String)));

    const deviceRows = lookupIds.length > 0
      ? await DeviceToken.findAll({ where: { employeeId: { [Op.in]: lookupIds } }, raw: true }).catch(() => [])
      : [];

    const tokens = Array.from(new Set([
      ...deviceRows.map(r => r.token),
      emp?.fcmToken
    ].filter(Boolean)));

    let sent = false;
    for (const token of tokens) {
      const ok = await HeartbeatMonitorService.sendPushNotification(token, title, body, payload);
      if (ok) sent = true;
    }
    return sent;
  }

  /**
   * Office 7:00 PM Auto Clock-Out + Phone Ring:
   * - Runs at/after 19:00 IST for OFFICE employees who still have an open session started before 19:00.
   * - Rings their phone (ALARM push) and auto-clocks them out at 07:00:00 PM (clockOutMethod: 'AUTO_OFFICE_7PM').
   * - If the employee already went through AUTO_OFFICE_7PM today and clocked in again for overtime
   *   (or clocked in at/after 19:00), they are skipped so they remain clocked in.
   */
  static async runOffice7pmAutoClockOut(dateStr, options = {}) {
    const ringFn = options.ring || ((emp, session, title, body, payload) => this.ringEmployeePhones(emp, session, title, body, payload));
    const io = options.io !== undefined ? options.io : (this._io || HeartbeatMonitorService._io || null);

    try {
      const todayDates = this.dateVariants(dateStr);
      const daySessions = await Attendance.findAll({
        where: {
          date: { [Op.in]: todayDates },
          checkIn: { [Op.ne]: null }
        },
        order: [['createdAt', 'ASC']]
      });

      if (daySessions.length === 0) return { processed: 0, clockedOut: 0, rang: 0 };

      const empMap = await this.buildEmployeeIndex();

      // Track employees who already had an AUTO_OFFICE_7PM clock-out today (they may have re-clocked-in for overtime)
      const auto7pmDoneKeys = new Set();
      for (const s of daySessions) {
        if (String(s.clockOutMethod || '').toUpperCase() === 'AUTO_OFFICE_7PM') {
          const emp = this.resolveEmployeeFromIndex(empMap, s);
          const canonicalKey = String(emp?.id || emp?.empCode || s.userId || s.userName || '').trim().toLowerCase();
          if (canonicalKey) auto7pmDoneKeys.add(canonicalKey);
        }
      }

      const openSessions = daySessions.filter(s => !this.isBlankCheckOut(s.checkIn) && this.isBlankCheckOut(s.checkOut));
      let clockedOut = 0;
      let rang = 0;

      for (const session of openSessions) {
        const emp = this.resolveEmployeeFromIndex(empMap, session);
        const isOfficeEmp = emp
          ? String(emp.designation || '').trim().toUpperCase() === 'OFFICE'
          : String(session.workMode || '').trim().toLowerCase() === 'office';

        if (!isOfficeEmp || session.isHomeClockIn) continue;

        const canonicalKey = String(emp?.id || emp?.empCode || session.userId || session.userName || '').trim().toLowerCase();
        // Skip overtime sessions: re-clocked in after 7 PM auto-clock-out, or checked in at/after 19:00
        if (canonicalKey && auto7pmDoneKeys.has(canonicalKey)) continue;
        const inMins = ShiftEngine.parseTimeToMinutes(session.checkIn);
        if (inMins != null && inMins >= 19 * 60) continue;

        const shift = ShiftEngine.resolveEmployeeShift(emp);
        session.checkOut = '07:00:00 PM';
        session.clockOutMethod = 'AUTO_OFFICE_7PM';
        session.shiftCode = session.shiftCode || shift.code;

        const evalRes = ShiftEngine.evaluateShiftDuration(session.checkIn, session.checkOut, session.overtimeStatus);
        session.overtimeMinutes = evalRes.overtimeMinutes;
        session.overtimeHours = evalRes.overtimeHours;
        session.overtimeStatus = evalRes.overtimeStatus;
        session.workingHours = evalRes.workingHours || '00:00:00';
        await session.save();
        if (canonicalKey) auto7pmDoneKeys.add(canonicalKey);
        clockedOut++;

        const empName = emp?.name || session.userName || 'Employee';
        const delivered = await ringFn(
          emp,
          session,
          '🔔 Auto Clocked Out (7:00 PM)',
          `Hi ${empName}, you were still clocked in at 7:00 PM and have been automatically clocked out. If you are working overtime, please clock in again.`,
          {
            type: 'ALARM',
            sound: 'alarm_loud',
            action: 'clock_out',
            autoClockOut: 'true',
            clockOutMethod: 'AUTO_OFFICE_7PM',
            attendanceId: session.id,
            date: session.date
          }
        );
        if (delivered) rang++;

        if (io) {
          try {
            io.emit('ATTENDANCE_PUNCH', {
              action: 'CLOCK_OUT',
              userId: session.userId,
              userName: empName,
              clockOutMethod: 'AUTO_OFFICE_7PM',
              record: session,
              timestamp: Date.now()
            });
            io.emit('ATTENDANCE_UPDATE', { date: session.date });
          } catch (sockErr) {}
        }

        console.log(`[CronScheduler 7PM Office Auto-ClockOut] Auto clocked out ${empName} (${session.userId}) at 07:00:00 PM (Alarm sent: ${delivered}).`);
      }

      return { processed: openSessions.length, clockedOut, rang };
    } catch (err) {
      console.error('[CronScheduler 7PM Office Auto-ClockOut Error]:', err.message);
      return { processed: 0, clockedOut: 0, rang: 0, error: err.message };
    }
  }

  /**
   * Clock-Out 5-Minute Repeating Loop:
   * - Queries attendance records where employee IS clocked in (checkIn != null) BUT NOT clocked out (checkOut IS NULL).
   * - Sends high-priority reminder every 5 minutes until they punch out.
   * - Skips office employees doing overtime after 7:00 PM (checked in >= 19:00 or re-clocked in after AUTO_OFFICE_7PM).
   */
  static async run5MinClockOutReminderLoop(dateStr, options = {}) {
    const ringFn = options.ring || ((emp, session, title, body, payload) => this.ringEmployeePhones(emp, session, title, body, payload));
    try {
      const todayDates = this.dateVariants(dateStr);
      const daySessions = await Attendance.findAll({
        where: {
          date: { [Op.in]: todayDates },
          checkIn: { [Op.ne]: null }
        }
      });

      const empMap = await this.buildEmployeeIndex();
      const auto7pmDoneKeys = new Set();
      for (const s of daySessions) {
        if (String(s.clockOutMethod || '').toUpperCase() === 'AUTO_OFFICE_7PM') {
          const emp = this.resolveEmployeeFromIndex(empMap, s);
          const canonicalKey = String(emp?.id || emp?.empCode || s.userId || s.userName || '').trim().toLowerCase();
          if (canonicalKey) auto7pmDoneKeys.add(canonicalKey);
        }
      }

      const unclosedSessions = daySessions.filter(s => !this.isBlankCheckOut(s.checkIn) && this.isBlankCheckOut(s.checkOut));
      if (unclosedSessions.length === 0) return;

      console.log(`[CronScheduler 5-Min Clock-Out Pulse] Found ${unclosedSessions.length} unclosed sessions still clocked in at ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}.`);

      for (const session of unclosedSessions) {
        const emp = this.resolveEmployeeFromIndex(empMap, session);
        const isOfficeEmp = emp
          ? String(emp.designation || '').trim().toUpperCase() === 'OFFICE'
          : String(session.workMode || '').trim().toLowerCase() === 'office';
        const canonicalKey = String(emp?.id || emp?.empCode || session.userId || session.userName || '').trim().toLowerCase();
        const inMins = ShiftEngine.parseTimeToMinutes(session.checkIn);

        // Office employees who re-clocked in after 7:00 PM auto-clock-out (or clocked in >= 19:00) are working overtime
        if (isOfficeEmp && ((canonicalKey && auto7pmDoneKeys.has(canonicalKey)) || (inMins != null && inMins >= 19 * 60))) {
          continue;
        }

        const empName = emp?.name || session.userName || session.userId;
        const success = await ringFn(
          emp,
          session,
          '🔔 Clock-Out Reminder',
          `Hi ${empName}, your working hours are complete. Please clock out now.`,
          {
            type: 'ALARM',
            sound: 'alarm_loud',
            action: 'clock_out'
          }
        );
        if (success) {
          console.log(`[5-Min Clock-Out Pulse] Sent reminder to ${empName} (${session.userId})`);
        }
      }
    } catch (err) {
      console.error('[CronScheduler 5-Min Clock-Out Pulse Error]:', err.message);
    }
  }

  static async autoCloseStaleSessions() {
    try {
      const todayStr = getAuthoritativeISTDate();
      const staleSessions = await Attendance.findAll({
        where: {
          date: { [Op.lt]: todayStr }, // Strictly past days in IST
          [Op.or]: [
            { checkOut: null },
            { checkOut: '' },
            { checkOut: 'null' },
            { checkOut: 'undefined' }
          ]
        }
      });

      if (staleSessions.length > 0) {
        console.log(`[CronScheduler] Found ${staleSessions.length} stale unclosed sessions from previous dates. Auto-closing with dynamic shift schedules...`);
        const employees = await Employee.findAll({ raw: true });
        const empMap = new Map();
        employees.forEach(e => {
          if (e.id) empMap.set(String(e.id).toLowerCase(), e);
          if (e.empCode) empMap.set(String(e.empCode).toLowerCase(), e);
          if (e.emp_code) empMap.set(String(e.emp_code).toLowerCase(), e);
          if (e.name) empMap.set(String(e.name).toLowerCase(), e);
        });

        const FieldWorkingHoursService = require('./FieldWorkingHoursService');
        const HomeGeofenceDepartureService = require('./HomeGeofenceDepartureService');
        const Geofence = require('../models/Geofence');
        const siteGeofences = await Geofence.findAll({ where: { category: 'SITE' } }).catch(() => []);
        const sequelize = require('../../config/database');

        for (const session of staleSessions) {
          const emp = empMap.get(String(session.userId || '').toLowerCase()) || 
                      empMap.get(String(session.userName || '').toLowerCase());
          const shift = ShiftEngine.resolveEmployeeShift(emp);
          const possibleIds = emp ? [emp.id, emp.empCode, emp.emp_code, session.userId].filter(Boolean) : [session.userId].filter(Boolean);
          const isFieldEmp = ShiftEngine.isFieldCalculationApplicable(session, emp);

          let homeGf = null;
          if (isFieldEmp) {
            if (session.homeGeofenceId) {
              homeGf = await Geofence.findByPk(session.homeGeofenceId).catch(() => null);
            }
            if (!homeGf) {
              homeGf = await HomeGeofenceDepartureService.resolveHomeGeofence(possibleIds).catch(() => null);
            }
          }

          const autoRes = await ShiftEngine.resolveAutoCheckOutTime(possibleIds, session.date, shift, Footprint, session.checkIn, homeGf);
          session.checkOut = autoRes.checkOutTime;
          session.clockOutMethod = autoRes.method || 'AUTO_SHIFT_END';
          session.shiftCode = shift.code;

          let calc = null;
          try {
            if (isFieldEmp) {
              const fps = await Footprint.findAll({
                where: { userId: { [Op.in]: possibleIds }, date: session.date },
                order: [['timestamp', 'ASC']],
                raw: true
              }).catch(() => []);

              calc = FieldWorkingHoursService.computeWorkingHours({
                footprints: fps,
                homeGeofence: homeGf,
                siteGeofences,
                date: session.date,
                checkInTime: session.checkIn,
                checkOutTime: session.checkOut,
                isHomeClockIn: session.isHomeClockIn,
                appCheckInTime: session.appCheckIn
              });
            }
          } catch (cronFieldErr) {
            console.warn('[CronScheduler] Field working hours calculation warning:', cronFieldErr.message);
          }
          FieldWorkingHoursService.applyCalculatedWorkingHours(session, emp, calc);
          await session.save();
        }
        console.log(`[CronScheduler] Successfully auto-closed ${staleSessions.length} stale past sessions.`);
      }
    } catch (err) {
      console.error('[CronScheduler] Error in autoCloseStaleSessions:', err.message);
    }
  }

  static async incrementMonthlyLeaves() {
    console.log('[CronScheduler] Triggering monthly leave auto-increment (+1 allowed leaves)...');
    try {
      // Safely increment allowedLeaves for all active employees by +1 using Sequelize built-in increment helper
      const affected = await Employee.increment('allowedLeaves', {
        by: 1,
        where: {
          status: 'ACTIVE',
          role: 'EMPLOYEE'
        }
      });
      console.log('[CronScheduler] Successfully auto-incremented allowed leaves for active employees.');
    } catch (err) {
      console.error('[CronScheduler] Failed running monthly leave increment job:', err.message);
    }
  }
}

module.exports = CronScheduler;
