import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../services/firebaseAdmin.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Please sign in to continue.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty authentication token.' });
    return;
  }

  try {
    req.user = await adminAuth.verifyIdToken(token);
    next();
  } catch (error) {
    console.warn('Rejected Firebase ID token:', (error as { code?: string }).code ?? 'unknown error');
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' });
  }
};

/** Guests may continue; a presented but invalid token is rejected instead of silently ignored. */
export const optionalAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (req.headers.authorization?.startsWith('Bearer ')) {
    await requireAuth(req, res, next);
    return;
  }
  next();
};
