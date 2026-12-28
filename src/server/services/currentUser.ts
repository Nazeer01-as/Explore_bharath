import type { AuthRequest } from '../middleware/auth.ts';
import { getOrCreateUser } from '../db/repository.ts';

export async function resolveDbUserId(req: AuthRequest): Promise<number | null> {
  if (!req.user) return null;
  const user = await getOrCreateUser(
    req.user.uid,
    req.user.email ?? `${req.user.uid}@traveler.local`,
    typeof req.user.name === 'string' ? req.user.name : undefined
  );
  return user.id;
}
