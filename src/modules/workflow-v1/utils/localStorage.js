import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import mongoose from 'mongoose';
import { env } from '../config/env.js';

const require = createRequire(import.meta.url);
const {
  isCloudinaryConfigured,
  uploadBufferToCloudinary,
  deleteFromCloudinary,
  fetchBufferFromUrl,
} = require('../../../shared/services/cloudinaryService');

const storedFileSchema = new mongoose.Schema(
  {
    storageKey: { type: String, required: true, unique: true, index: true },
    cloudinaryUrl: { type: String, default: null },
    cloudinaryPublicId: { type: String, default: null },
    resourceType: { type: String, default: 'raw' },
    mimeType: { type: String, default: 'application/octet-stream' },
    size: { type: Number, default: 0 },
    data: { type: Buffer, default: null },
  },
  { timestamps: true, versionKey: false, collection: 'workflow_stored_files' }
);

const WorkflowStoredFile =
  mongoose.models.workflow_StoredFile ||
  mongoose.model('workflow_StoredFile', storedFileSchema, 'workflow_stored_files');

export function resolveLocalFilePath(storageKey) {
  const baseDir = path.resolve(env.LOCAL_STORAGE_DIR);
  const normalizedKey = String(storageKey || '').replace(/^\/+/, '').replace(/\.\./g, '');
  const resolved = path.resolve(baseDir, normalizedKey);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Invalid local storage key');
  }
  return resolved;
}

export async function writeLocalFile(storageKey, buffer, opts = {}) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');
  const normalizedKey = String(storageKey || '').replace(/^\/+/, '');
  let cloudinaryUrl = null;
  let cloudinaryPublicId = null;
  let resourceType = 'raw';
  let inlineData = null;

  const shouldUseCloudinary =
    !env.isTest && isCloudinaryConfigured() && buf.length > 0;

  if (shouldUseCloudinary) {
    try {
      const publicId = `wf_${crypto.createHash('sha256').update(normalizedKey).digest('hex').slice(0, 32)}`;
      const uploaded = await uploadBufferToCloudinary(buf, {
        folder: 'orbit-workflow/files',
        mimeType: opts.mimeType || 'application/octet-stream',
        originalName: path.basename(normalizedKey) || 'file',
        resourceType: 'raw',
        publicId,
        overwrite: true,
      });
      if (uploaded && !uploaded.isFallback && uploaded.secure_url) {
        cloudinaryUrl = uploaded.secure_url;
        cloudinaryPublicId = uploaded.public_id || null;
        resourceType = uploaded.resource_type || 'raw';
      }
    } catch {
      // Fall back to MongoDB/disk storage cleanly
    }
  }

  if (!cloudinaryUrl) {
    if (buf.length <= 12 * 1024 * 1024) {
      inlineData = buf;
    } else {
      const fullPath = resolveLocalFilePath(normalizedKey);
      await fs.mkdir(path.dirname(fullPath), { recursive: true });
      await fs.writeFile(fullPath, buf);
    }
  }

  if (mongoose.connection.readyState === 1) {
    await WorkflowStoredFile.findOneAndUpdate(
      { storageKey: normalizedKey },
      {
        storageKey: normalizedKey,
        cloudinaryUrl,
        cloudinaryPublicId,
        resourceType,
        mimeType: opts.mimeType || 'application/octet-stream',
        size: buf.length,
        data: inlineData,
      },
      { upsert: true, new: true }
    );
  } else {
    const fullPath = resolveLocalFilePath(normalizedKey);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await fs.writeFile(fullPath, buf);
  }

  return cloudinaryUrl || normalizedKey;
}

export async function readLocalFile(storageKey) {
  const normalizedKey = String(storageKey || '').replace(/^\/+/, '');

  if (mongoose.connection.readyState === 1) {
    const doc = await WorkflowStoredFile.findOne({ storageKey: normalizedKey }).lean();
    if (doc) {
      if (doc.data) {
        return Buffer.isBuffer(doc.data) ? doc.data : Buffer.from(doc.data.buffer || doc.data);
      }
      if (doc.cloudinaryUrl) {
        return fetchBufferFromUrl(doc.cloudinaryUrl);
      }
    }
  }

  const fullPath = resolveLocalFilePath(normalizedKey);
  return fs.readFile(fullPath);
}

export async function deleteLocalFile(storageKey) {
  const normalizedKey = String(storageKey || '').replace(/^\/+/, '');
  if (mongoose.connection.readyState === 1) {
    const doc = await WorkflowStoredFile.findOneAndDelete({ storageKey: normalizedKey }).lean();
    if (doc?.cloudinaryPublicId) {
      await deleteFromCloudinary(doc.cloudinaryPublicId, doc.resourceType || 'raw').catch(() => {});
    }
  }

  try {
    const fullPath = resolveLocalFilePath(normalizedKey);
    await fs.unlink(fullPath).catch(() => {});
  } catch {
    // Ignore invalid path on cleanup
  }
}
