const { DataTypes } = require('../../core/database/mongoOperators');
const sequelize = require('../../config/database');

const Attendance = sequelize.define('Attendance', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  userId: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  userName: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  date: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  checkIn: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  checkOut: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  workingHours: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  coords: {
    type: DataTypes.JSON,
    allowNull: true,
  },
  address: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  lastHeartbeat: {
    type: DataTypes.BIGINT,
    allowNull: true,
  },
  heartbeatCount: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  missedHeartbeatCount: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  trackingStatus: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'ACTIVE',
  },
  deviceManufacturer: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  deviceModel: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  androidVersion: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  batteryLevel: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  networkType: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  gpsEnabled: {
    type: DataTypes.BOOLEAN,
    allowNull: true,
    defaultValue: true,
  },
  trackingReliabilityScore: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  notificationCount: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  lastNotificationTime: {
    type: DataTypes.BIGINT,
    allowNull: true,
  },
  recoveryTime: {
    type: DataTypes.BIGINT,
    allowNull: true,
  },
  trackingInterruptedDuration: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  workMode: {
    type: DataTypes.STRING,
    allowNull: false,
    defaultValue: 'office',
  },
  isSwitched: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  checkInMethod: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  clockOutMethod: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  shiftCode: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  overtimeStatus: {
    type: DataTypes.STRING,
    allowNull: true,
    defaultValue: 'NONE',
  },
  overtimeMinutes: {
    type: DataTypes.INTEGER,
    allowNull: true,
    defaultValue: 0,
  },
  overtimeHours: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  overtimeApprovedBy: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  overtimeApprovedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  overtimeDecisionNote: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  isHomeClockIn: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  appCheckIn: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  homeDepartureTime: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  hasExitedHome: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: false,
  },
  homeGeofenceId: {
    type: DataTypes.INTEGER,
    allowNull: true,
  },
  consecutiveHomePings: {
    type: DataTypes.INTEGER,
    allowNull: false,
    defaultValue: 0,
  },
  firstSiteTravelHours: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  geofenceWorkHours: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  lastSiteTravelHours: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  interSiteTravelHours: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  lunchHours: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  clockOutMethod: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  registeredAttendance: {
    type: DataTypes.FLOAT,
    allowNull: true,
    defaultValue: null,
  },
  registeredAttendanceEditedBy: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  registeredAttendanceEditedAt: {
    type: DataTypes.DATE,
    allowNull: true,
  },
  registeredAttendanceNote: {
    type: DataTypes.TEXT,
    allowNull: true,
  }
}, {
  timestamps: true,
  indexes: [
    { fields: ['userId', 'date'] },
    { fields: ['userId'] },
    { fields: ['userName'] },
    { fields: ['createdAt'] }
  ]
});

module.exports = Attendance;
