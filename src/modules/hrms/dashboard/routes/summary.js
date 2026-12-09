const express = require('express');
const router = express.Router();
const Leave = require('../../../../shared/models/Leave');
const Expense = require('../../../../shared/models/Expense');
const Attendance = require('../../../../shared/models/Attendance');
const Employee = require('../../../../shared/models/Employee');
const RegisteredAttendanceService = require('../../../../shared/services/RegisteredAttendanceService');

const { Op } = require('../../../../core/database/mongoOperators');

const getAuthoritativeISTDate = (d = new Date()) => {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(d));
  } catch {
    return new Date().toISOString().split('T')[0];
  }
};

const handleSummary = async (req, res) => {
  try {
    const todayStr = getAuthoritativeISTDate();
    let altDate = todayStr;
    if (todayStr.includes('-')) {
      const parts = todayStr.split('-');
      if (parts.length === 3) {
        altDate = `${parts[2]}-${parts[1]}-${parts[0]}`;
      }
    }

    const [pendingLeavesCount, pendingExpensesCount, todayAttendances, activeEmployees, regExceptions] = await Promise.all([
      Leave.count({ where: { status: 'pending' } }),
      Expense.count({ where: { status: 'pending' } }),
      Attendance.findAll({
        attributes: ['userId', 'userName'],
        where: {
          date: { [Op.in]: [todayStr, altDate] }
        },
        raw: true
      }),
      Employee.findAll({
        attributes: ['id', 'empCode', 'name', 'jobTitle', 'designation', 'status', 'isSystemAccount'],
        where: {
          [Op.and]: [
            {
              [Op.or]: [
                { isSystemAccount: false },
                { isSystemAccount: null }
              ]
            },
            {
              [Op.or]: [
                { status: 'ACTIVE' },
                { status: null }
              ]
            }
          ]
        },
        raw: true
      }),
      RegisteredAttendanceService.getMonthExceptions({ month: todayStr.slice(0, 7) }).catch(() => ({ count: 0 }))
    ]);

    const activeEmployeesCount = activeEmployees.length;
    const presentKeys = new Set();
    const presentCanonical = new Set();

    const empByKey = new Map();
    for (const emp of activeEmployees) {
      if (emp.id) empByKey.set(String(emp.id).trim().toLowerCase(), emp);
      if (emp.empCode) empByKey.set(String(emp.empCode).trim().toLowerCase(), emp);
      if (emp.name) empByKey.set(String(emp.name).trim().toLowerCase(), emp);
    }

    for (const att of todayAttendances) {
      const uid = String(att.userId || '').trim().toLowerCase();
      const uname = String(att.userName || '').trim().toLowerCase();
      const matched = empByKey.get(uid) || empByKey.get(uname);
      if (matched) {
        presentCanonical.add(String(matched.id || matched.empCode).trim().toLowerCase());
        if (matched.id) presentKeys.add(String(matched.id).trim().toLowerCase());
        if (matched.empCode) presentKeys.add(String(matched.empCode).trim().toLowerCase());
        if (matched.name) presentKeys.add(String(matched.name).trim().toLowerCase());
      } else if (uid) {
        presentCanonical.add(uid);
        presentKeys.add(uid);
      }
    }

    // Directors and Managing Directors are always marked present regardless of clock-in
    for (const emp of activeEmployees) {
      const jt = String(emp.jobTitle || '').trim().toLowerCase();
      const desig = String(emp.designation || '').trim().toLowerCase();
      if (jt === 'director' || jt === 'managing director' || desig === 'director' || desig === 'managing director') {
        const keys = [emp.id, emp.empCode, emp.name].filter(Boolean).map(k => String(k).trim().toLowerCase());
        if (!keys.some(k => presentKeys.has(k))) {
          presentCanonical.add(String(emp.id || emp.empCode).trim().toLowerCase());
        }
      }
    }

    const todayAttendanceCount = presentCanonical.size;

    return res.status(200).json({
      pendingLeavesCount,
      pendingExpensesCount,
      todayAttendanceCount,
      activeEmployeesCount,
      regularizationCount: regExceptions?.count || 0,
      generatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching dashboard summary:', error);
    return res.status(500).json({ error: error.message });
  }
};

router.get('/', handleSummary);
router.get('/summary', handleSummary);

module.exports = router;
