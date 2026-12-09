const os = require('os');
const fs = require('fs');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'reg-att-test-'));
process.env.STORAGE_PATH = TMP;
process.env.DATABASE_URL = '';
process.env.DB_DIALECT = 'sqlite';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const src = path.join(__dirname, '..', 'src');
const sequelize = require(path.join(src, 'config/database'));
const { Employee, Attendance, PayrollRun } = require(path.join(src, 'shared/models'));
const RegisteredAttendanceService = require(path.join(src, 'shared/services/RegisteredAttendanceService'));
const AttendanceRegisterService = require(path.join(src, 'modules/hrms/attendance/services/AttendanceRegisterService'));
const PayCalculator = require(path.join(src, 'modules/payroll/services/PayCalculator'));
const regularizationRouter = require(path.join(src, 'modules/hrms/attendance/routes/regularization'));
const dashboardSummaryRouter = require(path.join(src, 'modules/hrms/dashboard/routes/summary'));

const MONTH = '2026-10';
const d = (day) => `${MONTH}-${String(day).padStart(2, '0')}`;

test('registered attendance regularization, slabs, register & payroll sync', async (t) => {
  await sequelize.sync({ force: true });

  const empOffice = await Employee.create({
    id: 'EMP_OFF', empCode: 'HMPL101', name: 'Asha Sharma', email: 'asha@t.test',
    password: 'x', status: 'ACTIVE', designation: 'OFFICE', department: 'HR',
    joiningDate: '2020-01-01', compensationGross: 31000, role: 'EMPLOYEE'
  });
  const empField = await Employee.create({
    id: 'EMP_FLD', empCode: 'HMPL102', name: 'Ravi Verma', email: 'ravi@t.test',
    password: 'x', status: 'ACTIVE', designation: 'FIELD', department: 'Field Operations',
    joiningDate: '2020-01-01', compensationGross: 31000, role: 'EMPLOYEE'
  });

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.user = { id: req.headers['x-user'] || 'ADMIN1', email: 'admin@t.test', role: req.headers['x-role'] || 'ADMIN' };
    next();
  });
  app.use('/api/regularizations', regularizationRouter);
  app.use('/api/dashboard', dashboardSummaryRouter);
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}`;

  t.after(async () => {
    server.close();
    await sequelize.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  await t.test('computeAutoAttendanceCredit handles exact hour slabs and approved OT', () => {
    const fn = RegisteredAttendanceService.computeAutoAttendanceCredit;
    assert.equal(fn({ totalMinutes: 0 }), 0);
    assert.equal(fn({ totalMinutes: 119 }), 0);     // 1h 59m -> 0
    assert.equal(fn({ totalMinutes: 120 }), 0.5);   // 2h 00m -> 0.5
    assert.equal(fn({ totalMinutes: 239 }), 0.5);   // 3h 59m -> 0.5
    assert.equal(fn({ totalMinutes: 240 }), 0.75);  // 4h 00m -> 0.75
    assert.equal(fn({ totalMinutes: 359 }), 0.75);  // 5h 59m -> 0.75
    assert.equal(fn({ totalMinutes: 469 }), 0.75);  // 7h 49m -> 0.75
    assert.equal(fn({ totalMinutes: 470 }), 1);     // 7h 50m -> 1
    assert.equal(fn({ totalMinutes: 480 }), 1);     // 8h 00m -> 1
    assert.equal(fn({ totalMinutes: 600, overtimeStatus: 'PENDING', overtimeMinutes: 120 }), 1);
    assert.equal(fn({ totalMinutes: 600, overtimeStatus: 'REJECTED', overtimeMinutes: 120 }), 1);
    assert.equal(fn({ totalMinutes: 600, overtimeStatus: 'APPROVED', overtimeMinutes: 120 }), 1.25);
    assert.equal(fn({ totalMinutes: 720, overtimeStatus: 'APPROVED', overtimeMinutes: 240 }), 1.5);
  });

  await t.test('GET /attendance-credits excludes 1.0 attendance, shows <1 and 1+ OT rows, and allows admin edits to hide/sync', async () => {
    await Attendance.destroy({ where: {} });
    await PayrollRun.destroy({ where: {} });

    // Day 1: Asha works 1h 30m -> 0 (SHOWN)
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: d(1), checkIn: '09:00:00 AM', checkOut: '10:30:00 AM', workMode: 'office' });
    // Day 2: Asha works 3h 00m -> 0.5 (SHOWN)
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: d(2), checkIn: '09:00:00 AM', checkOut: '12:00:00 PM', workMode: 'office' });
    // Day 3: Asha works 6h 30m -> 0.75 (SHOWN)
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: d(3), checkIn: '09:00:00 AM', checkOut: '03:30:00 PM', workMode: 'office' });
    // Day 5: Asha works 7h 50m -> 1.0 (HIDDEN!)
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: d(5), checkIn: '09:00:00 AM', checkOut: '04:50:00 PM', workMode: 'office' });
    // Day 6: Asha works 10h 00m, PENDING OT -> 1.0 (HIDDEN until OT approved!)
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: d(6), checkIn: '09:00:00 AM', checkOut: '07:00:00 PM', overtimeMinutes: 120, overtimeStatus: 'PENDING', workMode: 'office' });
    // Day 7: Asha works 10h 00m, APPROVED OT -> 1.25 (SHOWN as 1+!)
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: d(7), checkIn: '09:00:00 AM', checkOut: '07:00:00 PM', overtimeMinutes: 120, overtimeStatus: 'APPROVED', workMode: 'office' });
    // Day 8: Field employee Ravi 00:00:00 -> 0 (SHOWN) and Day 9: 07:52:13 -> 1 (HIDDEN!)
    await Attendance.create({ userId: 'HMPL102', userName: 'Ravi Verma', date: d(8), checkIn: '09:38:38 AM', checkOut: '05:59:17 PM', workingHours: '00:00:00', workMode: 'field' });
    await Attendance.create({ userId: 'HMPL102', userName: 'Ravi Verma', date: d(9), checkIn: '09:28:32 AM', checkOut: '05:45:10 PM', workingHours: '07:52:13', workMode: 'field' });

    // Non-staff gets 403
    const forbidden = await fetch(`${base}/api/regularizations/attendance-credits?month=${MONTH}`, { headers: { 'x-role': 'EMPLOYEE' } });
    assert.equal(forbidden.status, 403);

    const res = await fetch(`${base}/api/regularizations/attendance-credits?month=${MONTH}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.count, 5);
    const byKey = new Map(body.items.map((x) => [`${x.empCode}_${x.date}`, x]));
    assert.equal(byKey.get(`HMPL101_${d(1)}`).registeredAttendance, 0);
    assert.equal(byKey.get(`HMPL101_${d(2)}`).registeredAttendance, 0.5);
    assert.equal(byKey.get(`HMPL101_${d(3)}`).registeredAttendance, 0.75);
    assert.equal(byKey.has(`HMPL101_${d(5)}`), false, '7h 50m -> 1 must be hidden');
    assert.equal(byKey.has(`HMPL101_${d(6)}`), false, 'unapproved OT -> 1 must be hidden');
    assert.equal(byKey.get(`HMPL101_${d(7)}`).registeredAttendance, 1.25);
    assert.equal(byKey.get(`HMPL102_${d(8)}`).registeredAttendance, 0);
    assert.equal(byKey.has(`HMPL102_${d(9)}`), false, 'Field 7h 52m -> 1 must be hidden');

    // Verify Register totals for Asha reflect 0 + 0.5 + 0.75 + 1 + 1 + 1.25 = 4.5 Present
    const regBefore = (await AttendanceRegisterService.getRegister(MONTH, { employeeId: empOffice.id })).employees[0];
    // October 2026 has 31 days and 4 Sundays (4, 11, 18, 25) = 27 working days; days present: 1,2,3,5,6,7 (none Sundays!)
    // Missing working days = 27 - 6 = 21 A days; plus LOP shortfalls on day 1 (1.0), day 2 (0.5), day 3 (0.25) = 1.75 -> total LOP = 22.75
    assert.equal(regBefore.totals.present, 4.5);
    assert.equal(regBefore.totals.lop, 22.75);

    // Edit Day 2 (0.5) to 1 -> must disappear from exceptions and drop Asha LOP by 0.5
    const updRes = await fetch(`${base}/api/regularizations/attendance-credits`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: empOffice.id, date: d(2), registeredAttendance: 1 })
    });
    assert.equal(updRes.status, 200);
    const afterList = await (await fetch(`${base}/api/regularizations/attendance-credits?month=${MONTH}`)).json();
    assert.equal(afterList.count, 4);
    assert.equal(afterList.items.some((x) => x.empCode === 'HMPL101' && x.date === d(2)), false);

    // Payroll & Register sync check
    const regAfter = (await AttendanceRegisterService.getRegister(MONTH, { employeeId: empOffice.id })).employees[0];
    assert.equal(regAfter.totals.present, 5);
    assert.equal(regAfter.totals.lop, 22.25);

    const run = await PayrollRun.create({ month: MONTH, status: 'DRAFT', lopSource: 'REGISTER' });
    const pay = await PayCalculator.computeEmployeePay({ employee: empOffice, month: MONTH, payrollRunId: run.id });
    assert.equal(pay.lopDays, 22.25);
    assert.equal(pay.workedDays, 31 - 22.25);
    // +0.25 extra OT day (= 2h OT) on base 31000: (31000/240) * 1.5 * 2 = 387.5 -> 388
    assert.equal(pay.earnings.OVERTIME, Math.round((31000 / 240) * 1.5 * 2));

    // Locked payroll prevents edit
    run.status = 'APPROVED';
    await run.save();
    const lockedRes = await fetch(`${base}/api/regularizations/attendance-credits`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employeeId: empOffice.id, date: d(3), registeredAttendance: 1 })
    });
    assert.equal(lockedRes.status, 400);
    assert.equal((await lockedRes.json()).code, 'PAYROLL_LOCKED');
  });

  await t.test('dashboard summary includes regularizationCount for active month and hides today open sessions', async () => {
    const today = RegisteredAttendanceService.istDate();
    const curMonth = today.slice(0, 7);
    await Attendance.destroy({ where: {} });
    // Today active clocked-in user (no checkOut yet) -> NOT an exception yet
    await Attendance.create({ userId: 'HMPL101', userName: 'Asha Sharma', date: today, checkIn: '09:00:00 AM', checkOut: null, workMode: 'office' });
    // Past/completed user in current month with 1h -> exception count = 1
    const closedDate = today.endsWith('-01') ? today : `${curMonth}-01`;
    await Attendance.create({ userId: 'HMPL102', userName: 'Ravi Verma', date: closedDate, checkIn: '09:00:00 AM', checkOut: '10:00:00 AM', workingHours: '01:00:00', workMode: 'field' });

    const sumRes = await fetch(`${base}/api/dashboard/summary`);
    assert.equal(sumRes.status, 200);
    const sum = await sumRes.json();
    assert.equal(sum.regularizationCount, 1);

    // Payslip renders quarter-day workedDays & OVERTIME without .toFixed(1) rounding error
    const PayslipGenerator = require(path.join(src, 'modules/payroll/services/PayslipGenerator'));
    const html = PayslipGenerator.generateHtmlTemplate(
      { name: 'Dharm Veer Yadav', empCode: 'HMPL067', designation: 'FIELD' },
      { month: '2026-11' },
      { workingDays: 30, workedDays: 17.75, lopDays: 12.25, grossEarned: 11290, netSalary: 10084, earningsBreakdown: { BASIC: 5451, HRA: 3271, SPECIAL_ALLOWANCE: 2180, OVERTIME: 388 } }
    );
    assert.match(html, /17\.75/);
    assert.match(html, /12\.25/);
    assert.match(html, /Overtime Allowance/);
  });
});
