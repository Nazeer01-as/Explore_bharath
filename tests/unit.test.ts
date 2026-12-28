import 'dotenv/config';
import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureHeritageDataSeeded, getPlacesWithDetails, DEFAULT_REVIEW_WEIGHTS } from '../src/server/db/repository.ts';
import { runHybridRagRetrieval } from '../src/server/agents/hybridRag.ts';
import { DEFAULT_ROUTE_WEIGHTS, optimizeHeritageRoutes } from '../src/server/agents/routeOptimizer.ts';
import { validateItinerary } from '../src/server/agents/validationAgent.ts';
import { dayCost } from '../src/shared/cost.ts';
import type { TravellerProfileInput } from '../src/shared/types.ts';
import { createPool } from '../src/server/db/index.ts';

test.after(() => createPool().end());

test('cost model scales with travellers and vehicle capacity', () => {
  const base = { ticketsPerPerson: 100, distanceKm: 20, availableHours: 8 };
  const one = dayCost({ ...base, mode: 'DRIVE', travellers: 1 });
  const five = dayCost({ ...base, mode: 'DRIVE', travellers: 5 });
  assert.equal(five.tickets, one.tickets * 5);
  assert.equal(five.transport, one.transport * 2); // two cars
  assert.equal(one.total, one.tickets + one.transport + one.meals + one.buffer);
});

const cases = [
  { city: 'Delhi', lat: 28.6429, lng: 77.2191, hours: 9, budget: 6000, mode: 'DRIVE' as const },
  { city: 'Jaipur', lat: 26.9196, lng: 75.788, hours: 6, budget: 2500, mode: 'TRANSIT' as const },
  { city: 'Agra', lat: 27.1767, lng: 78.0081, hours: 8, budget: 3000, mode: 'TWO_WHEELER' as const },
];

for (const c of cases) {
  test(`Branch-and-Bound matches exhaustive search and validates (${c.city})`, async () => {
    await ensureHeritageDataSeeded();
    const places = await getPlacesWithDetails(c.city);
    const profile: TravellerProfileInput & { startLat: number; startLng: number } = {
      city: c.city, startingLocation: `${c.city} station`, startLat: c.lat, startLng: c.lng,
      travelDate: '2027-01-06', startTime: '09:00', availableHours: c.hours, budgetInr: c.budget,
      travellers: 2, interests: ['history'], preferredAttractions: [], travelPace: 'moderate',
      crowdTolerance: 'moderate', groupType: 'couple', transportMode: c.mode,
    };
    const evidenceList = await runHybridRagRetrieval({
      places, interests: profile.interests, preferredAttractions: [],
      crowdTolerance: 'moderate', groupType: 'couple',
    });
    const run = (prune: boolean) =>
      optimizeHeritageRoutes({
        profile, evidenceList, weights: DEFAULT_ROUTE_WEIGHTS,
        reviewWeights: DEFAULT_REVIEW_WEIGHTS, previouslyVisitedIds: [], prune,
      });
    const bounded = await run(true);
    const exhaustive = await run(false);
    assert.ok(bounded.alternatives.length > 0, 'a feasible route exists');
    assert.deepEqual(
      bounded.alternatives.map((a) => [a.id, a.totalScore]),
      exhaustive.alternatives.map((a) => [a.id, a.totalScore])
    );
    assert.ok(bounded.searchStats!.nodesExplored < exhaustive.searchStats!.nodesExplored);
    console.log(`  ${c.city}: ${bounded.searchStats!.nodesExplored} vs ${exhaustive.searchStats!.nodesExplored} nodes`);
    for (const route of bounded.alternatives) {
      const report = validateItinerary({ route, profile, verifiedPlaces: places });
      assert.equal(report.valid, true, report.violations.join('; '));
      assert.ok(route.estimatedBudgetInr <= c.budget);
    }
  });
}
