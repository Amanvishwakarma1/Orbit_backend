const express = require('express');
const { SystemSettings } = require('../models');
const { emitLiveUpdate } = require('../sockets/socketGateway');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();

// GET /api/settings?v=N
router.get('/', async (req, res) => {
  try {
    let settings = await SystemSettings.findOne({ key: 'default' });
    if (!settings) {
      settings = await SystemSettings.create({ key: 'default' });
    }

    const clientVersion = Number(req.query.v || req.headers['x-config-version'] || 0);
    if (clientVersion > 0 && clientVersion === Number(settings.config_version)) {
      return res.status(304).end();
    }

    return res.json(settings.toObject());
  } catch (err) {
    console.error('[Settings] Get error:', err);
    return res.status(500).json({ message: 'Failed to load system settings.' });
  }
});

// PUT /api/settings
router.put('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    let settings = await SystemSettings.findOne({ key: 'default' });
    if (!settings) {
      settings = await SystemSettings.create({ key: 'default' });
    }

    settings.config_version = (Number(settings.config_version) || 1) + 1;
    if (req.body?.punch_in_start !== undefined) settings.punch_in_start = req.body.punch_in_start;
    if (req.body?.punch_in_end !== undefined) settings.punch_in_end = req.body.punch_in_end;
    if (req.body?.punch_out_time !== undefined) settings.punch_out_time = req.body.punch_out_time;
    if (req.body?.location_provider !== undefined) settings.location_provider = req.body.location_provider;
    if (req.body?.gps_ratio_count !== undefined) settings.gps_ratio_count = Number(req.body.gps_ratio_count);
    if (req.body?.cellular_ratio_count !== undefined) settings.cellular_ratio_count = Number(req.body.cellular_ratio_count);
    if (req.body?.location_update_interval !== undefined) settings.location_update_interval = req.body.location_update_interval;
    if (req.body?.grace_minutes !== undefined) settings.grace_minutes = Number(req.body.grace_minutes);
    if (req.body?.half_day_minutes !== undefined) settings.half_day_minutes = Number(req.body.half_day_minutes);
    if (req.body?.full_day_minutes !== undefined) settings.full_day_minutes = Number(req.body.full_day_minutes);
    if (req.body?.min_working_minutes !== undefined) settings.min_working_minutes = Number(req.body.min_working_minutes);
    if (req.body?.max_working_minutes !== undefined) settings.max_working_minutes = Number(req.body.max_working_minutes);
    if (req.body?.overtime_threshold_minutes !== undefined) settings.overtime_threshold_minutes = Number(req.body.overtime_threshold_minutes);
    if (req.body?.auto_sync_interval_seconds !== undefined) settings.auto_sync_interval_seconds = Number(req.body.auto_sync_interval_seconds);
    if (req.body?.allow_cross_day !== undefined) settings.allow_cross_day = Boolean(req.body.allow_cross_day);

    await settings.save();
    const out = settings.toObject();
    emitLiveUpdate('settings:updated', out);
    return res.json(out);
  } catch (err) {
    console.error('[Settings] Update error:', err);
    return res.status(500).json({ message: 'Failed to update system settings.' });
  }
});

module.exports = router;
