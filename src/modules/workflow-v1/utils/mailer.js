import nodemailer from 'nodemailer';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let transporter = null;
const testOutbox = [];

export function getTestOutbox() {
  return testOutbox;
}

export function clearTestOutbox() {
  testOutbox.length = 0;
}

export function getMailTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      ...(env.SMTP_USER && env.SMTP_PASS
        ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASS } }
        : {}),
    });
  }
  return transporter;
}

export async function sendMail({ to, subject, text, html }) {
  if (env.isTest) {
    testOutbox.push({ to, subject, text, html, sentAt: new Date().toISOString() });
    logger.debug({ to, subject }, 'Captured outbound email in test outbox');
    return { skipped: true, to, subject };
  }

  const info = await getMailTransporter().sendMail({
    from: env.EMAIL_FROM,
    to,
    subject,
    text,
    html,
  });

  logger.info({ messageId: info.messageId, to, subject }, 'Email delivered');
  return info;
}

export function buildVerificationEmail({ name, token }) {
  const url = `${env.APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  return {
    subject: `Verify your ${env.APP_NAME} email address`,
    text: `Hello ${name},\n\nVerify your email by opening: ${url}\n\nThis link expires in 24 hours.`,
    html: `<p>Hello <strong>${name}</strong>,</p><p>Verify your email address to activate your workspace:</p><p><a href="${url}">Verify Email Address</a></p><p>This link expires in 24 hours.</p>`,
  };
}

export function buildPasswordResetEmail({ name, token }) {
  const url = `${env.APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  return {
    subject: `Reset your ${env.APP_NAME} password`,
    text: `Hello ${name},\n\nReset your password at: ${url}\n\nThis link expires in 1 hour. If you did not request this, ignore this email.`,
    html: `<p>Hello <strong>${name}</strong>,</p><p>Click below to reset your password:</p><p><a href="${url}">Reset Password</a></p><p>This link expires in 1 hour.</p>`,
  };
}

export function buildInvitationEmail({ organizationName, inviterName, role, token }) {
  const url = `${env.APP_URL}/accept-invitation?token=${encodeURIComponent(token)}`;
  return {
    subject: `Invitation to join ${organizationName} on ${env.APP_NAME}`,
    text: `${inviterName} invited you to join ${organizationName} as ${role}.\n\nAccept invitation: ${url}\n\nThis invitation expires in 7 days.`,
    html: `<p><strong>${inviterName}</strong> invited you to join <strong>${organizationName}</strong> as <code>${role}</code>.</p><p><a href="${url}">Accept Invitation</a></p><p>This invitation expires in 7 days.</p>`,
  };
}
