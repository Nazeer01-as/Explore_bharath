import type { Request } from 'express';

const SESSION_PATTERN = /^[A-Za-z0-9_-]{16,100}$/;

/** Anonymous visitors are identified by an unguessable id their browser generates. */
export function getSessionId(req: Request): string | null {
  const raw = req.get('x-session-id') ?? req.body?.sessionId ?? req.query?.sessionId;
  return typeof raw === 'string' && SESSION_PATTERN.test(raw) ? raw : null;
}

/** Account-owned trips need that account; guest trips need the browser that created them. */
export function canAccessItinerary(
  row: { userId: number | null; sessionId: string },
  userId: number | null,
  sessionId: string | null
): boolean {
  if (row.userId !== null) return row.userId === userId;
  return sessionId !== null && row.sessionId === sessionId;
}
