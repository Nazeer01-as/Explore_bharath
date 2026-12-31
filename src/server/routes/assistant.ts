import { isGroqConfigured } from '../lib/groqClient.ts';
import { getSessionId } from '../services/access.ts';
import { todayIST } from '../../shared/date.ts';
import { PlanningError } from '../services/errors.ts';
import crypto from 'crypto';
import type { Express } from 'express';
import { optionalAuth, type AuthRequest } from '../middleware/auth.ts';
import { getPlacesWithDetails } from '../db/repository.ts';
import { InvalidDestinationQueryError, parseNaturalLanguageProfile, resolveStartingCoordinatesLive } from '../agents/userContext.ts';
import { detectReplanIntent, interpretAssistantMessage, streamFriendlyAssistantReply, type ChatHistoryTurn } from '../agents/decisionAgent.ts';
import { executeFullPlanningWorkflow } from '../agents/orchestrator.ts';
import { z } from 'zod';
import { resolveDbUserId } from '../services/currentUser.ts';
import { aiRateLimit } from '../middleware/rateLimit.ts';
import { profileInputSchema } from '../validation/schemas.ts';
import type { TravellerProfileInput } from '../../shared/types.ts';

export function registerAssistantRoutes(app: Express) {
  const AI_UNAVAILABLE =
    'The AI assistant is not available because no Groq API key is configured. You can still plan and change trips with the planner and the itinerary buttons.';

  const assistantRequestSchema = z.object({
    message: z.string().trim().min(1).max(2000),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().max(4000),
        })
      )
      .max(16)
      .default([]),
    currentProfile: profileInputSchema.partial().optional().nullable(),
    currentStopNames: z.array(z.string()).default([]),
    sessionId: z.string().optional(),
  });

  async function buildMergedProfileForReplan(options: {
    message: string;
    currentProfile?: TravellerProfileInput | null;
    mods?: {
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
  }): Promise<TravellerProfileInput> {
    const mods = options.mods ?? {};
    const today = todayIST();

    const sanitizeStartTime = (candidate?: string, fallback?: string): string => {
      if (candidate) {
        const m = candidate.trim().match(/^(\d{1,2}):(\d{2})$/);
        if (m) {
          const h = Math.min(22, Math.max(5, Number(m[1])));
          const min = Math.min(59, Math.max(0, Number(m[2])));
          return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
        }
      }
      return fallback ?? '09:00';
    };

    const clampHours = (val?: number, fallback = 7): number =>
      typeof val === 'number' && Number.isFinite(val) ? Math.min(14, Math.max(2, val)) : fallback;
    const clampBudget = (val?: number, fallback = 3000): number =>
      typeof val === 'number' && Number.isFinite(val)
        ? Math.min(200000, Math.max(200, Math.round(val)))
        : fallback;
    const clampDays = (val?: number, fallback = 1): number =>
      typeof val === 'number' && Number.isFinite(val)
        ? Math.min(14, Math.max(1, Math.round(val)))
        : fallback;

    if (options.currentProfile) {
      const baseCity = mods.city?.trim() || options.currentProfile.city;
      const cityChanged = Boolean(
        mods.city && mods.city.trim().toLowerCase() !== options.currentProfile.city.toLowerCase()
      );
      const startChanged = Boolean(mods.startingLocation?.trim());
      const resolvedStart = startChanged
        ? await resolveStartingCoordinatesLive(baseCity, mods.startingLocation!.trim())
        : null;
      const basePreferred = cityChanged ? [] : options.currentProfile.preferredAttractions ?? [];
      const baseExcluded = cityChanged ? [] : options.currentProfile.excludedAttractions ?? [];

      return {
        ...options.currentProfile,
        city: baseCity,
        destinationState: mods.destinationState ?? (cityChanged ? undefined : options.currentProfile.destinationState),
        startingLocation: resolvedStart
          ? resolvedStart.name
          : options.currentProfile.startingLocation,
        startLat: resolvedStart ? resolvedStart.lat : options.currentProfile.startLat,
        startLng: resolvedStart ? resolvedStart.lng : options.currentProfile.startLng,
        availableHours: clampHours(mods.availableHours, options.currentProfile.availableHours),
        tripDays: clampDays(mods.tripDays, options.currentProfile.tripDays ?? 1),
        visitorType: mods.visitorType ?? options.currentProfile.visitorType ?? 'indian',
        weatherAware: mods.weatherAware ?? options.currentProfile.weatherAware ?? true,
        budgetInr: clampBudget(mods.budgetInr, options.currentProfile.budgetInr),
        crowdTolerance: mods.crowdTolerance ?? options.currentProfile.crowdTolerance,
        travelPace: mods.travelPace ?? options.currentProfile.travelPace,
        transportMode: mods.transportMode ?? options.currentProfile.transportMode,
        startTime: sanitizeStartTime(mods.startTime, options.currentProfile.startTime),
        interests:
          mods.interests && mods.interests.length > 0
            ? mods.interests
            : options.currentProfile.interests,
        preferredAttractions: Array.from(
          new Set([...basePreferred, ...(mods.addAttractions ?? [])])
        ).filter(
          (p) =>
            !(mods.removeAttractions ?? []).some(
              (rem) => rem.toLowerCase() === p.toLowerCase()
            )
        ),
        excludedAttractions: Array.from(
          new Set([...baseExcluded, ...(mods.removeAttractions ?? [])])
        ),
        naturalLanguagePrompt: options.message,
      };
    }

    const parsedProfile = await parseNaturalLanguageProfile(options.message, {
      travelDate: today,
    });
    const resolvedStart = mods.startingLocation?.trim()
      ? await resolveStartingCoordinatesLive(parsedProfile.city, mods.startingLocation.trim())
      : null;

    return {
      ...parsedProfile,
      startingLocation: resolvedStart ? resolvedStart.name : parsedProfile.startingLocation,
      startLat: resolvedStart ? resolvedStart.lat : parsedProfile.startLat,
      startLng: resolvedStart ? resolvedStart.lng : parsedProfile.startLng,
      availableHours: clampHours(mods.availableHours, parsedProfile.availableHours),
      budgetInr: clampBudget(mods.budgetInr, parsedProfile.budgetInr),
      tripDays: clampDays(mods.tripDays, parsedProfile.tripDays ?? 1),
      visitorType: mods.visitorType ?? 'indian',
      travellers: parsedProfile.travellers ?? 1,
      weatherAware: mods.weatherAware ?? true,
    };
  }

  // Page 7: Fast SSE Streaming AI Assistant (handles ANY prompt + live dynamic replanning)
  app.post('/api/assistant/chat/stream', aiRateLimit, optionalAuth, async (req: AuthRequest, res) => {
    const parsed = assistantRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please type a message to start chatting.' });
      return;
    }
    if (!isGroqConfigured()) {
      res.status(503).json({ error: AI_UNAVAILABLE });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      if (!res.writableEnded) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      }
    };

    try {
      const allPlaces = await getPlacesWithDetails();
      const history: ChatHistoryTurn[] = parsed.data.history;
      const mayNeedReplan = detectReplanIntent(parsed.data.message);

      if (!mayNeedReplan) {
        // Ultra-fast direct streaming path (sub-second time-to-first-token) for ANY prompt
        for await (const chunk of streamFriendlyAssistantReply({
          message: parsed.data.message,
          history,
          currentProfile: (parsed.data.currentProfile as TravellerProfileInput | null | undefined) ?? undefined,
          currentStopNames: parsed.data.currentStopNames,
          places: allPlaces,
        })) {
          sendEvent('delta', { text: chunk });
        }
        sendEvent('done', { shouldReplan: false });
        res.end();
        return;
      }

      // Replanning candidate path: classify rapidly with Flash Lite
      sendEvent('status', { label: 'Checking your trip details...' });
        const safeCurrentProfile =
          (parsed.data.currentProfile as TravellerProfileInput | null | undefined) ?? undefined;
        const actionPlan = await interpretAssistantMessage({
        message: parsed.data.message,
        history,
        currentProfile: safeCurrentProfile,
        currentStopNames: parsed.data.currentStopNames,
        availablePlaceNames: allPlaces.map((p) => `${p.name} (${p.city}, ${p.state})`),
      });

      if (!actionPlan.shouldReplan) {
        // Stream directly for a richer, friendlier answer if it turned out to be a general question
        if (actionPlan.reply?.trim()) {
          sendEvent('delta', { text: actionPlan.reply });
        } else {
          for await (const chunk of streamFriendlyAssistantReply({
            message: parsed.data.message,
            history,
            currentProfile: safeCurrentProfile,
            currentStopNames: parsed.data.currentStopNames,
            places: allPlaces,
          })) {
            sendEvent('delta', { text: chunk });
          }
        }
        sendEvent('done', { shouldReplan: false });
        res.end();
        return;
      }

      sendEvent('status', { label: 'Validating destination & optimizing crowd-aware route...' });

      const userId = await resolveDbUserId(req);
      if (!userId) {
        sendEvent('error', { error: 'Please sign in with Google to generate or modify an itinerary.' });
        res.end();
        return;
      }
      const fullCurrentProfile =
        parsed.data.currentProfile &&
        parsed.data.currentProfile.city &&
        parsed.data.currentProfile.startingLocation &&
        parsed.data.currentProfile.travelDate &&
        parsed.data.currentProfile.startTime
          ? (parsed.data.currentProfile as TravellerProfileInput)
          : undefined;
      const mergedProfile = await buildMergedProfileForReplan({
        message: parsed.data.message,
        currentProfile: fullCurrentProfile,
        mods: actionPlan.modifications,
      });

      const updatedItinerary = await executeFullPlanningWorkflow({
        input: mergedProfile,
        userId,
        sessionId: getSessionId(req) ?? crypto.randomUUID(),
      });

      if (actionPlan.reply?.trim()) {
        sendEvent('delta', { text: `${actionPlan.reply.trim()}\n\n` });
      }

      const route = updatedItinerary.selectedRoute;
      const summaryMarkdown = `### Route ready: ${updatedItinerary.profile.city}\n- **Stops:** ${route.stops.map((s) => s.name).join(' → ')}\n- **Duration:** ${route.totalJourneyMins} min, back by ${route.returnArrivalTime}\n- **Estimated cost:** ₹${route.estimatedBudgetInr} per day, ${route.crowdExposureLabel.toLowerCase()} crowds`;

      sendEvent('delta', { text: summaryMarkdown });
      sendEvent('itinerary', { updatedItinerary });
      sendEvent('done', { shouldReplan: true });
      res.end();
    } catch (error) {
      console.error('POST /api/assistant/chat/stream error:', error);
      sendEvent('error', {
        error:
          error instanceof PlanningError || error instanceof InvalidDestinationQueryError || /Groq/.test(String(error))
            ? (error as Error).message
            : 'Something went wrong while generating a response. Please try again.',
      });
      res.end();
    }
  });

  // Page 7: Non-streaming fallback endpoint (backwards-compatible)
  app.post('/api/assistant/chat', aiRateLimit, optionalAuth, async (req: AuthRequest, res) => {
    try {
      const parsed = assistantRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Please type a message to start chatting.' });
        return;
      }
      if (!isGroqConfigured()) {
        res.status(503).json({ error: AI_UNAVAILABLE });
        return;
      }

      const allPlaces = await getPlacesWithDetails();
      const history: ChatHistoryTurn[] = parsed.data.history;

      const safeCurrentProfile =
        (parsed.data.currentProfile as TravellerProfileInput | null | undefined) ?? undefined;
      const fullCurrentProfile =
        parsed.data.currentProfile &&
        parsed.data.currentProfile.city &&
        parsed.data.currentProfile.startingLocation &&
        parsed.data.currentProfile.travelDate &&
        parsed.data.currentProfile.startTime
          ? (parsed.data.currentProfile as TravellerProfileInput)
          : undefined;

      if (!detectReplanIntent(parsed.data.message)) {
        let reply = '';
        for await (const chunk of streamFriendlyAssistantReply({
          message: parsed.data.message,
          history,
          currentProfile: safeCurrentProfile,
          currentStopNames: parsed.data.currentStopNames,
          places: allPlaces,
        })) {
          reply += chunk;
        }
        res.json({ reply: reply.trim(), shouldReplan: false, updatedItinerary: null });
        return;
      }

      const actionPlan = await interpretAssistantMessage({
        message: parsed.data.message,
        history,
        currentProfile: safeCurrentProfile,
        currentStopNames: parsed.data.currentStopNames,
        availablePlaceNames: allPlaces.map((p) => `${p.name} (${p.city}, ${p.state})`),
      });

      let updatedItinerary = null;
      if (actionPlan.shouldReplan) {
        const userId = await resolveDbUserId(req);
        if (!userId) {
          res.status(401).json({ error: 'Please sign in with Google to generate or modify an itinerary.' });
          return;
        }
        const mergedProfile = await buildMergedProfileForReplan({
          message: parsed.data.message,
          currentProfile: fullCurrentProfile,
          mods: actionPlan.modifications,
        });

        updatedItinerary = await executeFullPlanningWorkflow({
          input: mergedProfile,
          userId,
          sessionId: getSessionId(req) ?? crypto.randomUUID(),
        });
      }

      res.json({
        reply: actionPlan.reply,
        shouldReplan: actionPlan.shouldReplan,
        updatedItinerary,
      });
    } catch (error) {
      console.error('POST /api/assistant/chat error:', error);
      const known = error instanceof InvalidDestinationQueryError || error instanceof PlanningError;
      res.status(known ? 400 : 500).json({
        error: known ? (error as Error).message : 'The assistant could not process your request.',
      });
    }
  });
}
