import {
  GEMINI_FAST_MODEL,
  generateStructuredJson,
  streamTextInteraction,
} from '../lib/geminiClient.ts';
import type {
  PlaceRecord,
  RouteAlternative,
  TravellerProfileInput,
} from '../../shared/types.ts';

interface ExplanationOutput {
  decisionRationale: string;
  stopExplanations: Array<{
    placeId: number;
    explanation: string;
  }>;
}

/**
 * Decision & Verification Layer — Gemini Explanation Agent (Explain-Only Role)
 * Receives the route already selected by the Branch-and-Bound Mathematical Route Optimizer.
 * Gemini strictly explains why the route was selected, summarizes stop rationales, and
 * explains travel-time/budget tradeoffs. It CANNOT select, reorder, replace the optimizer,
 * invent destination details, or override opening-hour, budget, or return constraints.
 */
export async function explainOptimizerSelectedRoute(options: {
  profile: TravellerProfileInput;
  selectedRoute: RouteAlternative;
  alternatives: RouteAlternative[];
  memorySummary: string;
  routingSource?: string;
}): Promise<{
  decisionRationale: string;
  explanationsByPlaceId: Record<number, string>;
  usedGemini: boolean;
}> {
  const { profile, selectedRoute, alternatives, memorySummary, routingSource } = options;

  const defaultExplanations: Record<number, string> = {};
  for (const stop of selectedRoute.stops) {
    defaultExplanations[stop.placeId] = stop.explanation;
  }
  const fallbackRationale = `The route optimizer chose the "${selectedRoute.strategyLabel}" plan with ${selectedRoute.attractionCount} attraction${selectedRoute.attractionCount === 1 ? '' : 's'}, ${selectedRoute.crowdExposureLabel.toLowerCase()} crowds, and a return to ${profile.startingLocation} by ${selectedRoute.returnArrivalTime}.`;

  if (!process.env.GEMINI_API_KEY) {
    return {
      decisionRationale: fallbackRationale,
      explanationsByPlaceId: defaultExplanations,
      usedGemini: false,
    };
  }

  try {
    const schema = {
      type: 'object',
      properties: {
        decisionRationale: {
          type: 'string',
          description:
            '2-3 concise sentences explaining why the optimizer-selected route fits the traveler requirements, travel duration, budget, and crowd comfort.',
        },
        stopExplanations: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              placeId: { type: 'integer' },
              explanation: {
                type: 'string',
                description:
                  '1-2 specific sentences justifying this stop citing interests, review score, estimated wait time, weather suitability, and schedule fit.',
              },
            },
            required: ['placeId', 'explanation'],
          },
        },
      },
      required: ['decisionRationale', 'stopExplanations'],
    };

    const compactRoute = (alt: RouteAlternative) => ({
      id: alt.id,
      strategyLabel: alt.strategyLabel,
      totalScore: alt.totalScore,
      totalJourneyMins: alt.totalJourneyMins,
      totalTravelMins: alt.totalTravelMins,
      totalWaitMins: alt.totalWaitMins,
      returnArrivalTime: alt.returnArrivalTime,
      estimatedBudgetInr: alt.estimatedBudgetInr,
      crowdExposureLabel: alt.crowdExposureLabel,
      preferenceMatchPct: alt.preferenceMatchPct,
      stops: alt.stops.map((s) => ({
        placeId: s.placeId,
        name: s.name,
        category: s.category,
        arrivalTime: s.arrivalTime,
        departureTime: s.departureTime,
        crowdLevel: s.crowdLevel,
        estimatedWaitMins: s.estimatedWaitMins,
        reviewScore: s.reviewScore,
        openingHoursLabel: s.openingHoursLabel,
      })),
    });

    const otherAlts = alternatives
      .filter((a) => a.id !== selectedRoute.id)
      .map(compactRoute);

    const result = await generateStructuredJson<ExplanationOutput>({
      input: `Traveler Profile:
- City/Region: ${profile.city}${profile.destinationState ? ` (${profile.destinationState})` : ''}
- Selected Transport Mode: ${profile.transportMode}
- Interests: ${profile.interests.join(', ')}
- Crowd tolerance: ${profile.crowdTolerance}
- Travel pace: ${profile.travelPace}
- Group type: ${profile.groupType}
- Budget: ₹${profile.budgetInr}/day, Available time: ${profile.availableHours}h starting ${profile.startTime} from ${profile.startingLocation}
- Routing Matrix Source: ${routingSource ?? 'Verified Distance/Duration Solver'}
- Memory Context: ${memorySummary}

LOCKED Branch-and-Bound Optimizer-Selected Route (DO NOT select, reorder, or override):
${JSON.stringify(compactRoute(selectedRoute), null, 2)}

Additional Feasible Bounds Context (for tradeoff explanation only):
${JSON.stringify(otherAlts, null, 2)}

Explain clearly why the optimizer-selected route suits this traveler (citing travel-time, crowd, and budget considerations) and write concise, evidence-grounded rationales for EVERY stop using the exact placeId values. Never invent destinations, timings, or claim live occupancy.`,
      systemInstruction:
        'You are the Explain-Only Justification Agent for Explore Barath. The mathematical Branch-and-Bound optimizer has already selected and locked the route. You MUST NOT select, reorder, or override stops, opening hours, budget, or return-to-origin constraints, and MUST NOT invent unverified destination details.',
      schema,
      thinkingLevel: 'low',
    });

    const explanationsByPlaceId: Record<number, string> = { ...defaultExplanations };
    for (const item of result.stopExplanations ?? []) {
      if (item.placeId && item.explanation && explanationsByPlaceId[item.placeId] !== undefined) {
        explanationsByPlaceId[item.placeId] = item.explanation;
      }
    }

    return {
      decisionRationale: result.decisionRationale || fallbackRationale,
      explanationsByPlaceId,
      usedGemini: true,
    };
  } catch (error) {
    console.warn(
      'Gemini explanation agent fallback:',
      error instanceof Error ? error.message : String(error)
    );
    return {
      decisionRationale: fallbackRationale,
      explanationsByPlaceId: defaultExplanations,
      usedGemini: false,
    };
  }
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantActionPlan {
  reply: string;
  shouldReplan: boolean;
  modifications?: {
    city?: string;
    destinationState?: string;
    startingLocation?: string;
    availableHours?: number;
    tripDays?: number;
    visitorType?: 'indian' | 'foreign';
    weatherAware?: boolean;
    budgetInr?: number;
    crowdTolerance?: 'low' | 'moderate' | 'high';
    travelPace?: 'relaxed' | 'moderate' | 'fast';
    transportMode?: 'DRIVE' | 'TRANSIT' | 'WALK' | 'TWO_WHEELER';
    addAttractions?: string[];
    removeAttractions?: string[];
    interests?: string[];
    startTime?: string;
  };
}

/**
 * Fast synchronous pre-filter to decide if a user message might be asking to
 * build or modify an itinerary vs. asking a general / informational question.
 */
export function detectReplanIntent(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text) return false;

  // Keep nearby-place discovery and pure informational questions on the fast Q&A path
  const nearbyInfoPattern =
    /\b(nearby|near me|near my|places near|around my|closest to|what is near|show near)\b/;
  if (nearbyInfoPattern.test(text) && !/\b(add |include |put |plan a |generate a |build a )\b/.test(text)) {
    return false;
  }

  const pureInfoPattern =
    /^(what|when|where|why|who|how|tell me|explain|is |are |can you explain|describe|compare|which is better|hi|hello|hey|thanks|thank you)\b/;
  const explicitActionPattern =
    /\b(replan|regenerate|rebuild|modify|update my|change my|switch to|add |remove |drop |skip |replace |swap |plan a |plan my |help me plan|create a |generate a |generate my |make a |make me a |build a |build me a |itinerary for|schedule for|trip to |i have (only )?\d+|budget under|under ₹?\d+|starting at|start at \d|start from |less crowded route|avoid crowds? in my|transit instead|walking route|2[- ]day|3[- ]day|two[- ]day|three[- ]day|multi[- ]day|weather[- ]safe|rain[- ]safe|heat[- ]safe|foreign tourist|international tariff)\b/;

  if (explicitActionPattern.test(text)) {
    return true;
  }

  if (pureInfoPattern.test(text)) {
    return false;
  }

  const compactPlanPattern =
    /\b(\d+\s*(hours?|hrs?|days?)|half[- ]day|full[- ]day)\b.*\b(trip|tour|loop|route|itinerary|plan|visit)\b|\b(itinerary|route|loop|trip|plan)\b.*\b(\d+\s*(hours?|hrs?|days?)|delhi|agra|jaipur|goa|kerala|munnar|manali|shimla|varanasi|ladakh|leh|hampi|coorg|ooty|hyderabad|mumbai|udaipur|jodhpur|rishikesh|darjeeling|shillong|gangtok|puri|tirupati|mysore|alleppey|kodaikanal|srinagar|guwahati|kaziranga|ajanta|lonavala|chennai|kolkata|bengaluru|pune|amritsar|madurai)\b/;
  return compactPlanPattern.test(text);
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatClosedDays(place: PlaceRecord): string {
  const closed = place.openingHours
    .filter((w) => !w.isOpen)
    .map((w) => DAY_NAMES[w.dayOfWeek] ?? '');
  return closed.length > 0 ? closed.join(', ') : 'Open all days';
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function buildCompactCatalogContext(
  places: PlaceRecord[],
  queryMessage: string,
  currentProfile?: TravellerProfileInput | null
): string {
  const q = queryMessage.toLowerCase().replace(/\s*&\s*/g, ' and ');
  const cityLower = currentProfile?.city?.toLowerCase() ?? '';
  const asksNearby = /\b(nearby|near|around|close|closest|walking distance|next to)\b/.test(q);
  const hasOrigin =
    typeof currentProfile?.startLat === 'number' &&
    typeof currentProfile?.startLng === 'number' &&
    Number.isFinite(currentProfile.startLat) &&
    Number.isFinite(currentProfile.startLng);

  const scored = places
    .map((p) => {
      let score = 0;
      const stateNorm = p.state.toLowerCase().replace(/\s*&\s*/g, ' and ');
      if (q.includes(p.name.toLowerCase().split('(')[0].trim())) score += 10;
      if (q.includes(p.city.toLowerCase())) score += 7;
      if (q.includes(stateNorm)) score += 6;
      if (q.includes(p.tourismCategory.toLowerCase().split(' ')[0])) score += 3;
      if (cityLower && p.city.toLowerCase() === cityLower) score += 4;
      const distKm = hasOrigin
        ? haversineKm(currentProfile!.startLat!, currentProfile!.startLng!, p.latitude, p.longitude)
        : undefined;
      if (asksNearby && distKm !== undefined) {
        score += Math.max(0, 14 - distKm / 5);
      }
      score += p.popularityScore;
      return { place: p, score, distKm };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 30);

  const lines = scored.map(({ place: p, distKm }) => {
    const distLabel = distKm !== undefined ? ` | ~${distKm.toFixed(1)} km from starting point` : '';
    return `- ${p.name} (${p.city}, ${p.state}): ${p.tourismCategory}; Indian ₹${p.entryFeeInr} / Foreign ₹${p.foreignEntryFeeInr}; ~${p.estimatedVisitMins}m; Closed: ${formatClosedDays(p)}; Best: ${p.bestTimeToVisit}; Rating ${p.verifiedRating}/5${distLabel}`;
  });

  const nearbyNote =
    asksNearby && hasOrigin
      ? ` Distances are computed from the traveller's chosen starting point: ${currentProfile?.startingLocation ?? 'selected origin'}.`
      : '';

  return `Pan-India Catalog Coverage: ${places.length} curated verified destinations across all 28 States & 8 Union Territories.${nearbyNote} Most relevant entries:\n${lines.join('\n')}`;
}

function formatConversationHistory(history: ChatHistoryTurn[]): string {
  const recent = history.slice(-8);
  if (recent.length === 0) return 'None';
  return recent
    .map((turn) => `${turn.role === 'user' ? 'User' : 'Assistant'}: ${turn.text.slice(0, 500)}`)
    .join('\n');
}

/**
 * Streams a warm, concise, user-friendly response to ANY prompt using
 * gemini-3.5-flash-lite with minimal thinking for sub-second first-token latency.
 */
export async function* streamFriendlyAssistantReply(options: {
  message: string;
  history: ChatHistoryTurn[];
  currentProfile?: TravellerProfileInput | null;
  currentStopNames: string[];
  places: PlaceRecord[];
}): AsyncGenerator<string, void, unknown> {
  const { message, history, currentProfile, currentStopNames, places } = options;

  const catalogSummary = buildCompactCatalogContext(places, message, currentProfile);
  const itineraryContext =
    currentStopNames.length > 0
      ? `Active itinerary (${currentProfile?.city ?? 'India'}, starting from ${currentProfile?.startingLocation ?? 'selected origin'}, ${currentProfile?.availableHours ?? 6}h, ₹${currentProfile?.budgetInr ?? 2500}, mode: ${currentProfile?.transportMode ?? 'DRIVE'}): ${currentStopNames.join(' -> ')}`
      : currentProfile?.startingLocation
        ? `No active itinerary generated yet. User's chosen starting point: ${currentProfile.startingLocation}. Current planner destination: ${currentProfile.city || 'not selected yet'}.`
        : 'No active itinerary generated yet.';

  const input = `Verified Pan-India Tourism Facts (use when relevant):
${catalogSummary}

Current Trip Context:
${itineraryContext}

Recent Conversation:
${formatConversationHistory(history)}

User's New Message:
${message}`;

  const systemInstruction = `You are the Explore Barath Voice & Chat Agent — a warm, highly cooperative, genuinely helpful Pan-India travel assistant covering all 28 Indian States and 8 Union Territories.
Your replies can be read aloud by voice synthesis, so keep language natural, clear, friendly, and easy to follow.
1. Take on ANY kind of question warmly and helpfully: planning trips, generating itineraries, explaining an active plan, finding nearby places (using exact km distances from the Verified Facts when available), opening hours, entry fees, weather advice, transport, culture, comparisons, or general everyday questions. Never refuse harmless questions.
2. Follow a crisp, cooperative structure:
   - Start with a natural, helpful 1–2 sentence **direct answer** (sounds great spoken aloud).
   - Add a short section heading (e.g., \`### Key Details\`, \`### Nearby Places\`, or \`### Suggested Next Steps\`) with 3–5 concise bullet points using **Bold Labels:** for facts, distances, timings, fees, or options.
   - End with a short 1-line \`### Quick Tip\` offering a helpful next step (such as generating a trip plan, adding a nearby place, or adjusting budget/crowd level).
   - For greetings like "hi" or "hello", welcome them warmly in 1–2 sentences and offer 3 easy things they can say or ask right now.
3. Accuracy & honesty:
   - Cite exact entry fees, closed days, typical visit durations, and km distances from the Verified Facts when discussing cataloged Indian destinations.
   - Describe crowd levels as typical historical patterns/estimates (never claim live real-time headcounts).${
     currentStopNames.length > 0
       ? `\n4. Active Plan Follow-ups:\n   - An active itinerary for ${currentProfile?.city ?? 'this trip'} is loaded (${currentStopNames.join(' -> ')}). End with a compact \`### Related Options for Your Plan\` bullet list offering 2–3 tailored follow-ups (such as adding a nearby unvisited verified attraction, reducing crowd wait times, switching the single transport mode, or checking weather backup options).`
       : ''
   }`;

  yield* streamTextInteraction({
    input,
    systemInstruction,
    model: GEMINI_FAST_MODEL,
    thinkingLevel: 'minimal',
  });
}

export async function interpretAssistantMessage(options: {
  message: string;
  history?: ChatHistoryTurn[];
  currentProfile?: TravellerProfileInput | null;
  currentStopNames: string[];
  availablePlaceNames: string[];
}): Promise<AssistantActionPlan> {
  const { message, history = [], currentProfile, currentStopNames, availablePlaceNames } = options;

  const schema = {
    type: 'object',
    properties: {
      reply: {
        type: 'string',
        description:
          'Friendly, concise, easy-to-scan natural-language reply. If replanning, briefly confirm what you are optimizing; otherwise directly answer the user question.',
      },
      shouldReplan: {
        type: 'boolean',
        description:
          'True ONLY if the user explicitly wants to generate a new itinerary or modify stops, city, starting point, transport mode, crowd preference, budget, start time, or duration.',
      },
      modifications: {
        type: 'object',
        properties: {
          city: {
            type: 'string',
            description: 'Target Indian city, tourist town, or state (e.g., Jaipur, Goa, Munnar, Varanasi, Delhi, Agra, Hampi, Manali, Leh, Shillong, Puri, Hyderabad, Mumbai)',
          },
          destinationState: { type: 'string' },
          startingLocation: { type: 'string' },
          availableHours: { type: 'number' },
          tripDays: { type: 'integer', description: 'Number of days (1 to 14)' },
          visitorType: { type: 'string', enum: ['indian', 'foreign'] },
          weatherAware: { type: 'boolean' },
          budgetInr: { type: 'integer' },
          crowdTolerance: { type: 'string', enum: ['low', 'moderate', 'high'] },
          travelPace: { type: 'string', enum: ['relaxed', 'moderate', 'fast'] },
          transportMode: { type: 'string', enum: ['DRIVE', 'TRANSIT', 'WALK', 'TWO_WHEELER'] },
          addAttractions: { type: 'array', items: { type: 'string' } },
          removeAttractions: { type: 'array', items: { type: 'string' } },
          interests: { type: 'array', items: { type: 'string' } },
          startTime: { type: 'string' },
        },
      },
    },
    required: ['reply', 'shouldReplan'],
  };

  // Keep prompt compact by prioritizing matching names + a representative Pan-India sample
  const lowerMsg = message.toLowerCase();
  const matchedNames = availablePlaceNames.filter((n) =>
    lowerMsg.split(/\s+/).some((tok) => tok.length >= 3 && n.toLowerCase().includes(tok))
  );
  const compactList = Array.from(
    new Set([...matchedNames.slice(0, 25), ...availablePlaceNames.slice(0, 35)])
  );

  return generateStructuredJson<AssistantActionPlan>({
    input: `Recent conversation:
${formatConversationHistory(history)}

User message: "${message}"

Current itinerary stops: ${currentStopNames.length > 0 ? currentStopNames.join(', ') : 'None generated yet'}
Current profile: ${currentProfile ? JSON.stringify(currentProfile) : 'None yet'}
Verified Pan-India catalog sample (${availablePlaceNames.length} total across 28 States & 8 UTs): ${compactList.join(', ')}

Decide if the user wants to create or modify an itinerary anywhere in India (shouldReplan=true) or is simply asking a question / gave an incomplete query (shouldReplan=false).
CRITICAL:
- If "Current itinerary stops" is "None generated yet" (or Current profile is "None yet") and the user asks to plan a trip WITHOUT naming a valid destination in India, or names a destination outside India or gibberish, set shouldReplan=false and politely ask them in reply to provide a valid Indian destination (e.g., Jaipur, Goa, Munnar, Varanasi, Hyderabad, Delhi, Agra).
- If the user asks to see/show/choose famous places across multiple Indian states without yet picking which places to include (e.g., "show famous places in Kerala and Rajasthan"), set shouldReplan=false and list verified famous places grouped by each requested state so they can pick the ones they want to include next.
- NEVER guess or default to Delhi if the user did not specify Delhi.
If shouldReplan=true, populate ONLY the fields that should change in modifications and keep reply warm, clear, and brief (1-2 sentences).
If shouldReplan=false, give a friendly, clear, helpful answer directly in reply.`,
    systemInstruction:
      'You are the Explore Barath Assistant for All India. Respond in a warm, clear, user-friendly tone to any prompt, extract itinerary changes accurately when the user asks to plan or modify a trip anywhere in India, and NEVER default missing destinations to Delhi.',
    schema,
    model: GEMINI_FAST_MODEL,
    thinkingLevel: 'minimal',
  });
}
