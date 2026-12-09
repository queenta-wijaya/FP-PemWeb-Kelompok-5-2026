import cors from 'cors';
import express from 'express';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler';
import apiRoutes from './routes';

/**
 * App Express dipisah dari index.ts agar bisa dipakai oleh pengujian API
 * tanpa harus membuka port tetap.
 */
export function createApp() {
  const app = express();

  const allowedOrigins = process.env.CORS_ORIGIN?.split(',').map((origin) => origin.trim());
  app.use(
    cors({
      origin: allowedOrigins && allowedOrigins.length > 0 ? allowedOrigins : true,
      allowedHeaders: ['Content-Type', 'X-User-Id'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
