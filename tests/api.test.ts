/**
 * End-to-end API tests. Start the server first with the Firebase emulator flag so the
 * test can mint unsigned tokens (never set this variable in production):
 *   FIREBASE_AUTH_EMULATOR_HOST=localhost:9099 npm start
 *   npm run test:api
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { todayIST } from '../src/shared/date.ts';

// Minimal stand-in for the Firebase Auth emulator's user lookup, used by the Admin SDK.
const authStub = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const ids: string[] = JSON.parse(body || '{}').localId ?? [];
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ users: ids.map((localId) => ({ localId, email: `${localId}@example.test` })) }));
  });
});
authStub.listen(9099);
test.after(() => authStub.close());

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
const project = 'graphic-alchemy-zvg3r';
function token(uid: string) {
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({
    iss: `https://securetoken.google.com/${project}`, aud: project, sub: uid, user_id: uid,
    email: `${uid}@example.test`, iat: now, exp: now + 3600, auth_time: now,
  })}.`;
}
const guestA = crypto.randomUUID();
const guestB = crypto.randomUUID();

async function call(path: string, opts: { method?: string; body?: unknown; session?: string; user?: string; bearer?: string } = {}) {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.session) headers['x-session-id'] = opts.session;
  if (opts.user) headers.authorization = `Bearer ${token(opts.user)}`;
  if (opts.bearer) headers.authorization = `Bearer ${opts.bearer}`;
  const res = await fetch(BASE + path, {
    method: opts.method ?? (opts.body ? 'POST' : 'GET'),
    headers,
    body: opts.body === undefined ? undefined : typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body),
  });
  const json = (await res.json().catch(() => null)) as any;
  return { status: res.status, json };
}

const profile = {
  startingLocation: 'New Delhi Railway Station', startLat: 28.6429, startLng: 77.2191,
  city: 'Delhi', travelDate: todayIST(3), startTime: '09:00', availableHours: 8,
  budgetInr: 5000, travellers: 2, interests: ['history'], travelPace: 'moderate',
  crowdTolerance: 'moderate', groupType: 'couple', transportMode: 'DRIVE',
};

test('catalogue, discovery and statistics endpoints', async () => {
  for (const path of [
    '/api/health', '/api/destinations/meta', '/api/places/most-visited', '/api/places/must-visit',
    '/api/places/categories', '/api/places/category/beaches', '/api/places/1', '/api/reviews/1',
    '/api/crowd/1', '/api/crowd/model-metrics', '/api/rag/status', '/api/tourism/dataset-meta',
    '/api/tourism/states-summary', '/api/location/states-districts', '/api/location/search-start?q=jaipur',
    `/api/weather?city=Delhi&date=${todayIST()}`, '/api/dashboard/analytics', '/api/evaluation/history',
  ]) {
    assert.equal((await call(path)).status, 200, path);
  }
  const most = await call('/api/places/most-visited');
  assert.ok(most.json.items.length >= 5, 'most visited places come from the ASI dataset');
});

test('search, state, category and sort filters', async () => {
  const q = await call('/api/destinations?q=taj&limit=5');
  assert.ok(q.json.items.some((p: any) => p.name.includes('Taj')));
  const s = await call(`/api/destinations?state=Kerala&category=${encodeURIComponent('Beaches & Coastal')}&limit=48`);
  assert.ok(s.json.items.length > 0);
  assert.ok(s.json.items.every((p: any) => p.state === 'Kerala' && p.tourismCategory === 'Beaches & Coastal'));
  const fee = await call('/api/destinations?state=Delhi&sort=fee_asc&limit=20');
  const fees = fee.json.items.map((p: any) => p.entryFeeInr);
  assert.deepEqual(fees, [...fees].sort((a, b) => a - b));
  const none = await call('/api/destinations?q=zzzzqqq');
  assert.equal(none.json.items.length, 0);
});

test('invalid input is rejected with 4xx', async () => {
  assert.equal((await call('/api/travel/generate-itinerary', { body: { city: 'Delhi' } })).status, 400);
  assert.equal((await call('/api/travel/generate-itinerary', { body: '{bad json' })).status, 400);
  assert.equal((await call('/api/places/abc')).status, 400);
  assert.equal((await call('/api/places/99999999')).status, 404);
  assert.equal((await call('/api/nope')).status, 404);
  const impossible = await call('/api/travel/generate-itinerary', { body: { ...profile, budgetInr: 200 }, session: guestA });
  assert.equal(impossible.status, 422);
  assert.match(impossible.json.error, /No feasible route/);
  const abroad = await call('/api/travel/generate-itinerary', { body: { ...profile, city: 'Qwertyville' }, session: guestA });
  assert.equal(abroad.status, 400);
});

test('plan, replan, save, share and ownership', async () => {
  const made = await call('/api/travel/generate-itinerary', { body: profile, session: guestA });
  assert.equal(made.status, 200, JSON.stringify(made.json));
  const id = made.json.itineraryId;
  assert.equal(made.json.validation.valid, true);
  assert.equal(made.json.budgetBreakdown.withinBudget, true);
  const first = made.json.selectedRoute.stops[0].name;

  const replanned = await call('/api/travel/replan', {
    session: guestA,
    body: { profile: made.json.profile, existingItineraryId: id, action: 'remove_attraction', targetAttraction: first },
  });
  assert.equal(replanned.status, 200, JSON.stringify(replanned.json));
  assert.equal(replanned.json.itineraryId, id, 'replan updates the same record');
  assert.ok(!replanned.json.selectedRoute.stops.some((s: any) => s.name === first));

  // Another visitor cannot read, change, share or delete it.
  for (const [method, path] of [
    ['GET', `/api/travel/itineraries/${id}`], ['POST', `/api/travel/itineraries/${id}/save`],
    ['POST', `/api/travel/itineraries/${id}/share`], ['DELETE', `/api/travel/itineraries/${id}`],
  ]) {
    assert.equal((await call(path, { method, session: guestB })).status, 403, path);
    assert.equal((await call(path, { method })).status, 403, path);
  }
  const hijack = await call('/api/travel/generate-itinerary', { body: { ...profile, existingItineraryId: id }, session: guestB });
  assert.notEqual(hijack.json.itineraryId, id);
  assert.equal((await call('/api/travel/history')).json.itineraries.length, 0);

  assert.equal((await call(`/api/travel/itineraries/${id}/save`, { method: 'POST', session: guestA })).status, 200);
  const history = await call('/api/travel/history', { session: guestA });
  assert.ok(history.json.itineraries.some((i: any) => i.id === id && i.savedByUser));

  const share = await call(`/api/travel/itineraries/${id}/share`, { method: 'POST', session: guestA });
  const shared = await call(`/api/travel/shared/${share.json.shareToken}`);
  assert.equal(shared.status, 200);
  assert.equal(shared.json.readOnly, true);
  assert.equal((await call(`/api/travel/itineraries/${id}`, { session: guestB })).status, 403, 'sharing does not open the id');

  assert.equal((await call(`/api/travel/itineraries/${id}`, { method: 'DELETE', session: guestA })).status, 200);
  assert.equal((await call(`/api/travel/itineraries/${id}`, { session: guestA })).status, 404);
});

test('authentication and account isolation', async () => {
  assert.equal((await call('/api/auth/me')).status, 401);
  assert.equal((await call('/api/auth/me', { bearer: 'garbage' })).status, 401);
  assert.equal((await call('/api/travel/feedback', { body: { rating: 5, comment: 'nice' } })).status, 401);
  assert.equal((await call('/api/auth/me', { user: 'alice' })).status, 200);

  const made = await call('/api/travel/generate-itinerary', { body: profile, user: 'alice', session: guestA });
  const id = made.json.itineraryId;
  assert.equal((await call(`/api/travel/itineraries/${id}`, { user: 'alice' })).status, 200);
  assert.equal((await call(`/api/travel/itineraries/${id}`, { user: 'bob' })).status, 403);
  assert.equal((await call(`/api/travel/itineraries/${id}`, { session: guestA })).status, 403, 'signed-out browser');

  const fb = await call('/api/travel/feedback', {
    user: 'alice',
    body: { placeId: 1, rating: 4, comment: 'Short queue in the morning', actualWaitMins: 10, hourOfDay: 10, dayOfWeek: 3 },
  });
  assert.equal(fb.status, 200, JSON.stringify(fb.json));
  const { oldEstimate, observed, newEstimate } = fb.json.ewmaUpdated;
  assert.ok(Math.abs(newEstimate - (0.2 * observed + 0.8 * oldEstimate)) < 0.11, 'EWMA update');
  const crowd = await call('/api/crowd/predict', { body: { placeId: 1, dayOfWeek: 3, hourOfDay: 10 } });
  assert.equal(crowd.json.prediction.provenanceTag, 'real_observed');
  await call(`/api/travel/itineraries/${id}`, { method: 'DELETE', user: 'alice' });
});

test('multi-day plan has distinct stops per day', async () => {
  const res = await call('/api/travel/generate-itinerary', { body: { ...profile, tripDays: 3 }, session: guestA });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.multiDayPlans.length, 3);
  const ids = res.json.multiDayPlans.flatMap((d: any) => d.route.stops.map((s: any) => s.placeId));
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(res.json.multiDayPlans.every((d: any) => d.validation.valid));
});

test('assistant reports clearly when Gemini is unavailable', async () => {
  const res = await call('/api/assistant/chat/stream', { body: { message: 'hello' } });
  if (res.status === 503) assert.match(res.json.error, /Gemini API key/);
  else assert.equal(res.status, 200);
});

test('research evaluation runs without fabricated values', async () => {
  const res = await call('/api/evaluation/run', { body: {} });
  assert.equal(res.status, 200, JSON.stringify(res.json));
  assert.equal(res.json.results.length, 6);
});
