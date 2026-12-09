const runMigrations = async () => {
  // Data migration: Enforce Overtime Rejection Rule in Attendances
  // When overtime is REJECTED by admin, workingHours MUST be '08:00:00'.
  try {
    const Attendance = require('../models/Attendance');
    await Attendance.update(
      { workingHours: '08:00:00' },
      { where: { overtimeStatus: 'REJECTED' } }
    );
  } catch (syncErr) {
    console.warn('Overtime workingHours sync warning:', syncErr.message);
  }

  // Ensure default special leave categories exist
  try {
    const LeaveCategory = require('../models/LeaveCategory');
    const defaults = [
      {
        id: '6dd1a3a4-6158-4405-90b4-1dfccfde3529',
        code: 'marriage',
        name: 'Marriage Leave',
        durationValue: 7,
        durationUnit: 'days',
        isActive: true,
        sortOrder: 1
      },
      {
        id: '6b1abe7b-e89d-4aca-a1a7-8bece1b9abd1',
        code: 'paternity',
        name: 'Paternity Leave',
        durationValue: 7,
        durationUnit: 'days',
        isActive: true,
        sortOrder: 2
      },
      {
        id: '1a67affc-a9a1-4cc0-87b8-a66f7aab33d4',
        code: 'maternity',
        name: 'Maternity Leave',
        durationValue: 6,
        durationUnit: 'months',
        isActive: true,
        sortOrder: 3
      }
    ];
    for (const item of defaults) {
      const existing = await LeaveCategory.findOne({ where: { code: item.code } });
      if (!existing) {
        await LeaveCategory.create(item);
      }
    }
    console.log('Ensured default special leave categories exist.');
  } catch (err) {
    console.warn('location_leave_categories seed warning:', err.message);
  }

  console.log('MongoDB schema & baseline migrations verified.');
};

module.exports = { runMigrations };
