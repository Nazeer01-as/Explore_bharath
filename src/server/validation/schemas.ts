import { z } from 'zod';

export const routeWeightsSchema = z
  .object({
    interest: z.number().min(0).max(1),
    popularity: z.number().min(0).max(1),
    reviewScore: z.number().min(0).max(1),
    crowd: z.number().min(0).max(1),
    travelTime: z.number().min(0).max(1),
  })
  .optional();

export const reviewWeightsSchema = z
  .object({
    physical: z.number().min(0).max(1),
    atmosphere: z.number().min(0).max(1),
    cultural: z.number().min(0).max(1),
  })
  .optional();

export const profileInputSchema = z.object({
  startingLocation: z.string().min(1).max(200),
  startLat: z.number().min(-90).max(90).nullish().transform((v) => v ?? undefined),
  startLng: z.number().min(-180).max(180).nullish().transform((v) => v ?? undefined),
  city: z.string().trim().min(2).max(300),
  destinationState: z.string().trim().max(300).nullish().transform((v) => v ?? undefined),
  travelDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  startTime: z.string().regex(/^\d{2}:\d{2}$/),
  availableHours: z.number().min(2).max(14),
  tripDays: z.number().int().min(1).max(14).default(1),
  visitorType: z.enum(['indian', 'foreign']).default('indian'),
  travellers: z.number().int().min(1).max(20).default(1),
  weatherAware: z.boolean().default(true),
  budgetInr: z.number().transform((v) => Math.round(v)).pipe(z.number().int().min(200).max(200000)),
  interests: z.array(z.string().min(1).max(40)).min(1).max(12),
  preferredAttractions: z.array(z.string().max(120)).max(20).default([]),
  excludedAttractions: z.array(z.string().max(120)).max(20).nullish().transform((v) => v ?? undefined),
  travelPace: z.enum(['relaxed', 'moderate', 'fast']),
  crowdTolerance: z.enum(['low', 'moderate', 'high']),
  groupType: z.enum(['solo', 'couple', 'family', 'friends', 'seniors']),
  transportMode: z.enum(['DRIVE', 'TRANSIT', 'WALK', 'TWO_WHEELER']),
  naturalLanguagePrompt: z.string().max(1000).nullish().transform((v) => v ?? undefined),
  weights: routeWeightsSchema,
  reviewWeights: reviewWeightsSchema,
  sessionId: z.string().min(4).max(100).optional(),
  existingItineraryId: z.number().int().positive().optional(),
});
