const os = require('os');
const fs = require('fs');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'office-7pm-test-'));
process.env.STORAGE_PATH = TMP;
process.env.DATABASE_URL = '';
process.env.DB_DIALECT = 'sqlite';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const src = path.join(__dirname, '..', 'src');
const sequelize = require(path.join(src, 'config/database'));
const { Employee, Attendance, DeviceToken } = require(path.join(src, 'shared/models'));
const CronScheduler = require(path.join(src, 'shared/services/CronScheduler'));
const { invalidateEmployeeCache } = require(path.join(src, 'core/utils/employeeCache'));

test('Office 7:00 PM phone ring, auto clock-out, and overtime re-clock-in', async (t) => {
  await sequelize.sync({ force: true });

  await Employee.create({
    id: 'EMP_OFF_1', empCode: 'HMPL65', name: 'Kajal Singh', email: 'kajal@t.test', password: 'x',
    status: 'ACTIVE', designation: 'OFFICE', department: 'Engineering', attendanceSetting: '9-5:30',
    role: 'EMPLOYEE', fcmToken: 'fcm-kajal'
  });
  await Employee.create({
    id: 'EMP_OFF_2', empCode: 'HMPL113', name: 'Aman Vishwakarma', email: 'aman@t.test', password: 'x',
    status: 'ACTIVE', designation: 'OFFICE', department: 'Technical', attendanceSetting: '9-5:30',
    role: 'ADMIN', fcmToken: null
  });
  await DeviceToken.create({ employeeId: 'EMP_OFF_2', token: 'dev-aman', platform: 'android' });

  await Employee.create({
    id: 'EMP_FLD_1', empCode: 'HMPL067', name: 'Dharm Veer Yadav', email: 'dharm@t.test', password: 'x',
    status: 'ACTIVE', designation: 'FIELD', department: 'Field Operations', attendanceSetting: 'Flexible',
    role: 'EMPLOYEE', fcmToken: 'fcm-dharm'
  });
  invalidateEmployeeCache();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: req.headers['x-user'] || 'EMP_OFF_1', role: 'EMPLOYEE' }; next(); });
  app.use('/api/attendance', require(path.join(src, 'modules/hrms/attendance/routes/attendance')));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/attendance`;

  t.after(async () => {
    server.close();
    await sequelize.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

  await t.test('at 7:00 PM, rings office employees and clocks them out; leaves field staff alone', async () => {
    await Attendance.destroy({ where: {} });
    await Attendance.create({ userId: 'HMPL65', userName: 'Kajal Singh', date: TODAY, checkIn: '09:00:00 AM', workMode: 'office' });
    await Attendance.create({ userId: 'HMPL113', userName: 'Aman Vishwakarma', date: TODAY, checkIn: '09:30:00 AM', workMode: 'office' });
    await Attendance.create({ userId: 'HMPL067', userName: 'Dharm Veer Yadav', date: TODAY, checkIn: '09:30:00 AM', workMode: 'field' });

    const rings = [];
    const emitted = [];
    const mockRing = async (emp, session, title, body, payload) => {
      rings.push({ userId: session.userId, empCode: emp?.empCode, title, body, payload });
      return true;
    };
    const mockIo = { emit: (ev, data) => emitted.push({ ev, data }) };

    const res = await CronScheduler.runOffice7pmAutoClockOut(TODAY, { ring: mockRing, io: mockIo });
    assert.equal(res.clockedOut, 2);
    assert.equal(res.rang, 2);
    assert.deepEqual(rings.map(r => r.userId).sort(), ['HMPL113', 'HMPL65']);
    for (const r of rings) {
      assert.equal(r.payload.type, 'ALARM');
      assert.equal(r.payload.sound, 'alarm_loud');
      assert.equal(r.payload.clockOutMethod, 'AUTO_OFFICE_7PM');
    }

    const kajal = await Attendance.findOne({ where: { userId: 'HMPL65', date: TODAY } });
    assert.equal(kajal.checkOut, '07:00:00 PM');
    assert.equal(kajal.clockOutMethod, 'AUTO_OFFICE_7PM');
    assert.equal(kajal.workingHours, '10:00:00');
    assert.equal(kajal.overtimeMinutes, 120);

    const dharm = await Attendance.findOne({ where: { userId: 'HMPL067', date: TODAY } });
    assert.equal(dharm.checkOut, null, 'field employee must NOT be auto-clocked out at 7 PM');

    // Second run is idempotent: nobody else gets clocked out or rung again
    const res2 = await CronScheduler.runOffice7pmAutoClockOut(TODAY, { ring: mockRing, io: mockIo });
    assert.equal(res2.clockedOut, 0);
    assert.equal(rings.length, 2);
  });

  await t.test('if an office employee clocks in again immediately after AUTO_OFFICE_7PM, they remain clocked in for overtime and are not rung/auto-closed again', async () => {
    await Attendance.destroy({ where: {} });
    // Just closed at 7:00 PM (updatedAt is right now, < 5 min ago!)
    await Attendance.create({
      userId: 'HMPL65', userName: 'Kajal Singh', date: TODAY,
      checkIn: '09:00:00 AM', checkOut: '07:00:00 PM', workingHours: '10:00:00',
      workMode: 'office', clockOutMethod: 'AUTO_OFFICE_7PM', overtimeMinutes: 120, overtimeStatus: 'PENDING'
    });
    await Attendance.create({
      userId: 'HMPL067', userName: 'Dharm Veer Yadav', date: TODAY,
      checkIn: '09:30:00 AM', checkOut: null, workMode: 'field'
    });

    // Kajal clocks in again within < 5 minutes for overtime
    const postRes = await fetch(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-user': 'EMP_OFF_1' },
      body: JSON.stringify({ userId: 'HMPL65', date: TODAY })
    });
    assert.equal(postRes.status, 201, 're-clock-in after AUTO_OFFICE_7PM creates an active overtime session rather than merging');
    const otSession = await postRes.json();
    assert.equal(otSession.checkOut, null);

    const allKajal = await Attendance.findAll({ where: { userId: 'HMPL65', date: TODAY }, order: [['createdAt', 'ASC']] });
    assert.equal(allKajal.length, 2);
    assert.equal(allKajal[0].clockOutMethod, 'AUTO_OFFICE_7PM');
    assert.equal(allKajal[1].checkOut, null);

    // Neither the 7 PM auto-clock-out nor the 5-min reminder loop may disturb Kajal's overtime session
    const rings7pm = [];
    const res7pm = await CronScheduler.runOffice7pmAutoClockOut(TODAY, {
      ring: async (_e, s) => { rings7pm.push(s.userId); return true; },
      io: null
    });
    assert.equal(res7pm.clockedOut, 0);
    assert.deepEqual(rings7pm, []);

    const rings5m = [];
    await CronScheduler.run5MinClockOutReminderLoop(TODAY, {
      ring: async (_e, s) => { rings5m.push(s.userId); return true; }
    });
    assert.deepEqual(rings5m, ['HMPL067'], 'only field employee gets 5-min reminder; overtime office employee stays undisturbed');

    // Verify Kajal's overtime session is still open
    const stillOpen = await Attendance.findByPk(otSession.id);
    assert.equal(stillOpen.checkOut, null);
  });

  await t.test('if an office employee first clocks in at or after 7:00 PM, 7 PM auto-clock-out does not close them', async () => {
    await Attendance.destroy({ where: {} });
    await Attendance.create({
      userId: 'HMPL113', userName: 'Aman Vishwakarma', date: TODAY,
      checkIn: '07:15:00 PM', checkOut: null, workMode: 'office'
    });

    const rings = [];
    const res = await CronScheduler.runOffice7pmAutoClockOut(TODAY, {
      ring: async (_e, s) => { rings.push(s.userId); return true; },
      io: null
    });
    assert.equal(res.clockedOut, 0);
    assert.deepEqual(rings, []);

    const aman = await Attendance.findOne({ where: { userId: 'HMPL113', date: TODAY } });
    assert.equal(aman.checkOut, null);
  });
});
