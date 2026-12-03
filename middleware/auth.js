const jwt = require('jsonwebtoken');

const getJwtSecret = () => process.env.JWT_SECRET || 'orbit-dev-jwt-secret';

function authenticateToken(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;

  if (!token) {
    return res.status(401).json({ message: 'Authentication token required.' });
  }

  try {
    const decoded = jwt.verify(token, getJwtSecret());
    req.user = decoded;
    return next();
  } catch (err) {
    return res.status(401).json({ message: 'Invalid or expired authentication token.' });
  }
}

function requireAdmin(req, res, next) {
  if (!req.user || String(req.user.role || '').toUpperCase() !== 'ADMIN') {
    return res.status(403).json({ message: 'Administrator privileges required.' });
  }
  return next();
}

module.exports = {
  getJwtSecret,
  authenticateToken,
  requireAdmin,
};
