import { getSessionId, canAccessItinerary } from '../services/access.ts';
import { PlanningError } from '../services/errors.ts';
import crypto from 'crypto';
import type { Express } from 'express';
import { eq } from 'drizzle-orm';
import { optionalAuth, requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { db, ensureHeritageDataSeeded, generatedItineraries, getFullItineraryResponseByRow, getPlacesWithDetails } from '../db/repository.ts';
import { getUserTravelHistory, InvalidDestinationQueryError, parseNaturalLanguageProfile, recordFeedbackAndUpdateMemory, resolveStartingCoordinatesLive } from '../agents/userContext.ts';
import { DEFAULT_ROUTE_WEIGHTS } from '../agents/routeOptimizer.ts';
import { executeFullPlanningWorkflow } from '../agents/orchestrator.ts';
import { z } from 'zod';
import { resolveDbUserId } from '../services/currentUser.ts';
import { aiRateLimit, apiRateLimit } from '../middleware/rateLimit.ts';
import { profileInputSchema } from '../validation/schemas.ts';
import type { TravellerProfileInput } from '../../shared/types.ts';

export function registerTravelRoutes(app: Express) {
  // User Context Module: Natural Language -> Structured Profile
  app.post('/api/travel/profile', aiRateLimit, optionalAuth, async (req: AuthRequest, res) => {
    try {
      const parsedBody = z
        .object({
          prompt: z.string().min(2).max(1000),
          defaults: z.record(z.string(), z.unknown()).optional(),
        })
        .safeParse(req.body);
      if (!parsedBody.success) {
        res.status(400).json({ error: 'Please enter a valid travel request description.' });
        return;
      }
      const profile = await parseNaturalLanguageProfile(
        parsedBody.data.prompt,
        parsedBody.data.defaults as Partial<TravellerProfileInput> | undefined
      );
      res.json({ profile });
    } catch (error) {
      if (error instanceof InvalidDestinationQueryError) {
        res.status(400).json({ error: error.message });
        return;
      }
      console.error('POST /api/travel/profile error:', error);
      res.status(500).json({ error: 'Unable to read that request. Please fill in the form instead.' });
    }
  });

  // Full 7-Stage Itinerary Generation (requires signed-in user)
  app.post('/api/travel/generate-itinerary', aiRateLimit, requireAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = profileInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid travel planning inputs.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }
      const userId = await resolveDbUserId(req);
      const sessionId = getSessionId(req) ?? crypto.randomUUID();
      const result = await executeFullPlanningWorkflow({
        input: parsed.data,
        userId,
        sessionId,
        existingItineraryId: parsed.data.existingItineraryId,
      });
      res.json(result);
    } catch (error) {
      if (error instanceof InvalidDestinationQueryError) {
        res.status(400).json({ error: error.message });
        return;
      }
      if (error instanceof PlanningError) {
        res.status(422).json({ error: error.message });
        return;
      }
      console.error('POST /api/travel/generate-itinerary error:', error);
      res.status(500).json({ error: 'Failed to generate the itinerary. Please try again.' });
    }
  });

  // Dynamic Replanning Endpoint (requires signed-in user)
  app.post('/api/travel/replan', aiRateLimit, requireAuth, async (req: AuthRequest, res) => {
    try {
      const bodySchema = z.object({
        profile: profileInputSchema,
        updatedProfile: profileInputSchema.partial().optional(),
        existingItineraryId: z.number().int().positive().optional(),
        action: z
          .enum([
            'add_attraction',
            'remove_attraction',
            'replace_attraction',
            'avoid_crowds',
            'reduce_travel',
            'weather_safe',
            'change_transport',
            'change_origin',
            'recalculate',
          ])
          .default('recalculate'),
        targetAttraction: z.string().max(120).optional(),
        replacementAttraction: z.string().max(120).optional(),
        newTransportMode: z.enum(['DRIVE', 'TRANSIT', 'WALK', 'TWO_WHEELER']).optional(),
        newStartingLocation: z.string().trim().min(2).max(160).optional(),
        newStartLat: z.number().min(-90).max(90).optional(),
        newStartLng: z.number().min(-180).max(180).optional(),
        sessionId: z.string().optional(),
      });

      const parsed = bodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid replanning request payload.',
          details: parsed.error.flatten().fieldErrors,
        });
        return;
      }

      const {
        profile,
        updatedProfile: profileOverrides,
        existingItineraryId,
        action,
        targetAttraction,
        replacementAttraction,
        newTransportMode,
        newStartingLocation,
        newStartLat,
        newStartLng,
      } = parsed.data;

      const cityChanged =
        typeof profileOverrides?.city === 'string' &&
        profileOverrides.city.trim().toLowerCase() !== profile.city.trim().toLowerCase();

      const updatedProfile: TravellerProfileInput = {
        ...profile,
        ...(profileOverrides ?? {}),
        destinationState:
          profileOverrides?.destinationState !== undefined
            ? profileOverrides.destinationState
            : cityChanged
              ? undefined
              : profile.destinationState,
        preferredAttractions: [
          ...((profileOverrides?.preferredAttractions ?? profile.preferredAttractions) ?? []),
        ],
        excludedAttractions: [
          ...((profileOverrides?.excludedAttractions ?? profile.excludedAttractions) ?? []),
        ],
        weights: { ...(profileOverrides?.weights ?? profile.weights ?? DEFAULT_ROUTE_WEIGHTS) },
      };

      if (action === 'add_attraction' && targetAttraction) {
        if (
          !updatedProfile.preferredAttractions.some(
            (x) => x.toLowerCase() === targetAttraction.toLowerCase()
          )
        ) {
          updatedProfile.preferredAttractions.push(targetAttraction);
        }
        updatedProfile.excludedAttractions = updatedProfile.excludedAttractions?.filter(
          (x) => x.toLowerCase() !== targetAttraction.toLowerCase()
        );
      } else if (action === 'remove_attraction' && targetAttraction) {
        if (
          !updatedProfile.excludedAttractions?.some(
            (x) => x.toLowerCase() === targetAttraction.toLowerCase()
          )
        ) {
          updatedProfile.excludedAttractions?.push(targetAttraction);
        }
        updatedProfile.preferredAttractions = updatedProfile.preferredAttractions.filter(
          (x) => x.toLowerCase() !== targetAttraction.toLowerCase()
        );
      } else if (action === 'replace_attraction' && targetAttraction && replacementAttraction) {
        updatedProfile.excludedAttractions?.push(targetAttraction);
        updatedProfile.preferredAttractions = updatedProfile.preferredAttractions.filter(
          (x) => x.toLowerCase() !== targetAttraction.toLowerCase()
        );
        if (
          !updatedProfile.preferredAttractions.some(
            (x) => x.toLowerCase() === replacementAttraction.toLowerCase()
          )
        ) {
          updatedProfile.preferredAttractions.push(replacementAttraction);
        }
      } else if (action === 'avoid_crowds') {
        updatedProfile.crowdTolerance = 'low';
        updatedProfile.weights = {
          interest: 0.35,
          popularity: 0.1,
          reviewScore: 0.15,
          crowd: 0.28,
          travelTime: 0.12,
        };
      } else if (action === 'reduce_travel') {
        updatedProfile.weights = {
          interest: 0.35,
          popularity: 0.12,
          reviewScore: 0.13,
          crowd: 0.12,
          travelTime: 0.28,
        };
      } else if (action === 'weather_safe') {
        updatedProfile.weatherAware = true;
        updatedProfile.startTime = '08:30';
        updatedProfile.crowdTolerance = 'low';
      } else if (action === 'change_transport' && newTransportMode) {
        updatedProfile.transportMode = newTransportMode;
      } else if (action === 'change_origin' && newStartingLocation) {
        if (typeof newStartLat === 'number' && typeof newStartLng === 'number') {
          updatedProfile.startingLocation = newStartingLocation;
          updatedProfile.startLat = newStartLat;
          updatedProfile.startLng = newStartLng;
        } else {
          const resolvedOrigin = await resolveStartingCoordinatesLive(
            updatedProfile.city,
            newStartingLocation
          );
          updatedProfile.startingLocation = resolvedOrigin.name;
          updatedProfile.startLat = resolvedOrigin.lat;
          updatedProfile.startLng = resolvedOrigin.lng;
        }
      }

      const userId = await resolveDbUserId(req);
      const result = await executeFullPlanningWorkflow({
        input: updatedProfile,
        userId,
        sessionId: getSessionId(req) ?? crypto.randomUUID(),
        existingItineraryId,
      });
      res.json(result);
    } catch (error) {
      if (error instanceof InvalidDestinationQueryError || error instanceof PlanningError) {
        res.status(error instanceof PlanningError ? 422 : 400).json({ error: error.message });
        return;
      }
      console.error('POST /api/travel/replan error:', error);
      res.status(500).json({ error: 'Could not update the itinerary. Please try again.' });
    }
  });

  // Load a specific saved/past itinerary into the full Itinerary & Map view
  app.get('/api/travel/itineraries/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid itinerary ID.' });
        return;
      }
      const [row] = await db
        .select()
        .from(generatedItineraries)
        .where(eq(generatedItineraries.id, id))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Itinerary not found.' });
        return;
      }
      const userId = await resolveDbUserId(req);
      if (!canAccessItinerary(row, userId, getSessionId(req))) {
        res.status(403).json({ error: 'You do not have permission to view this private itinerary.' });
        return;
      }
      const full = await getFullItineraryResponseByRow(row);
      if (!full) {
        res.status(404).json({ error: 'Itinerary details are incomplete.' });
        return;
      }
      res.json(full);
    } catch (error) {
      console.error('GET /api/travel/itineraries/:id error:', error);
      res.status(500).json({ error: 'Failed to load saved itinerary.' });
    }
  });

  // Save / Bookmark Itinerary (with ownership enforcement)
  app.post('/api/travel/itineraries/:id/save', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid itinerary ID.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(generatedItineraries)
        .where(eq(generatedItineraries.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Itinerary not found.' });
        return;
      }
      const userId = await resolveDbUserId(req);
      if (!canAccessItinerary(existing, userId, getSessionId(req))) {
        res.status(403).json({ error: 'Cannot modify an itinerary owned by another traveler.' });
        return;
      }
      const [updated] = await db
        .update(generatedItineraries)
        .set({ savedByUser: true, ...(userId ? { userId } : {}) })
        .where(eq(generatedItineraries.id, id))
        .returning();
      res.json({ itinerary: updated });
    } catch (error) {
      console.error('Save itinerary error:', error);
      res.status(500).json({ error: 'Failed to save itinerary.' });
    }
  });

  // Delete Saved / Past Itinerary (owner or matching session only)
  app.delete('/api/travel/itineraries/:id', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid itinerary ID.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(generatedItineraries)
        .where(eq(generatedItineraries.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Itinerary not found.' });
        return;
      }
      const userId = await resolveDbUserId(req);
      if (!canAccessItinerary(existing, userId, getSessionId(req))) {
        res.status(403).json({ error: 'You can only delete your own itineraries.' });
        return;
      }
      await db.delete(generatedItineraries).where(eq(generatedItineraries.id, id));
      res.json({ deletedId: id });
    } catch (error) {
      console.error('DELETE /api/travel/itineraries/:id error:', error);
      res.status(500).json({ error: 'Failed to delete itinerary.' });
    }
  });

  // Generate Shareable Read-Only Link Token
  app.post('/api/travel/itineraries/:id/share', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid itinerary ID.' });
        return;
      }
      const [existing] = await db
        .select()
        .from(generatedItineraries)
        .where(eq(generatedItineraries.id, id))
        .limit(1);
      if (!existing) {
        res.status(404).json({ error: 'Itinerary not found.' });
        return;
      }
      const userId = await resolveDbUserId(req);
      if (!canAccessItinerary(existing, userId, getSessionId(req))) {
        res.status(403).json({ error: 'Cannot share a private itinerary owned by another account.' });
        return;
      }

      const token = existing.shareToken || crypto.randomBytes(12).toString('hex');
      if (!existing.shareToken) {
        await db
          .update(generatedItineraries)
          .set({ shareToken: token, savedByUser: true })
          .where(eq(generatedItineraries.id, id));
      }
      res.json({ shareToken: token });
    } catch (error) {
      console.error('POST /api/travel/itineraries/:id/share error:', error);
      res.status(500).json({ error: 'Failed to create shareable trip link.' });
    }
  });

  // Public Read-Only Shared Trip Loader
  app.get('/api/travel/shared/:token', async (req, res) => {
    try {
      const token = req.params.token;
      if (!/^[a-f0-9]{16,48}$/.test(token)) {
        res.status(400).json({ error: 'Invalid trip share token.' });
        return;
      }
      const [row] = await db
        .select()
        .from(generatedItineraries)
        .where(eq(generatedItineraries.shareToken, token))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Shared itinerary not found or link expired.' });
        return;
      }
      const full = await getFullItineraryResponseByRow(row);
      if (!full) {
        res.status(404).json({ error: 'Shared itinerary data unavailable.' });
        return;
      }
      // A share link is read-only: do not hand out the owner's token or ownership.
      res.json({ ...full, shareToken: null, savedByUser: false, readOnly: true });
    } catch (error) {
      console.error('GET /api/travel/shared/:token error:', error);
      res.status(500).json({ error: 'Failed to load shared itinerary.' });
    }
  });

  // User Travel History & Memory
  app.get('/api/travel/history', optionalAuth, async (req: AuthRequest, res) => {
    try {
      await ensureHeritageDataSeeded();
      const userId = await resolveDbUserId(req);
      const sessionId = getSessionId(req) ?? undefined;
      const history = await getUserTravelHistory(userId, sessionId);
      const places = await getPlacesWithDetails();
      const placeNamesById: Record<number, string> = {};
      for (const p of places) placeNamesById[p.id] = p.name;
      res.json({ ...history, placeNamesById });
    } catch (error) {
      console.error('GET /api/travel/history error:', error);
      res.status(500).json({ error: 'Failed to load travel history.' });
    }
  });

  // User Feedback & EWMA Waiting-Time Memory Update
  app.post('/api/travel/feedback', apiRateLimit, requireAuth, async (req: AuthRequest, res) => {
    try {
      const fbSchema = z.object({
        itineraryId: z.number().int().positive().optional().nullable(),
        placeId: z.number().int().positive().optional().nullable(),
        rating: z.number().int().min(1).max(5),
        actualWaitMins: z.number().int().min(0).max(240).optional().nullable(),
        crowdExperienced: z.enum(['Low', 'Moderate', 'High', 'Very High']).optional().nullable(),
        comment: z.string().min(2).max(1000),
        visited: z.boolean().default(true),
        hourOfDay: z.number().int().min(6).max(22).optional(),
        dayOfWeek: z.number().int().min(0).max(6).optional(),
      });
      const parsed = fbSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please provide a valid rating and comment.' });
        return;
      }

      const userId = await resolveDbUserId(req);
      const result = await recordFeedbackAndUpdateMemory({
        userId,
        ...parsed.data,
      });
      res.json(result);
    } catch (error) {
      console.error('POST /api/travel/feedback error:', error);
      res.status(500).json({ error: 'Failed to submit travel feedback.' });
    }
  });
}
