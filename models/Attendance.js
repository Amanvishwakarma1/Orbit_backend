const mongoose = require('mongoose');

const attendanceSchema = new mongoose.Schema(
  {
    employeeId: {
      type: String,
      required: true,
      index: true,
    },
    employeeName: {
      type: String,
      default: null,
    },
    date: {
      type: String,
      required: true,
      index: true,
    },
    checkInTime: {
      type: String,
      default: null,
    },
    checkOutTime: {
      type: String,
      default: null,
    },
    totalHours: {
      type: Number,
      default: 0,
    },
    workingMinutes: {
      type: Number,
      default: 0,
    },
    overtimeMinutes: {
      type: Number,
      default: 0,
    },
    lateMinutes: {
      type: Number,
      default: 0,
    },
    isLate: {
      type: Boolean,
      default: false,
    },
    isHalfDay: {
      type: Boolean,
      default: false,
    },
    status: {
      type: String,
      default: 'PRESENT',
    },
    workMode: {
      type: String,
      default: 'FIELD',
    },
    checkInLat: {
      type: Number,
      default: null,
    },
    checkInLng: {
      type: Number,
      default: null,
    },
    checkOutLat: {
      type: Number,
      default: null,
    },
    checkOutLng: {
      type: Number,
      default: null,
    },
    autoCheckedOut: {
      type: Boolean,
      default: false,
    },
    remarks: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

attendanceSchema.index({ employeeId: 1, date: -1 });

module.exports = mongoose.models.Attendance || mongoose.model('Attendance', attendanceSchema);
