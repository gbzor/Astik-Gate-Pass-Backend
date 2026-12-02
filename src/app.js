import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { CORS_METHODS, JSON_BODY_LIMIT } from './config/constants.js';
import routes from './routes/index.js';
import { apiLimiter } from './middleware/rateLimits.js';
import { errorHandler, notFound } from './middleware/errorHandler.js';

export function createApp() {
  const app = express();

  // Behind a host like Render (1 proxy), or Netlify/Vercel forwarding to Render (2), so rate
  // limits see the real visitor IP. The number comes from TRUST_PROXY in .env.
  if (env.trustProxy) app.set('trust proxy', env.trustProxy);

  // Security headers (CSP, HSTS, X-Content-Type-Options, and more).
  app.use(helmet());

  // Only the listed frontend origins may call the API with cookies (never "*").
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || env.corsOrigins.includes(origin.toLowerCase())),
    credentials: true,
    methods: CORS_METHODS,
  }));

  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(cookieParser());
  app.use('/api', apiLimiter, routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
