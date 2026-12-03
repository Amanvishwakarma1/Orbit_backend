const express = require('express');
const { Geofence } = require('../models');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function serializeGeofence(doc) {
  const plain = doc.toObject ? doc.toObject() : doc;
  return {
    id: String(plain._id || plain.id),
    name: plain.name,
    latitude: plain.latitude,
    longitude: plain.longitude,
    radius: plain.radius,
    isActive: plain.isActive !== false,
  };
}

// GET /api/geofences
router.get('/', authenticateToken, async (req, res) => {
  try {
    const zones = await Geofence.find().sort({ createdAt: 1 }).lean();
    return res.json(zones.map(serializeGeofence));
  } catch (err) {
    console.error('[Geofence] List error:', err);
    return res.status(500).json({ message: 'Failed to load geofence zones.' });
  }
});

// POST /api/geofences
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const latitude = Number(req.body?.latitude);
    const longitude = Number(req.body?.longitude);
    const radius = Math.max(20, Number(req.body?.radius) || 200);

    if (!name || isNaN(latitude) || isNaN(longitude)) {
      return res.status(400).json({ message: 'Valid zone name, latitude, and longitude are required.' });
    }

    const created = await Geofence.create({
      name,
      latitude,
      longitude,
      radius,
      isActive: true,
    });
    return res.status(201).json(serializeGeofence(created));
  } catch (err) {
    console.error('[Geofence] Create error:', err);
    return res.status(500).json({ message: 'Failed to create geofence zone.' });
  }
});

// DELETE /api/geofences/:id
router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const deleted = await Geofence.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ message: 'Geofence zone not found.' });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to delete geofence zone.' });
  }
});

module.exports = router;
