import { parseTimeToMinutes } from './routeOptimizer.ts';
import type {
  PlaceRecord,
  RouteAlternative,
  TravellerProfileInput,
  ValidationCheckItem,
  ValidationReport,
} from '../../shared/types.ts';

/**
 * Decision & Verification Layer — Independent Deterministic Validation Module
 * Strictly verifies every itinerary against verified database facts and hard constraints:
 *  1) Verified PostgreSQL destination grounding (zero hallucinations)
 *  2) Opening hours & weekly closure compliance
 *  3) Last-entry ticket cutoff compliance (at least 25 mins before closing)
 *  4) Non-overlapping schedule & transit buffers
 *  5) Return-to-origin journey & time budget limit
 *  6) Monetary budget envelope (Indian or International ticket tariff)
 */
export function validateItinerary(options: {
  route: RouteAlternative;
  profile: TravellerProfileInput;
  verifiedPlaces: PlaceRecord[];
}): ValidationReport {
  const { route, profile, verifiedPlaces } = options;
  const placeMap = new Map(verifiedPlaces.map((p) => [p.id, p]));
  const dateObj = new Date(`${profile.travelDate}T00:00:00`);
  const dayOfWeek = Number.isNaN(dateObj.getTime()) ? new Date().getDay() : dateObj.getDay();
  const startMins = parseTimeToMinutes(profile.startTime);
  const maxAllowedMins = Math.round(profile.availableHours * 60);

  const checks: ValidationCheckItem[] = [];
  const violations: string[] = [];

  // 1. Database existence check (Zero hallucinated / invented places)
  const unknownStops = route.stops.filter((s) => !placeMap.has(s.placeId));
  checks.push({
    rule: 'Verified Destination Grounding',
    passed: unknownStops.length === 0 && route.stops.length > 0,
    detail:
      unknownStops.length === 0 && route.stops.length > 0
        ? `All ${route.stops.length} attractions exist in the destination catalogue.`
        : `Found ${unknownStops.length} unverified or empty destinations.`,
  });
  if (unknownStops.length > 0 || route.stops.length === 0) {
    violations.push('Itinerary contains unverified or missing destinations.');
  }

  // 2. Opening hours, weekly closures & last-entry cutoff compliance
  const hoursViolations: string[] = [];
  const cutoffViolations: string[] = [];
  for (const stop of route.stops) {
    const dbPlace = placeMap.get(stop.placeId);
    if (!dbPlace) continue;
    const dayWindow = dbPlace.openingHours.find((h) => h.dayOfWeek === dayOfWeek);
    if (dayWindow && !dayWindow.isOpen) {
      hoursViolations.push(`${stop.name} is closed on the selected day.`);
    } else if (dayWindow) {
      if (stop.arrivalMinutes < dayWindow.openMinutes) {
        hoursViolations.push(`${stop.name} arrival (${stop.arrivalTime}) is before opening.`);
      }
      if (stop.departureMinutes > dayWindow.closeMinutes) {
        hoursViolations.push(`${stop.name} departure (${stop.departureTime}) exceeds closing time.`);
      }
      if (stop.arrivalMinutes > dayWindow.closeMinutes - 25) {
        cutoffViolations.push(`${stop.name} arrives past the 25-minute last-entry ticket cutoff.`);
      }
    }
  }
  checks.push({
    rule: 'Opening Hours & Weekly Closure Constraints',
    passed: hoursViolations.length === 0,
    detail:
      hoursViolations.length === 0
        ? 'Every attraction is scheduled strictly within its open operating window.'
        : hoursViolations.join(' '),
  });
  violations.push(...hoursViolations);

  checks.push({
    rule: 'Last-Entry Ticket Cutoff Compliance',
    passed: cutoffViolations.length === 0,
    detail:
      cutoffViolations.length === 0
        ? 'All monument arrivals clear the 25-minute pre-closing entry cutoff.'
        : cutoffViolations.join(' '),
  });
  violations.push(...cutoffViolations);

  // 3. Non-overlapping timeline & valid travel/visit durations
  const overlapIssues: string[] = [];
  let prevDeparture = startMins;
  for (const stop of route.stops) {
    if (stop.visitDurationMins <= 0) {
      overlapIssues.push(`${stop.name} has invalid visit duration.`);
    }
    if (stop.travelFromPrevMins < 0) {
      overlapIssues.push(`${stop.name} has negative travel duration.`);
    }
    if (stop.arrivalMinutes < prevDeparture + stop.travelFromPrevMins - 1) {
      overlapIssues.push(`Timeline overlap detected before ${stop.name}.`);
    }
    if (stop.departureMinutes < stop.arrivalMinutes + stop.visitDurationMins) {
      overlapIssues.push(`Visit + wait duration undercounted at ${stop.name}.`);
    }
    prevDeparture = stop.departureMinutes;
  }
  checks.push({
    rule: 'Non-Overlapping Schedule & Transit Buffers',
    passed: overlapIssues.length === 0,
    detail:
      overlapIssues.length === 0
        ? `All transit legs, queue buffers${route.lunchBreakIncluded ? ', midday rest break,' : ''} and visits follow a valid sequence.`
        : overlapIssues.join(' '),
  });
  violations.push(...overlapIssues);

  // 4. Total trip duration including return journey
  const returnIncluded = route.returnTravelMins > 0 && Boolean(route.returnArrivalTime);
  const withinTimeBudget = route.totalJourneyMins <= maxAllowedMins + 2;
  checks.push({
    rule: 'Return Journey & Time Budget Limit',
    passed: returnIncluded && withinTimeBudget,
    detail:
      returnIncluded && withinTimeBudget
        ? `Complete round-trip (${route.totalJourneyMins} min incl. ${route.returnTravelMins} min return to origin) fits within your ${maxAllowedMins} min limit.`
        : `Total duration (${route.totalJourneyMins} min) exceeds ${maxAllowedMins} min limit or misses return leg.`,
  });
  if (!returnIncluded || !withinTimeBudget) {
    violations.push('Trip duration or return-to-origin constraint violated.');
  }

  // 5. Monetary budget constraint
  const withinBudget = route.estimatedBudgetInr <= profile.budgetInr;
  checks.push({
    rule: 'Estimated Budget Envelope',
    passed: withinBudget,
    detail: withinBudget
      ? `Estimated day cost ₹${route.estimatedBudgetInr} is within your ₹${profile.budgetInr} daily budget.`
      : `Estimated day cost ₹${route.estimatedBudgetInr} exceeds your ₹${profile.budgetInr} daily budget.`,
  });
  if (!withinBudget) {
    violations.push('Estimated expenses exceed traveler budget.');
  }

  return {
    valid: violations.length === 0,
    checks,
    violations,
    checkedAt: new Date().toISOString(),
  };
}
