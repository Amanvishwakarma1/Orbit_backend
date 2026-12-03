const express = require('express');
const { Employee, AuditLog } = require('../models');

const router = express.Router();

// POST /api/acknowledgments (and /api/acknowledgment)
router.post('/', async (req, res) => {
  try {
    const employeeId = String(req.body?.userId || req.body?.employeeId || 'pending-auth').trim();
    const version = String(req.body?.termsVersion || req.body?.policyVersion || 'v1.0').trim();
    const deviceInfo = String(req.body?.deviceInfo || 'Mobile Device').trim();
    const now = new Date();

    if (employeeId && employeeId !== 'pending-auth' && employeeId !== 'pre-login-user') {
      await Employee.findOneAndUpdate(
        { id: employeeId },
        {
          $set: {
            privacyConsentAccepted: true,
            privacyConsentAt: now,
            privacyConsentVersion: version,
            privacyConsentDevice: deviceInfo,
          },
        }
      );
    }

    await AuditLog.create({
      actorId: employeeId,
      action: 'PRIVACY_CONSENT_ACCEPTED',
      entityType: 'Employee',
      entityId: employeeId,
      details: JSON.stringify({
        version,
        deviceInfo,
        consentDetails: req.body?.consentDetails || null,
      }),
      ipAddress: req.ip,
    }).catch(() => {});

    return res.json({
      success: true,
      employeeId,
      acceptedAt: now.toISOString(),
      version,
    });
  } catch (err) {
    console.error('[Acknowledgment] Save error:', err);
    return res.status(500).json({ message: 'Failed to save privacy policy consent.' });
  }
});

// GET /api/acknowledgments/:employeeId
router.get('/:employeeId', async (req, res) => {
  try {
    const emp = await Employee.findOne({ id: req.params.employeeId }).lean();
    if (!emp) return res.status(404).json({ message: 'User not found.' });
    return res.json({
      accepted: Boolean(emp.privacyConsentAccepted),
      acceptedAt: emp.privacyConsentAt,
      version: emp.privacyConsentVersion,
    });
  } catch (err) {
    return res.status(500).json({ message: 'Failed to read acknowledgment state.' });
  }
});

module.exports = router;
