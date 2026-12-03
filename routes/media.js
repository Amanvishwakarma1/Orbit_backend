const express = require('express');
const fs = require('fs');
const path = require('path');
const { Media, Employee } = require('../models');
const upload = require('../middleware/upload');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { reverseGeocode } = require('../utils/geocoder');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();

function serializeMedia(m, req, nameMap = null) {
  const plain = m.toObject ? m.toObject() : m;
  const origin = req ? `${req.protocol}://${req.get('host')}` : '';
  const rawUrl = plain.fileUrl || '';
  const isRemote = rawUrl.startsWith('http://') || rawUrl.startsWith('https://');
  const filePath = isRemote ? rawUrl : rawUrl.replace(/^\//, '');
  const fullUrl = isRemote ? rawUrl : `${origin}${rawUrl.startsWith('/') ? '' : '/'}${rawUrl}`;

  let epochMs = Date.now();
  if (plain.timestamp && /^\d+$/.test(String(plain.timestamp))) {
    epochMs = Number(plain.timestamp);
  } else if (plain.capturedAt) {
    epochMs = new Date(plain.capturedAt).getTime();
  } else if (plain.createdAt) {
    epochMs = new Date(plain.createdAt).getTime();
  }

  const publicId = String(plain._id || plain.id);
  const resolvedName = (nameMap && nameMap.get(plain.employeeId)) || plain.employeeName || plain.employeeId;

  return {
    id: publicId,
    _id: publicId,
    userId: plain.employeeId,
    employeeId: plain.employeeId,
    userName: resolvedName,
    employeeName: resolvedName,
    fileUrl: fullUrl,
    filePath,
    cloudinaryUrl: isRemote ? rawUrl : null,
    mediaType: plain.mediaType || 'image',
    latitude: plain.latitude,
    longitude: plain.longitude,
    accuracy: plain.accuracy,
    altitude: plain.altitude,
    address: plain.address || '',
    capturedAt: plain.capturedAt,
    timestamp: String(epochMs),
    date: plain.date,
    clientUploadId: plain.clientUploadId,
    caption: plain.caption || '',
    createdAt: plain.createdAt,
  };
}

// POST /api/media
router.post('/', authenticateToken, upload.single('file'), async (req, res) => {
  try {
    const clientUploadId = req.body?.clientUploadId ? String(req.body.clientUploadId).trim() : null;

    if (clientUploadId) {
      const existing = await Media.findOne({ clientUploadId });
      if (existing) {
        return res.status(200).json(serializeMedia(existing, req));
      }
    }

    if (!req.file) {
      return res.status(400).json({ error: 'Photo/media file is required.' });
    }

    const employeeId = String(req.body?.userId || req.body?.employeeId || req.user?.id || '').trim();
    if (!employeeId) {
      return res.status(400).json({ error: 'userId is required.' });
    }

    let fileUrl = `/static/uploads/${req.file.filename}`;
    let publicId = null;

    if (isCloudinaryConfigured) {
      try {
        const result = await cloudinary.uploader.upload(req.file.path, {
          folder: 'orbit_geotag_media',
          resource_type: 'auto',
        });
        fileUrl = result.secure_url;
        publicId = result.public_id;
        if (fs.existsSync(req.file.path)) {
          fs.unlinkSync(req.file.path);
        }
      } catch (cloudErr) {
        console.warn('[Media] Cloudinary upload fallback to local disk:', cloudErr.message);
      }
    }

    const latitude = req.body?.latitude !== undefined ? Number(req.body.latitude) : null;
    const longitude = req.body?.longitude !== undefined ? Number(req.body.longitude) : null;
    let address = req.body?.address ? String(req.body.address).trim() : '';

    if (!address && latitude && longitude && !isNaN(latitude) && !isNaN(longitude)) {
      const resolved = await reverseGeocode(latitude, longitude);
      if (resolved) address = resolved;
    }

    const rawTimestamp = req.body?.capturedAt || req.body?.timestamp;
    const parsedEpoch =
      rawTimestamp && /^\d+$/.test(String(rawTimestamp))
        ? Number(rawTimestamp)
        : rawTimestamp
        ? new Date(rawTimestamp).getTime()
        : Date.now();
    const validEpoch = isNaN(parsedEpoch) ? Date.now() : parsedEpoch;
    const capturedDate = new Date(validEpoch);
    const dateStr = req.body?.date || capturedDate.toISOString().split('T')[0];

    const record = await Media.create({
      employeeId,
      employeeName: req.body?.userName || req.body?.employeeName || null,
      fileUrl,
      publicId,
      mediaType: req.body?.mediaType || 'image',
      latitude: !isNaN(latitude) ? latitude : null,
      longitude: !isNaN(longitude) ? longitude : null,
      accuracy: req.body?.accuracy !== undefined ? Number(req.body.accuracy) : null,
      altitude: req.body?.altitude !== undefined ? Number(req.body.altitude) : null,
      address: address || null,
      capturedAt: capturedDate,
      timestamp: String(validEpoch),
      date: dateStr,
      clientUploadId,
      caption: req.body?.caption || null,
    });

    return res.status(201).json(serializeMedia(record, req));
  } catch (err) {
    console.error('[Media] Upload error:', err);
    return res.status(500).json({ error: 'Failed to process geotagged media upload.' });
  }
});

// GET /api/media?userId=...&date=YYYY-MM-DD
router.get('/', authenticateToken, async (req, res) => {
  try {
    const filter = {};
    const targetUser = req.query.userId || req.query.employeeId;
    if (targetUser) {
      filter.employeeId = String(targetUser).trim();
    }
    if (req.query.date) {
      filter.date = String(req.query.date).trim().split('T')[0];
    }

    const items = await Media.find(filter).sort({ capturedAt: -1, _id: -1 }).limit(500).lean();
    const empIds = [...new Set(items.map((i) => i.employeeId).filter(Boolean))];
    const emps = empIds.length ? await Employee.find({ id: { $in: empIds } }).select('id name').lean() : [];
    const nameMap = new Map(emps.map((e) => [e.id, e.name]));

    return res.json(items.map((item) => serializeMedia(item, req, nameMap)));
  } catch (err) {
    console.error('[Media] List error:', err);
    return res.status(500).json({ error: 'Failed to fetch media gallery.' });
  }
});

// DELETE /api/media/:id
router.delete('/:id', authenticateToken, async (req, res) => {
  try {
    const item = await Media.findById(req.params.id);
    if (!item) {
      return res.status(404).json({ error: 'Media item not found.' });
    }

    const isOwner = item.employeeId === req.user?.id;
    const isAdmin = String(req.user?.role || '').toUpperCase() === 'ADMIN';
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ error: 'Not authorized to delete this photo.' });
    }

    if (item.publicId && isCloudinaryConfigured) {
      await cloudinary.uploader.destroy(item.publicId).catch(() => {});
    } else if (item.fileUrl && item.fileUrl.startsWith('/static/uploads/')) {
      const localPath = path.join(process.cwd(), 'uploads', path.basename(item.fileUrl));
      if (fs.existsSync(localPath)) {
        fs.unlinkSync(localPath);
      }
    }

    await Media.deleteOne({ _id: item._id });
    return res.json({ success: true });
  } catch (err) {
    console.error('[Media] Delete error:', err);
    return res.status(500).json({ error: 'Failed to delete media.' });
  }
});

module.exports = router;
