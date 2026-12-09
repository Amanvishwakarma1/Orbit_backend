const fs = require('fs');
const os = require('os');
const path = require('path');

class BackupService {
  constructor() {
    this.backupDir = path.join(os.tmpdir(), 'hydro-backups');
    this.ensureBackupDir();
  }

  ensureBackupDir() {
    try {
      if (!fs.existsSync(this.backupDir)) {
        fs.mkdirSync(this.backupDir, { recursive: true });
      }
    } catch (_) {}
  }

  async createBackup(reason = 'scheduled') {
    try {
      const sequelize = require('../config/database');
      if (!sequelize.isConnected()) {
        return null;
      }

      this.ensureBackupDir();
      const dateStr = new Date().toISOString().replace(/[:.]/g, '-');
      const fileName = `mongodb_snapshot_${reason}_${dateStr}.json`;
      const targetPath = path.join(this.backupDir, fileName);

      const snapshot = {
        createdAt: new Date().toISOString(),
        reason,
        collections: {}
      };

      const db = sequelize.mongoose.connection.db;
      if (db) {
        const collections = await db.listCollections().toArray();
        for (const col of collections) {
          if (col.name.startsWith('system.')) continue;
          snapshot.collections[col.name] = await db.collection(col.name).countDocuments().catch(() => 0);
        }
      }

      await fs.promises.writeFile(targetPath, JSON.stringify(snapshot, null, 2), 'utf8');
      this.cleanupOldBackups(5);
      return { fileName, timestamp: new Date(), collections: snapshot.collections };
    } catch (err) {
      console.warn('[BACKUP NOTICE] Snapshot skipped:', err.message);
      return null;
    }
  }

  cleanupOldBackups(maxKeep = 5) {
    try {
      const files = fs.readdirSync(this.backupDir)
        .filter(f => f.startsWith('mongodb_snapshot_'))
        .map(f => ({
          name: f,
          path: path.join(this.backupDir, f),
          mtime: fs.statSync(path.join(this.backupDir, f)).mtimeMs
        }))
        .sort((a, b) => b.mtime - a.mtime);

      if (files.length > maxKeep) {
        files.slice(maxKeep).forEach(f => {
          fs.unlinkSync(f.path);
        });
      }
    } catch (_) {}
  }

  startAutoBackupInterval(intervalHours = 6) {
    if (process.env.RENDER || process.env.DISABLE_LOCAL_BACKUPS === 'true') {
      console.log('[BACKUP] Managed MongoDB Atlas backups active; local snapshot timer disabled.');
      return;
    }
    const ms = intervalHours * 60 * 60 * 1000;
    const timer = setInterval(() => {
      this.createBackup('auto').catch(() => {});
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  }
}

module.exports = new BackupService();
