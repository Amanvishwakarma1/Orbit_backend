const Setting = require('../models/Setting');

class ShiftEngine {
  /**
   * Parse time strings like '09:00:00', '9:30 AM', '18:00' into minutes from midnight
   */
  static parseTimeToMinutes(timeStr) {
    const secs = this.parseTimeToSeconds(timeStr);
    return secs != null ? Math.floor(secs / 60) : null;
  }

  /**
   * Parse time strings (12h/24h, including narrow no-break spaces) into seconds from midnight
   */
  static parseTimeToSeconds(timeStr) {
    if (!timeStr) return null;
    const str = String(timeStr).replace(/[\u202f\u00a0]/g, ' ').trim().toUpperCase();

    const ampmMatch = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (ampmMatch) {
      let hours = parseInt(ampmMatch[1], 10);
      const minutes = parseInt(ampmMatch[2], 10);
      const seconds = parseInt(ampmMatch[3] || '0', 10);
      const ampm = ampmMatch[4] ? ampmMatch[4].toUpperCase() : null;
      if (minutes > 59 || seconds > 59) return null;
      if (ampm) {
        if (hours < 1 || hours > 12) return null;
        if (ampm === 'PM' && hours < 12) hours += 12;
        if (ampm === 'AM' && hours === 12) hours = 0;
      } else if (hours > 23) {
        return null;
      }
      return hours * 3600 + minutes * 60 + seconds;
    }

    if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(str)) {
      const d = new Date(str);
      if (!isNaN(d.getTime())) {
        const parts = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false
        }).format(d).split(':').map(Number);
        return (parts[0] % 24) * 3600 + parts[1] * 60 + parts[2];
      }
    }
    return null;
  }

  /**
   * Format minutes from midnight to HH:MM:SS in 24-hour time
   */
  static formatMinutesTo24h(minutes) {
    const hrs = Math.floor(minutes / 60) % 24;
    const mins = minutes % 60;
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:00`;
  }

  /**
   * Resolves the authoritative shift configuration for an employee
   * @param {Object} emp - Employee object or attendance_setting string
   * @param {Object} [globalSettings] - System Settings object
   * @returns {Object} { start: '09:00:00', end: '18:00:00', graceMinutes: 30, code: '9-6', label: '9:00 AM - 6:00 PM' }
   */
  static resolveEmployeeShift(emp, globalSettings = null) {
    const rawSetting = typeof emp === 'string' ? emp : (emp?.attendance_setting || emp?.attendanceSetting || '');
    const clean = String(rawSetting).trim().toLowerCase();

    // Known shift presets
    if (clean === '9-5:30' || clean === '9 to 5:30' || clean === '9-5.30' || clean === '09:00-17:30' || clean === '9:00-17:30') {
      return {
        code: '9-5:30',
        start: '09:00:00',
        end: '17:30:00',
        graceMinutes: 30,
        label: '9:00 AM - 5:30 PM'
      };
    }

    if (clean === '9-6' || clean === '9 to 6' || clean === '09:00-18:00' || clean === 'general') {
      return {
        code: '9-6',
        start: '09:00:00',
        end: '18:00:00',
        graceMinutes: 30,
        label: '9:00 AM - 6:00 PM'
      };
    }

    if (clean === '10-7' || clean === '10 to 7' || clean === '10:00-19:00') {
      return {
        code: '10-7',
        start: '10:00:00',
        end: '19:00:00',
        graceMinutes: 30,
        label: '10:00 AM - 7:00 PM'
      };
    }

    if (clean === '8-5' || clean === '8 to 5' || clean === '08:00-17:00' || clean === 'morning') {
      return {
        code: '8-5',
        start: '08:00:00',
        end: '17:00:00',
        graceMinutes: 30,
        label: '8:00 AM - 5:00 PM'
      };
    }

    if (clean === '11-8' || clean === '11 to 8' || clean === '11:00-20:00') {
      return {
        code: '11-8',
        start: '11:00:00',
        end: '20:00:00',
        graceMinutes: 30,
        label: '11:00 AM - 8:00 PM'
      };
    }

    // Dynamic pattern matching e.g. "8:30-17:30", "9-18", or "Other (10:00 - 19:00)"
    const normalized = clean.replace(/^(other[:\s]*\(?)/i, '').replace(/\)$/, '').trim();
    const rangeMatch = normalized.match(/^(\d{1,2})(?::(\d{2}))?\s*[-–to]+\s*(\d{1,2})(?::(\d{2}))?$/);
    if (rangeMatch) {
      let startH = parseInt(rangeMatch[1], 10);
      const startM = parseInt(rangeMatch[2] || '0', 10);
      let endH = parseInt(rangeMatch[3], 10);
      const endM = parseInt(rangeMatch[4] || '0', 10);

      // Convert 12h to 24h if end < start (e.g. 9 to 6 -> 9 to 18)
      if (endH < startH && endH < 12) endH += 12;

      const startStr = `${String(startH).padStart(2, '0')}:${String(startM).padStart(2, '0')}:00`;
      const endStr = `${String(endH).padStart(2, '0')}:${String(endM).padStart(2, '0')}:00`;
      return {
        code: `${startH}-${endH}`,
        start: startStr,
        end: endStr,
        graceMinutes: 30,
        label: `${startStr.slice(0, 5)} - ${endStr.slice(0, 5)}`
      };
    }

    // Fallback to Global System Settings
    if (globalSettings) {
      const gStart = globalSettings.punch_in_start || globalSettings.punchInStart || '09:00';
      const gEnd = globalSettings.punch_out_time || globalSettings.punchOutTime || '18:00';
      const gGrace = Number(globalSettings.grace_minutes || globalSettings.graceMinutes || 30);
      const sH = gStart.length === 5 ? `${gStart}:00` : gStart;
      const eH = gEnd.length === 5 ? `${gEnd}:00` : gEnd;
      return {
        code: 'DEFAULT',
        start: sH,
        end: eH,
        graceMinutes: gGrace,
        label: `${sH.slice(0, 5)} - ${eH.slice(0, 5)}`
      };
    }

    // Default company shift 9:00 AM - 6:00 PM
    return {
      code: '9-6',
      start: '09:00:00',
      end: '18:00:00',
      graceMinutes: 30,
      label: '9:00 AM - 6:00 PM'
    };
  }

  /**
   * Resolves the most accurate check-out time when auto-closing a session
   */
  static async resolveAutoCheckOutTime(possibleUserIds, dateStr, shift, FootprintModel = null, checkInVal = null, homeGeofence = null) {
    const checkInSecs = checkInVal ? this.parseTimeToSeconds(checkInVal) : null;
    if (FootprintModel && possibleUserIds && possibleUserIds.length > 0 && dateStr) {
      try {
        const { Op } = require('../../core/database/mongoOperators');

        // For field staff with a home geofence, prefer evening return-home detection (5 consecutive home pings >= 2h after checkIn)
        // so overnight sleeping pings near midnight don't stamp a 23:55 checkOut.
        if (homeGeofence) {
          const dayFps = await FootprintModel.findAll({
            where: { userId: { [Op.in]: possibleUserIds }, date: dateStr },
            order: [['timestamp', 'ASC']],
            raw: true
          });
          if (dayFps.length > 0) {
            const FieldWorkingHoursService = require('./FieldWorkingHoursService');
            const inMs = checkInVal ? this.parseISTDateTimeMs(dateStr, checkInVal) : Number(dayFps[0].timestamp);
            let exitedAtLeastOnce = false;
            let consecutiveHome = 0;
            for (const fp of dayFps) {
              const ts = Number(fp.timestamp);
              if (inMs != null && ts < inMs) continue;
              const elapsedHrs = inMs != null ? (ts - inMs) / (3600 * 1000) : 0;
              const inside = FieldWorkingHoursService.isPingInsideHome(fp, homeGeofence)?.isInside;
              if (!inside) {
                exitedAtLeastOnce = true;
                consecutiveHome = 0;
              } else if (exitedAtLeastOnce && elapsedHrs >= 2.0) {
                consecutiveHome++;
                if (consecutiveHome >= 5) {
                  const retTime = new Date(ts).toLocaleTimeString('en-US', {
                    timeZone: 'Asia/Kolkata',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                    hour12: true
                  });
                  const retSecs = this.parseTimeToSeconds(retTime);
                  if (checkInSecs == null || (retSecs != null && retSecs > checkInSecs)) {
                    return {
                      checkOutTime: retTime,
                      method: 'AUTO_HOME_RETURN'
                    };
                  }
                }
              }
            }
          }
        }

        const lastFootprint = await FootprintModel.findOne({
          where: {
            userId: { [Op.in]: possibleUserIds },
            date: dateStr,
            batteryLevel: { [Op.ne]: null }
          },
          order: [['timestamp', 'DESC']],
          raw: true
        });

        if (lastFootprint && lastFootprint.timestamp) {
          const istParts = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Asia/Kolkata',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hour12: false
          }).format(new Date(Number(lastFootprint.timestamp)));
          const fpSecs = this.parseTimeToSeconds(istParts);
          if (checkInSecs == null || (fpSecs != null && fpSecs > checkInSecs)) {
            return {
              checkOutTime: istParts,
              method: 'AUTO_LOCATION_ANCHOR'
            };
          }
        }
      } catch (e) {
        console.warn('[ShiftEngine] Error resolving location anchor:', e.message);
      }
    }

    // Fallback to scheduled shift end time (never choose a shift end earlier than checkIn)
    const fallbackEnd = shift.end || '18:00:00';
    const fallbackSecs = this.parseTimeToSeconds(fallbackEnd);
    if (checkInSecs != null && fallbackSecs != null && fallbackSecs <= checkInSecs) {
      return {
        checkOutTime: checkInVal,
        method: 'AUTO_STALE_CLEANUP'
      };
    }

    return {
      checkOutTime: fallbackEnd,
      method: 'AUTO_SHIFT_END'
    };
  }

  /**
   * Calculates exact working duration in seconds between checkIn and checkOut.
   * Wraps overnight shifts (start >= 19:00 and end <= 12:00); returns 0 for daytime inverted/equal punches;
   * returns null if either timestamp is missing or unparseable.
   */
  static calculateDurationSeconds(checkInVal, checkOutVal) {
    if (!checkInVal || !checkOutVal) return null;
    const inSecs = this.parseTimeToSeconds(checkInVal);
    const outSecs = this.parseTimeToSeconds(checkOutVal);
    if (inSecs == null || outSecs == null) return null;

    let diff = outSecs - inSecs;
    if (diff === 0) return 0;
    if (diff < 0) {
      const inMins = Math.floor(inSecs / 60);
      const outMins = Math.floor(outSecs / 60);
      if (inMins >= 19 * 60 && outMins <= 12 * 60) {
        diff += 86400; // Legitimate overnight shift wrap
      } else {
        return 0; // Inverted punch
      }
    }
    return diff;
  }

  /**
   * Calculates precise working hours string (HH:MM:SS) between checkIn and checkOut
   */
  static calculateWorkingHours(checkInVal, checkOutVal) {
    const diff = this.calculateDurationSeconds(checkInVal, checkOutVal);
    if (diff == null) return null;
    if (diff <= 0) return '00:00:00';
    const h = Math.floor(diff / 3600);
    const m = Math.floor((diff % 3600) / 60);
    const s = diff % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  /**
   * Parses dateStr + timeStr (IST) into UTC epoch milliseconds; supports YYYY-MM-DD, DD-MM-YYYY, DD/MM/YYYY.
   */
  static parseISTDateTimeMs(dateStr, timeStr) {
    if (!dateStr || !timeStr) return null;
    let isoDate = String(dateStr).split('T')[0].trim();
    if (isoDate.includes('/')) {
      const p = isoDate.split('/');
      if (p.length === 3 && p[2].length === 4) isoDate = `${p[2]}-${p[1].padStart(2, '0')}-${p[0].padStart(2, '0')}`;
    } else if (/^\d{2}-\d{2}-\d{4}$/.test(isoDate)) {
      const p = isoDate.split('-');
      isoDate = `${p[2]}-${p[1]}-${p[0]}`;
    }
    const secs = this.parseTimeToSeconds(timeStr);
    if (secs == null) return null;
    const baseMs = Date.parse(`${isoDate}T00:00:00+05:30`);
    return isNaN(baseMs) ? null : baseMs + secs * 1000;
  }

  /**
   * Returns true only when field telemetry calculation (Travel + Geofence + Lunch) applies
   * as the authoritative working hours formula (FIELD designation / non-office field sessions).
   */
  static isFieldCalculationApplicable(record, emp) {
    const desig = emp && emp.designation ? String(emp.designation).trim().toUpperCase() : '';
    if (desig === 'OFFICE') return false;
    if (desig === 'FIELD') return true;
    return Boolean(record && (record.workMode === 'field' || record.isHomeClockIn));
  }

  /**
   * Formats totalSeconds + evaluates >8h (480 min) overtime rules consistently.
   */
  static evaluateDurationSeconds(totalSeconds, currentOvertimeStatus = null, meta = {}) {
    if (totalSeconds == null || isNaN(totalSeconds)) {
      return {
        totalSeconds: null,
        totalMinutes: 0,
        isInverted: false,
        isZeroDuration: false,
        rawWorkingHours: null,
        workingHours: null,
        overtimeMinutes: 0,
        overtimeHours: null,
        overtimeStatus: currentOvertimeStatus || 'NONE',
        isOvertimeApproved: false
      };
    }

    const safeSecs = Math.max(0, Math.round(totalSeconds));
    const h = Math.floor(safeSecs / 3600);
    const m = Math.floor((safeSecs % 3600) / 60);
    const s = safeSecs % 60;
    const rawWorkingHours = `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
    const totalMinutes = Math.floor(safeSecs / 60);

    if (totalMinutes > 480) {
      const otMinutes = totalMinutes - 480;
      const otH = Math.floor(otMinutes / 60);
      const otRem = otMinutes % 60;
      const overtimeStatus = (!currentOvertimeStatus || currentOvertimeStatus === 'NONE') ? 'PENDING' : currentOvertimeStatus;
      return {
        totalSeconds: safeSecs,
        totalMinutes,
        isInverted: false,
        isZeroDuration: false,
        rawWorkingHours,
        workingHours: overtimeStatus === 'REJECTED' ? '08:00:00' : rawWorkingHours,
        overtimeMinutes: otMinutes,
        overtimeHours: `${String(otH).padStart(2, '0')}:${String(otRem).padStart(2, '0')}:00`,
        overtimeStatus,
        isOvertimeApproved: overtimeStatus === 'APPROVED'
      };
    }

    return {
      totalSeconds: safeSecs,
      totalMinutes,
      isInverted: Boolean(meta.isInverted),
      isZeroDuration: Boolean(meta.isZeroDuration),
      rawWorkingHours,
      workingHours: rawWorkingHours,
      overtimeMinutes: 0,
      overtimeHours: null,
      overtimeStatus: 'NONE',
      isOvertimeApproved: false
    };
  }

  /**
   * Single source of truth for working hours and >8h (480 min) overtime evaluation from checkIn/checkOut.
   */
  static evaluateShiftDuration(checkInVal, checkOutVal, currentOvertimeStatus = null) {
    const inSecs = this.parseTimeToSeconds(checkInVal);
    const outSecs = this.parseTimeToSeconds(checkOutVal);
    const totalSeconds = this.calculateDurationSeconds(checkInVal, checkOutVal);
    const isZeroDuration = totalSeconds === 0 && inSecs === outSecs;
    const isInverted = totalSeconds === 0 && inSecs !== outSecs;
    return this.evaluateDurationSeconds(totalSeconds, currentOvertimeStatus, { isZeroDuration, isInverted });
  }
}

module.exports = ShiftEngine;
