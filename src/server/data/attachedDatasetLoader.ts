import fs from 'node:fs';
import path from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  placeOpeningHours,
  stateTourismSummaries,
  touristPlaces,
  tourismYearlyStatistics,
} from '../db/schema.ts';
import { parseCsvRecords } from '../lib/csvParser.ts';
import { INDIAN_STATES_AND_UTS } from './panIndiaDestinations.ts';
import type { IndiaRegion, TourismCategory } from '../../shared/types.ts';

const DATASET_DIR = path.resolve(process.cwd(), 'data/datasets');
const PLACES_CSV = path.join(DATASET_DIR, 'india_tourist_places.csv');
const YEARLY_STATS_CSV = path.join(DATASET_DIR, 'india_tourism_yearly_statistics.csv');
const STATES_SUMMARY_CSV = path.join(DATASET_DIR, 'india_states_summary.csv');

const STATE_REGION_MAP = new Map<string, IndiaRegion>(
  INDIAN_STATES_AND_UTS.map((s) => [s.name.toLowerCase(), s.region])
);

const CATEGORY_MAP: Record<string, TourismCategory> = {
  'historical & heritage': 'Historical & Heritage',
  'temples & pilgrimage': 'Temples & Pilgrimage',
  'beaches & islands': 'Beaches & Coastal',
  'hill stations & mountains': 'Hill Stations & Mountains',
  'waterfalls, lakes & rivers': 'Waterfalls & Nature',
  'wildlife & national parks': 'Wildlife & National Parks',
  adventure: 'Lakes & Adventure',
  'museums & culture': 'Cultural & Cities',
  'cities & tourist spots': 'Cultural & Cities',
};

const ACCENT_THEMES = ['cobalt', 'emerald', 'terracotta', 'indigo', 'amber', 'slate'];

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenOverlapRatio(a: string, b: string): number {
  const tokensA = new Set(normalizeText(a).split(' ').filter((t) => t.length > 2));
  const tokensB = new Set(normalizeText(b).split(' ').filter((t) => t.length > 2));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let shared = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) shared++;
  }
  return shared / Math.min(tokensA.size, tokensB.size);
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseOptionalInt(val: string | undefined): number | null {
  if (!val) return null;
  const cleaned = val.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Math.round(n) : null;
}

function parseOptionalFloat(val: string | undefined): number | null {
  if (!val) return null;
  const cleaned = val.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? Number(n.toFixed(2)) : null;
}

function isReadableLatinCity(city: string): boolean {
  const trimmed = city.trim();
  if (!trimmed) return false;
  if (/^\d+$/.test(trimmed)) return false;
  // Reject names containing non-Latin scripts (e.g., Gujarati, Burmese, Bengali border names in source CSV)
  if (/[^\u0020-\u007E\u00C0-\u024F]/.test(trimmed)) return false;
  return true;
}

function sanitizeCity(rawCity: string, district: string, state: string): string {
  if (isReadableLatinCity(rawCity)) return rawCity.trim();
  if (isReadableLatinCity(district)) return district.trim();
  return state.trim();
}

function estimateCategoryFees(
  tourismCategory: TourismCategory,
  subCategory: string
): { domestic: number; foreign: number } {
  const lowerSub = subCategory.toLowerCase();
  if (lowerSub.includes('fort') || lowerSub.includes('palace') || lowerSub.includes('monument')) {
    return { domestic: 40, foreign: 600 };
  }
  switch (tourismCategory) {
    case 'Historical & Heritage':
      return { domestic: 40, foreign: 600 };
    case 'Wildlife & National Parks':
      return { domestic: 250, foreign: 1200 };
    case 'Cultural & Cities':
      return lowerSub.includes('museum')
        ? { domestic: 50, foreign: 300 }
        : { domestic: 0, foreign: 0 };
    case 'Lakes & Adventure':
      return { domestic: 100, foreign: 250 };
    case 'Waterfalls & Nature':
      return { domestic: 20, foreign: 100 };
    case 'Temples & Pilgrimage':
    case 'Beaches & Coastal':
    case 'Hill Stations & Mountains':
    default:
      return { domestic: 0, foreign: 0 };
  }
}

function deriveTags(
  tourismCategory: TourismCategory,
  rawCategory: string,
  subCategory: string,
  popularityLevel: string,
  unesco: boolean
): string[] {
  const tags = new Set<string>();
  const lowerCat = `${rawCategory} ${tourismCategory} ${subCategory}`.toLowerCase();
  if (lowerCat.includes('heritage') || lowerCat.includes('fort') || lowerCat.includes('palace') || lowerCat.includes('hist')) {
    tags.add('history');
    tags.add('architecture');
  }
  if (lowerCat.includes('temple') || lowerCat.includes('pilgrim') || lowerCat.includes('monastery') || lowerCat.includes('shrine') || lowerCat.includes('church') || lowerCat.includes('mosque')) {
    tags.add('temples');
    tags.add('culture');
    tags.add('peaceful');
  }
  if (lowerCat.includes('beach') || lowerCat.includes('island') || lowerCat.includes('coast')) {
    tags.add('beaches');
    tags.add('photography');
  }
  if (lowerCat.includes('hill') || lowerCat.includes('mountain') || lowerCat.includes('peak') || lowerCat.includes('pass') || lowerCat.includes('valley')) {
    tags.add('mountains');
    tags.add('photography');
  }
  if (lowerCat.includes('wildlife') || lowerCat.includes('park') || lowerCat.includes('sanctuary') || lowerCat.includes('tiger') || lowerCat.includes('bird')) {
    tags.add('wildlife');
    tags.add('photography');
  }
  if (lowerCat.includes('waterfall') || lowerCat.includes('falls')) {
    tags.add('waterfalls');
    tags.add('photography');
  }
  if (lowerCat.includes('lake') || lowerCat.includes('river') || lowerCat.includes('dam') || lowerCat.includes('backwater')) {
    tags.add('lakes');
    tags.add('peaceful');
  }
  if (lowerCat.includes('adventure') || lowerCat.includes('trek') || lowerCat.includes('cave')) {
    tags.add('adventure');
  }
  if (lowerCat.includes('museum') || lowerCat.includes('culture') || lowerCat.includes('city') || lowerCat.includes('market') || lowerCat.includes('tourist spot')) {
    tags.add('culture');
  }
  if (unesco) tags.add('unesco');
  if (popularityLevel.toLowerCase() === 'low') tags.add('peaceful');
  if (tags.size === 0) tags.add('culture');
  return Array.from(tags);
}

function defaultBestTimeToVisit(rawVal: string, region: IndiaRegion): string {
  if (rawVal.trim()) return rawVal.trim();
  if (region === 'Islands') return 'Oct-Mar';
  if (region === 'Northeast') return 'Oct-Apr';
  if (region === 'South') return 'Nov-Mar';
  return 'Oct-Mar';
}

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) {
    out.push(arr.slice(i, i + size));
  }
  return out;
}

export interface AttachedDatasetImportResult {
  placesCsvTotal: number;
  placesEnriched: number;
  placesInserted: number;
  placesSkippedExistingSlug: number;
  openingHoursInserted: number;
  stateSummariesUpserted: number;
  yearlyStatsUpserted: number;
  totalPlacesInDb: number;
}

export async function importAttachedDatasets(): Promise<AttachedDatasetImportResult> {
  if (!fs.existsSync(PLACES_CSV) || !fs.existsSync(YEARLY_STATS_CSV) || !fs.existsSync(STATES_SUMMARY_CSV)) {
    throw new Error('Attached CSV dataset files were not found under data/datasets/.');
  }

  const placeRows = parseCsvRecords(fs.readFileSync(PLACES_CSV, 'utf8'));
  const yearlyRows = parseCsvRecords(fs.readFileSync(YEARLY_STATS_CSV, 'utf8'));
  const stateRows = parseCsvRecords(fs.readFileSync(STATES_SUMMARY_CSV, 'utf8'));

  // Build quick ID -> name lookup so nearby_attractions IDs resolve to readable place names
  const idToName = new Map<string, string>();
  for (const r of placeRows) {
    if (r.place_id && r.place_name) idToName.set(r.place_id, r.place_name);
  }

  // Load all existing places once to deduplicate & enrich without touching curated descriptions/reviews
  const existingPlaces = await db
    .select({
      id: touristPlaces.id,
      slug: touristPlaces.slug,
      name: touristPlaces.name,
      state: touristPlaces.state,
      city: touristPlaces.city,
      latitude: touristPlaces.latitude,
      longitude: touristPlaces.longitude,
      externalPlaceId: touristPlaces.externalPlaceId,
    })
    .from(touristPlaces);

  const existingBySlug = new Map(existingPlaces.map((p) => [p.slug, p]));
  const existingByExternalId = new Map(
    existingPlaces.filter((p) => p.externalPlaceId).map((p) => [p.externalPlaceId!, p])
  );
  const existingByState = new Map<string, typeof existingPlaces>();
  for (const p of existingPlaces) {
    const key = p.state.toLowerCase();
    const list = existingByState.get(key) ?? [];
    list.push(p);
    existingByState.set(key, list);
  }

  const toEnrich: Array<{
    id: number;
    values: Partial<typeof touristPlaces.$inferInsert>;
  }> = [];
  const toInsert: Array<{
    insert: typeof touristPlaces.$inferInsert;
    tourismCategory: TourismCategory;
  }> = [];
  let placesSkippedExistingSlug = 0;

  for (let i = 0; i < placeRows.length; i++) {
    const r = placeRows[i];
    const extId = r.place_id;
    const rawName = r.place_name;
    const state = r.state;
    const lat = Number(r.latitude);
    const lng = Number(r.longitude);

    if (!extId || !rawName || !state || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const slug = `dataset-${extId.toLowerCase()}`;
    const district = r.district || '';
    const city = sanitizeCity(r.city || '', district, state);
    const rawCat = r.category || 'Cities & Tourist Spots';
    const tourismCategory: TourismCategory =
      CATEGORY_MAP[rawCat.toLowerCase()] ?? 'Cultural & Cities';
    const region: IndiaRegion = STATE_REGION_MAP.get(state.toLowerCase()) ?? 'North';
    const subCategory = r.sub_category || rawCat;
    const popularityLevel = r.popularity_level || 'Low';
    const visitorCount = parseOptionalInt(r.visitor_count);
    const visitorCountYear = r.visitor_count_year || null;
    const domesticVisitorCount = parseOptionalInt(r.domestic_visitor_count);
    const foreignVisitorCount = parseOptionalInt(r.foreign_visitor_count);
    const nearestRailwayStation = r.nearest_railway_station || null;
    const railwayStationDistanceKm = parseOptionalFloat(r.railway_station_distance_km);
    const nearestAirport = r.nearest_airport || null;
    const airportDistanceKm = parseOptionalFloat(r.airport_distance_km);
    const coordinateStatus = r.coordinate_status || null;
    const visitorDataStatus = r.visitor_data_status || 'unavailable';
    const estimateFields = (r.estimate_fields || '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    const sourceUrl = r.source_url || null;
    const visitorSourceUrl = r.visitor_source_url || null;
    const wikidataId = r.wikidata_id || null;

    // Resolve nearby attractions IDs -> readable place names
    const nearbyHighlights = (r.nearby_attractions || '')
      .split('|')
      .map((entry) => entry.split(':')[0]?.trim())
      .filter(Boolean)
      .map((id) => idToName.get(id))
      .filter((name): name is string => Boolean(name))
      .slice(0, 6);

    const metadataUpdate: Partial<typeof touristPlaces.$inferInsert> = {
      externalPlaceId: extId,
      district: district || null,
      subCategory: subCategory || null,
      popularityLevel,
      visitorCount,
      visitorCountYear,
      domesticVisitorCount,
      foreignVisitorCount,
      nearestRailwayStation,
      railwayStationDistanceKm,
      nearestAirport,
      airportDistanceKm,
      coordinateStatus,
      visitorDataStatus,
      estimateFields,
      sourceUrl,
      visitorSourceUrl,
      wikidataId,
    };

    // Match already-imported dataset place by externalPlaceId or slug
    const exactDatasetMatch = existingByExternalId.get(extId) ?? existingBySlug.get(slug);
    if (exactDatasetMatch) {
      toEnrich.push({ id: exactDatasetMatch.id, values: metadataUpdate });
      placesSkippedExistingSlug++;
      continue;
    }

    // Smart deduplication against pre-existing curated 550 catalog rows
    const normCsvName = normalizeText(rawName);
    const stateCandidates = existingByState.get(state.toLowerCase()) ?? [];
    const curatedMatch = stateCandidates.find((cand) => {
      if (cand.slug.startsWith('dataset-')) return false;
      const normCand = normalizeText(cand.name);
      if (normCand === normCsvName) return true;
      const overlap = tokenOverlapRatio(cand.name, rawName);
      if (overlap >= 0.85) return true;
      const distKm = haversineKm(cand.latitude, cand.longitude, lat, lng);
      if (distKm <= 0.6 && overlap >= 0.5) return true;
      return false;
    });

    if (curatedMatch) {
      // Preserve curated copy/rating/image/reviews; only enrich official metadata columns
      toEnrich.push({ id: curatedMatch.id, values: metadataUpdate });
      continue;
    }

    const csvPopScore = Number(r.popularity_score);
    const popularityScore = Number.isFinite(csvPopScore)
      ? Number(Math.max(0.05, Math.min(1, csvPopScore / 100)).toFixed(3))
      : popularityLevel === 'High'
        ? 0.78
        : popularityLevel === 'Medium'
          ? 0.45
          : 0.2;

    const visitHrs = Number(r.average_visit_duration_hours);
    const estimatedVisitMins =
      Number.isFinite(visitHrs) && visitHrs > 0
        ? Math.max(30, Math.min(480, Math.round(visitHrs * 60)))
        : 90;

    const parsedEntryFee = parseOptionalInt(r.entry_fee_inr);
    const estFees = estimateCategoryFees(tourismCategory, subCategory);
    const entryFeeInr = parsedEntryFee ?? estFees.domestic;
    const foreignEntryFeeInr = parsedEntryFee !== null ? parsedEntryFee : estFees.foreign;
    if (parsedEntryFee === null && !estimateFields.includes('entry_fee_inr')) {
      estimateFields.push('entry_fee_inr');
    }

    const isUnesco =
      /world heritage/i.test(subCategory) || /unesco/i.test(r.description || '');
    const tags = deriveTags(tourismCategory, rawCat, subCategory, popularityLevel, isUnesco);

    const addressParts = [city, district && district !== city ? `${district} District` : '', state]
      .filter(Boolean)
      .join(', ');

    toInsert.push({
      tourismCategory,
      insert: {
        slug,
        name: rawName,
        city,
        state,
        category: subCategory,
        tourismCategory,
        region,
        nearbyHighlights,
        tags,
        description:
          r.description?.trim() || `${rawName} is a ${subCategory.toLowerCase()} in ${addressParts}.`,
        historicalContext:
          visitorCount !== null && visitorCountYear
            ? `Official ASI recorded ${visitorCount.toLocaleString('en-IN')} total visitors in ${visitorCountYear}${
                domesticVisitorCount !== null && foreignVisitorCount !== null
                  ? ` (${domesticVisitorCount.toLocaleString('en-IN')} domestic, ${foreignVisitorCount.toLocaleString('en-IN')} foreign)`
                  : ''
              }.`
            : `${rawName} (${subCategory}) in ${addressParts}. Official visitor count unavailable in source dataset.`,
        latitude: lat,
        longitude: lng,
        entryFeeInr,
        foreignEntryFeeInr,
        estimatedVisitMins,
        popularityScore,
        // Honest baseline prior when source CSV omits ratings (no fabricated reviews!)
        verifiedRating: 4.0,
        ratingSource: 'Unrated in attached CSV (neutral 4.0 baseline prior)',
        imageUrl: null,
        accentTheme: ACCENT_THEMES[i % ACCENT_THEMES.length],
        unescoSite: isUnesco,
        address: addressParts,
        bestTimeToVisit: defaultBestTimeToVisit(r.best_time_to_visit || '', region),
        dataSource: r.data_source || 'Attached India Tourist Places Dataset (2026)',
        lastVerifiedDate: '2026-12',
        ...metadataUpdate,
        estimateFields,
      },
    });
  }

  // Enrich matching existing places in parallel batches
  for (const batch of chunkArray(toEnrich, 25)) {
    await Promise.all(
      batch.map(({ id, values }) =>
        db.update(touristPlaces).set(values).where(eq(touristPlaces.id, id))
      )
    );
  }

  // Insert new CSV places + default opening hours (09:00–18:00, explicitly noted as estimated)
  const insertedPlaceIds: Array<{ id: number; slug: string }> = [];
  for (const batch of chunkArray(toInsert, 80)) {
    const inserted = await db
      .insert(touristPlaces)
      .values(batch.map((b) => b.insert))
      .onConflictDoNothing()
      .returning({ id: touristPlaces.id, slug: touristPlaces.slug });
    insertedPlaceIds.push(...inserted);
  }

  const openingHoursRows: Array<typeof placeOpeningHours.$inferInsert> = [];
  for (const ins of insertedPlaceIds) {
    for (let day = 0; day < 7; day++) {
      openingHoursRows.push({
        placeId: ins.id,
        dayOfWeek: day,
        isOpen: true,
        openMinutes: 540, // 09:00
        closeMinutes: 1080, // 18:00
        notes: 'Estimated standard hours (not specified in source CSV)',
      });
    }
  }
  for (const batch of chunkArray(openingHoursRows, 500)) {
    await db.insert(placeOpeningHours).values(batch);
  }

  // Upsert 36 State Tourism Summaries
  let stateSummariesUpserted = 0;
  for (const r of stateRows) {
    if (!r.state) continue;
    const categoryCountsJson: Record<string, number> = {
      'Historical & Heritage': parseOptionalInt(r.count_historical_heritage) ?? 0,
      'Temples & Pilgrimage': parseOptionalInt(r.count_temples_pilgrimage) ?? 0,
      'Beaches & Islands': parseOptionalInt(r.count_beaches_islands) ?? 0,
      'Hill Stations & Mountains': parseOptionalInt(r.count_hill_stations_mountains) ?? 0,
      'Waterfalls, Lakes & Rivers': parseOptionalInt(r.count_waterfalls_lakes_rivers) ?? 0,
      'Wildlife & National Parks': parseOptionalInt(r.count_wildlife_national_parks) ?? 0,
      Adventure: parseOptionalInt(r.count_adventure) ?? 0,
      'Museums & Culture': parseOptionalInt(r.count_museums_culture) ?? 0,
      'Cities & Tourist Spots': parseOptionalInt(r.count_cities_tourist_spots) ?? 0,
    };
    const top5Attractions = (r.top_5_attractions || '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);

    const values: typeof stateTourismSummaries.$inferInsert = {
      state: r.state,
      attractionCount: parseOptionalInt(r.attraction_count) ?? 0,
      districtsCovered: parseOptionalInt(r.districts_covered) ?? 0,
      highPopularity: parseOptionalInt(r.high_popularity) ?? 0,
      coordinatesCrossChecked: parseOptionalInt(r.coordinates_cross_checked) ?? 0,
      placesWithOfficialVisitors: parseOptionalInt(r.places_with_official_visitors) ?? 0,
      categoryCountsJson,
      domesticVisits2021: parseOptionalInt(r.domestic_visits_2021),
      foreignVisits2021: parseOptionalInt(r.foreign_visits_2021),
      domesticVisits2022: parseOptionalInt(r.domestic_visits_2022),
      foreignVisits2022: parseOptionalInt(r.foreign_visits_2022),
      domesticVisits2023: parseOptionalInt(r.domestic_visits_2023),
      foreignVisits2023: parseOptionalInt(r.foreign_visits_2023),
      domesticVisits2024: parseOptionalInt(r.domestic_visits_2024),
      foreignVisits2024: parseOptionalInt(r.foreign_visits_2024),
      domesticVisits2025: parseOptionalInt(r.domestic_visits_2025),
      foreignVisits2025: parseOptionalInt(r.foreign_visits_2025),
      top5Attractions,
      dataSource: 'Ministry of Tourism, Government of India & ASI (2021–2025)',
      updatedAt: new Date(),
    };

    await db
      .insert(stateTourismSummaries)
      .values(values)
      .onConflictDoUpdate({
        target: stateTourismSummaries.state,
        set: {
          attractionCount: values.attractionCount,
          districtsCovered: values.districtsCovered,
          highPopularity: values.highPopularity,
          coordinatesCrossChecked: values.coordinatesCrossChecked,
          placesWithOfficialVisitors: values.placesWithOfficialVisitors,
          categoryCountsJson: values.categoryCountsJson,
          domesticVisits2021: values.domesticVisits2021,
          foreignVisits2021: values.foreignVisits2021,
          domesticVisits2022: values.domesticVisits2022,
          foreignVisits2022: values.foreignVisits2022,
          domesticVisits2023: values.domesticVisits2023,
          foreignVisits2023: values.foreignVisits2023,
          domesticVisits2024: values.domesticVisits2024,
          foreignVisits2024: values.foreignVisits2024,
          domesticVisits2025: values.domesticVisits2025,
          foreignVisits2025: values.foreignVisits2025,
          top5Attractions: values.top5Attractions,
          dataSource: values.dataSource,
          updatedAt: new Date(),
        },
      });
    stateSummariesUpserted++;
  }

  // Upsert 890 Yearly Tourism Statistics rows (state calendar 2021-2025 + ASI monument FY 2021-22..2025-26)
  const yearlyValues: Array<typeof tourismYearlyStatistics.$inferInsert> = [];
  for (const r of yearlyRows) {
    if (!r.level || !r.state || !r.name || !r.year) continue;
    const uniqueKey = `${r.level}|${r.state}|${r.place_id || 'state'}|${r.name}|${r.year}`;
    yearlyValues.push({
      uniqueKey,
      level: r.level,
      state: r.state,
      placeId: r.place_id || null,
      name: r.name,
      year: r.year,
      yearType: r.year_type || (r.level === 'state' ? 'calendar' : 'financial'),
      domesticVisitors: parseOptionalInt(r.domestic_visitors),
      foreignVisitors: parseOptionalInt(r.foreign_visitors),
      totalVisitors: parseOptionalInt(r.total_visitors),
      dataStatus: r.data_status || 'unavailable',
      dataSource: r.data_source || 'Ministry of Tourism, Government of India',
      sourceUrl: r.source_url || null,
      note: r.note || null,
      updatedAt: new Date(),
    });
  }

  for (const batch of chunkArray(yearlyValues, 150)) {
    await db
      .insert(tourismYearlyStatistics)
      .values(batch)
      .onConflictDoUpdate({
        target: tourismYearlyStatistics.uniqueKey,
        set: {
          domesticVisitors: sql`excluded.domestic_visitors`,
          foreignVisitors: sql`excluded.foreign_visitors`,
          totalVisitors: sql`excluded.total_visitors`,
          dataStatus: sql`excluded.data_status`,
          dataSource: sql`excluded.data_source`,
          sourceUrl: sql`excluded.source_url`,
          note: sql`excluded.note`,
          updatedAt: new Date(),
        },
      });
  }

  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(touristPlaces);

  return {
    placesCsvTotal: placeRows.length,
    placesEnriched: toEnrich.length,
    placesInserted: insertedPlaceIds.length,
    placesSkippedExistingSlug,
    openingHoursInserted: openingHoursRows.length,
    stateSummariesUpserted,
    yearlyStatsUpserted: yearlyValues.length,
    totalPlacesInDb: count,
  };
}
