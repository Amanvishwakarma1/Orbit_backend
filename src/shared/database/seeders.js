const mongoose = require('mongoose');

const CIVIL_STARTUP_DUMMY_EMPLOYEES = [
  {
    id: 'CIV01',
    empCode: 'CIV01',
    name: 'Aarav Kulkarni',
    email: 'aarav.kulkarni@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'MANAGER',
    designation: 'OFFICE',
    gender: 'Male',
    department: 'Project Management',
    jobTitle: 'Senior Civil Project Manager',
    location: 'Noida HQ',
    placeOfDuty: 'Sector 62 Corporate Office, Noida',
    reportingManager: 'HMPL01',
    phoneNo: '+91-9810412001',
    nationality: 'Indian',
    joiningDate: '2024-02-12',
    allowedLeaves: 18,
    openingLeaveBalance: 6,
    earnedLeaves: 4,
    compensationGross: 1440000,
    primaryWorkMode: 'office',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV02',
    empCode: 'CIV02',
    name: 'Priya Nair',
    email: 'priya.nair@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'MANAGER',
    designation: 'OFFICE',
    gender: 'Female',
    department: 'Structural Design',
    jobTitle: 'Lead Structural Engineer',
    location: 'Noida HQ',
    placeOfDuty: 'Design Studio, Noida HQ',
    reportingManager: 'HMPL01',
    phoneNo: '+91-9810412002',
    nationality: 'Indian',
    joiningDate: '2024-03-04',
    allowedLeaves: 18,
    openingLeaveBalance: 6,
    earnedLeaves: 4,
    compensationGross: 1200000,
    primaryWorkMode: 'office',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV03',
    empCode: 'CIV03',
    name: 'Rohan Deshmukh',
    email: 'rohan.deshmukh@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'FIELD_INVOICE_MANAGER',
    designation: 'FIELD',
    gender: 'Male',
    department: 'Site Operations',
    jobTitle: 'Site Execution Engineer',
    location: 'Gurugram Sector 62 Site',
    placeOfDuty: 'Package-I Commercial Tower Site, Gurugram',
    reportingManager: 'CIV01',
    phoneNo: '+91-9810412003',
    nationality: 'Indian',
    joiningDate: '2024-04-15',
    allowedLeaves: 18,
    openingLeaveBalance: 5,
    earnedLeaves: 3,
    compensationGross: 840000,
    primaryWorkMode: 'field',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV04',
    empCode: 'CIV04',
    name: 'Ananya Verma',
    email: 'ananya.verma@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'OFFICE',
    gender: 'Female',
    department: 'QS & Billing',
    jobTitle: 'Quantity Surveyor & Billing Engineer',
    location: 'Noida HQ',
    placeOfDuty: 'Sector 62 Corporate Office, Noida',
    reportingManager: 'CIV01',
    phoneNo: '+91-9810412004',
    nationality: 'Indian',
    joiningDate: '2024-05-06',
    allowedLeaves: 18,
    openingLeaveBalance: 5,
    earnedLeaves: 3,
    compensationGross: 780000,
    primaryWorkMode: 'office',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV05',
    empCode: 'CIV05',
    name: 'Vikramaditya Singh',
    email: 'vikramaditya.singh@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'FIELD',
    gender: 'Male',
    department: 'Site Operations',
    jobTitle: 'Senior Site Supervisor',
    location: 'Jewar Expressway Package-II',
    placeOfDuty: 'Jewar Culvert & Subbase Stretch, Yamuna Expressway',
    reportingManager: 'CIV01',
    phoneNo: '+91-9810412005',
    nationality: 'Indian',
    joiningDate: '2024-06-10',
    allowedLeaves: 18,
    openingLeaveBalance: 4,
    earnedLeaves: 3,
    compensationGross: 660000,
    primaryWorkMode: 'field',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV06',
    empCode: 'CIV06',
    name: 'Sneha Iyer',
    email: 'sneha.iyer@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'OFFICE',
    gender: 'Female',
    department: 'Structural Design',
    jobTitle: 'BIM & AutoCAD Structural Draftsperson',
    location: 'Noida HQ',
    placeOfDuty: 'Design Studio, Noida HQ',
    reportingManager: 'CIV02',
    phoneNo: '+91-9810412006',
    nationality: 'Indian',
    joiningDate: '2024-07-01',
    allowedLeaves: 18,
    openingLeaveBalance: 4,
    earnedLeaves: 3,
    compensationGross: 600000,
    primaryWorkMode: 'office',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV07',
    empCode: 'CIV07',
    name: 'Karthik Reddy',
    email: 'karthik.reddy@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'FIELD',
    gender: 'Male',
    department: 'QA / QC',
    jobTitle: 'QA/QC Concrete & Materials Engineer',
    location: 'Dwarka Expressway Batching Plant',
    placeOfDuty: 'RMC & Aggregates Testing Lab, Dwarka',
    reportingManager: 'CIV02',
    phoneNo: '+91-9810412007',
    nationality: 'Indian',
    joiningDate: '2024-08-19',
    allowedLeaves: 18,
    openingLeaveBalance: 4,
    earnedLeaves: 2,
    compensationGross: 720000,
    primaryWorkMode: 'field',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV08',
    empCode: 'CIV08',
    name: 'Meera Joshi',
    email: 'meera.joshi@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'OFFICE',
    gender: 'Female',
    department: 'Procurement & Contracts',
    jobTitle: 'Construction Procurement Officer',
    location: 'Noida HQ',
    placeOfDuty: 'Sector 62 Corporate Office, Noida',
    reportingManager: 'CIV01',
    phoneNo: '+91-9810412008',
    nationality: 'Indian',
    joiningDate: '2024-09-09',
    allowedLeaves: 18,
    openingLeaveBalance: 4,
    earnedLeaves: 2,
    compensationGross: 696000,
    primaryWorkMode: 'office',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV09',
    empCode: 'CIV09',
    name: 'Devansh Patel',
    email: 'devansh.patel@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'FIELD',
    gender: 'Male',
    department: 'Geotechnical & Survey',
    jobTitle: 'Land Surveyor & Geotechnical Engineer',
    location: 'Faridabad Bypass Site',
    placeOfDuty: 'Soil Investigation & Total Station Camp, Faridabad',
    reportingManager: 'CIV03',
    phoneNo: '+91-9810412009',
    nationality: 'Indian',
    joiningDate: '2024-10-14',
    allowedLeaves: 18,
    openingLeaveBalance: 3,
    earnedLeaves: 2,
    compensationGross: 648000,
    primaryWorkMode: 'field',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV10',
    empCode: 'CIV10',
    name: 'Pooja Chatterjee',
    email: 'pooja.chatterjee@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'FIELD',
    gender: 'Female',
    department: 'HSE Safety',
    jobTitle: 'Site HSE & Safety Officer',
    location: 'Gurugram Sector 62 Site',
    placeOfDuty: 'Package-I Commercial Tower Site, Gurugram',
    reportingManager: 'CIV03',
    phoneNo: '+91-9810412010',
    nationality: 'Indian',
    joiningDate: '2025-01-06',
    allowedLeaves: 18,
    openingLeaveBalance: 3,
    earnedLeaves: 2,
    compensationGross: 576000,
    primaryWorkMode: 'field',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV11',
    empCode: 'CIV11',
    name: 'Siddharth Tiwari',
    email: 'siddharth.tiwari@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'FIELD',
    gender: 'Male',
    department: 'MEP & Utilities',
    jobTitle: 'Site MEP Coordination Engineer',
    location: 'Noida Sector 150 Site',
    placeOfDuty: 'Residential Tower Basement & Utilities Zone, Noida',
    reportingManager: 'CIV03',
    phoneNo: '+91-9810412011',
    nationality: 'Indian',
    joiningDate: '2025-02-03',
    allowedLeaves: 18,
    openingLeaveBalance: 3,
    earnedLeaves: 2,
    compensationGross: 684000,
    primaryWorkMode: 'field',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  },
  {
    id: 'CIV12',
    empCode: 'CIV12',
    name: 'Neha Rajput',
    email: 'neha.rajput@hydroinfra.in',
    password: 'CivilDemo@123',
    role: 'EMPLOYEE',
    designation: 'OFFICE',
    gender: 'Female',
    department: 'Planning & Controls',
    jobTitle: 'Primavera Planning Engineer',
    location: 'Noida HQ',
    placeOfDuty: 'Sector 62 Corporate Office, Noida',
    reportingManager: 'CIV01',
    phoneNo: '+91-9810412012',
    nationality: 'Indian',
    joiningDate: '2025-03-10',
    allowedLeaves: 18,
    openingLeaveBalance: 3,
    earnedLeaves: 2,
    compensationGross: 816000,
    primaryWorkMode: 'office',
    canSwitchMode: true,
    isSystemAccount: false,
    status: 'ACTIVE'
  }
];

async function seedCivilStartupEmployeesOnce(Employee) {
  const db = mongoose.connection?.db;
  const markerKey = 'civil_startup_dummy_employees_v1';
  if (db) {
    const existingMarker = await db.collection('system_seed_markers').findOne({ _id: markerKey });
    if (existingMarker) return;
  }

  let insertedCount = 0;
  for (const spec of CIVIL_STARTUP_DUMMY_EMPLOYEES) {
    const byId = await Employee.findByPk(spec.id);
    if (byId) continue;
    const byEmail = await Employee.findOne({ where: { email: spec.email } });
    if (byEmail) continue;
    await Employee.create({ ...spec });
    insertedCount += 1;
  }

  if (db) {
    await db.collection('system_seed_markers').updateOne(
      { _id: markerKey },
      { $set: { seededAt: new Date(), insertedCount } },
      { upsert: true }
    );
  }
  if (insertedCount > 0) {
    console.log(`Seeded ${insertedCount} dummy Indian civil-startup employees successfully.`);
  }
}

const runSeeders = async (sequelize) => {
  const defaultAdminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'admin@hydromaterial.com').trim().toLowerCase();
  const defaultAdminPassword = process.env.DEFAULT_ADMIN_PASSWORD || 'password123';
  const defaultAdminName = (process.env.DEFAULT_ADMIN_NAME || 'System Admin').trim();

  // Seed initial employees and ensure env-configured default admin exists
  try {
    const Employee = require('../models/Employee');
    const empCount = await Employee.count();
    if (empCount === 0) {
      const initialEmployees = [
        {
          id: 'HMPL01',
          empCode: 'HMPL01',
          name: defaultAdminName,
          email: defaultAdminEmail,
          password: defaultAdminPassword,
          role: 'ADMIN',
          designation: 'OFFICE',
          gender: 'Male',
          department: 'Management',
          jobTitle: 'Director',
          joiningDate: '2022-01-01',
          status: 'ACTIVE'
        }
      ];
      if (defaultAdminEmail !== 'yashhydromaterial@gmail.com') {
        initialEmployees.push({
          id: 'HMPL02',
          empCode: 'HMPL02',
          name: 'Yash Material',
          email: 'yashhydromaterial@gmail.com',
          password: 'password123',
          role: 'EMPLOYEE',
          designation: 'FIELD',
          gender: 'Female',
          department: 'Engineering',
          jobTitle: 'Engineer IT',
          joiningDate: '2026-07-07',
          status: 'ACTIVE'
        });
      }
      await Employee.bulkCreate(initialEmployees);
      console.log(`Seeded initial default employees successfully (admin: ${defaultAdminEmail}).`);
    } else if (process.env.DEFAULT_ADMIN_EMAIL && process.env.DEFAULT_ADMIN_PASSWORD) {
      const existingAdmin = await Employee.findOne({ where: { email: defaultAdminEmail } });
      if (!existingAdmin) {
        const hmpl01 = await Employee.findByPk('HMPL01');
        const adminId = hmpl01 ? 'ADMIN_ENV' : 'HMPL01';
        await Employee.create({
          id: adminId,
          empCode: adminId,
          name: defaultAdminName,
          email: defaultAdminEmail,
          password: defaultAdminPassword,
          role: 'ADMIN',
          designation: 'OFFICE',
          gender: 'Male',
          department: 'Management',
          jobTitle: 'Director',
          joiningDate: '2022-01-01',
          status: 'ACTIVE'
        });
        console.log(`Seeded environment default admin account: ${defaultAdminEmail}`);
      }
    }
  } catch (seedErr) {
    console.error('Failed to seed initial employees:', seedErr);
  }

  // Seed dummy Indian employees tailored for a civil engineering & infrastructure startup (once per database)
  try {
    const Employee = require('../models/Employee');
    await seedCivilStartupEmployeesOnce(Employee);
  } catch (seedErr) {
    console.error('Failed to seed civil startup dummy employees:', seedErr.message);
  }

  // Seed initial geofence settings
  try {
    const Geofence = require('../models/Geofence');
    const geoCount = await Geofence.count();
    if (geoCount === 0) {
      await Geofence.create({
        latitude: 28.6692,
        longitude: 77.4538,
        radius: 100.0
      });
      console.log('Seeded default geofence settings successfully.');
    }
  } catch (seedErr) {
    console.error('Failed to seed geofence settings:', seedErr);
  }

  // Seed default cluster settings (V2 feature integration)
  try {
    const ClusterSetting = require('../models/ClusterSetting');
    const setSetting = await ClusterSetting.findByPk(1);
    if (!setSetting) {
      await ClusterSetting.create({ id: 1, clusterRadius: 500 });
      console.log('Seeded default cluster settings successfully.');
    }
  } catch (seedErr) {
    console.error('Failed to seed default cluster settings:', seedErr.message);
  }

  // Seed initial rules
  try {
    const Rule = require('../models/Rule');
    const ruleCount = await Rule.count();
    if (ruleCount === 0) {
      await Rule.bulkCreate([
        { key: 'autoClockOutTime', value: '17:30', label: 'Auto Clock-out Time', description: 'Automatic shift clock-out time for Field Staff.', category: 'tracking' },
        { key: 'gpsPingInterval', value: '10', label: 'GPS Ping Interval (seconds)', description: 'Frequency of high-accuracy GPS location updates.', category: 'tracking' },
        { key: 'cellularPingInterval', value: '30', label: 'Cellular Ping Interval (seconds)', description: 'Frequency of cellular/tower location updates.', category: 'tracking' },
        { key: 'mockLocationBlocker', value: 'true', label: 'Block Mock Location', description: 'Prevent check-in if mock location is active on the mobile device.', category: 'tracking' },
        { key: 'geofenceRadius', value: '100', label: 'Geofence Radius (meters)', description: 'Office geofence boundary radius for validating attendance check-ins.', category: 'tracking' },
        { key: 'distanceCalculationFilter', value: 'GPS-Only', label: 'Distance Calculation Filter', description: 'Filter coordinates to GPS-Only tracking points for travel calculations.', category: 'tracking' },
        
        { key: 'offlineCacheStorage', value: 'true', label: 'Enable Offline Storage', description: 'Store coordinates locally on the device when mobile internet/network is off.', category: 'offline' },
        { key: 'offlineCacheLimit', value: '1000', label: 'Offline Log Limit', description: 'Maximum local footprint records to cache on device before overwriting oldest.', category: 'offline' },
        { key: 'autoSyncInterval', value: 'Immediate', label: 'Sync Interval', description: 'Frequency of pushing local cache logs to server after internet is restored.', category: 'offline' },
        
        { key: 'autoLogoutHours', value: '8', label: 'Auto Session Timeout (Hours)', description: 'Hours of inactivity after which non-admin employees are automatically logged out.', category: 'session' },
        { key: 'defaultAllowedLeaves', value: '15', label: 'Default Allowed Leaves', description: 'Default annual leaves allocated on profile registration.', category: 'general' },
        { key: 'defaultProbationDays', value: '30', label: 'Default Probation Period (Days)', description: 'Default probation duration for new hires.', category: 'general' },
        
        { key: 'heartbeatInterval', value: '30', label: 'Heartbeat Interval (seconds)', description: 'Frequency of location heartbeats expected from devices.', category: 'tracking' },
        { key: 'missedHeartbeatThreshold', value: '3', label: 'Missed Heartbeat Threshold', description: 'Number of consecutive missed heartbeats before marking tracking as interrupted.', category: 'tracking' },
        { key: 'notificationDelay', value: '90', label: 'Notification Delay (seconds)', description: 'Seconds to wait before sending recovery notification warnings.', category: 'tracking' },
        { key: 'retryDelay', value: '120', label: 'Notification Retry Delay (seconds)', description: 'Seconds to wait before resending recovery push alerts.', category: 'tracking' },
        { key: 'maximumNotifications', value: '3', label: 'Maximum Notification Retries', description: 'Maximum recovery attempts before escalating session to administrator.', category: 'tracking' },
        { key: 'enableAdminAlert', value: 'true', label: 'Enable Administrator Notifications', description: 'Enable email/dashboard alerts for admins when recovery attempts fail.', category: 'tracking' }
      ]);
      console.log('Seeded initial system rules successfully.');
    }
  } catch (seedErr) {
    console.error('Failed to seed rules settings:', seedErr.message);
  }

  // Seed default salary components
  try {
    const SalaryComponent = require('../models/SalaryComponent');
    const compCount = await SalaryComponent.count();
    if (compCount === 0) {
      await SalaryComponent.bulkCreate([
        { id: 'BASIC', name: 'Basic Salary', type: 'EARNING', calculationType: 'FORMULA', formula: 'GROSS * 0.50', isStatutory: false, isTaxable: true, status: 'ACTIVE' },
        { id: 'HRA', name: 'House Rent Allowance', type: 'EARNING', calculationType: 'FORMULA', formula: 'BASIC * 0.40', isStatutory: false, isTaxable: true, status: 'ACTIVE' },
        { id: 'SPECIAL_ALLOWANCE', name: 'Special Allowance', type: 'EARNING', calculationType: 'FORMULA', formula: 'GROSS - BASIC - HRA', isStatutory: false, isTaxable: true, status: 'ACTIVE' },
        { id: 'OVERTIME', name: 'Overtime Pay', type: 'EARNING', calculationType: 'FLAT', formula: '', isStatutory: false, isTaxable: true, status: 'ACTIVE' },
        { id: 'EPF_EE', name: 'Employee Provident Fund', type: 'DEDUCTION', calculationType: 'FORMULA', formula: 'BASIC * 0.12', isStatutory: true, isTaxable: false, status: 'ACTIVE' },
        { id: 'ESI_EE', name: 'Employee State Insurance', type: 'DEDUCTION', calculationType: 'FORMULA', formula: 'GROSS * 0.0075', isStatutory: true, isTaxable: false, status: 'ACTIVE' },
        { id: 'PT', name: 'Professional Tax', type: 'DEDUCTION', calculationType: 'FLAT', formula: '', isStatutory: true, isTaxable: false, status: 'ACTIVE' },
        { id: 'LWF', name: 'Labour Welfare Fund', type: 'DEDUCTION', calculationType: 'FLAT', formula: '', isStatutory: true, isTaxable: false, status: 'ACTIVE' },
        { id: 'TDS', name: 'Income Tax (TDS)', type: 'DEDUCTION', calculationType: 'FLAT', formula: '', isStatutory: true, isTaxable: false, status: 'ACTIVE' }
      ]);
      console.log('Seeded default salary components successfully.');
    }
  } catch (seedErr) {
    console.error('Failed to seed salary components:', seedErr.message);
  }

  // Seed default salary structures for existing employees
  try {
    const Employee = require('../models/Employee');
    const SalaryStructure = require('../models/SalaryStructure');
    const employees = await Employee.findAll();
    for (const emp of employees) {
      const existing = await SalaryStructure.findOne({ where: { employeeId: emp.id } });
      if (!existing) {
        const annualComp = Number(emp.compensationGross || 0);
        const monthlyGross = annualComp > 0 ? Math.round(annualComp / 12) : 25000;
        await SalaryStructure.create({
          employeeId: emp.id,
          ctc: annualComp > 0 ? annualComp : monthlyGross * 12,
          grossSalary: monthlyGross,
          effectiveFrom: '2026-04-01',
          version: 1,
          status: 'ACTIVE'
        });
        console.log(`Seeded default salary structure for employee: ${emp.name} (Monthly Gross: ₹${monthlyGross})`);
      }
    }
  } catch (seedErr) {
    console.error('Failed to seed default salary structures:', seedErr.message);
  }

  // Seed default system settings
  try {
    const Setting = require('../models/Setting');
    await Setting.findOrCreate({
      where: { id: 1 },
      defaults: {
        punch_in_start: '08:30',
        punch_in_end: '10:00',
        punch_out_time: '18:00',
        location_provider: 'GPS Preferred',
        location_update_interval: '60 Seconds'
      }
    });
    console.log('Seeded default system settings successfully.');
  } catch (seedErr) {
    console.error('Failed to seed default system settings:', seedErr.message);
  }

  // Seed baseline Professional Tax configurations
  try {
    const ProfessionalTaxService = require('../../core/utils/ProfessionalTaxService');
    await ProfessionalTaxService.seedBaselineStates();
  } catch (seedErr) {
    console.error('Failed to seed baseline Professional Tax configurations:', seedErr.message);
  }
};

module.exports = { runSeeders };
