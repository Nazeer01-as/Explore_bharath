import type { NextFunction, Request, Response } from 'express';

// Lightweight in-memory sliding-window rate limiter for AI & external API routes
function createRateLimiter(maxRequests: number, windowMs: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const key = req.ip || 'unknown';
    const now = Date.now();
    const recent = (hits.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (recent.length >= maxRequests) {
      res.status(429).json({
        error: 'Too many requests in a short window. Please wait a few seconds and try again.',
      });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 2000) {
      hits.clear();
    }
    next();
  };
}

export const aiRateLimit = createRateLimiter(30, 60 * 1000);
export const apiRateLimit = createRateLimiter(40, 60 * 1000);
