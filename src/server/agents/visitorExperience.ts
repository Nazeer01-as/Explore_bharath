import { eq } from 'drizzle-orm';
import {
  buildAspectBreakdown,
  computeDeterministicReviewAnalysis,
  db,
  DEFAULT_REVIEW_WEIGHTS,
  invalidatePlacesCache,
  reviewAnalyses,
  touristPlaces,
  touristReviews,
} from '../db/repository.ts';
import { generateStructuredJson } from '../lib/geminiClient.ts';
import type {
  PlaceRecord,
  AspectSentimentScore,
  AspectSentimentSummary,
  ReviewAnalysisData,
  ReviewWeights,
} from '../../shared/types.ts';

interface GeminiReviewResponse {
  physicalScore: number;
  atmosphereScore: number;
  culturalScore: number;
  crowdComfortScore: number;
  accessibilityValueScore: number;
  positiveRatio: number;
  neutralRatio: number;
  negativeRatio: number;
  crowdComplaintRate: number;
  waitComplaintRate: number;
  summary: string;
  keyHighlights: string[];
  cautionPoints: string[];
}

/**
 * Visitor Experience Module (Consolidated Review Analysis & Experience Scoring)
 * Evaluates both curated demonstration reviews and real traveler submissions stored in PostgreSQL
 * across 5 structured aspects (Architecture, Atmosphere, Cultural Value, Crowd Comfort, Access/Value)
 * while maintaining the paper's 3 core satisfaction dimensions:
 *   ReviewScore = wP * Physical + wA * Atmosphere + wC * Cultural
 */
export async function analyzePlaceReviewsWithGemini(
  placeId: number,
  weights: ReviewWeights = DEFAULT_REVIEW_WEIGHTS
): Promise<ReviewAnalysisData> {
  const [place] = await db
    .select()
    .from(touristPlaces)
    .where(eq(touristPlaces.id, placeId))
    .limit(1);
  if (!place) {
    throw new Error(`Tourist place ${placeId} not found.`);
  }

  const reviews = await db
    .select()
    .from(touristReviews)
    .where(eq(touristReviews.placeId, placeId));

  const realCount = reviews.filter((r) => !r.isDemoData).length;
  const demoCount = reviews.length - realCount;

  const totalW = weights.physical + weights.atmosphere + weights.cultural || 1;
  const normW: ReviewWeights = {
    physical: Number((weights.physical / totalW).toFixed(3)),
    atmosphere: Number((weights.atmosphere / totalW).toFixed(3)),
    cultural: Number((weights.cultural / totalW).toFixed(3)),
  };

  let result: ReviewAnalysisData;

  if (!process.env.GEMINI_API_KEY || reviews.length === 0) {
    result = computeDeterministicReviewAnalysis(reviews, normW);
  } else {
    try {
      const schema = {
        type: 'object',
        properties: {
          physicalScore: { type: 'number', description: '0.0 to 1.0 architectural/physical craftsmanship score' },
          atmosphereScore: { type: 'number', description: '0.0 to 1.0 ambience/serenity/cleanliness score' },
          culturalScore: { type: 'number', description: '0.0 to 1.0 cultural/historical significance score' },
          crowdComfortScore: { type: 'number', description: '0.0 to 1.0 score reflecting low crowd/queue stress (1 = calm, 0 = congested)' },
          accessibilityValueScore: { type: 'number', description: '0.0 to 1.0 score for ticket value, walkways, shade, and metro/transport access' },
          positiveRatio: { type: 'number', description: '0.0 to 1.0 share of positive reviews' },
          neutralRatio: { type: 'number', description: '0.0 to 1.0 share of neutral reviews' },
          negativeRatio: { type: 'number', description: '0.0 to 1.0 share of negative reviews' },
          crowdComplaintRate: { type: 'number', description: '0.0 to 1.0 share citing heavy crowds' },
          waitComplaintRate: { type: 'number', description: '0.0 to 1.0 share citing long ticket/security queues' },
          summary: { type: 'string', description: '2-sentence transparent synthesis of review findings' },
          keyHighlights: { type: 'array', items: { type: 'string' }, description: '3-4 concise strengths' },
          cautionPoints: { type: 'array', items: { type: 'string' }, description: '1-3 concise cautions or queue tips' },
        },
        required: [
          'physicalScore',
          'atmosphereScore',
          'culturalScore',
          'crowdComfortScore',
          'accessibilityValueScore',
          'positiveRatio',
          'neutralRatio',
          'negativeRatio',
          'crowdComplaintRate',
          'waitComplaintRate',
          'summary',
          'keyHighlights',
          'cautionPoints',
        ],
      };

      const reviewBlock = reviews
        .map(
          (r, i) =>
            `${i + 1}. [${r.isDemoData ? 'Curated Demo' : 'Real User'} | ${r.rating}/5 | ${r.visitSeason}] ${r.reviewText}`
        )
        .join('\n');

      const parsed = await generateStructuredJson<GeminiReviewResponse>({
        input: `Destination: ${place.name} (${place.city})
Category: ${place.category}
Corpus Breakdown: ${realCount} real traveler submissions, ${demoCount} curated demonstration reviews.

Visitor Reviews:
${reviewBlock}

Perform strict Aspect-Based Sentiment Analysis (ABSA) across all 5 aspects (physical architecture, atmosphere/serenity, cultural/historical value, crowd/queue comfort, accessibility/value). Never invent visitor experiences not present in the reviews above.`,
        systemInstruction:
          'You are the Visitor Experience Module (Aspect-Based Review Sentiment Analyzer) for Explore Barath. Return calibrated numeric scores between 0.0 and 1.0 grounded strictly in the provided reviews.',
        schema,
        thinkingLevel: 'low',
      });

      const clamp = (n: number) => Number(Math.max(0, Math.min(1, Number(n) || 0)).toFixed(3));
      const physicalScore = clamp(parsed.physicalScore);
      const atmosphereScore = clamp(parsed.atmosphereScore);
      const culturalScore = clamp(parsed.culturalScore);
      const crowdComfortScore = clamp(parsed.crowdComfortScore);
      const accessValueScore = clamp(parsed.accessibilityValueScore);
      const compositeScore = Number(
        (
          normW.physical * physicalScore +
          normW.atmosphere * atmosphereScore +
          normW.cultural * culturalScore
        ).toFixed(3)
      );

      const toSent = (s: number): 'positive' | 'neutral' | 'negative' =>
        s >= 0.75 ? 'positive' : s >= 0.55 ? 'neutral' : 'negative';

      const baseBreakdown = buildAspectBreakdown(
        reviews,
        physicalScore,
        atmosphereScore,
        culturalScore,
        clamp(parsed.crowdComplaintRate),
        clamp(parsed.waitComplaintRate)
      );

      const aspects: AspectSentimentScore[] = [
        {
          aspect: 'Architecture & Craftsmanship',
          score: physicalScore,
          sentiment: toSent(physicalScore),
          mentions: baseBreakdown.aspects[0].mentions,
        },
        {
          aspect: 'Atmosphere & Serenity',
          score: atmosphereScore,
          sentiment: toSent(atmosphereScore),
          mentions: baseBreakdown.aspects[1].mentions,
        },
        {
          aspect: 'Cultural & Historical Value',
          score: culturalScore,
          sentiment: toSent(culturalScore),
          mentions: baseBreakdown.aspects[2].mentions,
        },
        {
          aspect: 'Crowd & Queue Comfort',
          score: crowdComfortScore,
          sentiment: toSent(crowdComfortScore),
          mentions: baseBreakdown.aspects[3].mentions,
        },
        {
          aspect: 'Accessibility & Ticket Value',
          score: accessValueScore,
          sentiment: toSent(accessValueScore),
          mentions: baseBreakdown.aspects[4].mentions,
        },
      ];

      const aspectBreakdown: AspectSentimentSummary = {
        aspects,
        demoReviewCount: demoCount,
        realUserReviewCount: realCount,
        corpusProvenance:
          realCount > 0
            ? `Gemini ABSA over Hybrid Corpus (${realCount} real user + ${demoCount} curated demo reviews)`
            : `Gemini ABSA over Curated Academic Demonstration Corpus (${demoCount} reviews)`,
      };

      result = {
        physicalScore,
        atmosphereScore,
        culturalScore,
        compositeScore,
        positiveRatio: clamp(parsed.positiveRatio),
        neutralRatio: clamp(parsed.neutralRatio),
        negativeRatio: clamp(parsed.negativeRatio),
        crowdComplaintRate: clamp(parsed.crowdComplaintRate),
        waitComplaintRate: clamp(parsed.waitComplaintRate),
        summary: parsed.summary,
        keyHighlights: parsed.keyHighlights.slice(0, 4),
        cautionPoints: parsed.cautionPoints.slice(0, 3),
        weightsUsed: normW,
        analyzedBy: 'Gemini Aspect-Based Sentiment Analyzer (5 Aspects)',
        aspectBreakdown,
      };
    } catch (error) {
      console.warn(
        'Gemini ABSA fallback to deterministic multi-aspect analyzer:',
        error instanceof Error ? error.message : String(error)
      );
      result = computeDeterministicReviewAnalysis(reviews, normW);
    }
  }

  await db
    .insert(reviewAnalyses)
    .values({
      placeId,
      physicalScore: result.physicalScore,
      atmosphereScore: result.atmosphereScore,
      culturalScore: result.culturalScore,
      compositeScore: result.compositeScore,
      positiveRatio: result.positiveRatio,
      neutralRatio: result.neutralRatio,
      negativeRatio: result.negativeRatio,
      crowdComplaintRate: result.crowdComplaintRate,
      waitComplaintRate: result.waitComplaintRate,
      summary: result.summary,
      keyHighlights: result.keyHighlights,
      cautionPoints: result.cautionPoints,
      weightsUsed: result.weightsUsed,
      analyzedBy: result.analyzedBy,
      aspectScoresJson: (result.aspectBreakdown ?? null) as unknown as Record<string, unknown>,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: reviewAnalyses.placeId,
      set: {
        physicalScore: result.physicalScore,
        atmosphereScore: result.atmosphereScore,
        culturalScore: result.culturalScore,
        compositeScore: result.compositeScore,
        positiveRatio: result.positiveRatio,
        neutralRatio: result.neutralRatio,
        negativeRatio: result.negativeRatio,
        crowdComplaintRate: result.crowdComplaintRate,
        waitComplaintRate: result.waitComplaintRate,
        summary: result.summary,
        keyHighlights: result.keyHighlights,
        cautionPoints: result.cautionPoints,
        weightsUsed: result.weightsUsed,
        analyzedBy: result.analyzedBy,
        aspectScoresJson: (result.aspectBreakdown ?? null) as unknown as Record<string, unknown>,
        updatedAt: new Date(),
      },
    });

  invalidatePlacesCache();
  return result;
}


/**
 * Unified Visitor Experience Score used by Context-Aware Route Optimization.
 * Single source of truth for the weighted aspect satisfaction formula:
 *   ReviewScore = (wP * Physical + wA * Atmosphere + wC * Cultural) / (wP + wA + wC)
 * Falls back transparently to curated reference rating/5 when no analysis row exists.
 */
export function computeVisitorExperienceScore(
  place: PlaceRecord,
  reviewWeights: ReviewWeights = DEFAULT_REVIEW_WEIGHTS,
  useReviewScores = true
): number {
  if (!useReviewScores) return 0.7;
  const ra = place.reviewAnalysis;
  if (!ra) return place.verifiedRating / 5;
  const totalW =
    reviewWeights.physical + reviewWeights.atmosphere + reviewWeights.cultural || 1;
  return (
    (reviewWeights.physical * ra.physicalScore +
      reviewWeights.atmosphere * ra.atmosphereScore +
      reviewWeights.cultural * ra.culturalScore) /
    totalW
  );
}
