const mongoose = require('mongoose');

const footprintSchema = new mongoose.Schema(
  {
    clientId: {
      type: String,
      default: null,
      index: true,
    },
    employeeId: {
      type: String,
      required: true,
      index: true,
    },
    employeeName: {
      type: String,
      default: null,
    },
    latitude: {
      type: Number,
      default: null,
    },
    longitude: {
      type: Number,
      default: null,
    },
    accuracy: {
      type: Number,
      default: null,
    },
    altitude: {
      type: Number,
      default: null,
    },
    speed: {
      type: Number,
      default: null,
    },
    bearing: {
      type: Number,
      default: null,
    },
    timestamp: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
    fixTimestamp: {
      type: Date,
      default: null,
    },
    fixAgeMs: {
      type: Number,
      default: null,
    },
    date: {
      type: String,
      default: null,
      index: true,
    },
    trackingMethod: {
      type: String,
      default: 'GPS',
    },
    locationSource: {
      type: String,
      default: 'GPS',
    },
    captureSource: {
      type: String,
      default: null,
    },
    validationStatus: {
      type: String,
      default: 'ACCEPTED',
    },
    isMockLocation: {
      type: Boolean,
      default: false,
    },
    cellId: {
      type: String,
      default: null,
    },
    lac: {
      type: String,
      default: null,
    },
    mcc: {
      type: String,
      default: null,
    },
    mnc: {
      type: String,
      default: null,
    },
    batteryLevel: {
      type: Number,
      default: null,
    },
    address: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

footprintSchema.index({ employeeId: 1, timestamp: -1 });
footprintSchema.index({ employeeId: 1, date: 1, timestamp: 1 });
footprintSchema.index({ clientId: 1, employeeId: 1 });

module.exports = mongoose.models.Footprint || mongoose.model('Footprint', footprintSchema);
