import { Annotation, END, START, StateGraph } from '@langchain/langgraph';
import { eq } from 'drizzle-orm';
import {
  db,
  DEFAULT_REVIEW_WEIGHTS,
  generatedItineraries,
  getPlacesWithDetails,
  itineraryPlaces,
  travellerProfiles,
} from '../db/repository.ts';
import {
  ALL_INDIA_STARTING_HUBS,
  InvalidDestinationQueryError,
  resolveDestinationCoordinatesStrict,
  resolveIndianDestinationAsync,
  resolveStartingCoordinates,
  retrieveUserMemory,
  splitDestinationSegments,
  updateUserLearnedPreferences,
} from './userContext.ts';
import { runHybridRagRetrieval } from './hybridRag.ts';
import {
  computeSmartBudgetBreakdown,
  DEFAULT_ROUTE_WEIGHTS,
  getWeatherForecastForDate,
  haversineKm,
  optimizeHeritageRoutes,
  selectBestFeasibleRoute,
} from './routeOptimizer.ts';
import { explainOptimizerSelectedRoute } from './decisionAgent.ts';
import { validateItinerary } from './validationAgent.ts';
import { canAccessItinerary } from '../services/access.ts';
import { PlanningError } from '../services/errors.ts';
import type {
  GeneratedItineraryResponse,
  HybridRagEvidence,
  MultiDayPlanEntry,
  PlaceRecord,
  ReviewWeights,
  RouteAlternative,
  RouteWeights,
  TravellerProfileInput,
  ValidationReport,
  VisitorType,
  WeatherForecastDay,
  WorkflowStageResult,
} from '../../shared/types.ts';

function addDaysToIsoDate(isoDate: string, daysToAdd: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + daysToAdd);
  return dt.toISOString().slice(0, 10);
}

function normalizeSegment(s: string): string {
  return s.trim().toLowerCase().replace(/\s*&\s*/g, ' and ');
}

function matchesSegment(place: PlaceRecord, seg: string): boolean {
  const q = normalizeSegment(seg);
  return (
    normalizeSegment(place.city) === q ||
    normalizeSegment(place.state) === q ||
    normalizeSegment(place.name).includes(q)
  );
}

function formatInterDestinationTransit(roadKm: number): string {
  const km = Math.round(roadKm);
  if (km >= 450) {
    const flightHrs = Math.max(1, Math.round(km / 650) + 1);
    return `~${km} km intercity leg (~${flightHrs}h flight or overnight rail)`;
  }
  if (km >= 70) {
    const hrs = Math.max(1, Math.round(km / 52));
    return `~${km} km road/rail transfer (~${hrs}h travel)`;
  }
  const mins = Math.max(15, Math.round((km / 28) * 60));
  return `~${km} km local transfer (~${mins}m)`;
}

function selectNextDayTargetPlace<T extends { place: PlaceRecord }>(options: {
  remainingEvidence: T[];
  isMultiCityTrip: boolean;
  requestedSegments: string[];
  requestedStateTokens: string[];
  visitedCities: Set<string>;
  visitedStates: Set<string>;
}): PlaceRecord {
  const {
    remainingEvidence,
    isMultiCityTrip,
    requestedSegments,
    requestedStateTokens,
    visitedCities,
    visitedStates,
  } = options;
  if (!isMultiCityTrip) return remainingEvidence[0].place;

  for (const seg of requestedSegments) {
    const segMatch = remainingEvidence.find(
      (ev) =>
        matchesSegment(ev.place, seg) &&
        !visitedCities.has(normalizeSegment(ev.place.city)) &&
        !visitedStates.has(normalizeSegment(ev.place.state))
    );
    if (segMatch) return segMatch.place;
  }
  for (const stSeg of requestedStateTokens) {
    const stMatch = remainingEvidence.find(
      (ev) =>
        normalizeSegment(ev.place.state) === normalizeSegment(stSeg) &&
        !visitedStates.has(normalizeSegment(ev.place.state))
    );
    if (stMatch) return stMatch.place;
  }
  return (
    remainingEvidence.find((ev) => !visitedStates.has(normalizeSegment(ev.place.state))) ??
    remainingEvidence.find((ev) => !visitedCities.has(normalizeSegment(ev.place.city))) ??
    remainingEvidence[0]
  ).place;
}

/**
 * Resolves the verified Pan-India candidate destination pool for ANY Indian city, town,
 * attraction name, or state:
 * 1. Exact city matches (case-insensitive) + matching destination name/slug
 * 2. If fewer stops exist than needed for 2+ places per day, expands to nearby verified
 *    attractions within 220 km or in the same Indian state/UT.
 * 3. Falls back to the nearest verified Pan-India destinations around the resolved destination coordinates.
 */
async function resolvePanIndiaCandidatePool(
  allPlaces: PlaceRecord[],
  cityQuery: string,
  destinationState?: string,
  preferredAttractions?: string[],
  tripDays = 1
): Promise<{
  candidates: PlaceRecord[];
  destLat: number;
  destLng: number;
  resolvedState: string;
  expandedRegional: boolean;
}> {
  const cleanQuery = cityQuery.trim();
  const stateQ = destinationState?.trim().toLowerCase() ?? '';
  if (!cleanQuery) {
    throw new InvalidDestinationQueryError(
      'Please specify a valid destination in India before generating an itinerary.'
    );
  }

  const rawSegments = splitDestinationSegments(cleanQuery);
  const segments = rawSegments.length > 0 ? rawSegments : [cleanQuery];
  const isMultiDestination = segments.length > 1;

  const picked = new Map<number, PlaceRecord>();
  const unresolved: string[] = [];
  let anchorLat: number | null = null;
  let anchorLng: number | null = null;
  const resolvedStates: string[] = [];
  let expandedRegional = false;

  // Always include user-selected preferred attractions first so multi-state picks are never dropped
  const prefNorm = (preferredAttractions ?? []).map((p) => p.trim().toLowerCase()).filter(Boolean);
  for (const p of allPlaces) {
    const pName = p.name.toLowerCase();
    if (prefNorm.some((pref) => pName === pref || (pref.length >= 4 && pName.includes(pref)))) {
      picked.set(p.id, p);
      if (anchorLat === null || anchorLng === null) {
        anchorLat = p.latitude;
        anchorLng = p.longitude;
      }
      resolvedStates.push(p.state);
    }
  }

  for (const seg of segments) {
    const q = seg.trim().toLowerCase().replace(/\s*&\s*/g, ' and ');
    const directMatches = allPlaces.filter(
      (p) =>
        p.city.toLowerCase() === q ||
        (q.length >= 4 &&
          (p.name.toLowerCase().includes(q) || p.slug.toLowerCase().includes(q)))
    );
    const stateMatches = allPlaces.filter(
      (p) =>
        p.state.toLowerCase().replace(/\s*&\s*/g, ' and ') === q ||
        (!isMultiDestination &&
          stateQ &&
          p.state.toLowerCase().replace(/\s*&\s*/g, ' and ') === stateQ)
    );

    const resolvedSeg =
      directMatches.length === 0 && stateMatches.length === 0
        ? await resolveIndianDestinationAsync(seg, !isMultiDestination ? destinationState : undefined)
        : resolveDestinationCoordinatesStrict(seg, !isMultiDestination ? destinationState : undefined);

    if (!resolvedSeg && directMatches.length === 0 && stateMatches.length === 0) {
      unresolved.push(seg);
      continue;
    }

    const segLat =
      directMatches[0]?.latitude ?? stateMatches[0]?.latitude ?? resolvedSeg!.lat;
    const segLng =
      directMatches[0]?.longitude ?? stateMatches[0]?.longitude ?? resolvedSeg!.lng;
    const segState =
      directMatches[0]?.state ?? stateMatches[0]?.state ?? resolvedSeg!.state;

    if (anchorLat === null || anchorLng === null) {
      anchorLat = segLat;
      anchorLng = segLng;
    }
    resolvedStates.push(segState);

    const desiredPoolSize = Math.min(48, Math.max(8, tripDays * 4));
    const perSegmentCap = isMultiDestination
      ? Math.max(4, Math.ceil(desiredPoolSize / segments.length))
      : desiredPoolSize;
    let addedForSegment = 0;

    const byPopularity = (a: PlaceRecord, b: PlaceRecord) => b.popularityScore - a.popularityScore;
    for (const p of [...directMatches.sort(byPopularity), ...stateMatches.sort(byPopularity)]) {
      if (addedForSegment >= perSegmentCap) break;
      if (!picked.has(p.id)) {
        picked.set(p.id, p);
        addedForSegment++;
      }
    }

    if (addedForSegment === 0) {
      const nearby = allPlaces
        .filter((p) => !picked.has(p.id))
        .map((p) => ({
          place: p,
          sameState: p.state.toLowerCase() === segState.toLowerCase(),
          distKm: haversineKm(segLat, segLng, p.latitude, p.longitude),
        }))
        .sort((a, b) => {
          if (a.sameState !== b.sameState) return a.sameState ? -1 : 1;
          return a.distKm - b.distKm;
        })
        .slice(0, isMultiDestination ? 2 : 6);

      for (const item of nearby) {
        picked.set(item.place.id, item.place);
        expandedRegional = true;
      }
    }
  }

  if (unresolved.length > 0 && picked.size === 0) {
    throw new InvalidDestinationQueryError(
      `"${unresolved.join(', ')}" is not recognized as a valid Indian destination. Please provide a correct destination city or place in India.`
    );
  }

  if (anchorLat === null || anchorLng === null) {
    throw new InvalidDestinationQueryError(
      `"${cleanQuery}" is not recognized as a valid Indian destination. Please provide a correct destination city or place in India.`
    );
  }

  const resolvedState =
    resolvedStates.length > 0
      ? Array.from(new Set(resolvedStates)).slice(0, 3).join(', ')
      : 'India';

  // Expand regionally within same state / 220km whenever there aren't enough stops to cover 2+ places per day
  const targetPoolSize = Math.min(48, Math.max(tripDays > 1 ? tripDays * 3 : 4, 8));
  if (!isMultiDestination && picked.size < targetPoolSize) {
    const regionalPool = allPlaces
      .filter((p) => !picked.has(p.id))
      .map((p) => ({
        place: p,
        sameState: p.state.toLowerCase() === resolvedState.toLowerCase(),
        distKm: haversineKm(anchorLat, anchorLng, p.latitude, p.longitude),
      }))
      .filter((x) => x.sameState || x.distKm <= 220)
      .sort((a, b) => {
        if (a.sameState !== b.sameState) return a.sameState ? -1 : 1;
        return a.distKm - b.distKm;
      });

    for (const item of regionalPool) {
      if (picked.size >= targetPoolSize) break;
      picked.set(item.place.id, item.place);
      expandedRegional = true;
    }
  }

  if (picked.size === 0) {
    const nearest = [...allPlaces]
      .sort(
        (a, b) =>
          haversineKm(anchorLat!, anchorLng!, a.latitude, a.longitude) -
          haversineKm(anchorLat!, anchorLng!, b.latitude, b.longitude)
      )
      .slice(0, 6);
    for (const p of nearest) picked.set(p.id, p);
    expandedRegional = true;
  }

  return {
    candidates: Array.from(picked.values()),
    destLat: anchorLat,
    destLng: anchorLng,
    resolvedState,
    expandedRegional,
  };
}

type ResolvedProfile = TravellerProfileInput & { startLat: number; startLng: number };
type UserMemorySnapshot = Awaited<ReturnType<typeof retrieveUserMemory>>;
type PoolResult = Awaited<ReturnType<typeof resolvePanIndiaCandidatePool>>;

/**
 * Shared typed state carried through the LangGraph StateGraph.
 */
const TravelPlanningState = Annotation.Root({
  input: Annotation<TravellerProfileInput>(),
  userId: Annotation<number | null>(),
  sessionId: Annotation<string>(),
  existingItineraryId: Annotation<number | undefined>(),
  weights: Annotation<RouteWeights>(),
  reviewWeights: Annotation<ReviewWeights>(),
  tripDays: Annotation<number>(),
  visitorType: Annotation<VisitorType>(),
  weatherAware: Annotation<boolean>(),
  stages: Annotation<WorkflowStageResult[]>({
    reducer: (current, update) => [...current, ...update],
    default: () => [],
  }),

  // Stage 1 outputs
  pool: Annotation<PoolResult | undefined>(),
  resolvedProfile: Annotation<ResolvedProfile | undefined>(),
  savedProfileId: Annotation<number | undefined>(),
  requestedSegments: Annotation<string[]>(),
  isMultiCityTrip: Annotation<boolean>(),
  day1PrimaryLabel: Annotation<string>(),

  // Stage 2 outputs
  memory: Annotation<UserMemorySnapshot | undefined>(),
  day1Weather: Annotation<WeatherForecastDay | null>(),

  // Stage 3 outputs
  evidenceList: Annotation<HybridRagEvidence[]>(),
  day1Evidence: Annotation<HybridRagEvidence[]>(),
  day1Profile: Annotation<ResolvedProfile | undefined>(),

  // Stages 4 & 5 outputs
  alternatives: Annotation<RouteAlternative[]>(),
  routingSource: Annotation<string>(),
  optimizerSelectedRoute: Annotation<RouteAlternative | undefined>(),

  // Stage 6 outputs
  decisionRationale: Annotation<string>(),
  enrichedAlternatives: Annotation<RouteAlternative[]>(),
  selectedRoute: Annotation<RouteAlternative | undefined>(),

  // Stage 7 outputs
  validation: Annotation<ValidationReport | undefined>(),
  multiDayPlans: Annotation<MultiDayPlanEntry[]>(),
  validationStartedAt: Annotation<number>(),

  // Final output
  result: Annotation<GeneratedItineraryResponse | undefined>(),
});

type PlanningGraphState = typeof TravelPlanningState.State;

async function profileContextNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const t1 = performance.now();
  const origin = resolveStartingCoordinates(
    state.input.city,
    state.input.startingLocation,
    state.input.startLat,
    state.input.startLng
  );
  const allCatalogPlaces = await getPlacesWithDetails();
  const pool = await resolvePanIndiaCandidatePool(
    allCatalogPlaces,
    state.input.city,
    state.input.destinationState,
    state.input.preferredAttractions,
    state.tripDays
  );

  const resolvedProfile: ResolvedProfile = {
    ...state.input,
    destinationState: state.input.destinationState || pool.resolvedState,
    tripDays: state.tripDays,
    visitorType: state.visitorType,
    weatherAware: state.weatherAware,
    startingLocation: origin.name,
    startLat: origin.lat,
    startLng: origin.lng,
  };

  const [savedProfile] = await db
    .insert(travellerProfiles)
    .values({
      userId: state.userId,
      sessionId: state.sessionId,
      startingLocation: resolvedProfile.startingLocation,
      startLat: resolvedProfile.startLat,
      startLng: resolvedProfile.startLng,
      city: resolvedProfile.city,
      travelDate: resolvedProfile.travelDate,
      startTime: resolvedProfile.startTime,
      availableHours: resolvedProfile.availableHours,
      budgetInr: resolvedProfile.budgetInr,
      interests: resolvedProfile.interests,
      preferredAttractions: resolvedProfile.preferredAttractions ?? [],
      travelPace: resolvedProfile.travelPace,
      crowdTolerance: resolvedProfile.crowdTolerance,
      groupType: resolvedProfile.groupType,
      transportMode: resolvedProfile.transportMode,
      rawRequest: resolvedProfile.naturalLanguagePrompt ?? null,
    })
    .returning();

  const requestedSegments = splitDestinationSegments(resolvedProfile.city);
  const isMultiCityTrip = requestedSegments.length > 1;
  const day1PrimaryLabel = requestedSegments[0] || resolvedProfile.city;

  return {
    pool,
    resolvedProfile,
    savedProfileId: savedProfile.id,
    requestedSegments,
    isMultiCityTrip,
    day1PrimaryLabel,
    stages: [
      {
        stage: 1,
        name: 'Profile & Weather Context',
        status: 'completed',
        durationMs: Math.round(performance.now() - t1),
        summary: `Configured ${resolvedProfile.city} (${pool.resolvedState}) ${state.tripDays}-day trip (${resolvedProfile.availableHours}h/day, ${state.visitorType} tariff, ₹${resolvedProfile.budgetInr}/day) from ${resolvedProfile.startingLocation}.`,
      },
    ],
  };
}

async function memoryWeatherNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const t2 = performance.now();
  const resolvedProfile = state.resolvedProfile!;
  const pool = state.pool!;

  const [memory, day1Weather] = await Promise.all([
    retrieveUserMemory(state.userId),
    getWeatherForecastForDate(
      state.day1PrimaryLabel,
      resolvedProfile.travelDate,
      pool.destLat,
      pool.destLng
    ),
  ]);
  await updateUserLearnedPreferences(state.userId, resolvedProfile);

  return {
    memory,
    day1Weather,
    stages: [
      {
        stage: 2,
        name: 'User Context Memory & Weather',
        status: 'completed',
        durationMs: Math.round(performance.now() - t2),
        summary: `${memory.summary}${day1Weather ? ` Weather in ${state.day1PrimaryLabel}: ${day1Weather.conditionLabel}, ${day1Weather.tempMaxC}°C max (${day1Weather.precipProbabilityMaxPct}% rain).` : ''}`,
      },
    ],
  };
}

async function hybridRagNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const t3 = performance.now();
  const resolvedProfile = state.resolvedProfile!;
  const pool = state.pool!;

  const evidenceList = await runHybridRagRetrieval({
    places: pool.candidates,
    interests: resolvedProfile.interests,
    preferredAttractions: resolvedProfile.preferredAttractions ?? [],
    crowdTolerance: resolvedProfile.crowdTolerance,
    groupType: resolvedProfile.groupType,
    naturalLanguagePrompt: resolvedProfile.naturalLanguagePrompt,
  });

  // For multi-day multi-destination trips, keep Day 1 anchored on the first requested destination
  // so subsequent days cleanly progress through the remaining cities/states in order.
  let day1Evidence = evidenceList;
  let day1Profile = resolvedProfile;
  if (state.tripDays > 1 && state.isMultiCityTrip) {
    const seg1Matches = evidenceList.filter((ev) =>
      matchesSegment(ev.place, state.requestedSegments[0])
    );
    if (seg1Matches.length > 0) {
      day1Evidence = seg1Matches;
      day1Profile = {
        ...resolvedProfile,
        city: seg1Matches[0].place.city,
        destinationState: seg1Matches[0].place.state,
      };
    }
  }

  return {
    evidenceList,
    day1Evidence,
    day1Profile,
    stages: [
      {
        stage: 3,
        name: 'Hybrid RAG Retrieval',
        status: 'completed',
        durationMs: Math.round(performance.now() - t3),
        summary: `Ranked ${evidenceList.length} verified ${pool.expandedRegional ? `${pool.resolvedState} regional` : resolvedProfile.city} destinations via ${evidenceList[0]?.retrievalMethod ?? 'Hybrid RAG'}.`,
      },
    ],
  };
}

async function routeOptimizerNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const t4 = performance.now();
  const resolvedProfile = state.resolvedProfile!;
  const pool = state.pool!;
  const memory = state.memory!;
  const day1Profile = state.day1Profile!;

  const { alternatives, routingSource, searchStats } = await optimizeHeritageRoutes({
    profile: day1Profile,
    evidenceList: state.day1Evidence,
    weights: state.weights,
    reviewWeights: state.reviewWeights,
    previouslyVisitedIds: memory.previouslyVisitedPlaceIds,
    weatherForecast: state.day1Weather,
    useCrowdAwareness: true,
    useReviewScores: true,
    useEwmaMemory: true,
  });

  if (alternatives.length === 0) {
    throw new PlanningError(
      `No feasible route for ${resolvedProfile.city} on ${resolvedProfile.travelDate} within ${resolvedProfile.availableHours}h and ₹${resolvedProfile.budgetInr} (${resolvedProfile.travellers ?? 1} traveller(s), including meals). Try more hours or budget, a different transport mode, or another date.`
    );
  }

  const optimizerSelectedRoute = selectBestFeasibleRoute(alternatives, resolvedProfile);

  return {
    alternatives,
    routingSource,
    optimizerSelectedRoute,
    stages: [
      {
        stage: 4,
        name: 'Visitor Experience & Crowd Intelligence',
        status: 'completed',
        durationMs: Math.round(performance.now() - t4),
        summary: `Applied unified visitor-experience scoring, GBDT + EWMA crowd forecasts, and ${state.weatherAware && state.day1Weather ? 'integrated Open-Meteo weather context' : 'standard'} adjustments.`,
      },
      {
        stage: 5,
        name: 'Constraint-Aware Route Optimization',
        status: 'completed',
        durationMs: Math.round(performance.now() - t4),
        summary: `Branch-and-Bound (${searchStats?.nodesExplored ?? 0} nodes, ${searchStats?.branchesPruned ?? 0} branches pruned) selected "${optimizerSelectedRoute.strategyLabel}" (${optimizerSelectedRoute.attractionCount} stops, ${optimizerSelectedRoute.totalJourneyMins}m round-trip, ${resolvedProfile.transportMode}) via ${routingSource}.`,
      },
    ],
  };
}

async function explanationAgentNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const t6 = performance.now();
  const optimizerSelectedRoute = state.optimizerSelectedRoute!;
  const memory = state.memory!;

  const explanation = await explainOptimizerSelectedRoute({
    profile: state.resolvedProfile!,
    selectedRoute: optimizerSelectedRoute,
    alternatives: state.alternatives,
    memorySummary: memory.summary,
    routingSource: state.routingSource,
  });

  const enrichedAlternatives: RouteAlternative[] = state.alternatives.map((alt) => ({
    ...alt,
    stops: alt.stops.map((stop) => ({
      ...stop,
      explanation:
        alt.id === optimizerSelectedRoute.id && explanation.explanationsByPlaceId[stop.placeId]
          ? explanation.explanationsByPlaceId[stop.placeId]
          : stop.explanation,
    })),
  }));

  const selectedRoute =
    enrichedAlternatives.find((a) => a.id === optimizerSelectedRoute.id) ??
    enrichedAlternatives[0];

  return {
    decisionRationale: explanation.decisionRationale,
    enrichedAlternatives,
    selectedRoute,
    stages: [
      {
        stage: 6,
        name: 'Route Explanation',
        status: 'completed',
        durationMs: Math.round(performance.now() - t6),
        summary: `${explanation.usedGemini ? 'Gemini' : 'Template (Gemini unavailable)'} explanation of the optimizer-selected route.`,
      },
    ],
  };
}

async function validationGateNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const validationStartedAt = performance.now();
  const resolvedProfile = state.resolvedProfile!;
  const pool = state.pool!;
  const selectedRoute = state.selectedRoute!;

  const validation = validateItinerary({
    route: selectedRoute,
    profile: resolvedProfile,
    verifiedPlaces: pool.candidates,
  });

  const day1City = selectedRoute.stops[0]?.city ?? resolvedProfile.city.split(',')[0].trim();
  const day1State = selectedRoute.stops[0]?.state ?? pool.resolvedState.split(',')[0].trim();
  const day1HubMatch = ALL_INDIA_STARTING_HUBS.find(
    (h) => h.city.toLowerCase() === day1City.toLowerCase()
  );
  const day1EffLat = selectedRoute.effectiveOriginLat ?? resolvedProfile.startLat;
  const day1EffLng = selectedRoute.effectiveOriginLng ?? resolvedProfile.startLng;
  const day1StartDistKm = haversineKm(
    resolvedProfile.startLat,
    resolvedProfile.startLng,
    day1EffLat,
    day1EffLng
  );
  const isDay1Intercity = day1StartDistKm > 150;
  const day1OriginName = isDay1Intercity
    ? day1HubMatch?.name ?? `${day1City} Central Hub`
    : resolvedProfile.startingLocation;
  const day1OriginLat = isDay1Intercity
    ? day1HubMatch?.lat ?? day1EffLat
    : resolvedProfile.startLat;
  const day1OriginLng = isDay1Intercity
    ? day1HubMatch?.lng ?? day1EffLng
    : resolvedProfile.startLng;
  const day1RoadKm = Math.round(day1StartDistKm * 1.22);

  const day1Entry: MultiDayPlanEntry = {
    dayNumber: 1,
    travelDate: resolvedProfile.travelDate,
    dayLabel: `Day 1 · ${resolvedProfile.travelDate}`,
    destinationCity: day1City,
    destinationState: day1State,
    dayOriginName: day1OriginName,
    dayOriginLat: day1OriginLat,
    dayOriginLng: day1OriginLng,
    transferFromPrevious: isDay1Intercity
      ? {
          fromCity: resolvedProfile.startingLocation,
          toCity: day1City,
          toState: day1State,
          distanceKm: day1RoadKm,
          estimatedTransitLabel: formatInterDestinationTransit(day1RoadKm),
          fromLat: resolvedProfile.startLat,
          fromLng: resolvedProfile.startLng,
          toLat: day1OriginLat,
          toLng: day1OriginLng,
        }
      : null,
    route: selectedRoute,
    weather: state.day1Weather ? { ...state.day1Weather, city: day1City } : state.day1Weather,
    validation,
    decisionRationale: state.decisionRationale,
  };

  return {
    validation,
    multiDayPlans: [day1Entry],
    validationStartedAt,
  };
}

function shouldBuildMultiDay(state: PlanningGraphState): 'multi_day_planner' | 'persist_itinerary' {
  return state.tripDays > 1 ? 'multi_day_planner' : 'persist_itinerary';
}

async function multiDayPlannerNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const resolvedProfile = state.resolvedProfile!;
  const pool = state.pool!;
  const memory = state.memory!;
  const day1Entry = state.multiDayPlans[0];
  const day1City = day1Entry.destinationCity ?? resolvedProfile.city.split(',')[0].trim();
  const day1State = day1Entry.destinationState ?? pool.resolvedState.split(',')[0].trim();
  const day1OriginName = day1Entry.dayOriginName ?? resolvedProfile.startingLocation;
  const day1OriginLat = day1Entry.dayOriginLat ?? resolvedProfile.startLat;
  const day1OriginLng = day1Entry.dayOriginLng ?? resolvedProfile.startLng;

  const multiDayPlans: MultiDayPlanEntry[] = [...state.multiDayPlans];
  const usedPlaceNames = new Set<string>(day1Entry.route.stops.map((s) => s.name));
  const usedPlaceIds = new Set<number>(day1Entry.route.stops.map((s) => s.placeId));
  const visitedCities = new Set<string>(
    day1Entry.route.stops.map((s) => normalizeSegment(s.city))
  );
  const visitedStates = new Set<string>(
    day1Entry.route.stops.map((s) => normalizeSegment(s.state ?? day1State))
  );
  let prevDayLastStop = day1Entry.route.stops[day1Entry.route.stops.length - 1];
  let prevDayCity = prevDayLastStop?.city ?? day1City;
  let prevDayState = prevDayLastStop?.state ?? day1State;
  let prevDayAnchorLat = prevDayLastStop?.latitude ?? day1OriginLat;
  let prevDayAnchorLng = prevDayLastStop?.longitude ?? day1OriginLng;

  const requestedStateTokens = splitDestinationSegments(resolvedProfile.destinationState ?? '');

  for (let dayNum = 2; dayNum <= state.tripDays; dayNum++) {
    const nextDate = addDaysToIsoDate(resolvedProfile.travelDate, dayNum - 1);
    const remainingEvidence = state.evidenceList.filter((ev) => !usedPlaceIds.has(ev.place.id));
    if (remainingEvidence.length === 0) break;

    const targetAnchorPlace = selectNextDayTargetPlace({
      remainingEvidence,
      isMultiCityTrip: state.isMultiCityTrip,
      requestedSegments: state.requestedSegments,
      requestedStateTokens,
      visitedCities,
      visitedStates,
    });
    const cityChangedFromPrevDay =
      targetAnchorPlace.city.toLowerCase() !== prevDayCity.toLowerCase();

    const cityHub = ALL_INDIA_STARTING_HUBS.find(
      (h) => h.city.toLowerCase() === targetAnchorPlace.city.toLowerCase()
    );
    const dayBaseName = cityChangedFromPrevDay
      ? cityHub?.name ?? `${targetAnchorPlace.city} Central Hub`
      : prevDayCity === day1City
        ? day1OriginName
        : `${targetAnchorPlace.city} Central Hub`;
    const dayBaseLat = cityChangedFromPrevDay
      ? cityHub?.lat ?? Number((targetAnchorPlace.latitude + 0.006).toFixed(5))
      : day1OriginLat;
    const dayBaseLng = cityChangedFromPrevDay
      ? cityHub?.lng ?? Number((targetAnchorPlace.longitude + 0.006).toFixed(5))
      : day1OriginLng;

    const dayWeather = await getWeatherForecastForDate(
      targetAnchorPlace.city,
      nextDate,
      dayBaseLat,
      dayBaseLng
    );

    const dayScopedEvidence = state.isMultiCityTrip
      ? [
          ...remainingEvidence.filter(
            (ev) => normalizeSegment(ev.place.city) === normalizeSegment(targetAnchorPlace.city)
          ),
          ...remainingEvidence.filter(
            (ev) =>
              normalizeSegment(ev.place.city) !== normalizeSegment(targetAnchorPlace.city) &&
              normalizeSegment(ev.place.state) === normalizeSegment(targetAnchorPlace.state)
          ),
          ...remainingEvidence.filter(
            (ev) => normalizeSegment(ev.place.state) !== normalizeSegment(targetAnchorPlace.state)
          ),
        ]
      : remainingEvidence;

    const dayProfile: ResolvedProfile = {
      ...resolvedProfile,
      city: targetAnchorPlace.city,
      destinationState: targetAnchorPlace.state,
      startingLocation: dayBaseName,
      startLat: dayBaseLat,
      startLng: dayBaseLng,
      travelDate: nextDate,
      excludedAttractions: Array.from(
        new Set([...(resolvedProfile.excludedAttractions ?? []), ...Array.from(usedPlaceNames)])
      ),
      preferredAttractions: (resolvedProfile.preferredAttractions ?? []).filter(
        (p) => !usedPlaceNames.has(p)
      ),
    };

    const dayOpt = await optimizeHeritageRoutes({
      profile: dayProfile,
      evidenceList: dayScopedEvidence,
      weights: state.weights,
      reviewWeights: state.reviewWeights,
      previouslyVisitedIds: [...memory.previouslyVisitedPlaceIds, ...Array.from(usedPlaceIds)],
      weatherForecast: dayWeather,
      useCrowdAwareness: true,
      useReviewScores: true,
      useEwmaMemory: true,
    });

    const multiStopBest = dayOpt.alternatives.find((alt) => alt.attractionCount >= 2);
    const dayBest = multiStopBest ?? dayOpt.alternatives[0];
    if (!dayBest) continue;

    const dayVal = validateItinerary({
      route: dayBest,
      profile: dayProfile,
      verifiedPlaces: pool.candidates,
    });

    for (const st of dayBest.stops) {
      usedPlaceNames.add(st.name);
      usedPlaceIds.add(st.placeId);
      visitedCities.add(normalizeSegment(st.city));
      if (st.state) visitedStates.add(normalizeSegment(st.state));
    }

    const actualDayCity = dayBest.stops[0]?.city ?? targetAnchorPlace.city;
    const actualDayState = dayBest.stops[0]?.state ?? targetAnchorPlace.state;
    const movedDestination = actualDayCity.toLowerCase() !== prevDayCity.toLowerCase();
    const interDistKm = Math.round(
      haversineKm(prevDayAnchorLat, prevDayAnchorLng, dayBaseLat, dayBaseLng) * 1.22
    );

    const transferInfo = movedDestination
      ? {
          fromCity: prevDayCity,
          fromState: prevDayState,
          toCity: actualDayCity,
          toState: actualDayState,
          distanceKm: interDistKm,
          estimatedTransitLabel: formatInterDestinationTransit(interDistKm),
          fromLat: prevDayAnchorLat,
          fromLng: prevDayAnchorLng,
          toLat: dayBaseLat,
          toLng: dayBaseLng,
        }
      : null;

    const transitionText = movedDestination
      ? `Transitions from ${prevDayCity} (${prevDayState}) → ${actualDayCity} (${actualDayState}) (${formatInterDestinationTransit(interDistKm)}). `
      : '';

    multiDayPlans.push({
      dayNumber: dayNum,
      travelDate: nextDate,
      dayLabel: `Day ${dayNum} · ${nextDate}`,
      destinationCity: actualDayCity,
      destinationState: actualDayState,
      dayOriginName: dayBaseName,
      dayOriginLat: dayBaseLat,
      dayOriginLng: dayBaseLng,
      transferFromPrevious: transferInfo,
      route: dayBest,
      weather: dayWeather,
      validation: dayVal,
      decisionRationale: `Day ${dayNum}: ${transitionText}Covers ${dayBest.attractionCount} distinct ${actualDayCity} stop${dayBest.attractionCount === 1 ? '' : 's'} starting from ${dayBaseName}, respecting ${nextDate} opening hours${dayWeather ? ` and ${dayWeather.conditionLabel.toLowerCase()} weather (${dayWeather.tempMaxC}°C max)` : ''}.`,
    });

    prevDayCity = actualDayCity;
    prevDayState = actualDayState;
    prevDayLastStop = dayBest.stops[dayBest.stops.length - 1];
    prevDayAnchorLat = prevDayLastStop?.latitude ?? dayBaseLat;
    prevDayAnchorLng = prevDayLastStop?.longitude ?? dayBaseLng;
  }

  return { multiDayPlans };
}

async function persistItineraryNode(
  state: PlanningGraphState
): Promise<Partial<PlanningGraphState>> {
  const resolvedProfile = state.resolvedProfile!;
  const pool = state.pool!;
  const memory = state.memory!;
  const selectedRoute = state.selectedRoute!;
  const validation = state.validation!;
  const multiDayPlans = state.multiDayPlans;

  const budgetBreakdown = computeSmartBudgetBreakdown({
    routes: multiDayPlans.map((d) => d.route),
    profile: resolvedProfile,
  });

  const allDaysValid = multiDayPlans.every((d) => d.validation.valid);
  const allViolationsCount = multiDayPlans.reduce(
    (sum, d) => sum + d.validation.violations.length,
    0
  );

  const stage7Result: WorkflowStageResult = {
    stage: 7,
    name: 'Validation & Multi-Day Archival',
    status: allDaysValid ? 'completed' : 'warning',
    durationMs: Math.round(performance.now() - state.validationStartedAt),
    summary: allDaysValid
      ? `Passed ${validation.checks.filter((c) => c.passed).length}/${validation.checks.length} hard checks${multiDayPlans.length > 1 ? ` across ${multiDayPlans.length} days` : ''}.`
      : `Detected ${allViolationsCount} constraint warning(s) across planned days.`,
  };

  const itineraryPayload = {
    userId: state.userId,
    profileId: state.savedProfileId!,
    sessionId: state.sessionId,
    title: `${resolvedProfile.city} ${multiDayPlans.length > 1 ? `${multiDayPlans.length}-Day ` : ''}${selectedRoute.strategyLabel}`,
    city: resolvedProfile.city,
    travelDate: resolvedProfile.travelDate,
    startTime: resolvedProfile.startTime,
    startingLocation: resolvedProfile.startingLocation,
    startLat: resolvedProfile.startLat,
    startLng: resolvedProfile.startLng,
    transportMode: resolvedProfile.transportMode,
    strategyLabel: selectedRoute.strategyLabel,
    totalScore: selectedRoute.totalScore,
    totalJourneyMins: selectedRoute.totalJourneyMins,
    totalTravelMins: selectedRoute.totalTravelMins,
    totalVisitMins: selectedRoute.totalVisitMins,
    totalWaitMins: selectedRoute.totalWaitMins,
    returnTravelMins: selectedRoute.returnTravelMins,
    estimatedBudgetInr: budgetBreakdown.totalEstimatedInr,
    attractionCount: multiDayPlans.reduce((sum, d) => sum + d.route.attractionCount, 0),
    avgCrowdIndex: selectedRoute.avgCrowdIndex,
    preferenceMatchPct: selectedRoute.preferenceMatchPct,
    validationPassed: allDaysValid,
    validationReport: validation as unknown as Record<string, unknown>,
    decisionRationale: state.decisionRationale,
    alternativesJson: state.enrichedAlternatives as unknown as unknown[],
    weightsJson: state.weights as unknown as Record<string, number>,
    routingSource: state.routingSource,
    tripDays: multiDayPlans.length,
    visitorType: state.visitorType,
    multiDayJson: multiDayPlans as unknown as unknown[],
    weatherSnapshotJson: (state.day1Weather ?? null) as unknown as Record<string, unknown> | null,
    budgetBreakdownJson: budgetBreakdown as unknown as Record<string, unknown>,
    profileJson: resolvedProfile as unknown as Record<string, unknown>,
  };

  let savedItinerary: typeof generatedItineraries.$inferSelect | undefined;
  if (
    state.existingItineraryId &&
    Number.isInteger(state.existingItineraryId) &&
    state.existingItineraryId > 0
  ) {
    const [existingRow] = await db
      .select()
      .from(generatedItineraries)
      .where(eq(generatedItineraries.id, state.existingItineraryId))
      .limit(1);

    const canUpdateInPlace =
      existingRow &&
      canAccessItinerary(existingRow, state.userId, state.sessionId);

    if (canUpdateInPlace) {
      const [updatedRow] = await db
        .update(generatedItineraries)
        .set({
          ...itineraryPayload,
          savedByUser: existingRow.savedByUser,
          shareToken: existingRow.shareToken,
        })
        .where(eq(generatedItineraries.id, state.existingItineraryId))
        .returning();
      savedItinerary = updatedRow;
      await db
        .delete(itineraryPlaces)
        .where(eq(itineraryPlaces.itineraryId, state.existingItineraryId));
    }
  }

  if (!savedItinerary) {
    const [insertedRow] = await db
      .insert(generatedItineraries)
      .values({
        ...itineraryPayload,
        savedByUser: false,
      })
      .returning();
    savedItinerary = insertedRow;
  }

  let orderCounter = 1;
  const stopsToInsert = multiDayPlans.flatMap((day) =>
    day.route.stops.map((stop) => ({
      itineraryId: savedItinerary.id,
      placeId: stop.placeId,
      visitOrder: orderCounter++,
      arrivalTime: stop.arrivalTime,
      departureTime: stop.departureTime,
      travelFromPrevMins: stop.travelFromPrevMins,
      distanceFromPrevKm: stop.distanceFromPrevKm,
      visitDurationMins: stop.visitDurationMins,
      estimatedWaitMins: stop.estimatedWaitMins,
      crowdLevel: stop.crowdLevel,
      predictedOccupancyPct: stop.predictedOccupancyPct,
      entryFeeInr: stop.entryFeeInr,
      stopScore: stop.stopScore,
      explanation: stop.explanation,
    }))
  );

  if (stopsToInsert.length > 0) {
    await db.insert(itineraryPlaces).values(stopsToInsert);
  }

  let warningMessage: string | undefined;
  const solverNotes = selectedRoute.solverNotes ?? '';
  if (solverNotes.includes('Intercity origin')) {
    const idx = solverNotes.indexOf('Intercity origin');
    warningMessage = solverNotes.slice(idx);
  } else if (state.tripDays > 1 && multiDayPlans.length < state.tripDays) {
    warningMessage = `All open ${resolvedProfile.city} / ${pool.resolvedState} catalog destinations fit into ${multiDayPlans.length} day${multiDayPlans.length === 1 ? '' : 's'} without repeating stops.`;
  } else if (state.day1Weather?.riskLevel === 'adverse') {
    warningMessage = `Weather Advisory (${resolvedProfile.city} · ${resolvedProfile.travelDate}): ${state.day1Weather.advisory}`;
  }

  const allStages = [...state.stages, stage7Result];

  const result: GeneratedItineraryResponse = {
    itineraryId: savedItinerary.id,
    shareToken: savedItinerary.shareToken ?? null,
    savedByUser: Boolean(savedItinerary.savedByUser),
    profile: resolvedProfile,
    selectedRoute,
    alternatives: state.enrichedAlternatives,
    multiDayPlans: multiDayPlans.length > 1 ? multiDayPlans : undefined,
    weatherForecast: state.day1Weather
      ? { ...state.day1Weather, city: state.day1PrimaryLabel }
      : state.day1Weather,
    budgetBreakdown,
    decisionRationale: state.decisionRationale,
    validation,
    workflowStages: allStages,
    routingSource: state.routingSource,
    memoryContext: {
      isReturningUser: memory.isReturningUser,
      previouslyVisitedCount: memory.previouslyVisitedPlaceIds.length,
      ewmaOverridesApplied: memory.ewmaObservationCount,
      summary: memory.summary,
    },
    weightsUsed: state.weights,
    reviewWeightsUsed: state.reviewWeights,
    warningMessage,
  };

  return {
    stages: [stage7Result],
    result,
  };
}

/**
 * Compiled LangGraph StateGraph coordinating the 7-stage Pan-India agentic workflow:
 * START -> profile_context -> memory_weather -> hybrid_rag -> route_optimizer
 *       -> explanation_agent -> validation_gate
 *       --[tripDays > 1]--> multi_day_planner -> persist_itinerary -> END
 *       --[tripDays = 1]--> persist_itinerary -> END
 */
const planningWorkflowGraph = new StateGraph(TravelPlanningState)
  .addNode('profile_context', profileContextNode)
  .addNode('memory_weather', memoryWeatherNode)
  .addNode('hybrid_rag', hybridRagNode)
  .addNode('route_optimizer', routeOptimizerNode)
  .addNode('explanation_agent', explanationAgentNode)
  .addNode('validation_gate', validationGateNode)
  .addNode('multi_day_planner', multiDayPlannerNode)
  .addNode('persist_itinerary', persistItineraryNode)
  .addEdge(START, 'profile_context')
  .addEdge('profile_context', 'memory_weather')
  .addEdge('memory_weather', 'hybrid_rag')
  .addEdge('hybrid_rag', 'route_optimizer')
  .addEdge('route_optimizer', 'explanation_agent')
  .addEdge('explanation_agent', 'validation_gate')
  .addConditionalEdges('validation_gate', shouldBuildMultiDay, {
    multi_day_planner: 'multi_day_planner',
    persist_itinerary: 'persist_itinerary',
  })
  .addEdge('multi_day_planner', 'persist_itinerary')
  .addEdge('persist_itinerary', END)
  .compile();

export { planningWorkflowGraph };

/**
 * Full 7-Stage Pan-India Agentic Planning Orchestrator powered by LangGraph.js (`StateGraph`).
 * Supports all 28 Indian States & 8 Union Territories, city-to-city/intercity origins,
 * live Open-Meteo weather awareness, multi-day itineraries (1–14 days, 2+ stops/day),
 * and smart budget estimation.
 */
export async function executeFullPlanningWorkflow(options: {
  input: TravellerProfileInput;
  userId: number | null;
  sessionId: string;
  existingItineraryId?: number;
}): Promise<GeneratedItineraryResponse> {
  const { input, userId, sessionId, existingItineraryId } = options;
  const weights = input.weights ?? DEFAULT_ROUTE_WEIGHTS;
  const reviewWeights = input.reviewWeights ?? DEFAULT_REVIEW_WEIGHTS;
  const tripDays = Math.max(1, Math.min(14, Math.round(input.tripDays ?? 1)));
  const visitorType = input.visitorType ?? 'indian';
  const weatherAware = input.weatherAware !== false;

  const finalState = await planningWorkflowGraph.invoke({
    input,
    userId,
    sessionId,
    existingItineraryId,
    weights,
    reviewWeights,
    tripDays,
    visitorType,
    weatherAware,
    stages: [],
    requestedSegments: [],
    isMultiCityTrip: false,
    day1PrimaryLabel: input.city,
    day1Weather: null,
    evidenceList: [],
    day1Evidence: [],
    alternatives: [],
    routingSource: '',
    decisionRationale: '',
    enrichedAlternatives: [],
    multiDayPlans: [],
    validationStartedAt: 0,
  });

  if (!finalState.result) {
    throw new Error('LangGraph planning workflow completed without producing an itinerary result.');
  }
  return finalState.result;
}
