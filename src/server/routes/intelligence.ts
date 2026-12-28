import type { Express } from 'express';
import { DEFAULT_REVIEW_WEIGHTS, getPlaceById, getPlacesWithDetails } from '../db/repository.ts';
import { resolveStartingCoordinates } from '../agents/userContext.ts';
import { analyzePlaceReviewsWithGemini } from '../agents/visitorExperience.ts';
import { getHourlyCrowdProfile, predictCrowdForSlot } from '../agents/crowdAgent.ts';
import { DEFAULT_ROUTE_WEIGHTS, optimizeHeritageRoutes } from '../agents/routeOptimizer.ts';
import { runHybridRagRetrieval } from '../agents/hybridRag.ts';
import { validateItinerary } from '../agents/validationAgent.ts';
import { z } from 'zod';
import { aiRateLimit, apiRateLimit } from '../middleware/rateLimit.ts';
import { reviewWeightsSchema, profileInputSchema } from '../validation/schemas.ts';
import type { RouteAlternative, TravellerProfileInput } from '../../shared/types.ts';

export function registerIntelligenceRoutes(app: Express) {
  // Visitor Experience Module: Review Analysis Endpoints
  app.post('/api/reviews/analyze', aiRateLimit, async (req, res) => {
    try {
      const schema = z.object({
        placeId: z.number().int().positive(),
        weights: reviewWeightsSchema,
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid placeId or review weights.' });
        return;
      }
      const analysis = await analyzePlaceReviewsWithGemini(
        parsed.data.placeId,
        parsed.data.weights ?? DEFAULT_REVIEW_WEIGHTS
      );
      res.json({ analysis });
    } catch (error) {
      console.error('POST /api/reviews/analyze error:', error);
      res.status(500).json({ error: 'Review analysis failed.' });
    }
  });

  app.get('/api/reviews/:placeId', async (req, res) => {
    try {
      const placeId = Number(req.params.placeId);
      if (!Number.isInteger(placeId) || placeId <= 0) {
        res.status(400).json({ error: 'Invalid place ID.' });
        return;
      }
      const detail = await getPlaceById(placeId);
      if (!detail) {
        res.status(404).json({ error: 'Place not found.' });
        return;
      }
      res.json({
        placeName: detail.place.name,
        analysis: detail.place.reviewAnalysis,
        reviews: detail.reviews,
      });
    } catch (error) {
      console.error('GET /api/reviews/:placeId error:', error);
      res.status(500).json({ error: 'Failed to fetch review analysis.' });
    }
  });

  // Crowd Intelligence Module: Crowd Prediction Endpoints
  app.post('/api/crowd/predict', apiRateLimit, async (req, res) => {
    try {
      const schema = z.object({
        placeId: z.number().int().positive(),
        dayOfWeek: z.number().int().min(0).max(6),
        hourOfDay: z.number().int().min(6).max(22),
        travelDate: z.string().optional(),
      });
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid crowd prediction request.' });
        return;
      }
      const detail = await getPlaceById(parsed.data.placeId);
      if (!detail) {
        res.status(404).json({ error: 'Destination not found.' });
        return;
      }
      const prediction = await predictCrowdForSlot({
        place: detail.place,
        dayOfWeek: parsed.data.dayOfWeek,
        hourOfDay: parsed.data.hourOfDay,
        travelDate: parsed.data.travelDate,
        useEwmaMemory: true,
        persistLog: true,
      });
      res.json({ prediction });
    } catch (error) {
      console.error('POST /api/crowd/predict error:', error);
      res.status(500).json({ error: 'Failed to predict crowd level.' });
    }
  });

  app.get('/api/crowd/:placeId', async (req, res) => {
    try {
      const placeId = Number(req.params.placeId);
      if (!Number.isInteger(placeId) || placeId <= 0) {
        res.status(400).json({ error: 'Invalid place ID.' });
        return;
      }
      const detail = await getPlaceById(placeId);
      if (!detail) {
        res.status(404).json({ error: 'Destination not found.' });
        return;
      }
      const dayOfWeek =
        req.query.dayOfWeek !== undefined ? Number(req.query.dayOfWeek) : new Date().getDay();
      const hourly = await getHourlyCrowdProfile(
        detail.place,
        Number.isInteger(dayOfWeek) ? dayOfWeek : new Date().getDay()
      );
      res.json({
        placeName: detail.place.name,
        hourly,
        recentObservations: detail.observations,
      });
    } catch (error) {
      console.error('GET /api/crowd/:placeId error:', error);
      res.status(500).json({ error: 'Failed to fetch crowd forecast.' });
    }
  });

  // Optimization & Verification Layers: Direct Optimization & Validation Endpoints
  app.post('/api/routes/optimize', aiRateLimit, async (req, res) => {
    try {
      const parsed = profileInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid optimization inputs.' });
        return;
      }
      const origin = resolveStartingCoordinates(
        parsed.data.city,
        parsed.data.startingLocation,
        parsed.data.startLat,
        parsed.data.startLng
      );
      const places = await getPlacesWithDetails(parsed.data.city);
      const evidence = await runHybridRagRetrieval({
        places,
        interests: parsed.data.interests,
        preferredAttractions: parsed.data.preferredAttractions ?? [],
        crowdTolerance: parsed.data.crowdTolerance,
        groupType: parsed.data.groupType,
      });
      const result = await optimizeHeritageRoutes({
        profile: { ...parsed.data, startLat: origin.lat, startLng: origin.lng },
        evidenceList: evidence,
        weights: parsed.data.weights ?? DEFAULT_ROUTE_WEIGHTS,
        reviewWeights: parsed.data.reviewWeights ?? DEFAULT_REVIEW_WEIGHTS,
        previouslyVisitedIds: [],
      });
      res.json(result);
    } catch (error) {
      console.error('POST /api/routes/optimize error:', error);
      res.status(500).json({ error: 'Route optimization failed.' });
    }
  });

  app.post('/api/routes/validate', async (req, res) => {
    try {
      const { route, profile } = req.body as {
        route?: RouteAlternative;
        profile?: TravellerProfileInput;
      };
      if (!Array.isArray(route?.stops) || typeof profile?.city !== 'string' || typeof profile?.startTime !== 'string') {
        res.status(400).json({ error: 'Both route and profile are required for validation.' });
        return;
      }
      const places = await getPlacesWithDetails(profile.city);
      const report = validateItinerary({ route, profile, verifiedPlaces: places });
      res.json({ validation: report });
    } catch (error) {
      console.error('POST /api/routes/validate error:', error);
      res.status(500).json({ error: 'Route validation failed.' });
    }
  });
}
