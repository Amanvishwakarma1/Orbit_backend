import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { UnauthorizedError } from './AppError.js';

export async function hashPassword(plainPassword) {
  return bcrypt.hash(String(plainPassword), 10);
}

export async function verifyPassword(passwordHash, plainPassword) {
  try {
    if (!passwordHash || !String(passwordHash).startsWith('$2')) {
      return false;
    }
    return await bcrypt.compare(String(plainPassword), String(passwordHash));
  } catch {
    return false;
  }
}

export function generateOpaqueToken(byteLength = 32) {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signAccessToken({ userId, organizationId, sessionId, email }) {
  return jwt.sign(
    {
      sub: userId,
      org: organizationId,
      sid: sessionId,
      email,
    },
    env.JWT_ACCESS_SECRET,
    {
      expiresIn: env.JWT_ACCESS_EXPIRES_IN,
      issuer: env.APP_NAME,
    }
  );
}

export function verifyAccessToken(token) {
  try {
    return jwt.verify(token, env.JWT_ACCESS_SECRET, {
      issuer: env.APP_NAME,
    });
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new UnauthorizedError('Access token expired', 'ACCESS_TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid access token', 'INVALID_ACCESS_TOKEN');
  }
}

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

export function slugify(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}
