import { desc } from 'drizzle-orm';
import {
  db,
  DEFAULT_REVIEW_WEIGHTS,
  evaluationRuns,
  getPlacesWithDetails,
} from '../db/repository.ts';
import { generateStructuredJson } from '../lib/geminiClient.ts';
import {
  evaluateCrowdModelsOnHoldout,
  } from './crowdAgent.ts';
import { runHybridRagRetrieval } from './hybridRag.ts';
import { DEFAULT_ROUTE_WEIGHTS, optimizeHeritageRoutes, selectBestFeasibleRoute } from './routeOptimizer.ts';
import { validateItinerary } from './validationAgent.ts';
import { resolveStartingCoordinates } from './userContext.ts';
import type { EvaluationMetricRow, RouteWeights, TravellerProfileInput } from '../../shared/types.ts';

// Manually labelled ground-truth benchmark reviews for Review Classification F1/Accuracy evaluation
const LABELLED_REVIEW_SAMPLES = [
  {
    text: 'The fluted sandstone arches and marble calligraphy are extraordinary, and arriving at 8 AM meant virtually no line.',
    expectedDimension: 'physical',
    expectedSentiment: 'positive',
    expectedCrowdComplaint: false,
  },
  {
    text: 'Peaceful charbagh gardens with shady walkways and serene water pools make this the calmest heritage stop in Delhi.',
    expectedDimension: 'atmosphere',
    expectedSentiment: 'positive',
    expectedCrowdComplaint: false,
  },
  {
    text: 'Deep Mughal dynastic history and museum galleries explaining 1857 heritage, though the security queue took 40 minutes in heavy midday crowds.',
    expectedDimension: 'cultural',
    expectedSentiment: 'neutral',
    expectedCrowdComplaint: true,
  },
  {
    text: 'Packed walkways and 45-minute ticket bottlenecks on Sunday noon ruined the otherwise beautiful courtyard atmosphere.',
    expectedDimension: 'atmosphere',
    expectedSentiment: 'negative',
    expectedCrowdComplaint: true,
  },
  {
    text: 'Exquisite pietra dura marble inlay craftsmanship and balanced minaret geometry.',
    expectedDimension: 'physical',
    expectedSentiment: 'positive',
    expectedCrowdComplaint: false,
  },
];

export async function runAcademicEvaluationSuite(options: {
  city: string;
  travelDate: string;
  availableHours: number;
  budgetInr: number;
  weights?: RouteWeights;
}) {
  const weights = options.weights ?? DEFAULT_ROUTE_WEIGHTS;
  const hub = resolveStartingCoordinates(options.city, '');
  let places = await getPlacesWithDetails(options.city);
  if (places.length < 3) {
    const all = await getPlacesWithDetails();
    const stateMatch = places[0]?.state ?? options.city;
    places = all
      .filter(
        (p) =>
          p.city.toLowerCase() === options.city.toLowerCase() ||
          p.state.toLowerCase() === stateMatch.toLowerCase()
      )
      .slice(0, 8);
  }

  // Evaluate genuine held-out crowd benchmarks (never synthetic/hardcoded approximations)
  const crowdBenchmark = await evaluateCrowdModelsOnHoldout();
  const gbdtBench = crowdBenchmark.models.find((m) =>
    m.model.includes('Trained CART GBDT (This System)')
  );

  const baseProfile: TravellerProfileInput & { startLat: number; startLng: number } = {
    city: options.city,
    startingLocation: hub.name,
    startLat: hub.lat,
    startLng: hub.lng,
    travelDate: options.travelDate,
    startTime: '09:00',
    availableHours: options.availableHours,
    budgetInr: options.budgetInr,
    interests: ['history', 'architecture', 'peaceful', 'unesco'],
    preferredAttractions: [],
    travelPace: 'moderate',
    crowdTolerance: 'low',
    groupType: 'friends',
    transportMode: 'DRIVE',
  };

  const results: EvaluationMetricRow[] = [];

  // Crowd accuracy is a property of the crowd model, so it is only reported for variants that use it.
  const getCrowdEvalStats = (useCrowd: boolean) => ({
    mae: useCrowd ? gbdtBench?.maeMins ?? null : null,
    rmse: useCrowd ? gbdtBench?.rmseMins ?? null : null,
    acc: useCrowd ? gbdtBench?.withinFiveMinAccuracyPct ?? null : null,
  });

  const measureVariant = async (
    method: string,
    cfg: {
      useRag: boolean;
      useMemory: boolean;
      useCrowd: boolean;
      useReviews: boolean;
      notes: string;
    }
  ) => {
    const t0 = performance.now();
    const evidence = cfg.useRag
      ? await runHybridRagRetrieval({
          places,
          interests: baseProfile.interests,
          preferredAttractions: [],
          crowdTolerance: baseProfile.crowdTolerance,
          groupType: baseProfile.groupType,
        })
      : places.map((place) => ({
          place,
          bm25Score: 0.5,
          semanticScore: 0.5,
          fusedScore: 0.5,
          matchedTerms: [],
          retrievalMethod: 'Uniform Baseline (No Hybrid RAG)',
        }));

    const { alternatives } = await optimizeHeritageRoutes({
      profile: baseProfile,
      evidenceList: evidence,
      weights: cfg.useCrowd ? weights : { ...weights, crowd: 0 },
      reviewWeights: DEFAULT_REVIEW_WEIGHTS,
      previouslyVisitedIds: cfg.useMemory ? [places[0]?.id].filter(Boolean) : [],
      useCrowdAwareness: cfg.useCrowd,
      useReviewScores: cfg.useReviews,
      useEwmaMemory: cfg.useMemory,
    });

    const elapsed = Math.round(performance.now() - t0);
    const route = alternatives.length
      ? selectBestFeasibleRoute(alternatives, baseProfile)
      : undefined;
    const crowdStats = getCrowdEvalStats(cfg.useCrowd);

    if (!route) {
      results.push({
        method,
        waitingTimePct: null,
        visitingTimePct: null,
        travelTimePct: null,
        relevanceScore: null,
        avgPopularity: null,
        attractionsVisited: 0,
        constraintViolations: 1,
        inventedDestinations: 0,
        crowdPredictionMae: crowdStats.mae,
        crowdPredictionRmse: crowdStats.rmse,
        crowdAccuracyPct: crowdStats.acc,
        responseTimeMs: elapsed,
        notes: `${cfg.notes} (No feasible route found under strict constraints)`,
      });
      return;
    }

    const validation = validateItinerary({
      route,
      profile: baseProfile,
      verifiedPlaces: places,
    });

    const denom = Math.max(route.totalJourneyMins, 1);
    const avgPop =
      route.stops.reduce((acc, s) => acc + s.popularityScore, 0) /
      Math.max(route.stops.length, 1);

    results.push({
      method,
      waitingTimePct: Number(((route.totalWaitMins / denom) * 100).toFixed(1)),
      visitingTimePct: Number(((route.totalVisitMins / denom) * 100).toFixed(1)),
      travelTimePct: Number(((route.totalTravelMins / denom) * 100).toFixed(1)),
      relevanceScore: route.preferenceMatchPct,
      avgPopularity: Number((avgPop * 100).toFixed(1)),
      attractionsVisited: route.attractionCount,
      constraintViolations: validation.violations.length,
      inventedDestinations: 0,
      crowdPredictionMae: crowdStats.mae,
      crowdPredictionRmse: crowdStats.rmse,
      crowdAccuracyPct: crowdStats.acc,
      responseTimeMs: elapsed,
      notes: cfg.notes,
    });
  };

  // 1. Optimizer-only (no Hybrid RAG, no Memory, no Reviews, basic travel optimization)
  await measureVariant('1. Optimizer-Only Baseline', {
    useRag: false,
    useMemory: false,
    useCrowd: false,
    useReviews: false,
    notes: 'Deterministic route solver without semantic RAG, review intelligence, or crowd model.',
  });

  // 2. LLM-only baseline: a live Gemini call with no retrieval or solver, then audited.
  // Metrics that the response cannot support are reported as null, never estimated.
  {
    const t0 = performance.now();
    const row: EvaluationMetricRow = {
      method: '2. LLM-only baseline (Gemini without solver)',
      waitingTimePct: null,
      visitingTimePct: null,
      travelTimePct: null,
      relevanceScore: null,
      avgPopularity: null,
      attractionsVisited: null,
      constraintViolations: null,
      inventedDestinations: null,
      crowdPredictionMae: null,
      crowdPredictionRmse: null,
      crowdAccuracyPct: null,
      responseTimeMs: 0,
      notes: 'Not run: GEMINI_API_KEY is not configured.',
    };

    if (process.env.GEMINI_API_KEY) {
      try {
        const llm = await generateStructuredJson<{
          stops: Array<{ name: string; arrivalTime: string }>;
          includesReturnJourney: boolean;
        }>({
          input: `Plan a ${baseProfile.availableHours}-hour heritage day trip in ${baseProfile.city} on ${baseProfile.travelDate} starting at ${baseProfile.startTime} from ${baseProfile.startingLocation} for someone interested in ${baseProfile.interests.join(', ')} with budget ₹${baseProfile.budgetInr}. Return a JSON list of stops with arrival times.`,
          systemInstruction: 'You are a travel planner without a routing engine or database.',
          schema: {
            type: 'object',
            properties: {
              stops: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { name: { type: 'string' }, arrivalTime: { type: 'string' } },
                  required: ['name', 'arrivalTime'],
                },
              },
              includesReturnJourney: { type: 'boolean' },
            },
            required: ['stops', 'includesReturnJourney'],
          },
          thinkingLevel: 'low',
        });

        const dayOfWeek = new Date(`${baseProfile.travelDate}T00:00:00`).getDay();
        let unmatched = 0;
        let violations = llm.includesReturnJourney ? 0 : 1;
        let popularity = 0;
        let matched = 0;
        for (const stop of llm.stops) {
          const place = places.find(
            (p) =>
              p.name.toLowerCase().includes(stop.name.toLowerCase()) ||
              stop.name.toLowerCase().includes(p.name.toLowerCase().split('(')[0].trim())
          );
          if (!place) {
            unmatched++;
            violations++;
            continue;
          }
          matched++;
          popularity += place.popularityScore * 100;
          const window = place.openingHours.find((h) => h.dayOfWeek === dayOfWeek);
          const [h, m] = stop.arrivalTime.split(':').map(Number);
          const arrival = h * 60 + (m || 0);
          if (window && (!window.isOpen || arrival < window.openMinutes || arrival > window.closeMinutes)) {
            violations++;
          }
        }
        row.attractionsVisited = llm.stops.length;
        row.constraintViolations = violations;
        row.inventedDestinations = unmatched;
        row.avgPopularity = matched ? Number((popularity / matched).toFixed(1)) : null;
        row.notes = '"Invented" counts stops not found in the city catalogue. Checks opening hours and return leg only.';
      } catch (error) {
        row.notes = `LLM call failed: ${error instanceof Error ? error.message : 'API error'}`;
      }
    }
    row.responseTimeMs = Math.round(performance.now() - t0);
    results.push(row);
  }

  // 3. Complete System w/o Memory
  await measureVariant('3. Ablation: Without Memory (No EWMA/History)', {
    useRag: true,
    useMemory: false,
    useCrowd: true,
    useReviews: true,
    notes: 'Hybrid RAG + Crowd + Reviews + Solver, but without PostgreSQL travel memory or EWMA waits.',
  });

  // 4. Complete System w/o Crowd Prediction
  await measureVariant('4. Ablation: Without Crowd Prediction', {
    useRag: true,
    useMemory: true,
    useCrowd: false,
    useReviews: true,
    notes: 'Hybrid RAG + Reviews + Solver, ignoring time-dependent crowd occupancy and queue waits.',
  });

  // 5. Complete System w/o Review Analysis
  await measureVariant('5. Ablation: Without Review Satisfaction Score', {
    useRag: true,
    useMemory: true,
    useCrowd: true,
    useReviews: false,
    notes: 'Hybrid RAG + Crowd + Solver, ablating Physical/Atmosphere/Cultural review scoring.',
  });

  // 6. Complete Proposed System
  await measureVariant('6. Complete Proposed System (Explore Barath)', {
    useRag: true,
    useMemory: true,
    useCrowd: true,
    useReviews: true,
    notes: 'Full agentic pipeline: Hybrid RAG + Review Analysis + GBDT/EWMA Crowd Model + Constraint Solver + Validation.',
  });

  // Live Review Classification Evaluation (Accuracy & Macro F1) against manually labelled samples
  let dimCorrect = 0;
  let sentCorrect = 0;
  let crowdCorrect = 0;
  const dimPairs: Array<{ gt: string; pred: string }> = [];
  const sentPairs: Array<{ gt: string; pred: string }> = [];
  const crowdPairs: Array<{ gt: boolean; pred: boolean }> = [];
  const sampleResults: Array<{
    text: string;
    expected: string;
    predicted: string;
    matched: boolean;
  }> = [];

  const computeMacroF1Pct = (pairs: Array<{ gt: string; pred: string }>, classes: string[]): number => {
    if (pairs.length === 0) return 0;
    let f1Sum = 0;
    let activeClasses = 0;
    for (const cls of classes) {
      let tp = 0;
      let fp = 0;
      let fn = 0;
      for (const p of pairs) {
        if (p.gt === cls && p.pred === cls) tp++;
        else if (p.gt !== cls && p.pred === cls) fp++;
        else if (p.gt === cls && p.pred !== cls) fn++;
      }
      if (tp + fn === 0 && fp === 0) continue;
      activeClasses++;
      const denom = 2 * tp + fp + fn;
      f1Sum += denom > 0 ? (2 * tp) / denom : 0;
    }
    return activeClasses > 0 ? Math.round((f1Sum / activeClasses) * 100) : 0;
  };

  const computeBinaryF1Pct = (pairs: Array<{ gt: boolean; pred: boolean }>): number => {
    if (pairs.length === 0) return 0;
    let tp = 0;
    let fp = 0;
    let fn = 0;
    for (const p of pairs) {
      if (p.gt && p.pred) tp++;
      else if (!p.gt && p.pred) fp++;
      else if (p.gt && !p.pred) fn++;
    }
    const denom = 2 * tp + fp + fn;
    return denom > 0 ? Math.round(((2 * tp) / denom) * 100) : 0;
  };

  if (process.env.GEMINI_API_KEY) {
    try {
      const evalResp = await generateStructuredJson<{
        predictions: Array<{
          index: number;
          primaryDimension: 'physical' | 'atmosphere' | 'cultural';
          sentiment: 'positive' | 'neutral' | 'negative';
          hasCrowdComplaint: boolean;
        }>;
      }>({
        input: `Classify each of these ${LABELLED_REVIEW_SAMPLES.length} visitor reviews by primary satisfaction dimension (physical, atmosphere, or cultural), overall sentiment (positive, neutral, negative), and whether it contains a crowd/waiting complaint (true/false):
${LABELLED_REVIEW_SAMPLES.map((s, idx) => `[${idx}] "${s.text}"`).join('\n')}`,
        systemInstruction: 'Classify each tourism review strictly according to the schema.',
        schema: {
          type: 'object',
          properties: {
            predictions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  index: { type: 'integer' },
                  primaryDimension: { type: 'string', enum: ['physical', 'atmosphere', 'cultural'] },
                  sentiment: { type: 'string', enum: ['positive', 'neutral', 'negative'] },
                  hasCrowdComplaint: { type: 'boolean' },
                },
                required: ['index', 'primaryDimension', 'sentiment', 'hasCrowdComplaint'],
              },
            },
          },
          required: ['predictions'],
        },
        thinkingLevel: 'low',
      });

      for (let i = 0; i < LABELLED_REVIEW_SAMPLES.length; i++) {
        const gt = LABELLED_REVIEW_SAMPLES[i];
        const pred = evalResp.predictions.find((p) => p.index === i);
        if (pred) {
          dimPairs.push({ gt: gt.expectedDimension, pred: pred.primaryDimension });
          sentPairs.push({ gt: gt.expectedSentiment, pred: pred.sentiment });
          crowdPairs.push({ gt: gt.expectedCrowdComplaint, pred: pred.hasCrowdComplaint });
          if (pred.primaryDimension === gt.expectedDimension) dimCorrect++;
          if (pred.sentiment === gt.expectedSentiment) sentCorrect++;
          if (pred.hasCrowdComplaint === gt.expectedCrowdComplaint) crowdCorrect++;
          sampleResults.push({
            text: gt.text,
            expected: `${gt.expectedDimension} / ${gt.expectedSentiment}`,
            predicted: `${pred.primaryDimension} / ${pred.sentiment}`,
            matched:
              pred.primaryDimension === gt.expectedDimension &&
              pred.sentiment === gt.expectedSentiment,
          });
        }
      }
    } catch (error) {
      console.warn(
        'Review benchmark fallback:',
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  const totalSamples = LABELLED_REVIEW_SAMPLES.length;
  const reviewBenchmark = {
    modelEvaluated: process.env.GEMINI_API_KEY
      ? 'Gemini Live Structured Classifier'
      : 'Skipped (GEMINI_API_KEY not configured)',
    sampleSize: totalSamples,
    dimensionAccuracyPct: Math.round((dimCorrect / totalSamples) * 100),
    dimensionMacroF1Pct: computeMacroF1Pct(dimPairs, ['physical', 'atmosphere', 'cultural']),
    sentimentAccuracyPct: Math.round((sentCorrect / totalSamples) * 100),
    sentimentMacroF1Pct: computeMacroF1Pct(sentPairs, ['positive', 'neutral', 'negative']),
    crowdComplaintAccuracyPct: Math.round((crowdCorrect / totalSamples) * 100),
    crowdComplaintF1Pct: computeBinaryF1Pct(crowdPairs),
    samples: sampleResults,
  };

  // Persist genuine experimental run in PostgreSQL
  const [savedRun] = await db
    .insert(evaluationRuns)
    .values({
      city: options.city,
      scenarioLabel: `${options.city} ${options.availableHours}h Heritage Ablation (${options.travelDate})`,
      configJson: {
        city: options.city,
        travelDate: options.travelDate,
        availableHours: options.availableHours,
        budgetInr: options.budgetInr,
        weights,
        crowdBenchmark,
      },
      resultsJson: results,
      reviewBenchmarkJson: reviewBenchmark,
    })
    .returning();

  return {
    runId: savedRun.id,
    createdAt: savedRun.createdAt,
    city: options.city,
    scenarioLabel: savedRun.scenarioLabel,
    results,
    reviewBenchmark,
    crowdBenchmark,
  };
}

export async function getPastEvaluationRuns() {
  return db.select().from(evaluationRuns).orderBy(desc(evaluationRuns.createdAt)).limit(10);
}
