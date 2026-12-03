require('dotenv').config();
const http = require('http');
const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const bcrypt = require('bcryptjs');
const { Server } = require('socket.io');

const { connectDatabase, isDbConnected, hasMongoUri } = require('./config/database');
const { Employee, Attendance, SystemSettings } = require('./models');
const { initSocketGateway, emitLiveUpdate } = require('./sockets/socketGateway');

const app = express();
app.set('trust proxy', 1);

const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
  })
);
app.use(cors({ origin: '*', methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] }));
app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));

// Static assets & uploaded geotagged media fallback
app.use('/static/uploads', express.static(uploadsDir));
app.use(express.static(path.join(__dirname, 'public')));

// Health check endpoints (used by Render health check & Orbit diagnostics)
const healthHandler = async (_req, res) => {
  const dbConnected = isDbConnected();
  return res.json({
    status: 'ok',
    service: 'orbit-backend',
    database: 'mongodb',
    dbConfigured: hasMongoUri,
    dbConnected,
    timestamp: new Date().toISOString(),
  });
};

app.get('/health', healthHandler);
app.get('/api/health', healthHandler);

// API Routes (Strictly Tracking & GPS-Tagged Media + Core Auth/Users/Geofence/Settings)
app.use('/api/auth', require('./routes/auth'));
app.use('/api/employees', require('./routes/employee'));
app.use('/api/attendance', require('./routes/attendance'));
app.use('/api/footprints', require('./routes/footprint'));
app.use('/api/media', require('./routes/media'));
app.use('/api/geofences', require('./routes/geofence'));
app.use('/api/geofence', require('./routes/geofence'));
app.use('/api/settings', require('./routes/settings'));
app.use('/api/acknowledgments', require('./routes/acknowledgment'));
app.use('/api/acknowledgment', require('./routes/acknowledgment'));

// SPA Fallback for Orbit Admin Portal
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

async function seedInitialAdminAndSettings() {
  const settingsCount = await SystemSettings.countDocuments();
  if (settingsCount === 0) {
    await SystemSettings.create({ key: 'default' });
    console.log('[Orbit Seed] Created default SystemSettings.');
  }

  const userCount = await Employee.countDocuments();
  if (userCount === 0) {
    const adminEmail = (process.env.DEFAULT_ADMIN_EMAIL || 'admin@orbit.app').trim().toLowerCase();
    const adminPassword = (process.env.DEFAULT_ADMIN_PASSWORD || 'OrbitAdmin@2026').trim();
    const adminName = (process.env.DEFAULT_ADMIN_NAME || 'Orbit Admin').trim();
    const hashedPassword = await bcrypt.hash(adminPassword, 10);

    await Employee.create({
      id: 'ORB001',
      name: adminName,
      email: adminEmail,
      password: hashedPassword,
      role: 'ADMIN',
      jobTitle: 'FIELD',
      department: 'Operations',
      location: 'HQ',
      joiningDate: new Date().toISOString().split('T')[0],
      privacyConsentAccepted: true,
      privacyConsentAt: new Date(),
      privacyConsentVersion: 'v1.0',
    });
    console.log(`[Orbit Seed] Initial Admin user created: ${adminEmail} (id: ORB001)`);
  }
}

async function runSessionWatchdog() {
  if (!isDbConnected()) return;
  try {
    const settings = await SystemSettings.findOne({ key: 'default' }).lean();
    const maxHours = settings?.max_working_minutes ? settings.max_working_minutes / 60 : 14;
    const cutoff = new Date(Date.now() - maxHours * 60 * 60 * 1000);

    const staleSessions = await Attendance.find({
      checkOutTime: null,
      createdAt: { $lt: cutoff },
    });

    for (const session of staleSessions) {
      session.checkOutTime = new Date().toISOString();
      session.totalHours = Number(maxHours.toFixed(2));
      session.workingMinutes = Math.round(maxHours * 60);
      session.autoCheckedOut = true;
      session.status = 'AUTO_COMPLETED';
      session.remarks = 'Auto-closed by Orbit session watchdog after max duration.';
      await session.save();

      emitLiveUpdate('attendance:updated', {
        employeeId: session.employeeId,
        action: 'AUTO_CHECK_OUT',
      });
    }
  } catch (err) {
    console.warn('[Orbit Watchdog] Warning:', err.message);
  }
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
});
initSocketGateway(io);

const PORT = Number(process.env.PORT || 8000);

async function startServer() {
  if (!hasMongoUri) {
    console.error('[Orbit] FATAL: MONGODB_URI environment variable is required to start the server.');
    process.exit(1);
  }

  try {
    await connectDatabase();
    console.log('[Orbit DB] MongoDB connected successfully.');
    await seedInitialAdminAndSettings();
  } catch (err) {
    console.error('[Orbit DB] MongoDB connection failed:', err);
    process.exit(1);
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`[Orbit Backend] Running on http://0.0.0.0:${PORT}`);
  });

  // Periodic stale tracking session cleanup every 15 minutes
  setInterval(runSessionWatchdog, 15 * 60 * 1000);
}

if (require.main === module) {
  startServer();
}

module.exports = { app, server, startServer };
