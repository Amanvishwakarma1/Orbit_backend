const express = require('express');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const mongoose = require('mongoose');
const { Employee } = require('../models');
const { serializeUser } = require('./auth');
const upload = require('../middleware/upload');
const { cloudinary, isCloudinaryConfigured } = require('../config/cloudinary');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();

function buildEmployeeLookup(targetId) {
  const clean = String(targetId || '').trim();
  const clauses = [{ id: clean }];
  if (mongoose.isValidObjectId(clean)) {
    clauses.push({ _id: clean });
  }
  return { $or: clauses };
}

// GET /api/employees
router.get('/', authenticateToken, async (req, res) => {
  try {
    const search = String(req.query.search || '').trim();
    const filter = {};
    if (search) {
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      filter.$or = [{ name: regex }, { email: regex }, { id: regex }];
    }

    const employees = await Employee.find(filter).sort({ createdAt: 1 });
    return res.json(employees.map(serializeUser));
  } catch (err) {
    console.error('[Employees] Fetch list error:', err);
    return res.status(500).json({ message: 'Failed to load Orbit users.' });
  }
});

// GET /api/employees/:id
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const emp = await Employee.findOne(buildEmployeeLookup(req.params.id));
    if (!emp) {
      return res.status(404).json({ message: 'User not found.' });
    }
    return res.json(serializeUser(emp));
  } catch (err) {
    console.error('[Employees] Fetch profile error:', err);
    return res.status(500).json({ message: 'Failed to fetch user profile.' });
  }
});

// POST /api/employees (Admin create user)
router.post('/', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '').trim();

    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email, and initial password are required.' });
    }

    const existing = await Employee.findOne({ email });
    if (existing) {
      return res.status(409).json({ message: 'A user with this email already exists.' });
    }

    const customId = req.body?.id
      ? String(req.body.id).trim()
      : `ORB${Date.now().toString().slice(-6)}`;

    const hashedPassword = await bcrypt.hash(password, 10);
    const created = await Employee.create({
      id: customId,
      name,
      email,
      password: hashedPassword,
      role: String(req.body?.role || 'EMPLOYEE').toUpperCase() === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE',
      jobTitle: String(req.body?.jobTitle || req.body?.designation || 'FIELD').toUpperCase(),
      department: req.body?.department || 'Field Operations',
      location: req.body?.location || '',
      phoneNo: req.body?.phoneNo || req.body?.phone || '',
      joiningDate: req.body?.joiningDate || new Date().toISOString().split('T')[0],
      privacyConsentAccepted: false,
    });

    return res.status(201).json(serializeUser(created));
  } catch (err) {
    console.error('[Employees] Create error:', err);
    return res.status(500).json({ message: 'Failed to create user.' });
  }
});

// PUT /api/employees/:id
router.put('/:id', authenticateToken, async (req, res) => {
  try {
    const targetId = String(req.params.id || '').trim();
    const emp = await Employee.findOne(buildEmployeeLookup(targetId));
    if (!emp) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const isSelf = req.user?.id === emp.id || req.user?.id === String(emp._id);
    const isAdmin = String(req.user?.role || '').toUpperCase() === 'ADMIN';
    if (!isSelf && !isAdmin) {
      return res.status(403).json({ message: 'Not authorized to modify this profile.' });
    }

    if (req.body.name !== undefined) emp.name = String(req.body.name).trim();
    if (req.body.location !== undefined) emp.location = String(req.body.location).trim();
    if (req.body.phoneNo !== undefined || req.body.phone !== undefined) {
      emp.phoneNo = String(req.body.phoneNo ?? req.body.phone ?? '').trim();
    }
    if (req.body.emergencyContactName !== undefined) {
      emp.emergencyContactName = String(req.body.emergencyContactName).trim();
    }
    if (req.body.emergencyContactPhone !== undefined) {
      emp.emergencyContactPhone = String(req.body.emergencyContactPhone).trim();
    }

    if (isAdmin) {
      if (req.body.email !== undefined) emp.email = String(req.body.email).trim().toLowerCase();
      if (req.body.role !== undefined) {
        emp.role = String(req.body.role).toUpperCase() === 'ADMIN' ? 'ADMIN' : 'EMPLOYEE';
      }
      if (req.body.jobTitle !== undefined || req.body.designation !== undefined) {
        emp.jobTitle = String(req.body.jobTitle || req.body.designation).toUpperCase();
      }
      if (req.body.department !== undefined) emp.department = String(req.body.department).trim();
      if (req.body.password && String(req.body.password).trim().length >= 4) {
        emp.password = await bcrypt.hash(String(req.body.password).trim(), 10);
      }
    }

    await emp.save();
    return res.json(serializeUser(emp));
  } catch (err) {
    console.error('[Employees] Update error:', err);
    return res.status(500).json({ message: 'Failed to update user.' });
  }
});

// PUT /api/employees/:id/push-token
router.put('/:id/push-token', authenticateToken, async (req, res) => {
  try {
    const emp = await Employee.findOne(buildEmployeeLookup(req.params.id));
    if (!emp) return res.status(404).json({ message: 'User not found.' });
    emp.pushToken = req.body?.pushToken || req.body?.token || null;
    await emp.save();
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to update push token.' });
  }
});

// POST /api/employees/:id/avatar
router.post('/:id/avatar', authenticateToken, upload.single('avatar'), async (req, res) => {
  try {
    const emp = await Employee.findOne(buildEmployeeLookup(req.params.id));
    if (!emp) return res.status(404).json({ message: 'User not found.' });

    const isSelf = req.user?.id === emp.id || req.user?.id === String(emp._id);
    const isAdmin = String(req.user?.role || '').toUpperCase() === 'ADMIN';
    if (!isSelf && !isAdmin) {
      return res.status(403).json({ message: 'Not authorized to change avatar.' });
    }

    if (!req.file) return res.status(400).json({ message: 'Avatar image file is required.' });

    let avatarUrl = `/static/uploads/${req.file.filename}`;
    if (isCloudinaryConfigured) {
      try {
        const result = await cloudinary.uploader.upload(req.file.path, {
          folder: 'orbit_avatars',
          transformation: [{ width: 400, height: 400, crop: 'limit' }],
        });
        avatarUrl = result.secure_url;
        if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      } catch (cloudErr) {
        console.warn('[Employees] Cloudinary avatar upload fallback to local:', cloudErr.message);
      }
    }

    emp.avatar = avatarUrl;
    await emp.save();
    return res.json({ avatar: avatarUrl, user: serializeUser(emp) });
  } catch (err) {
    console.error('[Employees] Avatar upload error:', err);
    return res.status(500).json({ message: 'Avatar upload failed.' });
  }
});

// DELETE /api/employees/:id
router.delete('/:id', authenticateToken, requireAdmin, async (req, res) => {
  try {
    const emp = await Employee.findOne(buildEmployeeLookup(req.params.id));
    if (!emp) return res.status(404).json({ message: 'User not found.' });

    if (String(emp.role).toUpperCase() === 'ADMIN') {
      const adminCount = await Employee.countDocuments({ role: 'ADMIN' });
      if (adminCount <= 1) {
        return res.status(400).json({ message: 'Cannot delete the last remaining Orbit administrator.' });
      }
    }

    await Employee.deleteOne({ _id: emp._id });
    return res.json({ success: true, message: 'User deleted.' });
  } catch (err) {
    console.error('[Employees] Delete error:', err);
    return res.status(500).json({ message: 'Failed to delete user.' });
  }
});

module.exports = router;
