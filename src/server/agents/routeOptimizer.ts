import { classifyCrowdLevel, loadEwmaMap, predictCrowdForSlot } from './crowdAgent.ts';
import { dayCost, mealsPerPerson } from '../../shared/cost.ts';
import { computeVisitorExperienceScore } from './visitorExperience.ts';
import { INDIAN_HERITAGE_SEED } from '../data/indianHeritageSeed.ts';
import {
  INDIAN_STATES_AND_UTS,
  PAN_INDIA_DESTINATIONS,
  PAN_INDIA_STARTING_HUBS,
} from '../data/panIndiaDestinations.ts';
import type {
  CrowdPredictionData,
  HybridRagEvidence,
  PlaceRecord,
  PlannedStop,
  ReviewWeights,
  RouteAlternative,
  RouteWeights,
  SmartBudgetBreakdown,
  TransportMode,
  TravellerProfileInput,
  WeatherForecastDay,
} from '../../shared/types.ts';

export const DEFAULT_ROUTE_WEIGHTS: RouteWeights = {
  interest: 0.4,
  popularity: 0.15,
  reviewScore: 0.15,
  crowd: 0.15,
  travelTime: 0.15,
};

export interface TravelEdge {
  durationMins: number;
  distanceKm: number;
}

export interface TravelMatrixResult {
  matrix: TravelEdge[][]; // index 0 = origin, indices 1..N = candidates
  routingSource: string;
}

export function parseTimeToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h) || Number.isNaN(m)) return 9 * 60;
  return Math.max(0, Math.min(23 * 60 + 59, h * 60 + m));
}

export function formatMinutesToTime(totalMins: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMins)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getRushHourMultiplier(startMinutes: number, mode: TransportMode): number {
  if (mode === 'WALK') return 1.0;
  const hour = Math.floor(startMinutes / 60);
  if ((hour >= 8 && hour <= 10) || (hour >= 17 && hour <= 19)) {
    return mode === 'TRANSIT' ? 1.1 : 1.24;
  }
  if (hour >= 11 && hour <= 16) return 1.1;
  return 1.0;
}

function estimateFallbackEdge(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
  mode: TransportMode,
  startMinutes: number
): TravelEdge {
  const straight = haversineKm(a.lat, a.lng, b.lat, b.lng);
  const roadKm = Number((straight * (straight > 40 ? 1.22 : 1.28)).toFixed(2));
  const isIntercity = roadKm > 40;
  const avgSpeedKmh =
    mode === 'WALK'
      ? 4.5
      : mode === 'TRANSIT'
        ? isIntercity
          ? 48
          : 22
        : mode === 'TWO_WHEELER'
          ? isIntercity
            ? 44
            : 26
          : isIntercity
            ? 56
            : 24;
  const overhead = mode === 'WALK' ? 2 : mode === 'TRANSIT' ? (isIntercity ? 20 : 11) : 6;
  const rushFactor = roadKm > 60 ? 1.04 : getRushHourMultiplier(startMinutes, mode);
  const mins =
    roadKm < 0.1
      ? 2
      : Math.max(4, Math.round((roadKm / avgSpeedKmh) * 60 * rushFactor + overhead));
  return { durationMins: mins, distanceKm: roadKm };
}

function getDepartureIsoIfNearTerm(travelDate: string, startTime: string): string | null {
  try {
    const dt = new Date(`${travelDate}T${startTime}:00+05:30`);
    if (Number.isNaN(dt.getTime())) return null;
    const diffMs = dt.getTime() - Date.now();
    // Google Routes TRAFFIC_AWARE supports future timestamps starting slightly ahead of now
    if (diffMs > 2 * 60 * 1000 && diffMs <= 7 * 24 * 60 * 60 * 1000) {
      return dt.toISOString();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Fetches real travel time matrix via Google Maps Routes API (`computeRouteMatrix`),
 * using `TRAFFIC_AWARE` when departure time is valid for traffic routing,
 * with deterministic Haversine + urban congestion fallback when unavailable.
 */
export async function computeTravelMatrix(
  origin: { lat: number; lng: number },
  places: PlaceRecord[],
  mode: TransportMode,
  travelDate?: string,
  startTime?: string
): Promise<TravelMatrixResult> {
  const nodes = [origin, ...places.map((p) => ({ lat: p.latitude, lng: p.longitude }))];
  const n = nodes.length;
  const startMins = startTime ? parseTimeToMinutes(startTime) : 9 * 60;

  const matrix: TravelEdge[][] = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) =>
      i === j
        ? { durationMins: 0, distanceKm: 0 }
        : estimateFallbackEdge(nodes[i], nodes[j], mode, startMins)
    )
  );

  const apiKey = process.env.GOOGLE_MAPS_SERVER_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY;
  if (!apiKey || n > 10) {
    return {
      matrix,
      routingSource: 'Haversine Urban Congestion Model (Time-of-Day Adjusted)',
    };
  }

  try {
    const waypoints = nodes.map((pt) => ({
      waypoint: { location: { latLng: { latitude: pt.lat, longitude: pt.lng } } },
    }));

    const travelMode =
      mode === 'TRANSIT'
        ? 'TRANSIT'
        : mode === 'WALK'
          ? 'WALK'
          : mode === 'TWO_WHEELER'
            ? 'TWO_WHEELER'
            : 'DRIVE';

    const departureIso =
      travelDate && startTime ? getDepartureIsoIfNearTerm(travelDate, startTime) : null;
    const useTrafficAware =
      (travelMode === 'DRIVE' || travelMode === 'TWO_WHEELER') && Boolean(departureIso);

    const requestBody: Record<string, unknown> = {
      origins: waypoints,
      destinations: waypoints,
      travelMode,
    };

    if (useTrafficAware && departureIso) {
      requestBody.routingPreference = 'TRAFFIC_AWARE';
      requestBody.departureTime = departureIso;
    } else if (travelMode === 'DRIVE' || travelMode === 'TWO_WHEELER') {
      requestBody.routingPreference = 'TRAFFIC_UNAWARE';
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    let res: Response;
    try {
      res = await fetch('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': apiKey,
          'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,status,condition',
        },
        body: JSON.stringify(requestBody),
      });
    } finally {
      clearTimeout(timeoutId);
    }

    if (!res.ok) {
      return {
        matrix,
        routingSource: 'Haversine Urban Congestion Model (Google Routes API fallback)',
      };
    }

    const elements = (await res.json()) as Array<{
      originIndex?: number;
      destinationIndex?: number;
      duration?: string;
      distanceMeters?: number;
      condition?: string;
    }>;

    let filled = 0;
    for (const el of elements) {
      const i = el.originIndex;
      const j = el.destinationIndex;
      if (
        typeof i === 'number' &&
        typeof j === 'number' &&
        i !== j &&
        el.condition === 'ROUTE_EXISTS' &&
        el.duration
      ) {
        const secs = Number(el.duration.replace('s', ''));
        if (!Number.isNaN(secs) && secs > 0) {
          matrix[i][j] = {
            durationMins: Math.max(2, Math.round(secs / 60)),
            distanceKm: Number(((el.distanceMeters ?? 0) / 1000).toFixed(2)),
          };
          filled++;
        }
      }
    }

    if (filled > 0) {
      return {
        matrix,
        routingSource: useTrafficAware
          ? 'Google Maps Routes API (Traffic-Aware Matrix)'
          : 'Google Maps Routes API (Live Distance Matrix)',
      };
    }
  } catch (error) {
    console.warn('Google Routes API matrix fallback:', error);
  }

  return {
    matrix,
    routingSource: 'Haversine Urban Congestion Model (Time-of-Day Adjusted)',
  };
}

function paceVisitFactor(pace: TravellerProfileInput['travelPace']): number {
  if (pace === 'relaxed') return 1.15;
  if (pace === 'fast') return 0.85;
  return 1.0;
}

export function computeSmartBudgetBreakdown(options: {
  routes: RouteAlternative[];
  profile: TravellerProfileInput;
}): SmartBudgetBreakdown {
  const { routes, profile } = options;
  const visitorType = profile.visitorType ?? 'indian';
  const travellers = profile.travellers ?? 1;
  const dayCount = Math.max(routes.length, 1);
  const days = routes.map((r) =>
    dayCost({
      ticketsPerPerson: r.stops.reduce((s, st) => s + st.entryFeeInr, 0),
      distanceKm: r.stops.reduce((s, st) => s + st.distanceFromPrevKm, 0) + r.returnDistanceKm,
      mode: profile.transportMode,
      travellers,
      availableHours: profile.availableHours,
    })
  );
  const sum = (key: keyof ReturnType<typeof dayCost>) => days.reduce((s, d) => s + d[key], 0);
  const totalEstimatedInr = sum('total');
  const budgetEnvelopeInr = profile.budgetInr * dayCount;

  return {
    visitorType,
    entryTicketsInr: sum('tickets'),
    localTransportInr: sum('transport'),
    mealsAndWaterInr: sum('meals'),
    contingencyBufferInr: sum('buffer'),
    totalEstimatedInr,
    budgetEnvelopeInr,
    withinBudget: totalEstimatedInr <= budgetEnvelopeInr,
    perDayAverageInr: Math.round(totalEstimatedInr / dayCount),
    notes: [
      `Estimate for ${travellers} traveller${travellers === 1 ? '' : 's'} using ${visitorType === 'foreign' ? 'foreign visitor' : 'Indian resident'} entry fees.`,
      `Meals and water are estimated at ₹${mealsPerPerson(profile.availableHours)} per person per day.`,
      'Includes a 10% buffer. Hotels and intercity tickets are not included.',
    ],
  };
}

/**
 * Optimization Layer — Constraint-Aware Mathematical Route Optimization Agent:
 * Deterministic Branch-and-Bound Orienteering Solver (VRPTW/TOPTW) with Time Windows,
 * Last-Entry Cutoffs, Optional Midday Break, Weather Suitability & Mandatory Return Journey.
 *
 * Weighted Multi-Objective Utility Function:
 *   Score = w1*Interest + w2*Popularity + w3*ReviewScore - w4*Crowd - w5*TravelTime + WeatherAdj
 */
export async function optimizeHeritageRoutes(options: {
  profile: TravellerProfileInput & { startLat: number; startLng: number };
  evidenceList: HybridRagEvidence[];
  weights: RouteWeights;
  reviewWeights: ReviewWeights;
  previouslyVisitedIds: number[];
  weatherForecast?: WeatherForecastDay | null;
  useCrowdAwareness?: boolean;
  useReviewScores?: boolean;
  useEwmaMemory?: boolean;
  /** Disable bound pruning (exhaustive search) - used by tests to prove optimality. */
  prune?: boolean;
}): Promise<{
  alternatives: RouteAlternative[];
  routingSource: string;
  searchStats?: { nodesExplored: number; branchesPruned: number };
}> {
  const {
    profile,
    evidenceList,
    weights,
    reviewWeights,
    previouslyVisitedIds,
    weatherForecast = null,
    useCrowdAwareness = true,
    useReviewScores = true,
    useEwmaMemory = true,
    prune = true,
  } = options;
  const travellers = profile.travellers ?? 1;

  const visitorType = profile.visitorType ?? 'indian';
  const weatherAware = profile.weatherAware !== false;
  const dateObj = new Date(`${profile.travelDate}T00:00:00`);
  const dayOfWeek = Number.isNaN(dateObj.getTime()) ? new Date().getDay() : dateObj.getDay();
  const startMins = parseTimeToMinutes(profile.startTime);
  const maxJourneyMins = Math.round(profile.availableHours * 60);
  const endDeadlineMins = startMins + maxJourneyMins;
  const visitedSet = new Set(previouslyVisitedIds);
  const excludedLower = new Set((profile.excludedAttractions ?? []).map((x) => x.toLowerCase()));

  // Filter out excluded or closed monuments on the chosen travel date
  const openEvidence = evidenceList.filter((ev) => {
    const p = ev.place;
    if (
      excludedLower.has(p.name.toLowerCase()) ||
      excludedLower.has(p.slug.toLowerCase()) ||
      Array.from(excludedLower).some((ex) => p.name.toLowerCase().includes(ex))
    ) {
      return false;
    }
    const dayWindow = p.openingHours.find((h) => h.dayOfWeek === dayOfWeek);
    return dayWindow ? dayWindow.isOpen : true;
  });

  const preferredLower = (profile.preferredAttractions ?? [])
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const isPreferredPlace = (p: PlaceRecord) =>
    preferredLower.some(
      (pref) =>
        p.name.toLowerCase() === pref ||
        p.name.toLowerCase().includes(pref) ||
        pref.includes(p.name.toLowerCase().split('(')[0].trim())
    );

  const prioritizedEvidence = [
    ...openEvidence.filter((ev) => isPreferredPlace(ev.place)),
    ...openEvidence.filter((ev) => !isPreferredPlace(ev.place)),
  ];

  const candidates = prioritizedEvidence.slice(0, 8);
  if (candidates.length === 0) {
    return {
      alternatives: [],
      routingSource: 'No open attractions matched the selected date and filters.',
    };
  }

  const candidatePlaces = candidates.map((c) => c.place);

  // Check if this is a long-distance intercity/cross-state trip where daily round-trip commute
  // back to the origin city is physically impossible within availableHours.
  const minStraightKm = Math.min(
    ...candidatePlaces.map((p) => haversineKm(profile.startLat, profile.startLng, p.latitude, p.longitude))
  );
  const estIntercityOneWayEdge = estimateFallbackEdge(
    { lat: profile.startLat, lng: profile.startLng },
    { lat: candidatePlaces[0].latitude, lng: candidatePlaces[0].longitude },
    profile.transportMode,
    startMins
  );
  const isLongDistanceIntercity =
    minStraightKm > 150 && estIntercityOneWayEdge.durationMins * 2 + 75 > maxJourneyMins;

  // For long-distance cross-state trips (e.g., Delhi -> Goa or Delhi -> Munnar),
  // anchor the local sightseeing loop at the requested target city center (not the whole-state centroid)
  // and report the intercity transfer leg transparently.
  const targetCityLower = profile.city.toLowerCase();
  const primarySegmentLower = targetCityLower.split(',')[0].trim();
  const primaryCityMatches = candidatePlaces.filter(
    (p) =>
      p.city.toLowerCase() === primarySegmentLower ||
      p.city.toLowerCase().includes(primarySegmentLower) ||
      p.state.toLowerCase() === primarySegmentLower ||
      p.name.toLowerCase().includes(primarySegmentLower)
  );
  const anchorPool = primaryCityMatches.length > 0 ? primaryCityMatches : [candidatePlaces[0]];
  const anchorLat =
    anchorPool.reduce((acc, p) => acc + p.latitude, 0) / anchorPool.length;
  const anchorLng =
    anchorPool.reduce((acc, p) => acc + p.longitude, 0) / anchorPool.length;

  const loopOrigin = isLongDistanceIntercity
    ? {
        lat: Number((anchorLat + (anchorPool.length === 1 ? 0.008 : 0)).toFixed(5)),
        lng: Number((anchorLng + (anchorPool.length === 1 ? 0.008 : 0)).toFixed(5)),
      }
    : { lat: profile.startLat, lng: profile.startLng };

  const intercityTransferNote = isLongDistanceIntercity
    ? ` Intercity origin (${profile.startingLocation}) is ~${Math.round(estIntercityOneWayEdge.distanceKm)} km (~${Math.round(estIntercityOneWayEdge.durationMins / 60)}h ${estIntercityOneWayEdge.durationMins % 60}m by road) from ${profile.city}; local sightseeing loop is anchored at ${profile.city} center after arrival.`
    : minStraightKm > 35
      ? ` Includes regional/intercity round-trip transfer (~${Math.round(minStraightKm * 1.22)} km each way from ${profile.startingLocation}).`
      : '';

  const { matrix, routingSource } = await computeTravelMatrix(
    loopOrigin,
    candidatePlaces,
    profile.transportMode,
    profile.travelDate,
    profile.startTime
  );

  // Precompute hourly crowd predictions in parallel for every candidate
  const crowdCache = new Map<string, CrowdPredictionData>();
  const crowdTasks: Array<Promise<void>> = [];
  const ewmaMap = useEwmaMemory
    ? await loadEwmaMap(candidatePlaces.map((p) => p.id), dayOfWeek)
    : undefined;
  for (const place of candidatePlaces) {
    for (let h = 6; h <= 20; h++) {
      crowdTasks.push(
        predictCrowdForSlot({
          place,
          dayOfWeek,
          hourOfDay: h,
          travelDate: profile.travelDate,
          useEwmaMemory,
          ewmaMap,
          persistLog: false,
        }).then((pred) => {
          crowdCache.set(`${place.id}:${h}`, pred);
        })
      );
    }
  }
  await Promise.all(crowdTasks);


  const getCrowd = (placeId: number, minsFromMidnight: number): CrowdPredictionData => {
    const hr = Math.max(6, Math.min(20, Math.floor(minsFromMidnight / 60)));
    return crowdCache.get(`${placeId}:${hr}`)!;
  };

  const getTicketFee = (place: PlaceRecord): number =>
    visitorType === 'foreign' ? place.foreignEntryFeeInr : place.entryFeeInr;

  const getReviewScore = (place: PlaceRecord): number =>
    computeVisitorExperienceScore(place, reviewWeights, useReviewScores);

  const interestOf = (ev: HybridRagEvidence) =>
    Math.max(0.1, Math.min(1, ev.fusedScore - (visitedSet.has(ev.place.id) ? 0.14 : 0)));
  const STOP_BONUS = 0.14;
  const PREFERRED_BONUS = 2.5;
  const MAX_WEATHER_BONUS = 0.08;

  /** Timeline for a visiting order; null if any stop breaks opening-hour rules. */
  const simulate = (
    indices: number[], // 1-based into matrix (index i corresponds to candidates[i - 1])
    activeWeights: RouteWeights
  ) => {
    if (indices.length === 0) return null;

    const visitMultiplier = paceVisitFactor(profile.travelPace);
    const allowLunchBreak = profile.availableHours >= 6;
    let lunchBreakTaken = false;

    let currentMins = startMins;
    let prevNodeIdx = 0;
    let totalTravelMins = 0;
    let totalDistanceKm = 0;
    let totalVisitMins = 0;
    let totalWaitMins = 0;
    let totalTicketInr = 0;
    let sumCrowd = 0;
    let sumInterest = 0;
    let totalUtility = 0;

    const stops: PlannedStop[] = [];

    for (let order = 0; order < indices.length; order++) {
      const nodeIdx = indices[order];
      const ev = candidates[nodeIdx - 1];
      const place = ev.place;
      const edge = matrix[prevNodeIdx][nodeIdx];

      // Insert deterministic 35-min midday lunch/rest buffer once if crossing 12:30-14:00 on >=6h trips
      if (allowLunchBreak && !lunchBreakTaken && order > 0 && currentMins >= 12 * 60 + 15 && currentMins <= 13 * 60 + 45) {
        currentMins += 35;
        lunchBreakTaken = true;
      }

      let arrival = currentMins + edge.durationMins;
      const dayWin = place.openingHours.find((h) => h.dayOfWeek === dayOfWeek);
      const openM = dayWin?.openMinutes ?? 9 * 60;
      const closeM = dayWin?.closeMinutes ?? 18 * 60;

      // Wait if arriving before opening (max 25 mins waiting allowed)
      if (arrival < openM) {
        if (openM - arrival > 25) return null;
        arrival = openM;
      }

      // Enforce last-entry cutoff: must arrive at least 30 mins before closing
      const lastEntryCutoff = Math.max(openM, closeM - 30);
      if (arrival > lastEntryCutoff) {
        return null;
      }

      const crowdPred = getCrowd(place.id, arrival);
      const waitMins = useCrowdAwareness ? crowdPred.estimatedWaitMins : 8;
      const visitMins = Math.max(30, Math.round(place.estimatedVisitMins * visitMultiplier));
      const departure = arrival + waitMins + visitMins;

      // Strictly respect monument closing time
      if (departure > closeM) {
        return null;
      }

      const ticketFee = getTicketFee(place);
      const reviewScore = getReviewScore(place);
      const interestScore = interestOf(ev);
      const crowdPenalty = useCrowdAwareness ? crowdPred.crowdNumeric : 0;
      const travelPenalty = Math.min(1, edge.durationMins / 75);

      const arrivalHour = Math.floor(arrival / 60);
      const weatherEval = weatherAware
        ? evaluateWeatherStopAdjustment(place, arrivalHour, weatherForecast)
        : { adjustment: 0, suitabilityNote: 'Weather-aware adjustment disabled by user.' };

      const preferredBonus = isPreferredPlace(place) ? PREFERRED_BONUS : 0;

      const stopUtility =
        activeWeights.interest * interestScore +
        activeWeights.popularity * place.popularityScore +
        activeWeights.reviewScore * reviewScore -
        activeWeights.crowd * crowdPenalty -
        activeWeights.travelTime * travelPenalty +
        weatherEval.adjustment +
        preferredBonus;

      totalUtility += stopUtility;
      totalTravelMins += edge.durationMins;
      totalDistanceKm += edge.distanceKm;
      totalVisitMins += visitMins;
      totalWaitMins += waitMins;
      totalTicketInr += ticketFee;
      sumCrowd += crowdPred.crowdNumeric;
      sumInterest += interestScore;

      stops.push({
        placeId: place.id,
        slug: place.slug,
        name: place.name,
        city: place.city,
        state: place.state,
        category: place.category,
        description: place.description,
        imageUrl: place.imageUrl,
        accentTheme: place.accentTheme,
        latitude: place.latitude,
        longitude: place.longitude,
        address: place.address,
        unescoSite: place.unescoSite,
        verifiedRating: place.verifiedRating,
        ratingSource: place.ratingSource,
        openingHoursLabel: `${formatMinutesToTime(openM)} – ${formatMinutesToTime(closeM)}`,
        visitOrder: order + 1,
        arrivalTime: formatMinutesToTime(arrival),
        departureTime: formatMinutesToTime(departure),
        arrivalMinutes: arrival,
        departureMinutes: departure,
        travelFromPrevMins: edge.durationMins,
        distanceFromPrevKm: edge.distanceKm,
        visitDurationMins: visitMins,
        estimatedWaitMins: waitMins,
        crowdLevel: crowdPred.crowdLevel,
        predictedOccupancyPct: crowdPred.predictedOccupancyPct,
        crowdDataSource: crowdPred.dataSource,
        crowdProvenanceTag: crowdPred.provenanceTag,
        crowdConfidence: crowdPred.confidence,
        entryFeeInr: ticketFee,
        reviewScore: Number(reviewScore.toFixed(3)),
        interestMatchScore: Number(interestScore.toFixed(3)),
        popularityScore: place.popularityScore,
        stopScore: Number(stopUtility.toFixed(3)),
        weatherSuitabilityNote: weatherEval.suitabilityNote,
        explanation: `Matched ${ev.matchedTerms.slice(0, 3).join(', ') || place.category}; review score ${(reviewScore * 100).toFixed(0)}%, predicted ${crowdPred.crowdLevel.toLowerCase()} crowd (~${waitMins}m wait) at ${formatMinutesToTime(arrival)}.`,
      });

      currentMins = departure;
      prevNodeIdx = nodeIdx;
    }

    return {
      stops,
      totalUtility,
      totalTravelMins,
      totalDistanceKm,
      totalVisitMins,
      totalWaitMins,
      totalTicketInr,
      sumCrowd,
      sumInterest,
      currentMins,
      lastNode: prevNodeIdx,
      lunchBreakTaken,
    };
  };

  /** Adds the mandatory return leg and checks the time and budget constraints. */
  const finalize = (
    sim: NonNullable<ReturnType<typeof simulate>>,
    activeWeights: RouteWeights,
    strategyId: string,
    strategyLabel: string,
    strategyDescription: string
  ): RouteAlternative | null => {
    const { stops } = sim;
    const returnEdge = matrix[sim.lastNode][0];
    const returnArrival = sim.currentMins + returnEdge.durationMins;
    const totalJourneyMins = returnArrival - startMins;
    if (returnArrival > endDeadlineMins || totalJourneyMins > maxJourneyMins) return null;

    const totalDistanceKm = sim.totalDistanceKm + returnEdge.distanceKm;
    const cost = dayCost({
      ticketsPerPerson: sim.totalTicketInr,
      distanceKm: totalDistanceKm,
      mode: profile.transportMode,
      travellers,
      availableHours: profile.availableHours,
    });
    if (cost.total > profile.budgetInr) return null;

    const avgCrowd = sim.sumCrowd / stops.length;
    const preferenceMatchPct = Math.round((sim.sumInterest / stops.length) * 100);
    const returnPenalty = activeWeights.travelTime * Math.min(1, returnEdge.durationMins / 75);
    const finalScore = sim.totalUtility - returnPenalty + stops.length * STOP_BONUS;

    return {
      id: strategyId,
      strategyLabel,
      strategyDescription,
      stops,
      totalScore: Number(finalScore.toFixed(3)),
      totalJourneyMins,
      totalTravelMins: sim.totalTravelMins + returnEdge.durationMins,
      totalVisitMins: sim.totalVisitMins,
      totalWaitMins: sim.totalWaitMins,
      returnTravelMins: returnEdge.durationMins,
      returnDistanceKm: returnEdge.distanceKm,
      returnArrivalTime: formatMinutesToTime(returnArrival),
      estimatedTransportCostInr: cost.transport,
      estimatedTicketCostInr: cost.tickets,
      estimatedBudgetInr: cost.total,
      attractionCount: stops.length,
      avgCrowdIndex: Number(avgCrowd.toFixed(3)),
      crowdExposureLabel: classifyCrowdLevel(avgCrowd),
      preferenceMatchPct: Math.min(100, Math.max(0, preferenceMatchPct)),
      feasible: true,
      lunchBreakIncluded: sim.lunchBreakTaken,
      solverNotes: `Branch-and-Bound search (opening hours, 30 min last-entry cutoff${sim.lunchBreakTaken ? ', 35 min midday break' : ''}, return to start).${intercityTransferNote}`,
      effectiveOriginName: isLongDistanceIntercity
        ? `${anchorPool[0].city} Central Hub`
        : profile.startingLocation,
      effectiveOriginLat: loopOrigin.lat,
      effectiveOriginLng: loopOrigin.lng,
    };
  };

  // Depth-first Branch-and-Bound over visiting orders.
  const maxStops = Math.min(
    candidates.length,
    profile.availableHours >= 8 ? 5 : profile.availableHours >= 5 ? 4 : 3
  );
  const searchStats = { nodesExplored: 0, branchesPruned: 0 };

  const solve = (
    w: RouteWeights,
    id: string,
    label: string,
    desc: string,
    depthLimit = maxStops
  ): RouteAlternative | null => {
    let best: RouteAlternative | null = null;
    let bestScore = -Infinity;

    // Optimistic (never under-estimating) gain of adding candidate i to any route:
    // best weather bonus, lowest possible crowd penalty and zero travel penalty.
    const gain = candidates.map((ev) =>
      Math.max(
        0,
        w.interest * interestOf(ev) +
          w.popularity * ev.place.popularityScore +
          w.reviewScore * getReviewScore(ev.place) -
          w.crowd * (useCrowdAwareness ? 0.08 : 0) +
          MAX_WEATHER_BONUS +
          (isPreferredPlace(ev.place) ? PREFERRED_BONUS : 0) +
          STOP_BONUS
      )
    );

    // Cheapest possible minutes each candidate can add (shortest way in, shortest visit, no queue).
    const minMinutes = candidates.map((ev, i) => {
      const travel = Math.min(...matrix.map((row, from) => (from === i + 1 ? Infinity : row[i + 1].durationMins)));
      const visit = Math.max(30, Math.round(ev.place.estimatedVisitMins * paceVisitFactor(profile.travelPace)));
      return travel + visit;
    });

    /** How many more stops could possibly fit in the time left (never an under-estimate). */
    const stopsThatFit = (usedMask: number, minutesLeft: number) => {
      let count = 0;
      for (const mins of minMinutes.filter((_, i) => !(usedMask & (1 << (i + 1)))).sort((a, b) => a - b)) {
        if (mins > minutesLeft) break;
        minutesLeft -= mins;
        count++;
      }
      return count;
    };

    // Visiting promising candidates first finds a strong incumbent early, so more is pruned.
    const order = candidates.map((_, i) => i + 1).sort((a, b) => gain[b - 1] - gain[a - 1]);

    const dfs = (path: number[], usedMask: number) => {
      searchStats.nodesExplored++;
      let sim: ReturnType<typeof simulate> = null;
      if (path.length > 0) {
        sim = simulate(path, w);
        // A prefix that breaks a time window cannot be repaired by appending stops.
        if (!sim || sim.currentMins > endDeadlineMins) return;
        const route = finalize(sim, w, id, label, desc);
        if (route && route.totalScore > bestScore) {
          best = route;
          bestScore = route.totalScore;
        }
      }
      if (path.length >= depthLimit) return;

      if (prune) {
        const remaining = gain
          .filter((_, i) => !(usedMask & (1 << (i + 1))))
          .sort((a, b) => b - a)
          .slice(
            0,
            Math.min(depthLimit - path.length, stopsThatFit(usedMask, endDeadlineMins - (sim?.currentMins ?? startMins)))
          )
          .reduce((s, g) => s + g, 0);
        const upperBound =
          (sim ? sim.totalUtility + path.length * STOP_BONUS : 0) + remaining;
        if (upperBound + 0.001 <= bestScore) {
          searchStats.branchesPruned++;
          return;
        }
      }

      for (const next of order) {
        if (usedMask & (1 << next)) continue;
        const ticketsSoFar = (sim?.totalTicketInr ?? 0) + getTicketFee(candidates[next - 1].place);
        const minCost =
          (ticketsSoFar + mealsPerPerson(profile.availableHours)) * travellers * 1.1;
        if (minCost > profile.budgetInr + 1) continue;
        dfs([...path, next], usedMask | (1 << next));
      }
    };

    dfs([], 0);
    return best;
  };

  const strategies: Array<{
    id: string;
    label: string;
    desc: string;
    w: RouteWeights;
  }> = [
    {
      id: 'route-balanced',
      label: 'Best match',
      desc: 'Maximizes the full multi-objective score across interests, reviews, crowd comfort, weather suitability, and transit.',
      w: weights,
    },
    {
      id: 'route-low-crowd',
      label: 'Fewer crowds',
      desc: 'Heavily penalizes peak-hour queues and prioritizes serene heritage time slots.',
      w: {
        interest: 0.32,
        popularity: 0.08,
        reviewScore: 0.18,
        crowd: 0.3,
        travelTime: 0.12,
      },
    },
    {
      id: 'route-fast-transit',
      label: 'Less travel',
      desc: 'Minimizes road distance, rush-hour exposure, and return journey overhead.',
      w: {
        interest: 0.32,
        popularity: 0.12,
        reviewScore: 0.14,
        crowd: 0.12,
        travelTime: 0.3,
      },
    },
    {
      id: 'route-top-heritage',
      label: 'Top rated',
      desc: 'Prioritizes UNESCO landmarks and highest aspect-based visitor review satisfaction.',
      w: {
        interest: 0.35,
        popularity: 0.25,
        reviewScore: 0.24,
        crowd: 0.08,
        travelTime: 0.08,
      },
    },
  ];

  const foundRoutes: RouteAlternative[] = [];
  const seenSignatures = new Set<string>();

  for (const s of strategies) {
    const route = solve(s.w, s.id, s.label, s.desc);
    if (!route) continue;
    const signature = route.stops.map((st) => st.placeId).join('-');
    // The user's own weighting and an explicit low-crowd route are always kept.
    if (seenSignatures.has(signature) && s.id !== 'route-low-crowd') continue;
    seenSignatures.add(signature);
    foundRoutes.push(route);
  }

  return { alternatives: foundRoutes, routingSource, searchStats };
}

/**
 * Deterministic route selector owned strictly by the mathematical optimizer.
 * Honors an explicit low-crowd preference; otherwise selects the highest-utility
 * feasible Branch-and-Bound route. The LLM (Groq) NEVER performs route selection.
 */
export function selectBestFeasibleRoute(
  alternatives: RouteAlternative[],
  profile: Pick<TravellerProfileInput, 'crowdTolerance'>
): RouteAlternative {
  if (alternatives.length === 0) {
    throw new Error('No feasible routes returned by the Branch-and-Bound optimizer.');
  }
  // Scores from different weightings are not comparable, so selection is by strategy:
  // the low-crowd solve when requested, otherwise the solve with the traveller's weights.
  const wanted = profile.crowdTolerance === 'low' ? 'route-low-crowd' : 'route-balanced';
  return alternatives.find((a) => a.id === wanted) ?? alternatives[0];
}


// --- Integrated Weather Context (Open-Meteo Live Meteorological Forecast) ---

interface CachedWeather {
  expiresAt: number;
  byDate: Map<string, WeatherForecastDay>;
}

const weatherCache = new Map<string, CachedWeather>();

function isValidIndiaCoord(lat?: number, lng?: number): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 6.0 &&
    lat <= 37.5 &&
    lng >= 68.0 &&
    lng <= 97.5
  );
}

function resolveIndiaWeatherCoords(
  city: string,
  lat?: number,
  lng?: number
): { lat: number; lng: number } {
  if (isValidIndiaCoord(lat, lng)) {
    return { lat, lng: lng! };
  }
  const q = city.trim().toLowerCase();

  const hubMatch = PAN_INDIA_STARTING_HUBS.find(
    (h) => h.city.toLowerCase() === q || h.name.toLowerCase().includes(q)
  );
  if (hubMatch) return { lat: hubMatch.lat, lng: hubMatch.lng };

  const placeMatch =
    PAN_INDIA_DESTINATIONS.find(
      (p) =>
        p.city.toLowerCase() === q ||
        p.name.toLowerCase().includes(q) ||
        p.state.toLowerCase() === q
    ) ??
    INDIAN_HERITAGE_SEED.find(
      (p) => p.city.toLowerCase() === q || p.name.toLowerCase().includes(q)
    );
  if (placeMatch) return { lat: placeMatch.latitude, lng: placeMatch.longitude };

  const stateMatch = INDIAN_STATES_AND_UTS.find(
    (s) => s.name.toLowerCase() === q || s.capitalOrHub.toLowerCase() === q
  );
  if (stateMatch) return { lat: stateMatch.lat, lng: stateMatch.lng };

  return { lat: 28.6139, lng: 77.209 };
}

function decodeWmoWeatherCode(code: number): string {
  if (code === 0) return 'Clear Sky';
  if (code === 1 || code === 2) return 'Partly Cloudy';
  if (code === 3) return 'Overcast';
  if (code === 45 || code === 48) return 'Fog / Mist';
  if (code >= 51 && code <= 57) return 'Light Drizzle';
  if (code >= 61 && code <= 65) return 'Rain';
  if (code >= 66 && code <= 67) return 'Freezing Rain';
  if (code >= 71 && code <= 77) return 'Snowfall';
  if (code >= 80 && code <= 82) return 'Rain Showers';
  if (code >= 85 && code <= 86) return 'Snow Showers';
  if (code >= 95) return 'Thunderstorm';
  return 'Partly Cloudy';
}

function classifyWeatherRisk(
  tempMaxC: number,
  tempMinC: number,
  precipPct: number,
  code: number
): { riskLevel: 'favorable' | 'caution' | 'adverse'; advisory: string } {
  if (code >= 95 || precipPct >= 65 || (code >= 61 && code <= 82)) {
    return {
      riskLevel: 'adverse',
      advisory: `High rain/storm probability (${precipPct}%). Prioritize sheltered temples, museums, palaces, or caves and carry rain protection.`,
    };
  }
  if (code >= 71 && code <= 86) {
    return {
      riskLevel: 'adverse',
      advisory: `Snowfall / high-altitude winter advisory (${Math.round(tempMinC)}°C to ${Math.round(tempMaxC)}°C). Carry thermal layers and verify mountain road/pass clearance.`,
    };
  }
  if (tempMaxC >= 39) {
    return {
      riskLevel: 'adverse',
      advisory: `Extreme afternoon heat forecast (${Math.round(tempMaxC)}°C). Schedule open-air monuments, forts, or beaches before 11:00 AM and move indoors midday.`,
    };
  }
  if (tempMinC <= 2) {
    return {
      riskLevel: 'caution',
      advisory: `Cold mountain morning forecast (${Math.round(tempMinC)}°C min, ${Math.round(tempMaxC)}°C max). Plan warm layers and mid-morning departures for exposed viewpoints.`,
    };
  }
  if (tempMaxC >= 34 || precipPct >= 35 || code === 45 || code === 48) {
    const reason =
      code === 45 || code === 48
        ? 'Morning fog/mist may reduce early sunrise visibility.'
        : precipPct >= 35
          ? `Moderate chance of light showers (${precipPct}%).`
          : `Warm midday conditions (${Math.round(tempMaxC)}°C).`;
    return {
      riskLevel: 'caution',
      advisory: `${reason} Morning outdoor stops and shaded midday breaks are recommended.`,
    };
  }
  return {
    riskLevel: 'favorable',
    advisory: `Comfortable sightseeing weather (${Math.round(tempMinC)}°C–${Math.round(tempMaxC)}°C, ${precipPct}% rain probability).`,
  };
}

async function fetchForecastMapByCoords(
  city: string,
  lat: number,
  lng: number
): Promise<Map<string, WeatherForecastDay>> {
  const cacheKey = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const cached = weatherCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.byDate;
  }

  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max&hourly=temperature_2m,precipitation_probability,weather_code&timezone=Asia%2FKolkata&forecast_days=14`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);

  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      return new Map();
    }
    const json = (await res.json()) as {
      daily?: {
        time?: string[];
        weather_code?: number[];
        temperature_2m_max?: number[];
        temperature_2m_min?: number[];
        precipitation_probability_max?: number[];
      };
      hourly?: {
        time?: string[];
        temperature_2m?: number[];
        precipitation_probability?: number[];
        weather_code?: number[];
      };
    };

    const byDate = new Map<string, WeatherForecastDay>();
    const dates = json.daily?.time ?? [];
    const fetchedAt = new Date().toISOString();

    for (let i = 0; i < dates.length; i++) {
      const dateStr = dates[i];
      const code = Number(json.daily?.weather_code?.[i] ?? 0);
      const tempMaxC = Number(json.daily?.temperature_2m_max?.[i] ?? 28);
      const tempMinC = Number(json.daily?.temperature_2m_min?.[i] ?? 16);
      const precipMax = Number(json.daily?.precipitation_probability_max?.[i] ?? 0);
      const { riskLevel, advisory } = classifyWeatherRisk(tempMaxC, tempMinC, precipMax, code);

      const hourly: WeatherForecastDay['hourly'] = [];
      const hTimes = json.hourly?.time ?? [];
      for (let h = 0; h < hTimes.length; h++) {
        const t = hTimes[h];
        if (!t.startsWith(`${dateStr}T`)) continue;
        const hourNum = Number(t.slice(11, 13));
        if (hourNum < 6 || hourNum > 20) continue;
        const hCode = Number(json.hourly?.weather_code?.[h] ?? code);
        hourly.push({
          hour: hourNum,
          tempC: Number((json.hourly?.temperature_2m?.[h] ?? tempMaxC).toFixed(1)),
          precipProbabilityPct: Number(json.hourly?.precipitation_probability?.[h] ?? precipMax),
          weatherCode: hCode,
          conditionLabel: decodeWmoWeatherCode(hCode),
        });
      }

      byDate.set(dateStr, {
        date: dateStr,
        city,
        weatherCode: code,
        conditionLabel: decodeWmoWeatherCode(code),
        tempMaxC: Number(tempMaxC.toFixed(1)),
        tempMinC: Number(tempMinC.toFixed(1)),
        precipProbabilityMaxPct: Math.round(precipMax),
        riskLevel,
        advisory,
        hourly,
        source: 'Open-Meteo Live Meteorological Forecast (api.open-meteo.com)',
        fetchedAt,
      });
    }

    weatherCache.set(cacheKey, { expiresAt: Date.now() + 30 * 60 * 1000, byDate });
    return byDate;
  } catch (error) {
    console.warn('Open-Meteo weather fetch unavailable:', error instanceof Error ? error.message : error);
    return new Map();
  } finally {
    clearTimeout(timer);
  }
}

export async function getWeatherForecastForDate(
  city: string,
  travelDate: string,
  lat?: number,
  lng?: number
): Promise<WeatherForecastDay | null> {
  const coords = resolveIndiaWeatherCoords(city, lat, lng);
  const map = await fetchForecastMapByCoords(city, coords.lat, coords.lng);
  const entry = map.get(travelDate);
  if (!entry) return null;
  return { ...entry, city };
}

/**
 * Classifies whether a destination has significant indoor/sheltered halls or galleries
 * vs predominantly open-air terrain (beaches, waterfalls, viewpoints, safaris, gardens).
 */
function isShelteredSite(place: PlaceRecord): boolean {
  const lower = `${place.slug} ${place.category} ${place.tourismCategory} ${place.tags.join(' ')}`.toLowerCase();
  if (
    lower.includes('beach') ||
    lower.includes('waterfall') ||
    lower.includes('safari') ||
    lower.includes('wildlife') ||
    lower.includes('lake') ||
    lower.includes('valley') ||
    lower.includes('pass') ||
    lower.includes('desert') ||
    lower.includes('backwater')
  ) {
    return false;
  }
  return (
    lower.includes('museum') ||
    lower.includes('palace') ||
    lower.includes('temple') ||
    lower.includes('cave') ||
    lower.includes('monastery') ||
    lower.includes('church') ||
    lower.includes('memorial') ||
    lower.includes('red-fort') ||
    lower.includes('agra-fort') ||
    lower.includes('itimad') ||
    lower.includes('hawa-mahal') ||
    lower.includes('city-palace')
  );
}

/**
 * Deterministic weather suitability penalty/bonus used by the route optimizer
 * when weatherAware optimization is enabled.
 */
export function evaluateWeatherStopAdjustment(
  place: PlaceRecord,
  arrivalHour: number,
  forecast: WeatherForecastDay | null
): { adjustment: number; suitabilityNote: string } {
  if (!forecast) {
    return {
      adjustment: 0,
      suitabilityNote: 'No weather forecast available for this date.',
    };
  }

  const slot =
    forecast.hourly.find((h) => h.hour === arrivalHour) ??
    forecast.hourly[Math.min(Math.max(arrivalHour - 6, 0), Math.max(forecast.hourly.length - 1, 0))];

  const tempC = slot?.tempC ?? forecast.tempMaxC;
  const precipPct = slot?.precipProbabilityPct ?? forecast.precipProbabilityMaxPct;
  const sheltered = isShelteredSite(place);

  // Rain / storm impact
  if (precipPct >= 55 || (slot && slot.weatherCode >= 61 && slot.weatherCode <= 82)) {
    if (sheltered) {
      return {
        adjustment: 0.08,
        suitabilityNote: `Sheltered galleries/halls well-suited for ${precipPct}% rain forecast (${Math.round(tempC)}°C).`,
      };
    }
    return {
      adjustment: -0.22,
      suitabilityNote: `Exposed outdoor terrain during ${precipPct}% rain risk — carry rain gear or prioritize sheltered stops.`,
    };
  }

  // High heat impact (11:00–16:00)
  if (tempC >= 37 && arrivalHour >= 11 && arrivalHour <= 16) {
    if (sheltered) {
      return {
        adjustment: 0.06,
        suitabilityNote: `Good midday heat shelter (${Math.round(tempC)}°C forecast) with indoor halls/shaded arcades.`,
      };
    }
    return {
      adjustment: -0.16,
      suitabilityNote: `High afternoon heat (${Math.round(tempC)}°C) across open grounds; hydrate and wear sun protection.`,
    };
  }

  // Morning cool bonus for open-air sites
  if (!sheltered && arrivalHour <= 10 && tempC <= 31 && tempC >= 8) {
    return {
      adjustment: 0.05,
      suitabilityNote: `Ideal morning weather (${Math.round(tempC)}°C, ${slot?.conditionLabel ?? forecast.conditionLabel}) for outdoor exploration.`,
    };
  }

  return {
    adjustment: 0,
    suitabilityNote: `${slot?.conditionLabel ?? forecast.conditionLabel} · ${Math.round(tempC)}°C (${precipPct}% rain chance).`,
  };
}
