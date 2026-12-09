require('D:/hydro-copy/Hydro/backend/node_modules/dotenv').config({ path: 'D:/hydro-copy/Hydro/backend/.env' });
const sequelize = require('D:/hydro-copy/Hydro/backend/src/config/database');
const Employee = require('D:/hydro-copy/Hydro/backend/src/shared/models/Employee');
const Geofence = require('D:/hydro-copy/Hydro/backend/src/shared/models/Geofence');
const FieldWorkingHoursService = require('D:/hydro-copy/Hydro/backend/src/shared/services/FieldWorkingHoursService');
const ShiftEngine = require('D:/hydro-copy/Hydro/backend/src/shared/services/ShiftEngine');

async function enforceAllHistoricalData() {
  console.log('================================================================');
  console.log('🚀 ENFORCING FIELD WORKING HOURS ON ALL HISTORICAL ATTENDANCE');
  console.log('================================================================');

  const startTime = Date.now();

  // 1. Load reference data
  console.log('1. Loading Employee directory & Geofences...');
  const employees = await Employee.findAll();
  const empMap = new Map();
  employees.forEach(e => {
    if (e.id) empMap.set(String(e.id).toLowerCase(), e);
    if (e.empCode) empMap.set(String(e.empCode).toLowerCase(), e);
    if (e.name) empMap.set(String(e.name).toLowerCase(), e);
  });
  console.log(`   - Loaded ${employees.length} employees`);

  const siteGeofences = await Geofence.findAll({ where: { category: 'SITE' } });
  console.log(`   - Loaded ${siteGeofences.length} site geofences`);

  const houseGeofences = await Geofence.findAll({ where: { category: 'HOUSE' } });
  console.log(`   - Loaded ${houseGeofences.length} house geofences`);

  // 2. Fetch all attendance records
  console.log('2. Fetching all attendance records...');
  const [attendances] = await sequelize.query(`
    SELECT id, "userId", "userName", date, "checkIn", "checkOut", "workingHours", 
           "isHomeClockIn", "appCheckIn", "homeDepartureTime", "hasExitedHome", 
           "homeGeofenceId", "workMode", "clockOutMethod"
    FROM "Attendances"
    ORDER BY date ASC, "userName" ASC
  `);
  console.log(`   - Total Attendance records to process: ${attendances.length}`);

  let updatedCount = 0;
  let fieldRecalcCount = 0;
  let autoClockOutCount = 0;
  let skippedNoFootprints = 0;

  // Process in transactions / batches
  console.log('3. Computing working hours from historical footprints...');

  for (let idx = 0; idx < attendances.length; idx++) {
    const record = attendances[idx];
    const uId = record.userId;
    const dStr = record.date;

    const emp = empMap.get(String(uId).toLowerCase()) || empMap.get(String(record.userName || '').toLowerCase());
    const userAliases = Array.from(new Set([
      uId,
      record.userName,
      emp?.empCode,
      emp?.emp_code,
      emp?.id,
      emp?.name
    ].filter(Boolean)));

    const isFieldEmp = record.isHomeClockIn || record.workMode === 'field' || (emp && String(emp.designation || '').toUpperCase() === 'FIELD');
    const evalRes = (record.checkIn && record.checkOut)
      ? ShiftEngine.evaluateShiftDuration(record.checkIn, record.checkOut, record.overtimeStatus)
      : null;

    // Fetch footprints for optional field telemetry metadata
    const [fps] = await sequelize.query(`
      SELECT * FROM location_footprints 
      WHERE user_id IN (:userAliases) AND date = :date 
      ORDER BY timestamp ASC
    `, { replacements: { userAliases, date: dStr } });

    const updateFields = [];
    const updateParams = { id: record.id };

    if (evalRes && evalRes.workingHours) {
      updateFields.push(`"workingHours" = :workingHours`);
      updateParams.workingHours = evalRes.workingHours;
    }

    if (isFieldEmp && fps && fps.length > 0) {
      let homeGf = null;
      if (record.homeGeofenceId) {
        homeGf = await Geofence.findByPk(record.homeGeofenceId).catch(() => null);
      }
      const calc = FieldWorkingHoursService.computeWorkingHours({
        footprints: fps,
        homeGeofence: homeGf,
        siteGeofences
      });
      if (calc && calc.hasSiteOrHomeBreakdown && calc.totalWorkingHours > 0) {
        updateFields.push(`"firstSiteTravelHours" = :firstSiteTravelHours`);
        updateParams.firstSiteTravelHours = calc.breakdown.travel1.hours || 0;
        updateFields.push(`"geofenceWorkHours" = :geofenceWorkHours`);
        updateParams.geofenceWorkHours = calc.breakdown.geofenceWork.totalHours || 0;
        updateFields.push(`"lastSiteTravelHours" = :lastSiteTravelHours`);
        updateParams.lastSiteTravelHours = calc.breakdown.travel2.hours || 0;
        updateFields.push(`"interSiteTravelHours" = :interSiteTravelHours`);
        updateParams.interSiteTravelHours = calc.breakdown.interSiteTravel?.totalHours || 0;
        updateFields.push(`"lunchHours" = :lunchHours`);
        updateParams.lunchHours = calc.breakdown.lunch?.hours || 0;
      }
      fieldRecalcCount++;
    } else if (!fps || fps.length === 0) {
      skippedNoFootprints++;
    }

    if (updateFields.length > 0) {
      await sequelize.query(`
        UPDATE "Attendances"
        SET ${updateFields.join(', ')}
        WHERE id = :id
      `, { replacements: updateParams });
      updatedCount++;
    }

    if ((idx + 1) % 100 === 0 || idx + 1 === attendances.length) {
      const pct = Math.round(((idx + 1) / attendances.length) * 100);
      console.log(`   [Progress ${pct}%] Processed ${idx + 1}/${attendances.length} records... (Updated: ${updatedCount})`);
    }
  }

  const durationSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log('\n================================================================');
  console.log('✅ HISTORICAL ENFORCEMENT COMPLETED SUCCESSFULLY!');
  console.log('================================================================');
  console.log(`- Total Records Processed:     ${attendances.length}`);
  console.log(`- Records Updated in DB:       ${updatedCount}`);
  console.log(`- Field Sessions Recalculated: ${fieldRecalcCount}`);
  console.log(`- Auto Home Clock-Outs Set:    ${autoClockOutCount}`);
  console.log(`- Records Without Footprints:  ${skippedNoFootprints} (Retained original punch hours)`);
  console.log(`- Total Execution Time:        ${durationSec} seconds`);
  console.log('================================================================\n');
}

enforceAllHistoricalData()
  .then(() => process.exit(0))
  .catch(err => {
    console.error('Fatal error during historical enforcement:', err);
    process.exit(1);
  });
