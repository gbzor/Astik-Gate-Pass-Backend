// Reads settings from environment variables (.env) once, checks them, and
// exports a frozen object. The app refuses to start if the secret is missing or weak.
import { JWT_SECRET_MIN_LENGTH, TRUST_PROXY_MAX_HOPS } from './constants.js';

// TRUST_PROXY: how many proxies sit in front of the API, so rate limits see the visitor's real IP.
//   false / empty = none (running on your own PC)
//   true or 1     = one (Render, Railway, Nginx)
//   2             = two (the frontend host forwards /api, e.g. Netlify or Vercel, and then Render)
// Too high lets visitors fake their IP; too low makes every visitor look like the proxy.
export function parseTrustProxy(value) {
  const v = String(value ?? '').trim().toLowerCase();
  if (v === '' || v === 'false' || v === '0') return 0;
  if (v === 'true') return 1;
  const hops = Number(v);
  if (!Number.isInteger(hops) || hops < 0 || hops > TRUST_PROXY_MAX_HOPS) {
    throw new Error(`TRUST_PROXY must be false, true or a number from 0 to ${TRUST_PROXY_MAX_HOPS} (got "${value}").`);
  }
  return hops;
}

function list(name, fallback) {
  return (process.env[name] || fallback)
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret.length < JWT_SECRET_MIN_LENGTH) {
  throw new Error(`JWT_SECRET is missing or shorter than ${JWT_SECRET_MIN_LENGTH} characters. Copy .env.example to .env and fill it in.`);
}

// The database connection string (Supabase/Neon). Without it nothing can be saved.
const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error('DATABASE_URL is missing. Copy it from your Supabase/Neon dashboard into .env (see .env.example).');
}

const isProd = process.env.NODE_ENV === 'production';

// In production the frontend's real address must be set; the localhost default is for development only.
if (isProd && !process.env.CORS_ORIGINS) {
  throw new Error('CORS_ORIGINS is missing. In production, set it to the real frontend URL (https://...).');
}

export const env = Object.freeze({
  isProd,
  port: Number(process.env.PORT) || 3000,
  // Only these frontend origins may call the API with cookies.
  corsOrigins: list('CORS_ORIGINS', 'http://localhost:5500,http://127.0.0.1:5500'),
  trustProxy: parseTrustProxy(process.env.TRUST_PROXY), // number of proxy hops (0 = none)

  databaseUrl,

  jwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '8h',

  // Sign-ups must use a school email (subdomains such as gbox.adnu.edu.ph are allowed).
  allowedEmailDomains: list('ALLOWED_EMAIL_DOMAINS', 'adnu.edu.ph'),

  seedAdmin: Object.freeze({
    email: (process.env.SEED_ADMIN_EMAIL || '').trim().toLowerCase(),
    password: process.env.SEED_ADMIN_PASSWORD || '',
  }),

  // Email notifications via SMTP (e.g. Brevo or Gmail App Password).
  // If host is empty, emails will print to the console during development.
  smtp: Object.freeze({
    host: process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.MAIL_FROM || 'Astik Gate Pass <noreply@adnu.edu.ph>',
  }),

  // SMS notifications. Defaults to 'console' provider for free local development.
  sms: Object.freeze({
    provider: process.env.SMS_PROVIDER || 'console',
    apiUrl: process.env.SMS_API_URL || '',
    apiKey: process.env.SMS_API_KEY || '',
    from: process.env.SMS_FROM || '',
  }),
});
