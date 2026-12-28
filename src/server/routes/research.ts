import { todayIST } from '../../shared/date.ts';
import type { Express } from 'express';
import { count, desc, eq, sql } from 'drizzle-orm';
import { crowdObservations, crowdPredictions, db, ensureHeritageDataSeeded, generatedItineraries, getPlacesWithDetails, itineraryPlaces, reviewAnalyses, touristPlaces, touristReviews, userFeedback, users } from '../db/repository.ts';
import { evaluateCrowdModelsOnHoldout, getCrowdModelMetrics } from '../agents/crowdAgent.ts';
import { getRagIndexStatus } from '../agents/hybridRag.ts';
import { getPastEvaluationRuns, runAcademicEvaluationSuite } from '../agents/evaluationEngine.ts';
import { z } from 'zod';
import { aiRateLimit } from '../middleware/rateLimit.ts';
import { routeWeightsSchema } from '../validation/schemas.ts';

export function registerResearchRoutes(app: Express) {
  // Page 9: Admin & Analytics Dashboard (Actual PostgreSQL Stored Data)
  app.get('/api/dashboard/analytics', async (_req, res) => {
    try {
      await ensureHeritageDataSeeded();
      const [userCountRow] = await db.select({ value: count() }).from(users);
      const [itinCountRow] = await db.select({ value: count() }).from(generatedItineraries);
      const [feedbackCountRow] = await db.select({ value: count() }).from(userFeedback);
      const [crowdPredCountRow] = await db.select({ value: count() }).from(crowdPredictions);

      const topAttractions = await db
        .select({
          placeId: itineraryPlaces.placeId,
          placeName: touristPlaces.name,
          city: touristPlaces.city,
          recommendations: count(itineraryPlaces.id),
          avgWait: sql<number>`ROUND(AVG(${itineraryPlaces.estimatedWaitMins})::numeric, 1)`,
        })
        .from(itineraryPlaces)
        .innerJoin(touristPlaces, eq(itineraryPlaces.placeId, touristPlaces.id))
        .groupBy(itineraryPlaces.placeId, touristPlaces.name, touristPlaces.city)
        .orderBy(desc(count(itineraryPlaces.id)))
        .limit(10);

      const crowdSummary = await db
        .select({
          crowdLevel: crowdPredictions.crowdLevel,
          predictions: count(crowdPredictions.id),
          avgWait: sql<number>`ROUND(AVG(${crowdPredictions.estimatedWaitMins})::numeric, 1)`,
        })
        .from(crowdPredictions)
        .groupBy(crowdPredictions.crowdLevel);

      const [
        crowdModelMetrics,
        ragIndexStatus,
        crowdHeldOutBenchmark,
        allPlaces,
        realObsCountRow,
        reviewProvenanceRows,
        allItinerariesForStates,
      ] = await Promise.all([
        getCrowdModelMetrics(),
        getRagIndexStatus(),
        evaluateCrowdModelsOnHoldout(),
        getPlacesWithDetails(),
        db.select({ value: count() }).from(crowdObservations),
        db
          .select({
            isDemoData: touristReviews.isDemoData,
            cnt: count(touristReviews.id),
          })
          .from(touristReviews)
          .groupBy(touristReviews.isDemoData),
        db
          .select({
            city: generatedItineraries.city,
          })
          .from(generatedItineraries),
      ]);

      // Build Pan-India State-wise Tourism Analytics across all States/UTs
      const stateAggMap = new Map<
        string,
        {
          state: string;
          region: string;
          attractionsCount: number;
          unescoCount: number;
          feeSum: number;
          ratingSum: number;
          cities: Set<string>;
          generatedTripsCount: number;
        }
      >();

      for (const p of allPlaces) {
        const entry = stateAggMap.get(p.state) ?? {
          state: p.state,
          region: p.region,
          attractionsCount: 0,
          unescoCount: 0,
          feeSum: 0,
          ratingSum: 0,
          cities: new Set<string>(),
          generatedTripsCount: 0,
        };
        entry.attractionsCount += 1;
        if (p.unescoSite) entry.unescoCount += 1;
        entry.feeSum += p.entryFeeInr;
        entry.ratingSum += p.verifiedRating;
        entry.cities.add(p.city.toLowerCase());
        stateAggMap.set(p.state, entry);
      }

      for (const itin of allItinerariesForStates) {
        const itinCityLower = itin.city.toLowerCase();
        for (const [, entry] of stateAggMap) {
          const stateLower = entry.state.toLowerCase();
          if (
            itinCityLower.includes(stateLower) ||
            Array.from(entry.cities).some((c) => itinCityLower.includes(c))
          ) {
            entry.generatedTripsCount += 1;
          }
        }
      }

      const stateWiseAnalytics = Array.from(stateAggMap.values())
        .map((s) => ({
          state: s.state,
          region: s.region,
          attractionsCount: s.attractionsCount,
          unescoCount: s.unescoCount,
          avgEntryFeeInr: Math.round(s.feeSum / Math.max(s.attractionsCount, 1)),
          avgRating: Number((s.ratingSum / Math.max(s.attractionsCount, 1)).toFixed(2)),
          generatedTripsCount: s.generatedTripsCount,
        }))
        .sort((a, b) => b.attractionsCount - a.attractionsCount || a.state.localeCompare(b.state));

      // Data Provenance Breakdown (Real User Observations vs Curated Priors & Official Sources)
      const sourceCountMap = new Map<string, number>();
      for (const p of allPlaces) {
        const src = (p.dataSource || 'ASI / State Tourism Archive').split('(')[0].trim();
        sourceCountMap.set(src, (sourceCountMap.get(src) ?? 0) + 1);
      }

      const realReviewsCount = Number(
        reviewProvenanceRows.find((r) => !r.isDemoData)?.cnt ?? 0
      );
      const curatedReviewsCount = Number(
        reviewProvenanceRows.find((r) => r.isDemoData)?.cnt ?? 0
      );

      const dataProvenanceBreakdown = {
        realCrowdObservations: Number(realObsCountRow[0]?.value ?? 0),
        historicalPriorSamples: crowdModelMetrics.historicalPriorCount,
        crowdProvenanceMode: crowdModelMetrics.provenanceMode,
        realTravelerReviews: realReviewsCount,
        curatedAcademicReviews: curatedReviewsCount,
        verifiedCatalogSites: allPlaces.length,
        verifiedStatesAndUTs: stateAggMap.size,
        topCatalogSources: Array.from(sourceCountMap.entries())
          .map(([source, countVal]) => ({ source, count: countVal }))
          .sort((a, b) => b.count - a.count)
          .slice(0, 6),
      };

      const reviewSummaryWithAspects = await db
        .select({
          placeId: reviewAnalyses.placeId,
          placeName: touristPlaces.name,
          city: touristPlaces.city,
          physicalScore: reviewAnalyses.physicalScore,
          atmosphereScore: reviewAnalyses.atmosphereScore,
          culturalScore: reviewAnalyses.culturalScore,
          compositeScore: reviewAnalyses.compositeScore,
          crowdComplaintRate: reviewAnalyses.crowdComplaintRate,
          aspectScoresJson: reviewAnalyses.aspectScoresJson,
        })
        .from(reviewAnalyses)
        .innerJoin(touristPlaces, eq(reviewAnalyses.placeId, touristPlaces.id))
        .orderBy(desc(reviewAnalyses.compositeScore))
        .limit(80);

      res.json({
        totals: {
          registeredUsers: Number(userCountRow?.value ?? 0),
          generatedItineraries: Number(itinCountRow?.value ?? 0),
          feedbackEntries: Number(feedbackCountRow?.value ?? 0),
          crowdForecastsLogged: Number(crowdPredCountRow?.value ?? 0),
        },
        topAttractions,
        reviewSummary: reviewSummaryWithAspects,
        crowdSummary,
        crowdModelMetrics,
        crowdHeldOutBenchmark,
        stateWiseAnalytics,
        dataProvenanceBreakdown,
        ragIndexStatus,
      });
    } catch (error) {
      console.error('GET /api/dashboard/analytics error:', error);
      res.status(500).json({ error: 'Failed to load analytics data.' });
    }
  });

  // Academic Research & Ablation Evaluation Endpoints
  app.post('/api/evaluation/run', aiRateLimit, async (req, res) => {
    try {
      const schema = z.object({
        city: z.string().trim().min(2).max(100).default('Delhi'),
        travelDate: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .default(todayIST()),
        availableHours: z.number().min(3).max(12).default(7),
        budgetInr: z.number().int().min(500).max(20000).default(2500),
        weights: routeWeightsSchema,
      });
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid evaluation parameters.' });
        return;
      }
      const evaluation = await runAcademicEvaluationSuite(parsed.data);
      res.json(evaluation);
    } catch (error) {
      console.error('POST /api/evaluation/run error:', error);
      res.status(500).json({ error: 'Evaluation benchmark execution failed.' });
    }
  });

  app.get('/api/evaluation/history', async (_req, res) => {
    try {
      const runs = await getPastEvaluationRuns();
      res.json({ runs });
    } catch (error) {
      console.error('GET /api/evaluation/history error:', error);
      res.status(500).json({ error: 'Failed to fetch past evaluation runs.' });
    }
  });
}
