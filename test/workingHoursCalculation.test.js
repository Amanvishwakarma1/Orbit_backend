const os = require('os');
const fs = require('fs');
const path = require('path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'wh-calc-test-'));
process.env.STORAGE_PATH = TMP;
process.env.DATABASE_URL = '';
process.env.DB_DIALECT = 'sqlite';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const src = path.join(__dirname, '..', 'src');
const sequelize = require(path.join(src, 'config/database'));
const { Employee, Attendance, Footprint, Geofence } = require(path.join(src, 'shared/models'));
const ShiftEngine = require(path.join(src, 'shared/services/ShiftEngine'));
const FieldWorkingHoursService = require(path.join(src, 'shared/services/FieldWorkingHoursService'));
const RegularizationService = require(path.join(src, 'modules/hrms/attendance/services/RegularizationService'));
const { invalidateEmployeeCache } = require(path.join(src, 'core/utils/employeeCache'));

test('working hours & overtime calculations', async (t) => {
  await sequelize.sync({ force: true });
  await Employee.create({ id: 'EMP_AMAN', empCode: 'HMPL113', name: 'Aman Vishwakarma', email: 'aman@t.test', password: 'x', status: 'ACTIVE', designation: 'OFFICE', department: 'Technical', attendanceSetting: '9-5:30', role: 'EMPLOYEE' });
  await Employee.create({ id: 'EMP_DHARM', empCode: 'HMPL067', name: 'Dharm Veer Yadav', email: 'dharm@t.test', password: 'x', status: 'ACTIVE', designation: 'FIELD', department: 'Field Operations', attendanceSetting: 'Flexible', role: 'EMPLOYEE' });
  await Employee.create({ id: 'EMP_OFFICE', empCode: 'HMPL65', name: 'Kajal Singh', email: 'kajal@t.test', password: 'x', status: 'ACTIVE', designation: 'OFFICE', department: 'Engineering', attendanceSetting: '9-5:30', role: 'EMPLOYEE' });
  await Geofence.create({ id: 105, name: 'Noida Office', category: 'SITE', latitude: 28.510305, longitude: 77.379945, radius: 350 });
  invalidateEmployeeCache();

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.user = { id: req.headers['x-user'] || 'EMP_AMAN', role: 'ADMIN' }; next(); });
  app.use('/api/attendance', require(path.join(src, 'modules/hrms/attendance/routes/attendance')));
  const server = app.listen(0);
  const base = `http://127.0.0.1:${server.address().port}/api/attendance`;

  t.after(async () => {
    server.close();
    await sequelize.close();
    fs.rmSync(TMP, { recursive: true, force: true });
  });

  await t.test('ShiftEngine: narrow no-break space, overnight shifts, inverted punches', () => {
    const aman = ShiftEngine.evaluateShiftDuration('9:45:21\u202fAM', '10:54:15\u202fPM');
    assert.equal(aman.workingHours, '13:08:54');
    assert.equal(aman.overtimeMinutes, 308);
    assert.equal(aman.overtimeStatus, 'PENDING');

    const dharm = ShiftEngine.evaluateShiftDuration('09:38:38', '17:59:17');
    assert.equal(dharm.workingHours, '08:20:39');
    assert.equal(dharm.overtimeMinutes, 20);
    assert.equal(dharm.overtimeStatus, 'PENDING');

    const overnight = ShiftEngine.evaluateShiftDuration('10:00:00 PM', '06:00:00 AM');
    assert.equal(overnight.workingHours, '08:00:00');
    assert.equal(overnight.isInverted, false);

    const inverted = ShiftEngine.evaluateShiftDuration('10:04:01\u202fAM', '10:03:59\u202fAM');
    assert.equal(inverted.workingHours, '00:00:00');
    assert.equal(inverted.isInverted, true);
  });

  await t.test('FieldWorkingHoursService: never emits 35m 0s lunch-only when 0 site visits & 0 travel', () => {
    const res = FieldWorkingHoursService.computeWorkingHours({
      footprints: [
        { latitude: 25.7435, longitude: 84.0955, accuracy: 10, timestamp: 1795493305765 },
        { latitude: 25.7564, longitude: 84.1506, accuracy: 15, timestamp: 1795501420323 }
      ],
      homeGeofence: null,
      siteGeofences: [{ id: 105, name: 'Noida Office', latitude: 28.510305, longitude: 77.379945, radius: 350 }]
    });
    assert.equal(res.totalWorkingHours, 0);
    assert.equal(res.formattedHours, '0s');
    assert.equal(res.hasSiteOrHomeBreakdown, false);
  });

  await t.test('GET /attendance: OFFICE staff keep punch hours while FIELD staff with 0 site visits get 00:00:00 and 4-card empty breakdown', async () => {
    await Attendance.destroy({ where: {} });
    await Footprint.destroy({ where: {} });

    await Attendance.create({
      userId: 'HMPL113', userName: 'Aman Vishwakarma', date: '2026-11-24',
      checkIn: '9:45:21\u202fAM', checkOut: '10:54:15\u202fPM', workingHours: '2h 50m 18s',
      workMode: 'field', isSwitched: true, isHomeClockIn: false, homeDepartureTime: '9:45:09 AM'
    });
    await Footprint.create({
      userId: 'HMPL113', date: '2026-11-24', latitude: 28.50989, longitude: 77.38075,
      accuracy: 12, timestamp: 1795493722000, trackingMethod: 'GPS'
    });

    await Attendance.create({
      userId: 'HMPL067', userName: 'Dharm Veer Yadav', date: '2026-11-24',
      checkIn: '09:38:38', checkOut: '17:59:17', workingHours: '35m 0s',
      workMode: 'field', isHomeClockIn: false, homeDepartureTime: '9:38:25 AM'
    });
    await Footprint.create({
      userId: 'HMPL067', date: '2026-11-24', latitude: 25.7435, longitude: 84.0955,
      accuracy: 10, timestamp: 1795493318913, trackingMethod: 'GPS'
    });

    await Attendance.create({
      userId: 'HMPL65', userName: 'Kajal Singh', date: '2026-11-24',
      checkIn: '8:49:50 AM', checkOut: '5:27:33 PM', workingHours: '08:37:28',
      workMode: 'office', isHomeClockIn: false, homeDepartureTime: '8:49:39 AM'
    });
    await Footprint.create({
      userId: 'HMPL65', date: '2026-11-24', latitude: 28.50989, longitude: 77.38075,
      accuracy: 12, timestamp: 1795490400000, trackingMethod: 'GPS'
    });

    const res = await fetch(`${base}?date=2026-11-24`);
    assert.equal(res.status, 200);
    const rows = await res.json();
    const byId = new Map(rows.map((r) => [r.userId, r]));

    assert.equal(byId.get('HMPL113').workingHours, '13:08:54');
    assert.equal(byId.get('HMPL113').overtimeMinutes, 308);
    assert.equal(byId.get('HMPL113').overtimeStatus, 'PENDING');

    assert.equal(byId.get('HMPL067').workingHours, '00:00:00');
    assert.equal(byId.get('HMPL067').overtimeMinutes, 0);
    assert.equal(byId.get('HMPL067').overtimeStatus, 'NONE');
    assert.equal(byId.get('HMPL067').fieldWorkingHours, '0s');
    assert.equal(byId.get('HMPL067').fieldWorkingHoursBreakdown?.geofenceWork?.visitsCount, 0);
    assert.equal(byId.get('HMPL067').fieldWorkingHoursBreakdown?.lunch?.formatted, '0s');
    assert.equal(byId.get('HMPL067').fieldWorkingHoursBreakdown?.travelComparison?.rows?.length, 0);

    assert.equal(byId.get('HMPL65').workingHours, '08:37:43');
    assert.equal(byId.get('HMPL65').fieldWorkingHours, undefined);
  });

  await t.test('POST /attendance: ignores bogus client workingHours when checkOut <= checkIn', async () => {
    await Attendance.destroy({ where: {} });
    await Attendance.create({
      userId: 'HMPL113', userName: 'Aman Vishwakarma', date: '2026-11-25',
      checkIn: '10:04:01\u202fAM', checkOut: null, workMode: 'office'
    });

    const res = await fetch(base, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId: 'HMPL113',
        date: '2026-11-25',
        checkOut: '10:03:59\u202fAM',
        workingHours: '11:09:45'
      })
    });
    assert.equal(res.status, 200);
    const updated = await res.json();
    assert.equal(updated.workingHours, '00:00:00');
    assert.equal(updated.clockOutMethod, 'INVALID_INVERTED_PUNCH');
  });

  await t.test('RegularizationService: OFFICE punch OT approve/reject ignores stale workingHours; FIELD with 0 site hours stays 00:00:00', async () => {
    await Attendance.destroy({ where: {} });
    const officeRow = await Attendance.create({
      userId: 'HMPL65', userName: 'Kajal Singh', date: '2026-11-24',
      checkIn: '09:38:38', checkOut: '17:59:17', workingHours: '35m 0s',
      overtimeMinutes: 0, overtimeStatus: 'NONE', workMode: 'office'
    });
    const officeEmp = await Employee.findOne({ where: { empCode: 'HMPL65' } });
    const presented = RegularizationService.presentOvertime(officeRow, officeEmp);
    assert.equal(presented.totalMinutes, 500);
    assert.equal(presented.overtimeMinutes, 20);
    assert.equal(presented.rawWorkingHours, '08:20:39');

    const approved = await RegularizationService.approveOvertime(officeRow.id, 'admin@t.test', {});
    assert.equal(approved.effectiveWorkingHours, '08:20:39');
    assert.equal(approved.overtimeStatus, 'APPROVED');

    const rejected = await RegularizationService.rejectOvertime(officeRow.id, 'admin@t.test', {});
    assert.equal(rejected.effectiveWorkingHours, '08:00:00');
    assert.equal(rejected.overtimeStatus, 'REJECTED');

    const fieldRow = await Attendance.create({
      userId: 'HMPL067', userName: 'Dharm Veer Yadav', date: '2026-11-24',
      checkIn: '09:38:38', checkOut: '17:59:17', workingHours: '35m 0s',
      overtimeMinutes: 0, overtimeStatus: 'NONE', workMode: 'field'
    });
    const fieldEmp = await Employee.findOne({ where: { empCode: 'HMPL067' } });
    const fieldPresented = RegularizationService.presentOvertime(fieldRow, fieldEmp);
    assert.equal(fieldPresented.totalMinutes, 0);
    assert.equal(fieldPresented.overtimeMinutes, 0);
    assert.equal(fieldPresented.rawWorkingHours, '00:00:00');
    await assert.rejects(() => RegularizationService.approveOvertime(fieldRow.id, 'admin@t.test', {}), { code: 'NOT_OVERTIME' });
  });

  await t.test('FIELD staff with matched site visits use Travel+Geofence+Lunch as authoritative workingHours (not checkOut - checkIn)', async () => {
    await Attendance.destroy({ where: {} });
    await Footprint.destroy({ where: {} });
    await Geofence.destroy({ where: {} });
    const HomeGeofenceDepartureService = require(path.join(src, 'shared/services/HomeGeofenceDepartureService'));

    const homeGf = await Geofence.create({ id: 201, name: 'Dharm House', category: 'HOUSE', employeeId: 'HMPL067', latitude: 31.591942, longitude: 74.948600, radius: 30 });
    await Geofence.create({ id: 202, name: 'Fatehabad Site', category: 'SITE', latitude: 31.380000, longitude: 74.900000, radius: 350 });
    // Nearby overlapping site 577m from house (low-acc 350+200=550m buffer edge) to verify home priority
    await Geofence.create({ id: 203, name: 'Near House Site', category: 'SITE', latitude: 31.591942, longitude: 74.950200, radius: 350 });

    const d = '2026-11-24';
    const ts = (h, m, s = 0) => Date.parse(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}+05:30`);

    // HMPL067 clocked in at 09:34 AM away from home, worked at Fatehabad Site 11:00 -> 14:35 (3h35m),
    // then returned home at 19:05..21:30 where accuracy=100m drift placed pings 128m from home until 23:26 PM.
    const att = await Attendance.create({
      userId: 'HMPL067', userName: 'Dharm Veer Yadav', date: d,
      checkIn: '09:34:35 AM', checkOut: '23:26:29', workMode: 'field', isHomeClockIn: true, appCheckIn: '09:34:35 AM'
    });

    // Overnight sleeping ping at 02:15 AM (must be ignored by both departure & field calc)
    const overnightRes = await HomeGeofenceDepartureService.evaluateFootprintPing(
      { latitude: 31.594000, longitude: 74.948600, accuracy: 10, timestamp: ts(2, 15) },
      ['HMPL067'], att
    );
    assert.equal(overnightRes, null);
    assert.equal(att.hasExitedHome, false);

    await Footprint.bulkCreate([
      { userId: 'HMPL067', date: d, latitude: 31.594500, longitude: 74.949500, accuracy: 10, timestamp: ts(2, 15), trackingMethod: 'GPS' },
      { userId: 'HMPL067', date: d, latitude: 31.591950, longitude: 74.948610, accuracy: 10, timestamp: ts(9, 34, 35), trackingMethod: 'GPS' },
      { userId: 'HMPL067', date: d, latitude: 31.380000, longitude: 74.900000, accuracy: 10, timestamp: ts(11, 0, 0), trackingMethod: 'GPS' },
      { userId: 'HMPL067', date: d, latitude: 31.380010, longitude: 74.900010, accuracy: 10, timestamp: ts(14, 35, 0), trackingMethod: 'GPS' },
      // Evening low-accuracy home ping at 128m away -> must count as inside home (<= 180m) and NOT as Near House Site
      { userId: 'HMPL067', date: d, latitude: 31.5921957, longitude: 74.9499207, accuracy: 100, timestamp: ts(21, 15, 0), trackingMethod: 'GPS' },
      { userId: 'HMPL067', date: d, latitude: 31.5921957, longitude: 74.9499207, accuracy: 100, timestamp: ts(23, 26, 29), trackingMethod: 'GPS' }
    ]);

    const res = await fetch(`${base}?date=${d}`);
    assert.equal(res.status, 200);
    const rows = await res.json();
    assert.equal(rows.length, 1);
    const row = rows[0];
    // Punch span would be 13:51:54, but authoritative workingHours must be calculated field time (< 8h -> no fake OT!)
    assert.ok(row.fieldWorkingHours);
    assert.equal(row.fieldWorkingHoursBreakdown.geofenceWork.visitsCount, 1);
    assert.equal(row.fieldWorkingHoursBreakdown.geofenceWork.visits[0].siteName, 'Fatehabad Site');
    assert.notEqual(row.workingHours, '13:51:54');
    assert.equal(row.overtimeMinutes, 0);
    assert.equal(row.overtimeStatus, 'NONE');
    assert.equal(FieldWorkingHoursService.isPingInsideHome({ latitude: 31.5921957, longitude: 74.9499207, accuracy: 100 }, homeGf).isInside, true);
  });

  await t.test('FieldWorkingHoursService: midday/evening home ping never erases prior non-home site visits; AUTO_HOME_RETURN persists workingHours', async () => {
    await Attendance.destroy({ where: {} });
    await Footprint.destroy({ where: {} });
    await Geofence.destroy({ where: {} });

    const homeGf = await Geofence.create({ id: 210, name: 'Dharm House', category: 'HOUSE', employeeId: 'HMPL067', latitude: 31.591942, longitude: 74.948600, radius: 30 });
    const siteGf = await Geofence.create({ id: 211, name: 'Remote Site', category: 'SITE', latitude: 31.420000, longitude: 74.920000, radius: 350 });

    const d = '2026-11-25';
    const ts = (h, m) => Date.parse(`${d}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00+05:30`);

    // Started away from home (10:15) at Remote Site (10:15->12:15 = 2h), returned home later (15:00)
    const calc = FieldWorkingHoursService.computeWorkingHours({
      footprints: [
        { latitude: 31.420000, longitude: 74.920000, accuracy: 10, timestamp: ts(10, 15) },
        { latitude: 31.420010, longitude: 74.920010, accuracy: 10, timestamp: ts(12, 15) },
        { latitude: 31.591942, longitude: 74.948600, accuracy: 10, timestamp: ts(15, 0) }
      ],
      homeGeofence: homeGf,
      siteGeofences: [siteGf],
      date: d,
      checkInTime: '10:15:00 AM'
    });
    assert.equal(calc.breakdown.geofenceWork.visitsCount, 1);
    assert.ok(calc.totalWorkingHours > 2.5);

    // AUTO_HOME_RETURN after >=2h at home with 0 site visits sets workingHours = '00:00:00' instead of null
    const autoAtt = await Attendance.create({
      userId: 'HMPL067', userName: 'Dharm Veer Yadav', date: d,
      checkIn: '08:20:03 AM', appCheckIn: '08:05:02 AM', isHomeClockIn: true, hasExitedHome: true,
      consecutiveHomePings: 4
    });
    const outRes = await FieldWorkingHoursService.evaluateReturnHomeAutoClockOut(
      autoAtt,
      { latitude: 31.591942, longitude: 74.948600, accuracy: 10, timestamp: ts(12, 35) },
      homeGf
    );
    assert.equal(outRes.status, 'AUTO_CLOCKED_OUT');
    const saved = await Attendance.findByPk(autoAtt.id);
    assert.equal(saved.clockOutMethod, 'AUTO_HOME_RETURN');
    assert.equal(saved.workingHours, '00:00:00');
  });
});
