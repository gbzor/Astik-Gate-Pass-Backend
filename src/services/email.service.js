// Sends emails using Nodemailer via SMTP (e.g. Brevo or Gmail App Password).
// If SMTP_HOST is empty, it logs delivery info to the console for free local development.
import nodemailer from 'nodemailer';
import { EMAIL_MAX_LENGTH, EMAIL_PATTERN, SMS_PROVIDER } from '../config/constants.js';
import { env } from '../config/env.js';

let transporter = null;

// Creates or returns the cached Nodemailer transporter.
function getTransporter() {
  if (!transporter && env.smtp.host) {
    transporter = nodemailer.createTransport({
      host: env.smtp.host,
      port: env.smtp.port,
      secure: env.smtp.secure,
      auth: env.smtp.user
        ? {
            user: env.smtp.user,
            pass: env.smtp.pass,
          }
        : undefined,
    });
  }
  return transporter;
}

// Masks email for privacy logs (e.g. juan@adnu.edu.ph -> j***@adnu.edu.ph).
export function maskEmail(email) {
  if (!email || typeof email !== 'string') return '***';
  const [name, domain] = email.split('@');
  if (!domain) return '***';
  const initial = name.charAt(0) || '';
  return `${initial}***@${domain}`;
}

// Sends an email notification. Catch errors internally so failures never crash the app.
export async function sendEmail({ to, subject, text, html }) {
  if (!to) {
    console.warn('[email] Skipped: recipient email address is missing.');
    return { success: false, error: 'Recipient email missing' };
  }

  const normalizedTo = typeof to === 'string' ? to.trim() : '';
  if (!normalizedTo || normalizedTo.length > EMAIL_MAX_LENGTH || !EMAIL_PATTERN.test(normalizedTo)) {
    console.warn(`[email] Skipped: invalid email format '${maskEmail(to)}'.`);
    return { success: false, error: 'Invalid email format' };
  }

  const maskedRecipient = maskEmail(normalizedTo);

  // Free local development mode: logs to console if SMTP is not configured.
  // Privacy: only logs masked recipient, subject and length unless DEBUG_NOTIFICATIONS=true.
  if (!env.smtp.host) {
    console.log(`[email:console] To: ${maskedRecipient}`);
    console.log(`[email:console] Subject: ${subject}`);
    console.log(`[email:console] Length: ${text?.length || 0} characters`);
    if (process.env.DEBUG_NOTIFICATIONS === 'true') {
      console.log(`[email:console] Text: ${text}`);
      if (html) {
        console.log(`[email:console] HTML: ${html}`);
      }
    }
    return { success: true, mode: SMS_PROVIDER.CONSOLE };
  }

  // Real SMTP delivery.
  try {
    const transport = getTransporter();
    const info = await transport.sendMail({
      from: env.smtp.from,
      to: normalizedTo,
      subject,
      text,
      html,
    });
    console.log(`[email] Sent message to ${maskedRecipient} (messageId: ${info.messageId})`);
    return { success: true, messageId: info.messageId };
  } catch (err) {
    // Failures must never break the user's HTTP request.
    console.error(`[email] Failed to send email to ${maskedRecipient}:`, err.message);
    return { success: false, error: err.message };
  }
}
