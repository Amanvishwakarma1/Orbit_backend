const multer = require('multer');
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

/**
 * Legacy helper retained only for reading pre-migration local files if any remain on disk.
 */
const getStoragePath = (folder) => {
  const baseStorage = process.env.STORAGE_PATH || path.join(__dirname, '../../storage');
  return path.join(baseStorage, folder);
};

const createMemoryUploadMiddleware = ({ maxSizeMB = 15, fileFilter = null } = {}) => {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: maxSizeMB * 1024 * 1024
    },
    ...(fileFilter ? { fileFilter } : {})
  });
};

const REGULARIZATION_MIME_RE = /^(image\/(jpeg|jpg|png|webp|gif|heic)|application\/pdf)$/i;
const REGULARIZATION_EXT_RE = /\.(jpe?g|png|webp|gif|heic|pdf)$/i;
const regularizationFileFilter = (_req, file, cb) => {
  const mimeOk = REGULARIZATION_MIME_RE.test(String(file.mimetype || '').trim());
  const extOk = REGULARIZATION_EXT_RE.test(String(file.originalname || '').trim());
  if (mimeOk || extOk) {
    return cb(null, true);
  }
  return cb(new Error('Only image (PNG, JPEG, WEBP, GIF) and PDF documents are allowed.'));
};

const memoryUpload = createMemoryUploadMiddleware({ maxSizeMB: 15 });
const defaultUpload = createMemoryUploadMiddleware({ maxSizeMB: 15 });
const regularizationUpload = createMemoryUploadMiddleware({ maxSizeMB: 10, fileFilter: regularizationFileFilter });

// Preserve in-memory WebP optimization on single image upload before Cloudinary upload
const origSingle = defaultUpload.single.bind(defaultUpload);
defaultUpload.single = (fieldName) => {
  const mw = origSingle(fieldName);
  return (req, res, next) => {
    mw(req, res, async (err) => {
      if (err) return next(err);
      if (req.file && req.file.buffer && req.file.mimetype && req.file.mimetype.startsWith('image/')) {
        try {
          if (
            req.file.mimetype.includes('jpeg') ||
            req.file.mimetype.includes('jpg') ||
            req.file.mimetype.includes('png') ||
            req.file.mimetype.includes('webp')
          ) {
            const optimized = await sharp(req.file.buffer)
              .webp({ quality: 80, effort: 4 })
              .toBuffer();

            req.file.buffer = optimized;
            req.file.size = optimized.length;
            req.file.mimetype = 'image/webp';
            req.file.originalname = `${path.parse(req.file.originalname || 'image').name}.webp`;
            req.file.filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}.webp`;
          }
        } catch (optErr) {
          console.warn('In-memory Sharp image optimization skipped:', optErr.message);
        }
      }
      if (req.file && !req.file.filename) {
        const ext = path.extname(req.file.originalname || '') || '.bin';
        req.file.filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
      }
      next();
    });
  };
};

function wrapArrayFilenames(uploader) {
  const orig = uploader.array.bind(uploader);
  uploader.array = (fieldName, maxCount) => {
    const mw = orig(fieldName, maxCount);
    return (req, res, next) => {
      mw(req, res, (err) => {
        if (err) return next(err);
        if (Array.isArray(req.files)) {
          req.files.forEach(f => {
            if (!f.filename) {
              const ext = path.extname(f.originalname || '') || '.bin';
              f.filename = `${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
            }
          });
        }
        next();
      });
    };
  };
  return uploader;
}

wrapArrayFilenames(defaultUpload);
wrapArrayFilenames(regularizationUpload);

// Expose all named uploaders backed by memoryStorage so every upload goes straight to Cloudinary
defaultUpload.imagesUpload = memoryUpload;
defaultUpload.documentsUpload = createMemoryUploadMiddleware({ maxSizeMB: 25 });
defaultUpload.invoicesUpload = createMemoryUploadMiddleware({ maxSizeMB: 20 });
defaultUpload.attendanceUpload = memoryUpload;
defaultUpload.regularizationUpload = regularizationUpload;
defaultUpload.profileUpload = memoryUpload;
defaultUpload.getStoragePath = getStoragePath;

module.exports = defaultUpload;
