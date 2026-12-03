const mongoose = require('mongoose');

const systemSettingsSchema = new mongoose.Schema(
  {
    key: {
      type: String,
      default: 'default',
      unique: true,
    },
    config_version: {
      type: Number,
      default: 1,
    },
    punch_in_start: {
      type: String,
      default: '08:30',
    },
    punch_in_end: {
      type: String,
      default: '10:00',
    },
    punch_out_time: {
      type: String,
      default: '18:00',
    },
    location_provider: {
      type: String,
      default: 'GPS Preferred',
    },
    gps_ratio_count: {
      type: Number,
      default: 1,
    },
    cellular_ratio_count: {
      type: Number,
      default: 2,
    },
    location_update_interval: {
      type: String,
      default: '30 Seconds',
    },
    grace_minutes: {
      type: Number,
      default: 15,
    },
    half_day_minutes: {
      type: Number,
      default: 240,
    },
    full_day_minutes: {
      type: Number,
      default: 480,
    },
    min_working_minutes: {
      type: Number,
      default: 240,
    },
    max_working_minutes: {
      type: Number,
      default: 720,
    },
    overtime_threshold_minutes: {
      type: Number,
      default: 480,
    },
    auto_sync_interval_seconds: {
      type: Number,
      default: 30,
    },
    allow_cross_day: {
      type: Boolean,
      default: true,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.models.SystemSettings || mongoose.model('SystemSettings', systemSettingsSchema);
