const mongoose = require('mongoose');

const mediaSchema = new mongoose.Schema(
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
    fileUrl: {
      type: String,
      required: true,
    },
    publicId: {
      type: String,
      default: null,
    },
    mediaType: {
      type: String,
      default: 'image',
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
    address: {
      type: String,
      default: null,
    },
    capturedAt: {
      type: Date,
      default: Date.now,
    },
    timestamp: {
      type: String,
      default: null,
    },
    date: {
      type: String,
      default: null,
      index: true,
    },
    clientUploadId: {
      type: String,
      default: null,
      unique: true,
      sparse: true,
    },
    caption: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
  }
);

mediaSchema.index({ employeeId: 1, capturedAt: -1 });

module.exports = mongoose.models.Media || mongoose.model('Media', mediaSchema);
