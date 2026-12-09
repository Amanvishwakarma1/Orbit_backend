import path from 'node:path';
import { fileTypeFromBuffer } from 'file-type';
import { BadRequestError } from './AppError.js';

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.csv',
  '.json',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.sql',
  '.yaml',
  '.yml',
  '.xml',
  '.html',
  '.css',
]);

const EXECUTABLE_SIGNATURES = [
  Buffer.from([0x4d, 0x5a]), // PE/DOS MZ
  Buffer.from([0x7f, 0x45, 0x4c, 0x46]), // ELF
  Buffer.from([0xca, 0xfe, 0xba, 0xbe]), // Mach-O fat
  Buffer.from([0xcf, 0xfa, 0xed, 0xfe]), // Mach-O 64
];

const OFFICE_ZIP_EXTENSIONS = new Set(['.xlsx', '.docx', '.pptx']);
const EXTENSION_EXPECTED_MIMES = {
  '.pdf': new Set(['application/pdf']),
  '.png': new Set(['image/png']),
  '.jpg': new Set(['image/jpeg']),
  '.jpeg': new Set(['image/jpeg']),
  '.webp': new Set(['image/webp']),
  '.gif': new Set(['image/gif']),
  '.xlsx': new Set([
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/zip',
  ]),
  '.docx': new Set([
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
  ]),
  '.xls': new Set(['application/vnd.ms-excel', 'application/x-cfb']),
  '.doc': new Set(['application/msword', 'application/x-cfb']),
};

export function sanitizeFilename(filename) {
  const base = path.basename(String(filename || 'file')).replace(/[^a-zA-Z0-9._-]/g, '_');
  return base.slice(0, 180) || 'upload.bin';
}

export async function validateUploadedFileSignature(buffer, filename, claimedMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new BadRequestError('Uploaded file is empty', [], 'EMPTY_FILE');
  }

  for (const sig of EXECUTABLE_SIGNATURES) {
    if (buffer.subarray(0, sig.length).equals(sig)) {
      throw new BadRequestError('Executable binaries are not permitted', [], 'BLOCKED_FILE_TYPE');
    }
  }

  const ext = path.extname(String(filename || '')).toLowerCase();
  const detected = await fileTypeFromBuffer(buffer);

  if (detected) {
    const allowedMimes = EXTENSION_EXPECTED_MIMES[ext];
    if (allowedMimes && !allowedMimes.has(detected.mime)) {
      throw new BadRequestError(
        `File signature (${detected.mime}) does not match extension (${ext})`,
        [],
        'FILE_SIGNATURE_MISMATCH'
      );
    }

    if (OFFICE_ZIP_EXTENSIONS.has(ext) && detected.mime === 'application/zip') {
      return {
        detectedMime: claimedMime || detected.mime,
        extension: ext,
      };
    }

    return {
      detectedMime: detected.mime,
      extension: ext,
    };
  }

  if (TEXT_EXTENSIONS.has(ext)) {
    // Reject binary null bytes masquerading as text/source files
    if (buffer.includes(0x00)) {
      throw new BadRequestError('Binary payload detected inside text file extension', [], 'FILE_SIGNATURE_MISMATCH');
    }
    return {
      detectedMime: claimedMime || 'text/plain',
      extension: ext,
    };
  }

  throw new BadRequestError(
    `Unsupported or unrecognized file signature for extension ${ext || '(none)'}`,
    [],
    'UNSUPPORTED_FILE_TYPE'
  );
}
