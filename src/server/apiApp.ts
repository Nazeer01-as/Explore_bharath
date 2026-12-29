import express, { type NextFunction, type Request, type Response } from 'express';
import { registerAssistantRoutes } from './routes/assistant.ts';
import { registerCatalogRoutes } from './routes/catalog.ts';
import { registerIntelligenceRoutes } from './routes/intelligence.ts';
import { registerResearchRoutes } from './routes/research.ts';
import { registerTravelRoutes } from './routes/travel.ts';

/** Express app containing only /api routes (no Vite import — lean for Vercel Functions). */
export function createApiApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    next();
  });
  app.use(express.json({ limit: '1mb' }));

  registerCatalogRoutes(app);
  registerTravelRoutes(app);
  registerIntelligenceRoutes(app);
  registerAssistantRoutes(app);
  registerResearchRoutes(app);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Unknown API endpoint.' });
  });

  app.use((error: Error & { status?: number }, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(error);
    const status = error.status && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Unhandled request error:', error);
    res.status(status).json({ error: status === 500 ? 'Something went wrong on the server.' : 'Invalid request.' });
  });

  return app;
}
