import { importAttachedDatasets } from '../data/attachedDatasetLoader.ts';
import { desc, eq, and, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  crowdObservations,
  crowdPredictions,
  evaluationRuns,
  generatedItineraries,
  itineraryPlaces,
  placeOpeningHours,
  reviewAnalyses,
  stateTourismSummaries,
  touristPlaces,
  touristReviews,
  tourismYearlyStatistics,
  travellerProfiles,
  userFeedback,
  users,
} from './schema.ts';
import { INDIAN_HERITAGE_SEED } from '../data/indianHeritageSeed.ts';
import {
  INDIAN_STATES_AND_UTS,
  LEGACY_HERITAGE_ENRICHMENT,
  PAN_INDIA_DESTINATIONS,
  TOURISM_CATEGORIES,
  type PanIndiaSeedPlace,
} from '../data/panIndiaDestinations.ts';
import {
  deduplicateAndValidatePlaces,
} from '../data/catalogBuilder.ts';
import type {
  AspectSentimentScore,
  AspectSentimentSummary,
  GeneratedItineraryResponse,
  IndiaRegion,
  MultiDayPlanEntry,
  PlaceRecord,
  ReviewWeights,
  RouteAlternative,
  SmartBudgetBreakdown,
  TourismCategory,
  TravellerProfileInput,
  ValidationReport,
  WeatherForecastDay,
} from '../../shared/types.ts';

let seedPromise: Promise<void> | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;
let cachedPlacesSnapshot: { expiresAt: number; data: PlaceRecord[] } | null = null;
let cachedMetaSnapshot: {
  expiresAt: number;
  data: Awaited<ReturnType<typeof computeCatalogMeta>>;
} | null = null;

export function invalidatePlacesCache(): void {
  cachedPlacesSnapshot = null;
  cachedMetaSnapshot = null;
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    chunks.push(arr.slice(i, i + size));
  }
  return chunks;
}

function haversineDistanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const DEFAULT_REVIEW_WEIGHTS: ReviewWeights = {
  physical: 0.4,
  atmosphere: 0.38,
  cultural: 0.22,
};

/**
 * Supplemental curated multi-aspect academic reviews per monument slug
 * (transparently tagged as Demonstration Corpus — never fabricated user logs).
 */
const SUPPLEMENTAL_DEMO_REVIEWS: Record<
  string,
  Array<{ authorLabel: string; rating: number; visitSeason: string; reviewText: string }>
> = {
  'red-fort-delhi': [
    {
      authorLabel: 'Demo Visitor #104 (Accessibility & Senior Traveler)',
      rating: 4,
      visitSeason: 'Autumn Morning',
      reviewText:
        'Flat sandstone pathways from Lahori Gate toward Diwan-i-Aam are easy to walk, audio guides are good value for ₹50, and water stations are available near the museum.',
    },
    {
      authorLabel: 'Demo Visitor #105 (Photography Enthusiast)',
      rating: 5,
      visitSeason: 'Winter Morning',
      reviewText:
        'Golden light on the red sandstone arches and carved marble pavilions is unmatched before 10:30 AM, with far fewer crowds along the Rang Mahal courtyard.',
    },
  ],
  'qutub-minar-delhi': [
    {
      authorLabel: 'Demo Visitor #204 (Heritage Photographer)',
      rating: 5,
      visitSeason: 'Spring Morning',
      reviewText:
        'The carved Quranic inscriptions on the fluted sandstone tower and shaded green lawns around Alai Darwaza offer superb photography and good ticket value.',
    },
    {
      authorLabel: 'Demo Visitor #205 (Weekend Family Group)',
      rating: 4,
      visitSeason: 'Winter Afternoon',
      reviewText:
        'Easy metro access from Qutab Minar station, though weekend midday security lines and tour groups crowd the central Iron Pillar courtyard.',
    },
  ],
  'humayuns-tomb-delhi': [
    {
      authorLabel: 'Demo Visitor #304 (Architecture Researcher)',
      rating: 5,
      visitSeason: 'Winter Morning',
      reviewText:
        'Symmetrical Persian charbagh gardens, tranquil water channels, and sandstone-marble dome geometry make this peaceful and uncrowded even late morning.',
    },
    {
      authorLabel: 'Demo Visitor #305 (Family Traveler)',
      rating: 5,
      visitSeason: 'Autumn Afternoon',
      reviewText:
        'Clean walkways, shaded resting benches, minimal entry queue, and rich Mughal dynastic history in the adjacent Sundar Nursery corridor.',
    },
  ],
  'india-gate-delhi': [
    {
      authorLabel: 'Demo Visitor #404 (Evening Walker)',
      rating: 5,
      visitSeason: 'Winter Evening',
      reviewText:
        'Free entry, wide Kartavya Path promenade, illuminated sandstone memorial arch, and lively civic atmosphere after sunset, though weekend parking gets busy.',
    },
    {
      authorLabel: 'Demo Visitor #405 (Morning Runner)',
      rating: 5,
      visitSeason: 'Spring Morning',
      reviewText:
        'Very peaceful before 9 AM with clean manicured lawns, drinking water kiosks, and direct access to the National War Memorial.',
    },
  ],
  'lotus-temple-delhi': [
    {
      authorLabel: 'Demo Visitor #504 (Solo Traveler)',
      rating: 5,
      visitSeason: 'Weekday Morning',
      reviewText:
        'Remarkable white marble petal architecture and strictly silent prayer hall atmosphere; free entry and smooth queue movement on weekday mornings.',
    },
    {
      authorLabel: 'Demo Visitor #505 (Weekend Visitor)',
      rating: 4,
      visitSeason: 'Sunday Afternoon',
      reviewText:
        'Stunning reflective pools and serene interior, but the barefoot shoe-deposit queue took 30 minutes under afternoon sun on Sunday.',
    },
  ],
  'akshardham-temple-delhi': [
    {
      authorLabel: 'Demo Visitor #604 (Cultural Visitor)',
      rating: 5,
      visitSeason: 'Weekday Morning',
      reviewText:
        'Intricate pink sandstone and white marble carvings showcase traditional craftsmanship and spiritual heritage; strict locker security adds 20-35 mins during peak hours.',
    },
    {
      authorLabel: 'Demo Visitor #605 (Family Traveler)',
      rating: 4,
      visitSeason: 'Weekend Evening',
      reviewText:
        'Spotlessly clean complex with a clean food court and musical fountain show, though weekend evening crowds create long locker queues.',
    },
  ],
  'lodhi-garden-delhi': [
    {
      authorLabel: 'Demo Visitor #704 (Nature & Heritage Lover)',
      rating: 5,
      visitSeason: 'Winter Morning',
      reviewText:
        '15th-century Sayyid and Lodi domes set inside tranquil shaded botanical lawns with zero entry fee, zero queues, and serene photography spots.',
    },
    {
      authorLabel: 'Demo Visitor #705 (Senior Traveler)',
      rating: 5,
      visitSeason: 'Spring Morning',
      reviewText:
        'Paved shaded walking loops, abundant benches, and peaceful atmosphere make it the most relaxing heritage break in central New Delhi.',
    },
  ],
  'taj-mahal-agra': [
    {
      authorLabel: 'Demo Visitor #804 (Sunrise Photographer)',
      rating: 5,
      visitSeason: 'Winter Sunrise',
      reviewText:
        'Entering East Gate at 6:15 AM gave soft rose light on the white marble dome and pietra dura inlay with under 15-minute queues; pre-booked online tickets save huge time.',
    },
    {
      authorLabel: 'Demo Visitor #805 (Midday Traveler)',
      rating: 4,
      visitSeason: 'Weekend Noon',
      reviewText:
        'Unrivaled Mughal architecture and poignant cultural history, but midday sun on marble and heavy weekend security lines at the mausoleum chamber test patience.',
    },
  ],
  'agra-fort-agra': [
    {
      authorLabel: 'Demo Visitor #904 (History Enthusiast)',
      rating: 5,
      visitSeason: 'Winter Morning',
      reviewText:
        'Massive red sandstone fortifications, marble Khas Mahal pavilions, and balcony views toward the Taj Mahal; far less crowded than Taj Mahal around 10 AM.',
    },
    {
      authorLabel: 'Demo Visitor #905 (Family Visitor)',
      rating: 4,
      visitSeason: 'Autumn Afternoon',
      reviewText:
        'Well-signposted heritage courtyards and short 10-minute ticket lines, though the uphill entry ramp is steep in warm midday sun.',
    },
  ],
  'mehtab-bagh-agra': [
    {
      authorLabel: 'Demo Visitor #1004 (Sunset Photographer)',
      rating: 5,
      visitSeason: 'Winter Sunset',
      reviewText:
        'Serene Yamuna riverfront garden aligned symmetrically with the Taj Mahal; peaceful pathways, minimal waiting, and golden sunset reflections.',
    },
    {
      authorLabel: 'Demo Visitor #1005 (Couple Traveler)',
      rating: 5,
      visitSeason: 'Spring Late Afternoon',
      reviewText:
        'Quiet charbagh atmosphere away from city traffic with reasonable ticket pricing and clean walking paths.',
    },
  ],
  'itimad-ud-daulah-agra': [
    {
      authorLabel: 'Demo Visitor #1104 (Art Historian)',
      rating: 5,
      visitSeason: 'Winter Morning',
      reviewText:
        'Delicate marble lattice screens and earliest Mughal pietra dura floral inlay work; almost zero queue and calm riverside courtyard.',
    },
    {
      authorLabel: 'Demo Visitor #1105 (Solo Traveler)',
      rating: 5,
      visitSeason: 'Weekday Afternoon',
      reviewText:
        'A hidden architectural gem with super affordable entry fee, unhurried photography, and intimate cultural craftsmanship.',
    },
  ],
  'fatehpur-sikri-agra': [
    {
      authorLabel: 'Demo Visitor #1204 (Architecture Enthusiast)',
      rating: 5,
      visitSeason: 'Winter Morning',
      reviewText:
        'Buland Darwaza and Panch Mahal showcase remarkable red sandstone fusion architecture and Emperor Akbar’s historic capital; arriving before 10 AM avoids shuttle queues.',
    },
    {
      authorLabel: 'Demo Visitor #1205 (Cultural Explorer)',
      rating: 4,
      visitSeason: 'Autumn Afternoon',
      reviewText:
        'Expansive UNESCO palace courtyards with deep historical resonance; bring water and comfortable shoes as open sandstone plazas warm up midday.',
    },
  ],
};

function buildAspectBreakdown(
  reviews: Array<{ rating: number; reviewText: string; isDemoData?: boolean }>,
  physicalScore: number,
  atmosphereScore: number,
  culturalScore: number,
  crowdComplaintRate: number,
  waitComplaintRate: number
): AspectSentimentSummary {
  const accessKw = [
    'metro',
    'value',
    'affordable',
    'free',
    'clean',
    'pathway',
    'bench',
    'walk',
    'signpost',
    'water',
    'ticket',
    'shuttle',
    'accessible',
  ];
  let accessHits = 0;
  let physMentions = 0;
  let atmoMentions = 0;
  let cultMentions = 0;
  let crowdMentions = 0;

  for (const r of reviews) {
    const lower = r.reviewText.toLowerCase();
    if (/(sandstone|marble|architecture|carved|dome|inlay|minaret|courtyard|stonework|arch)/.test(lower))
      physMentions++;
    if (/(peaceful|serene|calm|atmosphere|garden|quiet|shaded|clean|tranquil|sunset|sunrise)/.test(lower))
      atmoMentions++;
    if (/(history|historical|mughal|heritage|cultural|unesco|emperor|museum|dynasty|craftsmanship)/.test(lower))
      cultMentions++;
    if (/(crowd|queue|wait|line|busy|packed|bottleneck|uncrowded)/.test(lower)) crowdMentions++;
    if (accessKw.some((k) => lower.includes(k))) accessHits++;
  }

  const n = Math.max(reviews.length, 1);
  const crowdComfortScore = Number(
    Math.max(0.28, Math.min(0.96, 0.9 - crowdComplaintRate * 0.48 - waitComplaintRate * 0.32)).toFixed(3)
  );
  const accessScore = Number(
    Math.max(0.55, Math.min(0.95, 0.72 + (accessHits / n) * 0.2 - waitComplaintRate * 0.1)).toFixed(3)
  );

  const toSentiment = (score: number): 'positive' | 'neutral' | 'negative' =>
    score >= 0.75 ? 'positive' : score >= 0.55 ? 'neutral' : 'negative';

  const aspects: AspectSentimentScore[] = [
    {
      aspect: 'Architecture & Craftsmanship',
      score: physicalScore,
      sentiment: toSentiment(physicalScore),
      mentions: Math.max(physMentions, 1),
    },
    {
      aspect: 'Atmosphere & Serenity',
      score: atmosphereScore,
      sentiment: toSentiment(atmosphereScore),
      mentions: Math.max(atmoMentions, 1),
    },
    {
      aspect: 'Cultural & Historical Value',
      score: culturalScore,
      sentiment: toSentiment(culturalScore),
      mentions: Math.max(cultMentions, 1),
    },
    {
      aspect: 'Crowd & Queue Comfort',
      score: crowdComfortScore,
      sentiment: toSentiment(crowdComfortScore),
      mentions: Math.max(crowdMentions, 1),
    },
    {
      aspect: 'Accessibility & Ticket Value',
      score: accessScore,
      sentiment: toSentiment(accessScore),
      mentions: Math.max(accessHits, 1),
    },
  ];

  const realUserReviewCount = reviews.filter((r) => r.isDemoData === false).length;
  const demoReviewCount = reviews.length - realUserReviewCount;

  return {
    aspects,
    demoReviewCount,
    realUserReviewCount,
    corpusProvenance:
      realUserReviewCount > 0
        ? `Hybrid Corpus (${realUserReviewCount} real traveler submissions + ${demoReviewCount} curated academic demonstration reviews)`
        : `Curated Academic Demonstration Corpus (${demoReviewCount} multi-aspect reviews)`,
  };
}

function computeDeterministicReviewAnalysis(
  reviews: Array<{ rating: number; reviewText: string; isDemoData?: boolean }>,
  weights: ReviewWeights = DEFAULT_REVIEW_WEIGHTS
) {
  const physicalKw = [
    'sandstone',
    'marble',
    'architecture',
    'carved',
    'dome',
    'pillar',
    'inlay',
    'proportion',
    'symmetry',
    'minaret',
    'craftsmanship',
    'palace',
    'courtyard',
    'stonework',
  ];
  const atmosphereKw = [
    'peaceful',
    'serene',
    'calm',
    'atmosphere',
    'garden',
    'magical',
    'quiet',
    'shaded',
    'spacious',
    'tranquil',
    'restorative',
    'clean',
    'organized',
  ];
  const culturalKw = [
    'history',
    'historical',
    'mughal',
    'heritage',
    'cultural',
    'unesco',
    'dynasty',
    'emperor',
    'ancient',
    'legacy',
    'tradition',
    'inscriptions',
    'museum',
  ];
  const crowdKw = ['crowd', 'crowds', 'busy', 'packed', 'congested', 'heavy'];
  const waitKw = ['queue', 'queues', 'wait', 'waiting', 'line', 'lines', 'minutes', 'bottleneck'];

  let physicalHits = 0;
  let atmosphereHits = 0;
  let culturalHits = 0;
  let crowdComplaints = 0;
  let waitComplaints = 0;
  let positive = 0;
  let neutral = 0;
  let negative = 0;

  for (const r of reviews) {
    const lower = r.reviewText.toLowerCase();
    if (physicalKw.some((k) => lower.includes(k))) physicalHits++;
    if (atmosphereKw.some((k) => lower.includes(k))) atmosphereHits++;
    if (culturalKw.some((k) => lower.includes(k))) culturalHits++;

    const hasCrowdIssue =
      crowdKw.some((k) => lower.includes(k)) &&
      !lower.includes('less crowded') &&
      !lower.includes('fewer crowds') &&
      !lower.includes('uncrowded') &&
      !lower.includes('no crowd') &&
      !lower.includes('low crowd') &&
      !lower.includes('low-crowd');
    const hasWaitIssue =
      waitKw.some((k) => lower.includes(k)) &&
      !lower.includes('zero') &&
      !lower.includes('minimal wait') &&
      !lower.includes('minimal entry queue') &&
      !lower.includes('short 10-minute') &&
      !lower.includes('under 5') &&
      !lower.includes('under 10') &&
      !lower.includes('under 15') &&
      !lower.includes('smooth queue') &&
      !lower.includes('2-minute');

    if (hasCrowdIssue) crowdComplaints++;
    if (hasWaitIssue) waitComplaints++;

    if (r.rating >= 5) positive++;
    else if (r.rating === 4) {
      if (hasCrowdIssue || hasWaitIssue) neutral++;
      else positive++;
    } else {
      negative++;
    }
  }

  const n = Math.max(reviews.length, 1);
  const avgRatingNorm = reviews.reduce((acc, r) => acc + r.rating, 0) / (n * 5);
  const physicalScore = Number(
    Math.min(0.98, 0.72 + (physicalHits / n) * 0.16 + avgRatingNorm * 0.1).toFixed(3)
  );
  const atmosphereScore = Number(
    Math.min(
      0.97,
      Math.max(
        0.55,
        0.68 + (atmosphereHits / n) * 0.18 + avgRatingNorm * 0.12 - (crowdComplaints / n) * 0.16
      )
    ).toFixed(3)
  );
  const culturalScore = Number(
    Math.min(0.98, 0.7 + (culturalHits / n) * 0.18 + avgRatingNorm * 0.1).toFixed(3)
  );
  const compositeScore = Number(
    (
      weights.physical * physicalScore +
      weights.atmosphere * atmosphereScore +
      weights.cultural * culturalScore
    ).toFixed(3)
  );
  const crowdComplaintRate = Number((crowdComplaints / n).toFixed(2));
  const waitComplaintRate = Number((waitComplaints / n).toFixed(2));

  const aspectBreakdown = buildAspectBreakdown(
    reviews,
    physicalScore,
    atmosphereScore,
    culturalScore,
    crowdComplaintRate,
    waitComplaintRate
  );

  return {
    physicalScore,
    atmosphereScore,
    culturalScore,
    compositeScore,
    positiveRatio: Number((positive / n).toFixed(2)),
    neutralRatio: Number((neutral / n).toFixed(2)),
    negativeRatio: Number((negative / n).toFixed(2)),
    crowdComplaintRate,
    waitComplaintRate,
    summary: `Across ${n} analyzed visitor reviews (${aspectBreakdown.realUserReviewCount} real user, ${aspectBreakdown.demoReviewCount} curated demo), architecture scored ${(physicalScore * 100).toFixed(0)}%, atmosphere ${(atmosphereScore * 100).toFixed(0)}%, cultural heritage ${(culturalScore * 100).toFixed(0)}%, and crowd comfort ${(aspectBreakdown.aspects[3].score * 100).toFixed(0)}%.`,
    keyHighlights: [
      `Architecture & craftsmanship (${(physicalScore * 100).toFixed(0)}%)`,
      `Cultural & historical resonance (${(culturalScore * 100).toFixed(0)}%)`,
      `Visitor atmosphere & serenity (${(atmosphereScore * 100).toFixed(0)}%)`,
      `Accessibility & ticket value (${(aspectBreakdown.aspects[4].score * 100).toFixed(0)}%)`,
    ],
    cautionPoints:
      crowdComplaints > 0 || waitComplaints > 0
        ? [
            `Peak-hour crowd complaints noted in ${Math.round(crowdComplaintRate * 100)}% of reviews`,
            `Security or ticket queue delays noted in ${Math.round(waitComplaintRate * 100)}% of reviews`,
          ]
        : ['Consistently calm entry flow across sampled reviews'],
    weightsUsed: weights,
    analyzedBy: 'Multi-Aspect Lexical ABSA Analyzer (5 Aspects)',
    aspectBreakdown,
  };
}

function getAllPanIndiaSeedPlaces(): PanIndiaSeedPlace[] {
  const enrichedLegacy: PanIndiaSeedPlace[] = INDIAN_HERITAGE_SEED.map((item) => {
    const meta = LEGACY_HERITAGE_ENRICHMENT[item.slug] ?? {
      tourismCategory: 'Historical & Heritage' as TourismCategory,
      region: 'North' as IndiaRegion,
      nearbyHighlights: [],
    };
    return {
      ...item,
      tourismCategory: meta.tourismCategory,
      region: meta.region,
      nearbyHighlights: meta.nearbyHighlights,
      dataSource:
        meta.dataSource ??
        (item.unescoSite
          ? 'UNESCO World Heritage Centre / ASI / Ministry of Tourism'
          : 'ASI / Ministry of Tourism / OpenStreetMap'),
      lastVerifiedDate: meta.lastVerifiedDate ?? '2026-12',
    };
  });
  return deduplicateAndValidatePlaces([...enrichedLegacy, ...PAN_INDIA_DESTINATIONS]);
}

export async function ensureHeritageDataSeeded(): Promise<void> {
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      // Fast path: if the Pan-India catalogue and yearly datasets are already populated,
      // skip expensive per-row checks & CSV imports on cold starts (e.g. serverless / tests).
      if (process.env.FORCE_SEED !== 'true') {
        const [{ count: placeCountRaw }] = await db
          .select({ count: sql<number>`count(*)::int` })
          .from(touristPlaces);
        const [statsExists] = await db
          .select({ id: tourismYearlyStatistics.id })
          .from(tourismYearlyStatistics)
          .limit(1);
        if (Number(placeCountRaw) >= 1900 && statsExists) {
          return;
        }
      }

      const existing = await db
        .select({
          id: touristPlaces.id,
          slug: touristPlaces.slug,
          tourismCategory: touristPlaces.tourismCategory,
          nearbyHighlights: touristPlaces.nearbyHighlights,
          dataSource: touristPlaces.dataSource,
          lastVerifiedDate: touristPlaces.lastVerifiedDate,
        })
        .from(touristPlaces);

      const existingBySlug = new Map(existing.map((r) => [r.slug, r]));
      const allSeedPlaces = getAllPanIndiaSeedPlaces();

      const missingPlaces: PanIndiaSeedPlace[] = [];
      const toEnrich: Array<{ id: number; item: PanIndiaSeedPlace }> = [];

      for (const item of allSeedPlaces) {
        const row = existingBySlug.get(item.slug);
        if (!row) {
          missingPlaces.push(item);
        } else {
          const needsEnrichment =
            row.tourismCategory !== item.tourismCategory ||
            !row.nearbyHighlights ||
            row.nearbyHighlights.length === 0 ||
            !row.dataSource ||
            !row.lastVerifiedDate ||
            Boolean(item.imageUrl);
          if (needsEnrichment) {
            toEnrich.push({ id: row.id, item });
          }
        }
      }

      if (toEnrich.length > 0) {
        for (const batch of chunkArray(toEnrich, 25)) {
          await Promise.all(
            batch.map(({ id, item }) =>
              db
                .update(touristPlaces)
                .set({
                  ...(item.imageUrl ? { imageUrl: item.imageUrl } : {}),
                  tourismCategory: item.tourismCategory,
                  region: item.region,
                  nearbyHighlights: item.nearbyHighlights,
                  dataSource: item.dataSource,
                  lastVerifiedDate: item.lastVerifiedDate,
                })
                .where(eq(touristPlaces.id, id))
            )
          );
        }
      }

      if (missingPlaces.length > 0) {
        const insertedPlaces: Array<{ id: number; slug: string }> = [];
        for (const batch of chunkArray(missingPlaces, 60)) {
          const inserted = await db
            .insert(touristPlaces)
            .values(
              batch.map((item) => ({
                slug: item.slug,
                name: item.name,
                city: item.city,
                state: item.state,
                category: item.category,
                tourismCategory: item.tourismCategory,
                region: item.region,
                nearbyHighlights: item.nearbyHighlights,
                tags: item.tags,
                description: item.description,
                historicalContext: item.historicalContext,
                latitude: item.latitude,
                longitude: item.longitude,
                entryFeeInr: item.entryFeeInr,
                foreignEntryFeeInr: item.foreignEntryFeeInr,
                estimatedVisitMins: item.estimatedVisitMins,
                popularityScore: item.popularityScore,
                verifiedRating: item.verifiedRating,
                ratingSource: item.ratingSource,
                dataSource: item.dataSource,
                lastVerifiedDate: item.lastVerifiedDate,
                imageUrl: item.imageUrl,
                accentTheme: item.accentTheme,
                unescoSite: item.unescoSite,
                address: item.address,
                bestTimeToVisit: item.bestTimeToVisit,
              }))
            )
            .onConflictDoNothing()
            .returning({ id: touristPlaces.id, slug: touristPlaces.slug });
          insertedPlaces.push(...inserted);
        }

        const itemBySlug = new Map(missingPlaces.map((m) => [m.slug, m]));
        const allHoursRows: Array<typeof placeOpeningHours.$inferInsert> = [];
        const allReviewRows: Array<typeof touristReviews.$inferInsert> = [];
        const allAnalysisRows: Array<typeof reviewAnalyses.$inferInsert> = [];

        for (const ins of insertedPlaces) {
          const item = itemBySlug.get(ins.slug);
          if (!item) continue;
          const extraDemoReviews = SUPPLEMENTAL_DEMO_REVIEWS[item.slug] ?? [];
          const combinedDemoReviews = [...item.demoReviews, ...extraDemoReviews];

          for (let day = 0; day < 7; day++) {
            allHoursRows.push({
              placeId: ins.id,
              dayOfWeek: day,
              isOpen: !item.closedDays.includes(day),
              openMinutes: item.openMinutes,
              closeMinutes: item.closeMinutes,
              notes: item.hoursNote,
            });
          }

          for (const rev of combinedDemoReviews) {
            allReviewRows.push({
              placeId: ins.id,
              authorLabel: rev.authorLabel,
              rating: rev.rating,
              reviewText: rev.reviewText,
              visitSeason: rev.visitSeason,
              isDemoData: true,
              dataSourceLabel: 'Demonstration Dataset (Curated Multi-Aspect Academic Corpus)',
            });
          }

          const analysis = computeDeterministicReviewAnalysis(
            combinedDemoReviews.map((r) => ({ ...r, isDemoData: true }))
          );
          allAnalysisRows.push({
            placeId: ins.id,
            physicalScore: analysis.physicalScore,
            atmosphereScore: analysis.atmosphereScore,
            culturalScore: analysis.culturalScore,
            compositeScore: analysis.compositeScore,
            positiveRatio: analysis.positiveRatio,
            neutralRatio: analysis.neutralRatio,
            negativeRatio: analysis.negativeRatio,
            crowdComplaintRate: analysis.crowdComplaintRate,
            waitComplaintRate: analysis.waitComplaintRate,
            summary: analysis.summary,
            keyHighlights: analysis.keyHighlights,
            cautionPoints: analysis.cautionPoints,
            weightsUsed: analysis.weightsUsed,
            analyzedBy: analysis.analyzedBy,
            aspectScoresJson: analysis.aspectBreakdown as unknown as Record<string, unknown>,
          });
        }

        for (const batch of chunkArray(allHoursRows, 350)) {
          await db.insert(placeOpeningHours).values(batch);
        }
        for (const batch of chunkArray(allReviewRows, 200)) {
          await db.insert(touristReviews).values(batch);
        }
        for (const batch of chunkArray(allAnalysisRows, 100)) {
          await db.insert(reviewAnalyses).values(batch);
        }
      }

      // Ensure legacy supplemental reviews & missing review analyses for existing rows in bulk
      const existingAnalysisIds = new Set(
        (await db.select({ placeId: reviewAnalyses.placeId }).from(reviewAnalyses)).map(
          (r) => r.placeId
        )
      );
      const missingAnalysisLegacy = existing.filter((row) => !existingAnalysisIds.has(row.id));
      if (missingAnalysisLegacy.length > 0) {
        const allReviews = await db
          .select()
          .from(touristReviews)
          .where(
            inArray(
              touristReviews.placeId,
              missingAnalysisLegacy.map((r) => r.id)
            )
          );
        const revsByPlace = new Map<number, typeof allReviews>();
        for (const rev of allReviews) {
          const list = revsByPlace.get(rev.placeId) ?? [];
          list.push(rev);
          revsByPlace.set(rev.placeId, list);
        }
        const seedBySlug = new Map(allSeedPlaces.map((s) => [s.slug, s]));
        const toInsert: Array<typeof reviewAnalyses.$inferInsert> = [];
        for (const row of missingAnalysisLegacy) {
          const placeRevs = revsByPlace.get(row.id) ?? [];
          const seedMatch = seedBySlug.get(row.slug);
          const fallbackReviews =
            placeRevs.length > 0
              ? placeRevs
              : (seedMatch?.demoReviews ?? []).map((r) => ({ ...r, isDemoData: true }));
          if (fallbackReviews.length > 0) {
            const computed = computeDeterministicReviewAnalysis(fallbackReviews);
            toInsert.push({
              placeId: row.id,
              physicalScore: computed.physicalScore,
              atmosphereScore: computed.atmosphereScore,
              culturalScore: computed.culturalScore,
              compositeScore: computed.compositeScore,
              positiveRatio: computed.positiveRatio,
              neutralRatio: computed.neutralRatio,
              negativeRatio: computed.negativeRatio,
              crowdComplaintRate: computed.crowdComplaintRate,
              waitComplaintRate: computed.waitComplaintRate,
              summary: computed.summary,
              keyHighlights: computed.keyHighlights,
              cautionPoints: computed.cautionPoints,
              weightsUsed: computed.weightsUsed,
              analyzedBy: computed.analyzedBy,
              aspectScoresJson: computed.aspectBreakdown as unknown as Record<string, unknown>,
            });
          }
        }
        for (const batch of chunkArray(toInsert, 100)) {
          await db.insert(reviewAnalyses).values(batch);
        }
      }

      // Load the attached CSV datasets (places, state summaries, yearly statistics) once.
      const [stats] = await db.select({ id: tourismYearlyStatistics.id }).from(tourismYearlyStatistics).limit(1);
      if (!stats) {
        const imported = await importAttachedDatasets();
        console.log(`Imported attached datasets: ${imported.totalPlacesInDb} destinations, ${imported.yearlyStatsUpserted} yearly statistic rows.`);
      }

      invalidatePlacesCache();
    } catch (error) {
      seedPromise = null;
      console.error('Database seed failed:', error);
      throw new Error('Unable to initialize tourism knowledge database.', { cause: error });
    }
  })();

  return seedPromise;
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  try {
    const role = email.toLowerCase() === 'sknazeer9398850146@gmail.com' ? 'admin' : 'traveler';
    const [user] = await db
      .insert(users)
      .values({
        uid,
        email,
        displayName: displayName || email.split('@')[0] || 'Traveler',
        role,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName: displayName || email.split('@')[0] || 'Traveler',
          updatedAt: new Date(),
        },
      })
      .returning();
    return user;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Failed to sync user account.', { cause: error });
  }
}

// Photos shipped in public/images for places whose rows carry no image URL.
const BUNDLED_PHOTOS: Record<string, string> = {
  'konark-sun-temple-od': '/images/monument_konark_sun_temple_1798028866055.jpg',
  'ellora-caves-mh': '/images/monument_ellora_caves_1798028868514.jpg',
  'hampi-monuments-ka': '/images/monument_hampi_chariot_1798028870069.jpg',
};

export async function getPlacesWithDetails(city?: string): Promise<PlaceRecord[]> {
  await ensureHeritageDataSeeded();
  try {
    if (cachedPlacesSnapshot && cachedPlacesSnapshot.expiresAt > Date.now()) {
      const allCached = cachedPlacesSnapshot.data;
      return city
        ? allCached.filter((p) => p.city.toLowerCase() === city.trim().toLowerCase())
        : allCached;
    }

    const [placesRows, hoursRows, analysesRows] = await Promise.all([
      db.select().from(touristPlaces),
      db.select().from(placeOpeningHours),
      db.select().from(reviewAnalyses),
    ]);

    const hoursByPlace = new Map<number, typeof hoursRows>();
    for (const h of hoursRows) {
      const list = hoursByPlace.get(h.placeId) ?? [];
      list.push(h);
      hoursByPlace.set(h.placeId, list);
    }

    const analysisByPlace = new Map<number, (typeof analysesRows)[number]>();
    for (const a of analysesRows) {
      analysisByPlace.set(a.placeId, a);
    }

    const built: PlaceRecord[] = placesRows.map((p) => {
      const a = analysisByPlace.get(p.id);
      return {
        id: p.id,
        slug: p.slug,
        name: p.name,
        city: p.city,
        state: p.state,
        category: p.category,
        tourismCategory: (p.tourismCategory || 'Historical & Heritage') as TourismCategory,
        region: (p.region || 'North') as IndiaRegion,
        nearbyHighlights: Array.isArray(p.nearbyHighlights) ? p.nearbyHighlights : [],
        tags: p.tags,
        description: p.description,
        historicalContext: p.historicalContext,
        latitude: p.latitude,
        longitude: p.longitude,
        entryFeeInr: p.entryFeeInr,
        foreignEntryFeeInr: p.foreignEntryFeeInr,
        estimatedVisitMins: p.estimatedVisitMins,
        popularityScore: p.popularityScore,
        verifiedRating: p.verifiedRating,
        ratingSource: p.ratingSource,
        dataSource: p.dataSource || 'Ministry of Tourism / ASI / OpenStreetMap',
        lastVerifiedDate: p.lastVerifiedDate || '2026-12',
        externalPlaceId: p.externalPlaceId ?? null,
        district: p.district ?? null,
        subCategory: p.subCategory ?? null,
        popularityLevel: p.popularityLevel ?? null,
        visitorCount: p.visitorCount ?? null,
        visitorCountYear: p.visitorCountYear ?? null,
        domesticVisitorCount: p.domesticVisitorCount ?? null,
        foreignVisitorCount: p.foreignVisitorCount ?? null,
        nearestRailwayStation: p.nearestRailwayStation ?? null,
        railwayStationDistanceKm: p.railwayStationDistanceKm ?? null,
        nearestAirport: p.nearestAirport ?? null,
        airportDistanceKm: p.airportDistanceKm ?? null,
        coordinateStatus: p.coordinateStatus ?? null,
        visitorDataStatus: p.visitorDataStatus ?? null,
        estimateFields: p.estimateFields ?? null,
        sourceUrl: p.sourceUrl ?? null,
        visitorSourceUrl: p.visitorSourceUrl ?? null,
        wikidataId: p.wikidataId ?? null,
        imageUrl: p.imageUrl ?? BUNDLED_PHOTOS[p.slug] ?? null,
        accentTheme: p.accentTheme,
        unescoSite: p.unescoSite,
        address: p.address,
        bestTimeToVisit: p.bestTimeToVisit,
        openingHours: (hoursByPlace.get(p.id) ?? []).sort((x, y) => x.dayOfWeek - y.dayOfWeek),
        reviewAnalysis: a
          ? {
              physicalScore: a.physicalScore,
              atmosphereScore: a.atmosphereScore,
              culturalScore: a.culturalScore,
              compositeScore: a.compositeScore,
              positiveRatio: a.positiveRatio,
              neutralRatio: a.neutralRatio,
              negativeRatio: a.negativeRatio,
              crowdComplaintRate: a.crowdComplaintRate,
              waitComplaintRate: a.waitComplaintRate,
              summary: a.summary,
              keyHighlights: a.keyHighlights,
              cautionPoints: a.cautionPoints,
              weightsUsed: a.weightsUsed,
              analyzedBy: a.analyzedBy,
              aspectBreakdown: (a.aspectScoresJson as unknown as AspectSentimentSummary) ?? null,
            }
          : null,
      };
    });

    cachedPlacesSnapshot = {
      expiresAt: Date.now() + CACHE_TTL_MS,
      data: built,
    };

    return city
      ? built.filter((p) => p.city.toLowerCase() === city.trim().toLowerCase())
      : built;
  } catch (error) {
    console.error('Failed to query places:', error);
    throw new Error('Failed to load tourist places.', { cause: error });
  }
}

export type DestinationSortOption = 'popular' | 'rating' | 'fee_asc' | 'nearest' | 'name';

export interface DestinationSearchParams {
  q?: string;
  state?: string;
  city?: string;
  category?: string;
  region?: string;
  popularity?: string;
  unescoOnly?: boolean;
  sort?: DestinationSortOption;
  lat?: number;
  lng?: number;
  page?: number;
  limit?: number;
}

export async function searchDestinationsPaginated(params: DestinationSearchParams): Promise<{
  items: PlaceRecord[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}> {
  const all = await getPlacesWithDetails();
  const q = params.q?.trim().toLowerCase() ?? '';
  const state = params.state?.trim().toLowerCase() ?? '';
  const city = params.city?.trim().toLowerCase() ?? '';
  const category = params.category?.trim().toLowerCase() ?? '';
  const region = params.region?.trim().toLowerCase() ?? '';
  const popularity = params.popularity?.trim().toLowerCase() ?? '';
  const hasOrigin = Number.isFinite(params.lat) && Number.isFinite(params.lng);
  const sort = params.sort ?? 'popular';

  const filtered = all
    .filter((p) => {
      if (state && p.state.toLowerCase() !== state) return false;
      if (city && p.city.toLowerCase() !== city) return false;
      if (category && p.tourismCategory.toLowerCase() !== category) return false;
      if (region && p.region.toLowerCase() !== region) return false;
      if (params.unescoOnly && !p.unescoSite) return false;
      if (popularity === 'high') {
        if ((p.popularityLevel || '').toLowerCase() !== 'high' && p.popularityScore < 0.7) return false;
      } else if (popularity === 'medium') {
        const lvl = (p.popularityLevel || '').toLowerCase();
        if (lvl !== 'medium' && (p.popularityScore >= 0.7 || p.popularityScore < 0.35)) return false;
      } else if (popularity === 'low') {
        if ((p.popularityLevel || '').toLowerCase() !== 'low' && p.popularityScore >= 0.35) return false;
      }
      if (q) {
        const haystack = [
          p.name,
          p.city,
          p.state,
          p.category,
          p.tourismCategory,
          p.region,
          p.description,
          p.address,
          ...p.tags,
          ...p.nearbyHighlights,
        ]
          .join(' ')
          .toLowerCase();
        const tokens = q.split(/\s+/).filter(Boolean);
        if (!tokens.every((tok) => haystack.includes(tok))) return false;
      }
      return true;
    })
    .map((p) =>
      hasOrigin
        ? {
            ...p,
            distanceKm: Number(
              haversineDistanceKm(params.lat!, params.lng!, p.latitude, p.longitude).toFixed(1)
            ),
          }
        : p
    )
    .sort((a, b) => {
      if (q) {
        const aExact =
          a.name.toLowerCase().includes(q) || a.city.toLowerCase() === q || a.state.toLowerCase() === q
            ? 1
            : 0;
        const bExact =
          b.name.toLowerCase().includes(q) || b.city.toLowerCase() === q || b.state.toLowerCase() === q
            ? 1
            : 0;
        if (aExact !== bExact) return bExact - aExact;
      }
      if (sort === 'nearest' && hasOrigin) {
        return (a.distanceKm ?? 99999) - (b.distanceKm ?? 99999);
      }
      if (sort === 'rating') {
        return b.verifiedRating - a.verifiedRating || b.popularityScore - a.popularityScore;
      }
      if (sort === 'fee_asc') {
        return a.entryFeeInr - b.entryFeeInr || b.popularityScore - a.popularityScore;
      }
      if (sort === 'name') {
        return a.name.localeCompare(b.name);
      }
      return b.popularityScore - a.popularityScore || b.verifiedRating - a.verifiedRating;
    });

  const limit = Math.min(Math.max(params.limit ?? 12, 1), 3000);
  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(params.page ?? 1, 1), totalPages);
  const start = (page - 1) * limit;

  return {
    items: filtered.slice(start, start + limit),
    total,
    page,
    limit,
    totalPages,
  };
}

export async function getRecommendedDestinations(params: {
  interests?: string[];
  state?: string;
  lat?: number;
  lng?: number;
  limit?: number;
}): Promise<PlaceRecord[]> {
  const all = await getPlacesWithDetails();
  const interests = (params.interests ?? [])
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const preferredState = params.state?.trim().toLowerCase() ?? '';
  const hasOrigin = Number.isFinite(params.lat) && Number.isFinite(params.lng);
  const limit = Math.min(Math.max(params.limit ?? 8, 1), 24);

  const scored = all.map((p) => {
    const tagText = [
      p.tourismCategory,
      p.category,
      p.description,
      ...p.tags,
      ...(p.unescoSite ? ['unesco', 'heritage'] : []),
    ]
      .join(' ')
      .toLowerCase();

    const matchedInterests = interests.filter((tag) => tagText.includes(tag)).length;
    const interestRatio = interests.length > 0 ? matchedInterests / interests.length : 0.35;
    const distanceKm = hasOrigin
      ? haversineDistanceKm(params.lat!, params.lng!, p.latitude, p.longitude)
      : null;
    const proximityBonus =
      distanceKm != null ? Math.max(0, 1 - Math.min(distanceKm, 1200) / 1200) * 0.25 : 0;
    const stateBonus = preferredState && p.state.toLowerCase() === preferredState ? 0.2 : 0;
    const absaScore = p.reviewAnalysis?.compositeScore ?? 0.8;

    const recommendationScore =
      interestRatio * 0.42 +
      (p.verifiedRating / 5) * 0.2 +
      p.popularityScore * 0.15 +
      absaScore * 0.1 +
      proximityBonus +
      stateBonus;

    return {
      place:
        distanceKm != null ? { ...p, distanceKm: Number(distanceKm.toFixed(1)) } : p,
      recommendationScore,
    };
  });

  scored.sort((a, b) => b.recommendationScore - a.recommendationScore);
  return scored.slice(0, limit).map((item) => item.place);
}

async function computeCatalogMeta() {
  const all = await getPlacesWithDetails();
  const stateCountMap = new Map<string, number>();
  const categoryCountMap = new Map<string, number>();
  const regionCountMap = new Map<string, number>();
  const citiesByState = new Map<string, Set<string>>();

  for (const p of all) {
    stateCountMap.set(p.state, (stateCountMap.get(p.state) ?? 0) + 1);
    categoryCountMap.set(p.tourismCategory, (categoryCountMap.get(p.tourismCategory) ?? 0) + 1);
    regionCountMap.set(p.region, (regionCountMap.get(p.region) ?? 0) + 1);
    const set = citiesByState.get(p.state) ?? new Set<string>();
    set.add(p.city);
    citiesByState.set(p.state, set);
  }

  const states = INDIAN_STATES_AND_UTS.map((s) => ({
    ...s,
    count: stateCountMap.get(s.name) ?? 0,
    cities: Array.from(citiesByState.get(s.name) ?? []).sort(),
  }));

  const categories = TOURISM_CATEGORIES.map((name) => ({
    name,
    count: categoryCountMap.get(name) ?? 0,
  }));

  const regions: IndiaRegion[] = ['North', 'South', 'West', 'East', 'Central', 'Northeast', 'Islands'];

  return {
    totalDestinations: all.length,
    totalStatesAndUTs: states.filter((s) => s.count > 0).length,
    states,
    categories,
    regions: regions.map((r) => ({ name: r, count: regionCountMap.get(r) ?? 0 })),
  };
}

export async function getDestinationsCatalogMeta() {
  if (cachedMetaSnapshot && cachedMetaSnapshot.expiresAt > Date.now()) {
    return cachedMetaSnapshot.data;
  }
  const meta = await computeCatalogMeta();
  cachedMetaSnapshot = {
    expiresAt: Date.now() + CACHE_TTL_MS,
    data: meta,
  };
  return meta;
}

export async function getPlaceById(placeId: number) {
  await ensureHeritageDataSeeded();
  try {
    const places = await getPlacesWithDetails();
    const place = places.find((p) => p.id === placeId);
    if (!place) return null;
    const reviews = await db
      .select()
      .from(touristReviews)
      .where(eq(touristReviews.placeId, placeId))
      .orderBy(desc(touristReviews.createdAt));
    const observations = await db
      .select()
      .from(crowdObservations)
      .where(eq(crowdObservations.placeId, placeId))
      .orderBy(desc(crowdObservations.createdAt))
      .limit(20);
    return { place, reviews, observations };
  } catch (error) {
    console.error('Failed to fetch place detail:', error);
    throw new Error('Failed to load destination details.', { cause: error });
  }
}

export async function getLatestEwmaObservation(
  placeId: number,
  dayOfWeek: number,
  hourOfDay: number
) {
  try {
    const rows = await db
      .select()
      .from(crowdObservations)
      .where(
        and(
          eq(crowdObservations.placeId, placeId),
          eq(crowdObservations.dayOfWeek, dayOfWeek),
          eq(crowdObservations.hourOfDay, hourOfDay)
        )
      )
      .orderBy(desc(crowdObservations.createdAt))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Failed to read EWMA observation:', error);
    return null;
  }
}

/**
 * Reconstructs a full GeneratedItineraryResponse from a persisted generated_itineraries row
 * so saved trips and shared trip links open seamlessly in ItineraryResultsView + Map.
 */
export async function getFullItineraryResponseByRow(
  row: typeof generatedItineraries.$inferSelect
): Promise<GeneratedItineraryResponse | null> {
  const alternatives = (row.alternativesJson as unknown as RouteAlternative[]) ?? [];
  const multiDayPlans = (row.multiDayJson as unknown as MultiDayPlanEntry[]) ?? [];
  const selectedRoute: RouteAlternative | undefined =
    alternatives.find((a) => a.strategyLabel === row.strategyLabel) ??
    alternatives[0] ??
    multiDayPlans[0]?.route;

  if (!selectedRoute) return null;

  const storedProfile = row.profileJson as unknown as
    | (TravellerProfileInput & { startLat: number; startLng: number })
    | null;

  const fallbackProfile: TravellerProfileInput & { startLat: number; startLng: number } = {
    startingLocation: row.startingLocation,
    startLat: row.startLat,
    startLng: row.startLng,
    city: row.city || 'Delhi',
    travelDate: row.travelDate,
    startTime: row.startTime,
    availableHours: Math.min(14, Math.max(2, Math.round(row.totalJourneyMins / 60))),
    tripDays: row.tripDays ?? 1,
    visitorType: (row.visitorType === 'foreign' ? 'foreign' : 'indian') as 'indian' | 'foreign',
    weatherAware: true,
    budgetInr: Math.max(row.estimatedBudgetInr, 2000),
    interests: ['history', 'architecture', 'culture'],
    preferredAttractions: [],
    travelPace: 'moderate',
    crowdTolerance: 'moderate',
    groupType: 'friends',
    transportMode: (row.transportMode as TravellerProfileInput['transportMode']) ?? 'DRIVE',
  };

  return {
    itineraryId: row.id,
    shareToken: row.shareToken ?? null,
    savedByUser: row.savedByUser,
    profile: storedProfile ?? fallbackProfile,
    selectedRoute,
    alternatives: alternatives.length > 0 ? alternatives : [selectedRoute],
    multiDayPlans: multiDayPlans.length > 0 ? multiDayPlans : undefined,
    weatherForecast: (row.weatherSnapshotJson as unknown as WeatherForecastDay) ?? null,
    budgetBreakdown: (row.budgetBreakdownJson as unknown as SmartBudgetBreakdown) ?? null,
    decisionRationale: row.decisionRationale,
    validation: (row.validationReport as unknown as ValidationReport) ?? {
      valid: row.validationPassed,
      checks: [],
      violations: [],
      checkedAt: row.createdAt.toISOString(),
    },
    workflowStages: [],
    routingSource: row.routingSource,
    memoryContext: {
      isReturningUser: Boolean(row.userId),
      previouslyVisitedCount: 0,
      ewmaOverridesApplied: 0,
      summary: 'Loaded from verified PostgreSQL itinerary archive.',
    },
    weightsUsed: (row.weightsJson as unknown as GeneratedItineraryResponse['weightsUsed']) ?? {
      interest: 0.4,
      popularity: 0.15,
      reviewScore: 0.15,
      crowd: 0.15,
      travelTime: 0.15,
    },
    reviewWeightsUsed: DEFAULT_REVIEW_WEIGHTS,
  };
}

export async function getStateTourismSummaries(state?: string) {
  const rows = state?.trim()
    ? await db
        .select()
        .from(stateTourismSummaries)
        .where(eq(stateTourismSummaries.state, state.trim()))
    : await db.select().from(stateTourismSummaries);
  return rows.sort((a, b) => a.state.localeCompare(b.state));
}

export async function getTourismYearlyStatistics(params: {
  level?: string;
  state?: string;
  placeId?: string;
  name?: string;
  year?: string;
  limit?: number;
}) {
  const rows = await db.select().from(tourismYearlyStatistics);
  const levelFilter = params.level?.trim().toLowerCase() ?? '';
  const stateFilter = params.state?.trim().toLowerCase() ?? '';
  const placeIdFilter = params.placeId?.trim().toUpperCase() ?? '';
  const nameFilter = params.name?.trim().toLowerCase() ?? '';
  const yearFilter = params.year?.trim() ?? '';

  const filtered = rows
    .filter((r) => {
      if (levelFilter && r.level.toLowerCase() !== levelFilter) return false;
      if (stateFilter && r.state.toLowerCase() !== stateFilter) return false;
      if (placeIdFilter && (r.placeId ?? '').toUpperCase() !== placeIdFilter) return false;
      if (nameFilter && !r.name.toLowerCase().includes(nameFilter)) return false;
      if (yearFilter && r.year !== yearFilter) return false;
      return true;
    })
    .sort((a, b) => {
      if (a.state !== b.state) return a.state.localeCompare(b.state);
      if (a.name !== b.name) return a.name.localeCompare(b.name);
      return a.year.localeCompare(b.year);
    });

  const cap = Math.min(Math.max(params.limit ?? 500, 1), 1000);
  return {
    items: filtered.slice(0, cap),
    total: filtered.length,
  };
}

export async function getTourismDatasetMeta() {
  const [places, summaries, yearly] = await Promise.all([
    db
      .select({
        id: touristPlaces.id,
        externalPlaceId: touristPlaces.externalPlaceId,
        visitorCount: touristPlaces.visitorCount,
      })
      .from(touristPlaces),
    db.select({ id: stateTourismSummaries.id }).from(stateTourismSummaries),
    db
      .select({
        level: tourismYearlyStatistics.level,
        name: tourismYearlyStatistics.name,
        dataStatus: tourismYearlyStatistics.dataStatus,
      })
      .from(tourismYearlyStatistics),
  ]);

  const monumentNames = new Set(
    yearly.filter((y) => y.level === 'monument').map((y) => y.name)
  );
  const officialCount = yearly.filter((y) => y.dataStatus === 'official').length;

  return {
    totalPlaces: places.length,
    placesWithDatasetId: places.filter((p) => Boolean(p.externalPlaceId)).length,
    placesWithOfficialVisitors: places.filter((p) => p.visitorCount !== null).length,
    stateSummariesCount: summaries.length,
    yearlyStatsCount: yearly.length,
    officialYearlyStatsCount: officialCount,
    unavailableYearlyStatsCount: yearly.length - officialCount,
    monumentCountWithYearlyStats: monumentNames.size,
    sources: [
      'Ministry of Tourism, Government of India — India Tourism Statistics (2021–2025)',
      'Archaeological Survey of India (ASI) Ticketed Monument Counts (FY 2021-22 – 2025-26)',
      'Explore Barath Verified Pan-India Catalogue + Attached Tourist Places CSV (1,808 rows)',
    ],
  };
}

export interface ExploreCategoryMeta {
  slug: string;
  label: string;
  tourismCategory: TourismCategory;
  description: string;
  imageUrl: string;
  count: number;
}

export const EXPLORE_CATEGORY_DEFINITIONS: Array<Omit<ExploreCategoryMeta, 'count'>> = [
  {
    slug: 'beaches',
    label: 'Beaches',
    tourismCategory: 'Beaches & Coastal',
    description: 'Sunlit coastlines, coral islands, blue-flag sands & turquoise bays.',
    imageUrl: '/images/region_goa_coast_1797661436382.jpg',
  },
  {
    slug: 'temples',
    label: 'Temples',
    tourismCategory: 'Temples & Pilgrimage',
    description: 'Sacred ghats, Dravidian spires, jyotirlingas & serene monasteries.',
    imageUrl: '/images/region_varanasi_ghats_1797661437944.jpg',
  },
  {
    slug: 'mountains-hill-stations',
    label: 'Mountains & Hill Stations',
    tourismCategory: 'Hill Stations & Mountains',
    description: 'Misty valleys, tea hills, snow passes & alpine meadows.',
    imageUrl: '/images/region_himalaya_peaks_1797661436871.jpg',
  },
  {
    slug: 'historical-places',
    label: 'Historical Places',
    tourismCategory: 'Historical & Heritage',
    description: 'UNESCO monuments, sandstone forts, ancient caves & royal palaces.',
    imageUrl: '/images/monument_taj_mahal_1797396459646.jpg',
  },
  {
    slug: 'waterfalls-lakes',
    label: 'Waterfalls & Lakes',
    tourismCategory: 'Waterfalls & Nature',
    description: 'Cascading monsoon falls, emerald backwaters & rainforest canyons.',
    imageUrl: '/images/category_indian_waterfalls_1798028870040.jpg',
  },
  {
    slug: 'wildlife-national-parks',
    label: 'Wildlife & National Parks',
    tourismCategory: 'Wildlife & National Parks',
    description: 'Tiger reserves, rhino floodplains, bird sanctuaries & forest safaris.',
    imageUrl: '/images/category_indian_wildlife_1798028869267.jpg',
  },
  {
    slug: 'adventure-destinations',
    label: 'Adventure Destinations',
    tourismCategory: 'Lakes & Adventure',
    description: 'High-altitude passes, glacial lakes, coastal treks & river rafting.',
    imageUrl: '/images/category_indian_adventure_1798028868361.jpg',
  },
  {
    slug: 'cultural-heritage-places',
    label: 'Cultural & Heritage Places',
    tourismCategory: 'Cultural & Cities',
    description: 'Living old quarters, museums, folk villages & architectural towns.',
    imageUrl: '/images/region_rajasthan_heritage_1797661435444.jpg',
  },
];

export async function getMostVisitedPlaces(limit = 5) {
  const all = await getPlacesWithDetails();
  const capped = Math.min(Math.max(Math.round(limit) || 5, 1), 20);

  const verified = all
    .filter((p) => typeof p.visitorCount === 'number' && p.visitorCount > 0)
    .sort((a, b) => (b.visitorCount ?? 0) - (a.visitorCount ?? 0));

  const seen = new Set<string>();
  const deduped: PlaceRecord[] = [];
  for (const p of verified) {
    const key = p.name.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(p);
  }

  return {
    items: deduped.slice(0, capped).map((place, idx) => ({
      ...place,
      rankNumber: idx + 1,
      rank: String(idx + 1).padStart(2, '0'),
    })),
    totalAvailable: deduped.length,
    dataNote:
      'Ranked strictly by verified official Archaeological Survey of India (ASI) ticketed-monument visitor counts (FY 2025-26). Unverified sites are excluded from this ranking.',
  };
}

/**
 * Curated Pan-India Must-Visit selector guaranteeing cross-category and cross-state diversity
 * (beaches, temples, mountains, heritage forts, waterfalls/lakes, wildlife, cultural icons)
 * while avoiding duplicating the top 5 Most Visited ASI monuments.
 */
const MUST_VISIT_SLOTS: Array<{
  tourismCategory: TourismCategory;
  preferredKeywords: string[];
  reasonTag: string;
}> = [
  {
    tourismCategory: 'Beaches & Coastal',
    preferredKeywords: ['radhanagar', 'havelock'],
    reasonTag: 'Island Beach Icon',
  },
  {
    tourismCategory: 'Historical & Heritage',
    preferredKeywords: ['hampi'],
    reasonTag: 'UNESCO Empire Ruins',
  },
  {
    tourismCategory: 'Hill Stations & Mountains',
    preferredKeywords: ['munnar', 'alleppey', 'alappuzha'],
    reasonTag: 'Tea Hills & Highlands',
  },
  {
    tourismCategory: 'Temples & Pilgrimage',
    preferredKeywords: ['kashi vishwanath', 'varanasi', 'golden temple', 'meenakshi'],
    reasonTag: 'Sacred Cultural Heart',
  },
  {
    tourismCategory: 'Wildlife & National Parks',
    preferredKeywords: ['kaziranga', 'ranthambore', 'jim corbett'],
    reasonTag: 'Premier Wildlife Reserve',
  },
  {
    tourismCategory: 'Lakes & Adventure',
    preferredKeywords: ['pangong'],
    reasonTag: 'High-Altitude Lake',
  },
  {
    tourismCategory: 'Waterfalls & Nature',
    preferredKeywords: ['nohkalikai', 'dudhsagar', 'athirappilly', 'jog falls'],
    reasonTag: 'Monsoon Waterfall Wonder',
  },
  {
    tourismCategory: 'Historical & Heritage',
    preferredKeywords: ['amber fort', 'amer fort', 'jaisalmer', 'hawa mahal'],
    reasonTag: 'Royal Rajasthani Citadel',
  },
  {
    tourismCategory: 'Hill Stations & Mountains',
    preferredKeywords: ['manali', 'leh', 'shimla'],
    reasonTag: 'Himalayan Escape',
  },
  {
    tourismCategory: 'Cultural & Cities',
    preferredKeywords: ['fort kochi', 'statue of unity', 'gateway of india'],
    reasonTag: 'Living Heritage Quarter',
  },
];

export async function getMustVisitPlaces(limit = 5) {
  const all = await getPlacesWithDetails();
  const capped = Math.min(Math.max(Math.round(limit) || 5, 1), 20);

  // Exclude top 5 Most Visited so Must Visit feels freshly curated and complementary
  const topVisitedIds = new Set(
    all
      .filter((p) => typeof p.visitorCount === 'number' && p.visitorCount > 0)
      .sort((a, b) => (b.visitorCount ?? 0) - (a.visitorCount ?? 0))
      .slice(0, 5)
      .map((p) => p.id)
  );

  const selectedIds = new Set<number>(topVisitedIds);
  const usedStates = new Set<string>();
  const picked: Array<PlaceRecord & { reasonTag: string }> = [];

  for (const slot of MUST_VISIT_SLOTS) {
    if (picked.length >= capped) break;
    const pool = all.filter((p) => !selectedIds.has(p.id));
    let match: PlaceRecord | undefined;

    for (const kw of slot.preferredKeywords) {
      match = pool.find(
        (p) =>
          p.tourismCategory === slot.tourismCategory &&
          p.name.toLowerCase().includes(kw) &&
          !usedStates.has(p.state.toLowerCase())
      );
      if (!match) {
        match = pool.find((p) => p.name.toLowerCase().includes(kw));
      }
      if (match) break;
    }

    if (!match) {
      match = pool
        .filter((p) => p.tourismCategory === slot.tourismCategory && !usedStates.has(p.state.toLowerCase()))
        .sort((a, b) => b.popularityScore - a.popularityScore || b.verifiedRating - a.verifiedRating)[0];
    }

    if (match) {
      selectedIds.add(match.id);
      usedStates.add(match.state.toLowerCase());
      picked.push({ ...match, reasonTag: slot.reasonTag });
    }
  }

  return {
    items: picked,
    totalAvailable: MUST_VISIT_SLOTS.length,
    selectionBasis:
      'Selected across beaches, temples, mountains, heritage forts, waterfalls, wildlife sanctuaries, adventure lakes, and cultural centers representing diverse Indian states and UTs.',
  };
}

export async function getExploreCategoriesWithMeta(): Promise<ExploreCategoryMeta[]> {
  const all = await getPlacesWithDetails();
  const counts = new Map<string, number>();
  for (const p of all) {
    counts.set(p.tourismCategory, (counts.get(p.tourismCategory) ?? 0) + 1);
  }
  return EXPLORE_CATEGORY_DEFINITIONS.map((def) => ({
    ...def,
    count: counts.get(def.tourismCategory) ?? 0,
  }));
}

export async function getPlacesByExploreCategory(
  categoryParam: string,
  params: Omit<DestinationSearchParams, 'category'>
) {
  const normalized = categoryParam.trim().toLowerCase();
  const matchedDef = EXPLORE_CATEGORY_DEFINITIONS.find(
    (d) =>
      d.slug === normalized ||
      d.label.toLowerCase() === normalized ||
      d.tourismCategory.toLowerCase() === normalized
  );
  if (!matchedDef) return null;

  const result = await searchDestinationsPaginated({
    ...params,
    category: matchedDef.tourismCategory,
  });

  return {
    category: {
      ...matchedDef,
      count: result.total,
    },
    ...result,
  };
}

export async function getNearbyPlacesForDetail(place: PlaceRecord, limit = 6) {
  const all = await getPlacesWithDetails();
  return all
    .filter((p) => p.id !== place.id && p.state.toLowerCase() === place.state.toLowerCase())
    .map((p) => ({
      id: p.id,
      name: p.name,
      city: p.city,
      state: p.state,
      tourismCategory: p.tourismCategory,
      distanceKm: Number(haversineDistanceKm(place.latitude, place.longitude, p.latitude, p.longitude).toFixed(1)),
      verifiedRating: p.verifiedRating,
      imageUrl: p.imageUrl,
    }))
    .sort((a, b) => a.distanceKm - b.distanceKm)
    .slice(0, limit);
}

export {
  db,
  users,
  travellerProfiles,
  touristPlaces,
  placeOpeningHours,
  touristReviews,
  reviewAnalyses,
  stateTourismSummaries,
  tourismYearlyStatistics,
  crowdObservations,
  crowdPredictions,
  generatedItineraries,
  itineraryPlaces,
  userFeedback,
  evaluationRuns,
  computeDeterministicReviewAnalysis,
  buildAspectBreakdown,
};
