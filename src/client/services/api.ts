import { apiFetch } from './firebase';
import type { GeneratedItineraryResponse, TravellerProfileInput } from '../../shared/types';

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const SESSION_KEY = 'eb_session_id';
let memorySession = '';

/** Anonymous id that lets a guest see only the trips made in this browser. */
export function sessionId(): string {
  if (memorySession) return memorySession;
  try {
    memorySession = localStorage.getItem(SESSION_KEY) ?? '';
  } catch { /* storage unavailable: keep the id in memory */ }
  if (!memorySession) {
    memorySession = `web-${Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')}`;
    try {
      localStorage.setItem(SESSION_KEY, memorySession);
    } catch { /* same */ }
  }
  return memorySession;
}

const API_BASE = ((import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '')
  .trim()
  .replace(/\/+$/, '');

export function apiUrl(path: string): string {
  if (!API_BASE || /^https?:\/\//i.test(path)) return path;
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

export async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('x-session-id', sessionId());
  try {
    return await apiFetch(apiUrl(path), { ...init, headers });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError('Cannot reach the server. Check your connection and try again.', 0);
  }
}

export async function errorFrom(res: Response): Promise<ApiError> {
  const body = await res.json().catch(() => null);
  let message: string = body?.error ?? `Request failed (${res.status}).`;
  const fields = body?.details ? Object.keys(body.details) : [];
  if (fields.length) message += ` Please check: ${fields.join(', ')}.`;
  return new ApiError(message, res.status);
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await request(path, init);
  if (!res.ok) throw await errorFrom(res);
  try {
    return (await res.json()) as T;
  } catch {
    throw new ApiError('The server sent an unreadable response. Please try again.', res.status);
  }
}

export const post = <T,>(path: string, body: unknown = {}) =>
  api<T>(path, { method: 'POST', body: JSON.stringify(body) });

export type Itinerary = GeneratedItineraryResponse & { readOnly?: boolean };

export const generateItinerary = (profile: TravellerProfileInput, existingItineraryId?: number) =>
  post<Itinerary>('/api/travel/generate-itinerary', { ...profile, existingItineraryId });

export type ReplanAction =
  | 'add_attraction' | 'remove_attraction' | 'avoid_crowds' | 'reduce_travel'
  | 'weather_safe' | 'change_transport';

export const replan = (
  itinerary: Itinerary,
  action: ReplanAction,
  extra: { targetAttraction?: string; newTransportMode?: string } = {},
) =>
  post<Itinerary>('/api/travel/replan', {
    profile: itinerary.profile,
    existingItineraryId: itinerary.itineraryId,
    action,
    ...extra,
  });
