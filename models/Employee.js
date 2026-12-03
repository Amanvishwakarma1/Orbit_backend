const mongoose = require('mongoose');

const employeeSchema = new mongoose.Schema(
  {
    id: {
      type: String,
      required: true,
      unique: true,
      index: true,
    },
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    password: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      default: 'EMPLOYEE',
      uppercase: true,
    },
    jobTitle: {
      type: String,
      default: 'FIELD',
    },
    department: {
      type: String,
      default: 'Field Operations',
    },
    location: {
      type: String,
      default: '',
    },
    joiningDate: {
      type: String,
      default: '',
    },
    phoneNo: {
      type: String,
      default: '',
    },
    avatar: {
      type: String,
      default: null,
    },
    pushToken: {
      type: String,
      default: null,
    },
    emergencyContactName: {
      type: String,
      default: '',
    },
    emergencyContactPhone: {
      type: String,
      default: '',
    },
    privacyConsentAccepted: {
      type: Boolean,
      default: false,
    },
    privacyConsentAt: {
      type: Date,
      default: null,
    },
    privacyConsentVersion: {
      type: String,
      default: null,
    },
    privacyConsentDevice: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

module.exports = mongoose.models.Employee || mongoose.model('Employee', employeeSchema);
