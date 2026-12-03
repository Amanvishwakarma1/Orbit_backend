const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Employee, AuditLog } = require('../models');
const { getJwtSecret } = require('../middleware/auth');

const router = express.Router();

function serializeUser(emp) {
  if (!emp) return null;
  const plain = emp.toObject ? emp.toObject() : emp;
  const publicId = plain.id || String(plain._id);
  return {
    id: publicId,
    _id: String(plain._id || publicId),
    empCode: publicId,
    employeeCode: publicId,
    name: plain.name,
    email: plain.email,
    role: plain.role || 'EMPLOYEE',
    designation: plain.jobTitle || 'FIELD',
    jobTitle: plain.jobTitle || 'FIELD',
    department: plain.department || 'Field Operations',
    location: plain.location || '',
    joiningDate: plain.joiningDate || '',
    phoneNo: plain.phoneNo || '',
    phone: plain.phoneNo || '',
    avatar: plain.avatar || null,
    emergencyContactName: plain.emergencyContactName || '',
    emergencyContactPhone: plain.emergencyContactPhone || '',
    privacyConsentAccepted: Boolean(plain.privacyConsentAccepted),
    privacyConsentAt: plain.privacyConsentAt || null,
    privacyConsentVersion: plain.privacyConsentVersion || null,
  };
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const rawIdentifier = String(req.body?.email || '').trim();
    const cleanEmail = rawIdentifier.toLowerCase();
    const rawPassword = String(req.body?.password || '').trim();

    if (!rawIdentifier || !rawPassword) {
      return res.status(400).json({ message: 'Email and password are required.' });
    }

    const user = await Employee.findOne({
      $or: [{ email: cleanEmail }, { id: rawIdentifier }],
    });

    if (!user) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    let isMatch = false;
    if (user.password && user.password.startsWith('$2')) {
      isMatch = await bcrypt.compare(rawPassword, user.password);
    } else {
      isMatch = rawPassword === user.password;
    }

    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid email or password.' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      getJwtSecret(),
      { expiresIn: '30d' }
    );

    AuditLog.create({
      actorId: user.id,
      action: 'LOGIN',
      entityType: 'Employee',
      entityId: user.id,
      ipAddress: req.ip,
    }).catch(() => {});

    return res.json({
      token,
      user: serializeUser(user),
    });
  } catch (err) {
    console.error('[Auth] Login error:', err);
    return res.status(500).json({ message: 'Internal authentication error.' });
  }
});

module.exports = router;
module.exports.serializeUser = serializeUser;
