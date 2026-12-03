const { mongoose } = require('../config/database');
const Employee = require('./Employee');
const Attendance = require('./Attendance');
const Footprint = require('./Footprint');
const Media = require('./Media');
const Geofence = require('./Geofence');
const SystemSettings = require('./SystemSettings');
const AuditLog = require('./AuditLog');

module.exports = {
  mongoose,
  Employee,
  Attendance,
  Footprint,
  Media,
  Geofence,
  SystemSettings,
  AuditLog,
};
