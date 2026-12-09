const { v2: cloudinary } = require('cloudinary');
const http = require('http');
const https = require('https');

let warnedMissingCreds = false;

function getCloudinaryConfig() {
  return {
    cloud_name: (process.env.CLOUDINARY_CLOUD_NAME || '').trim(),
    api_key: (process.env.CLOUDINARY_API_KEY || '').trim(),
    api_secret: (process.env.CLOUDINARY_API_SECRET || '').trim()
  };
}

function isCloudinaryConfigured() {
  const cfg = getCloudinaryConfig();
  return Boolean(cfg.cloud_name && cfg.api_key && cfg.api_secret);
}

function ensureConfigured() {
  const cfg = getCloudinaryConfig();
  if (!cfg.cloud_name || !cfg.api_key || !cfg.api_secret) {
    return false;
  }
  cloudinary.config({
    cloud_name: cfg.cloud_name,
    api_key: cfg.api_key,
    api_secret: cfg.api_secret,
    secure: true
  });
  return true;
}

function isCloudinaryUrl(url) {
  return typeof url === 'string' && /^https?:\/\/res\.cloudinary\.com\//i.test(url.trim());
}

/**
 * Extracts Cloudinary public_id (and best-guess resource_type) from a Cloudinary delivery URL.
 * Example: https://res.cloudinary.com/demo/image/upload/v1234/hydro-hrms/media/abc.webp -> { publicId: 'hydro-hrms/media/abc', resourceType: 'image' }
 */
function extractPublicIdFromUrl(url) {
  if (!isCloudinaryUrl(url)) return null;
  try {
    const parsed = new URL(url.trim());
    const parts = parsed.pathname.split('/').filter(Boolean);
    const uploadIdx = parts.indexOf('upload');
    if (uploadIdx < 1 || uploadIdx + 1 >= parts.length) return null;

    const resourceType = parts[uploadIdx - 1] || 'image';
    let afterUpload = parts.slice(uploadIdx + 1);
    if (afterUpload[0] && /^v\d+$/.test(afterUpload[0])) {
      afterUpload = afterUpload.slice(1);
    }
    if (afterUpload.length === 0) return null;

    const joined = afterUpload.join('/');
    // Raw files keep their extension inside public_id on Cloudinary; image/video strip it
    const publicId = resourceType === 'raw' ? joined : joined.replace(/\.[^/.]+$/, '');
    return { publicId, resourceType };
  } catch (_) {
    return null;
  }
}

/**
 * Uploads a Buffer to Cloudinary and returns full upload metadata ({ secure_url, public_id, resource_type, bytes, format }).
 * Falls back to a base64 Data URI when Cloudinary credentials are absent (e.g. local/CI tests).
 */
async function uploadBufferToCloudinary(fileBuffer, options = {}) {
  if (!Buffer.isBuffer(fileBuffer) || fileBuffer.length === 0) {
    throw new Error('Cannot upload empty file buffer');
  }

  const {
    folder = 'hydro-hrms/uploads',
    mimeType = 'application/octet-stream',
    originalName = 'file',
    resourceType = 'auto',
    publicId = undefined,
    overwrite = false
  } = options;

  if (!ensureConfigured()) {
    if (!warnedMissingCreds && process.env.NODE_ENV !== 'test') {
      warnedMissingCreds = true;
      console.warn('[Cloudinary] CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET not set; using inline data URI fallback.');
    }
    const base64Data = fileBuffer.toString('base64');
    const dataUrl = `data:${mimeType || 'application/octet-stream'};base64,${base64Data}`;
    return {
      secure_url: dataUrl,
      url: dataUrl,
      public_id: publicId || null,
      resource_type: resourceType === 'auto' ? 'raw' : resourceType,
      bytes: fileBuffer.length,
      format: (originalName && originalName.includes('.')) ? originalName.split('.').pop().toLowerCase() : null,
      isFallback: true
    };
  }

  return new Promise((resolve, reject) => {
    const uploadOpts = {
      folder,
      resource_type: resourceType || 'auto',
      use_filename: true,
      unique_filename: !publicId,
      overwrite: Boolean(overwrite)
    };
    if (publicId) {
      uploadOpts.public_id = publicId;
    }

    const stream = cloudinary.uploader.upload_stream(uploadOpts, (err, result) => {
      if (err) {
        return reject(new Error(err.message || 'Cloudinary upload failed'));
      }
      if (!result || !result.secure_url) {
        return reject(new Error('Cloudinary returned no secure_url'));
      }
      return resolve({
        secure_url: result.secure_url,
        url: result.secure_url,
        public_id: result.public_id,
        resource_type: result.resource_type,
        bytes: result.bytes,
        format: result.format,
        isFallback: false
      });
    });

    stream.end(fileBuffer);
  });
}

/**
 * Deletes an asset from Cloudinary given either a public_id or a Cloudinary secure_url.
 * Never throws so model hooks and route cleanups remain resilient.
 */
async function deleteFromCloudinary(publicIdOrUrl, resourceType = null) {
  if (!publicIdOrUrl || !ensureConfigured()) return null;

  let targetId = publicIdOrUrl;
  let targetType = resourceType || 'image';

  if (isCloudinaryUrl(publicIdOrUrl)) {
    const extracted = extractPublicIdFromUrl(publicIdOrUrl);
    if (!extracted) return null;
    targetId = extracted.publicId;
    targetType = resourceType || extracted.resourceType || 'image';
  } else if (/^https?:\/\//i.test(String(publicIdOrUrl)) || /^data:/i.test(String(publicIdOrUrl))) {
    return null;
  }

  try {
    return await cloudinary.uploader.destroy(targetId, { resource_type: targetType });
  } catch (err) {
    console.warn('[Cloudinary] Cleanup warning:', err.message);
    return null;
  }
}

/**
 * Downloads an http(s) URL or decodes a data: URI into a Buffer (used for ZIP bundling and email attachments).
 */
function fetchBufferFromUrl(urlStr, redirectCount = 0) {
  return new Promise((resolve, reject) => {
    if (!urlStr || typeof urlStr !== 'string') {
      return reject(new Error('Invalid URL'));
    }

    if (urlStr.startsWith('data:')) {
      const commaIdx = urlStr.indexOf(',');
      if (commaIdx === -1) return reject(new Error('Malformed data URI'));
      const b64 = urlStr.slice(commaIdx + 1);
      return resolve(Buffer.from(b64, 'base64'));
    }

    const client = urlStr.startsWith('https://') ? https : http;
    const req = client.get(urlStr, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectCount < 5) {
        res.resume();
        return fetchBufferFromUrl(res.headers.location, redirectCount + 1).then(resolve).catch(reject);
      }
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode} fetching asset`));
      }
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve(Buffer.concat(chunks)));
    });
    req.on('error', reject);
    req.setTimeout(25000, () => {
      req.destroy(new Error('Timeout fetching remote asset'));
    });
  });
}

/**
 * Backward-compatible helper returning the secure URL string (or data URI fallback).
 */
async function uploadToCloudinary(fileBuffer, mimeType, originalName, options = {}) {
  const result = await uploadBufferToCloudinary(fileBuffer, {
    ...options,
    mimeType: mimeType || options.mimeType,
    originalName: originalName || options.originalName
  });
  return result.secure_url;
}

module.exports = {
  cloudinary,
  isCloudinaryConfigured,
  isCloudinaryUrl,
  extractPublicIdFromUrl,
  uploadBufferToCloudinary,
  deleteFromCloudinary,
  fetchBufferFromUrl,
  uploadToCloudinary
};
