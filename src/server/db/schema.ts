import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Traveler'),
  role: text('role').notNull().default('traveler'), // 'traveler' | 'admin'
  preferredInterests: jsonb('preferred_interests').$type<string[]>().notNull().default([]),
  defaultCrowdTolerance: text('default_crowd_tolerance').notNull().default('moderate'),
  defaultPace: text('default_pace').notNull().default('moderate'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const travellerProfiles = pgTable(
  'traveller_profiles',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    sessionId: text('session_id').notNull(),
    startingLocation: text('starting_location').notNull(),
    startLat: doublePrecision('start_lat').notNull(),
    startLng: doublePrecision('start_lng').notNull(),
    city: text('city').notNull(),
    travelDate: text('travel_date').notNull(), // YYYY-MM-DD
    startTime: text('start_time').notNull(), // HH:MM
    availableHours: doublePrecision('available_hours').notNull(),
    budgetInr: integer('budget_inr').notNull(),
    interests: jsonb('interests').$type<string[]>().notNull(),
    preferredAttractions: jsonb('preferred_attractions').$type<string[]>().notNull().default([]),
    travelPace: text('travel_pace').notNull(), // 'relaxed' | 'moderate' | 'fast'
    crowdTolerance: text('crowd_tolerance').notNull(), // 'low' | 'moderate' | 'high'
    groupType: text('group_type').notNull(), // 'solo' | 'couple' | 'family' | 'friends' | 'seniors'
    transportMode: text('transport_mode').notNull(), // 'DRIVE' | 'TRANSIT' | 'WALK' | 'TWO_WHEELER'
    rawRequest: text('raw_request'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('traveller_profiles_user_idx').on(table.userId)]
);

export const touristPlaces = pgTable(
  'tourist_places',
  {
    id: serial('id').primaryKey(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    city: text('city').notNull(),
    state: text('state').notNull(),
    category: text('category').notNull(),
    tourismCategory: text('tourism_category').notNull().default('Historical & Heritage'),
    region: text('region').notNull().default('North'),
    nearbyHighlights: jsonb('nearby_highlights').$type<string[]>().notNull().default([]),
    tags: jsonb('tags').$type<string[]>().notNull(),
    description: text('description').notNull(),
    historicalContext: text('historical_context').notNull(),
    latitude: doublePrecision('latitude').notNull(),
    longitude: doublePrecision('longitude').notNull(),
    entryFeeInr: integer('entry_fee_inr').notNull(),
    foreignEntryFeeInr: integer('foreign_entry_fee_inr').notNull(),
    estimatedVisitMins: integer('estimated_visit_mins').notNull(),
    popularityScore: doublePrecision('popularity_score').notNull(), // 0..1
    verifiedRating: doublePrecision('verified_rating').notNull(), // 1..5 curated reference
    ratingSource: text('rating_source').notNull(),
    imageUrl: text('image_url'),
    accentTheme: text('accent_theme').notNull().default('cobalt'),
    unescoSite: boolean('unesco_site').notNull().default(false),
    address: text('address').notNull(),
    bestTimeToVisit: text('best_time_to_visit').notNull(),
    dataSource: text('data_source')
      .notNull()
      .default('Ministry of Tourism / ASI / UNESCO / OpenStreetMap'),
    lastVerifiedDate: text('last_verified_date').notNull().default('2026-12'),
    externalPlaceId: text('external_place_id'),
    district: text('district'),
    subCategory: text('sub_category'),
    popularityLevel: text('popularity_level'),
    visitorCount: bigint('visitor_count', { mode: 'number' }),
    visitorCountYear: text('visitor_count_year'),
    domesticVisitorCount: bigint('domestic_visitor_count', { mode: 'number' }),
    foreignVisitorCount: bigint('foreign_visitor_count', { mode: 'number' }),
    nearestRailwayStation: text('nearest_railway_station'),
    railwayStationDistanceKm: doublePrecision('railway_station_distance_km'),
    nearestAirport: text('nearest_airport'),
    airportDistanceKm: doublePrecision('airport_distance_km'),
    coordinateStatus: text('coordinate_status'),
    visitorDataStatus: text('visitor_data_status'),
    estimateFields: jsonb('estimate_fields').$type<string[]>(),
    sourceUrl: text('source_url'),
    visitorSourceUrl: text('visitor_source_url'),
    wikidataId: text('wikidata_id'),
    embeddingVector: jsonb('embedding_vector').$type<number[]>(),
    embeddingModel: text('embedding_model'),
    embeddingUpdatedAt: timestamp('embedding_updated_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('tourist_places_city_idx').on(table.city),
    index('tourist_places_state_idx').on(table.state),
    index('tourist_places_category_idx').on(table.tourismCategory),
    index('tourist_places_region_idx').on(table.region),
    index('tourist_places_popularity_idx').on(table.popularityScore),
    index('tourist_places_external_id_idx').on(table.externalPlaceId),
  ]
);

export const placeOpeningHours = pgTable(
  'place_opening_hours',
  {
    id: serial('id').primaryKey(),
    placeId: integer('place_id')
      .references(() => touristPlaces.id, { onDelete: 'cascade' })
      .notNull(),
    dayOfWeek: integer('day_of_week').notNull(), // 0=Sun ... 6=Sat
    isOpen: boolean('is_open').notNull().default(true),
    openMinutes: integer('open_minutes').notNull(), // minutes from midnight e.g. 540 = 09:00
    closeMinutes: integer('close_minutes').notNull(), // e.g. 1080 = 18:00
    notes: text('notes'),
  },
  (table) => [index('place_opening_hours_place_day_idx').on(table.placeId, table.dayOfWeek)]
);

export const touristReviews = pgTable(
  'tourist_reviews',
  {
    id: serial('id').primaryKey(),
    placeId: integer('place_id')
      .references(() => touristPlaces.id, { onDelete: 'cascade' })
      .notNull(),
    authorLabel: text('author_label').notNull(),
    rating: integer('rating').notNull(),
    reviewText: text('review_text').notNull(),
    visitSeason: text('visit_season').notNull(),
    isDemoData: boolean('is_demo_data').notNull().default(true),
    dataSourceLabel: text('data_source_label')
      .notNull()
      .default('Demonstration Dataset (Curated Academic Corpus)'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('tourist_reviews_place_idx').on(table.placeId)]
);

export const reviewAnalyses = pgTable(
  'review_analyses',
  {
    id: serial('id').primaryKey(),
    placeId: integer('place_id')
      .references(() => touristPlaces.id, { onDelete: 'cascade' })
      .notNull()
      .unique(),
    physicalScore: doublePrecision('physical_score').notNull(), // 0..1
    atmosphereScore: doublePrecision('atmosphere_score').notNull(), // 0..1
    culturalScore: doublePrecision('cultural_score').notNull(), // 0..1
    compositeScore: doublePrecision('composite_score').notNull(), // 0.40*P + 0.38*A + 0.22*C
    positiveRatio: doublePrecision('positive_ratio').notNull(),
    neutralRatio: doublePrecision('neutral_ratio').notNull(),
    negativeRatio: doublePrecision('negative_ratio').notNull(),
    crowdComplaintRate: doublePrecision('crowd_complaint_rate').notNull(),
    waitComplaintRate: doublePrecision('wait_complaint_rate').notNull(),
    summary: text('summary').notNull(),
    keyHighlights: jsonb('key_highlights').$type<string[]>().notNull(),
    cautionPoints: jsonb('caution_points').$type<string[]>().notNull(),
    weightsUsed: jsonb('weights_used')
      .$type<{ physical: number; atmosphere: number; cultural: number }>()
      .notNull(),
    analyzedBy: text('analyzed_by').notNull(),
    aspectScoresJson: jsonb('aspect_scores_json').$type<Record<string, unknown>>(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('review_analyses_place_idx').on(table.placeId)]
);

export const crowdObservations = pgTable(
  'crowd_observations',
  {
    id: serial('id').primaryKey(),
    placeId: integer('place_id')
      .references(() => touristPlaces.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    dayOfWeek: integer('day_of_week').notNull(),
    hourOfDay: integer('hour_of_day').notNull(),
    observedWaitMins: doublePrecision('observed_wait_mins').notNull(),
    ewmaWaitMins: doublePrecision('ewma_wait_mins').notNull(),
    observedCrowdLevel: text('observed_crowd_level').notNull(),
    sourceType: text('source_type').notNull(), // 'user_feedback' | 'historical_proxy'
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('crowd_obs_place_slot_idx').on(table.placeId, table.dayOfWeek, table.hourOfDay)]
);

export const crowdPredictions = pgTable(
  'crowd_predictions',
  {
    id: serial('id').primaryKey(),
    placeId: integer('place_id')
      .references(() => touristPlaces.id, { onDelete: 'cascade' })
      .notNull(),
    dayOfWeek: integer('day_of_week').notNull(),
    hourOfDay: integer('hour_of_day').notNull(),
    crowdLevel: text('crowd_level').notNull(), // 'Low' | 'Moderate' | 'High' | 'Very High'
    predictedOccupancyPct: integer('predicted_occupancy_pct').notNull(),
    estimatedWaitMins: integer('estimated_wait_mins').notNull(),
    confidence: doublePrecision('confidence').notNull(),
    modelName: text('model_name').notNull(),
    dataSource: text('data_source').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('crowd_pred_place_idx').on(table.placeId)]
);

export const generatedItineraries = pgTable(
  'generated_itineraries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    profileId: integer('profile_id').references(() => travellerProfiles.id, { onDelete: 'set null' }),
    sessionId: text('session_id').notNull(),
    title: text('title').notNull(),
    city: text('city').notNull(),
    travelDate: text('travel_date').notNull(),
    startTime: text('start_time').notNull(),
    startingLocation: text('starting_location').notNull(),
    startLat: doublePrecision('start_lat').notNull(),
    startLng: doublePrecision('start_lng').notNull(),
    transportMode: text('transport_mode').notNull(),
    strategyLabel: text('strategy_label').notNull(),
    totalScore: doublePrecision('total_score').notNull(),
    totalJourneyMins: integer('total_journey_mins').notNull(),
    totalTravelMins: integer('total_travel_mins').notNull(),
    totalVisitMins: integer('total_visit_mins').notNull(),
    totalWaitMins: integer('total_wait_mins').notNull(),
    returnTravelMins: integer('return_travel_mins').notNull(),
    estimatedBudgetInr: integer('estimated_budget_inr').notNull(),
    attractionCount: integer('attraction_count').notNull(),
    avgCrowdIndex: doublePrecision('avg_crowd_index').notNull(),
    preferenceMatchPct: integer('preference_match_pct').notNull(),
    validationPassed: boolean('validation_passed').notNull().default(true),
    validationReport: jsonb('validation_report').$type<Record<string, unknown>>().notNull(),
    decisionRationale: text('decision_rationale').notNull(),
    alternativesJson: jsonb('alternatives_json').$type<unknown[]>().notNull().default([]),
    weightsJson: jsonb('weights_json').$type<Record<string, number>>().notNull(),
    routingSource: text('routing_source').notNull(),
    savedByUser: boolean('saved_by_user').notNull().default(false),
    shareToken: text('share_token'),
    tripDays: integer('trip_days').notNull().default(1),
    visitorType: text('visitor_type').notNull().default('indian'),
    multiDayJson: jsonb('multi_day_json').$type<unknown[]>().notNull().default([]),
    weatherSnapshotJson: jsonb('weather_snapshot_json').$type<Record<string, unknown> | null>(),
    budgetBreakdownJson: jsonb('budget_breakdown_json').$type<Record<string, unknown> | null>(),
    profileJson: jsonb('profile_json').$type<Record<string, unknown> | null>(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('itineraries_user_idx').on(table.userId),
    index('itineraries_session_idx').on(table.sessionId),
    index('itineraries_city_idx').on(table.city),
    index('itineraries_share_token_idx').on(table.shareToken),
    index('itineraries_created_idx').on(table.createdAt),
  ]
);

export const itineraryPlaces = pgTable(
  'itinerary_places',
  {
    id: serial('id').primaryKey(),
    itineraryId: integer('itinerary_id')
      .references(() => generatedItineraries.id, { onDelete: 'cascade' })
      .notNull(),
    placeId: integer('place_id')
      .references(() => touristPlaces.id, { onDelete: 'cascade' })
      .notNull(),
    visitOrder: integer('visit_order').notNull(),
    arrivalTime: text('arrival_time').notNull(),
    departureTime: text('departure_time').notNull(),
    travelFromPrevMins: integer('travel_from_prev_mins').notNull(),
    distanceFromPrevKm: doublePrecision('distance_from_prev_km').notNull(),
    visitDurationMins: integer('visit_duration_mins').notNull(),
    estimatedWaitMins: integer('estimated_wait_mins').notNull(),
    crowdLevel: text('crowd_level').notNull(),
    predictedOccupancyPct: integer('predicted_occupancy_pct').notNull(),
    entryFeeInr: integer('entry_fee_inr').notNull(),
    stopScore: doublePrecision('stop_score').notNull(),
    explanation: text('explanation').notNull(),
  },
  (table) => [index('itinerary_places_itin_idx').on(table.itineraryId)]
);

export const userFeedback = pgTable(
  'user_feedback',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
    itineraryId: integer('itinerary_id').references(() => generatedItineraries.id, {
      onDelete: 'set null',
    }),
    placeId: integer('place_id').references(() => touristPlaces.id, { onDelete: 'set null' }),
    rating: integer('rating').notNull(), // 1..5
    actualWaitMins: integer('actual_wait_mins'),
    crowdExperienced: text('crowd_experienced'),
    comment: text('comment').notNull(),
    visited: boolean('visited').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('user_feedback_user_idx').on(table.userId)]
);

export const evaluationRuns = pgTable('evaluation_runs', {
  id: serial('id').primaryKey(),
  city: text('city').notNull(),
  scenarioLabel: text('scenario_label').notNull(),
  configJson: jsonb('config_json').$type<Record<string, unknown>>().notNull(),
  resultsJson: jsonb('results_json').$type<unknown[]>().notNull(),
  reviewBenchmarkJson: jsonb('review_benchmark_json').$type<Record<string, unknown>>(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const stateTourismSummaries = pgTable(
  'state_tourism_summaries',
  {
    id: serial('id').primaryKey(),
    state: text('state').notNull().unique(),
    attractionCount: integer('attraction_count').notNull().default(0),
    districtsCovered: integer('districts_covered').notNull().default(0),
    highPopularity: integer('high_popularity').notNull().default(0),
    coordinatesCrossChecked: integer('coordinates_cross_checked').notNull().default(0),
    placesWithOfficialVisitors: integer('places_with_official_visitors').notNull().default(0),
    categoryCountsJson: jsonb('category_counts_json')
      .$type<Record<string, number>>()
      .notNull()
      .default({}),
    domesticVisits2021: bigint('domestic_visits_2021', { mode: 'number' }),
    foreignVisits2021: bigint('foreign_visits_2021', { mode: 'number' }),
    domesticVisits2022: bigint('domestic_visits_2022', { mode: 'number' }),
    foreignVisits2022: bigint('foreign_visits_2022', { mode: 'number' }),
    domesticVisits2023: bigint('domestic_visits_2023', { mode: 'number' }),
    foreignVisits2023: bigint('foreign_visits_2023', { mode: 'number' }),
    domesticVisits2024: bigint('domestic_visits_2024', { mode: 'number' }),
    foreignVisits2024: bigint('foreign_visits_2024', { mode: 'number' }),
    domesticVisits2025: bigint('domestic_visits_2025', { mode: 'number' }),
    foreignVisits2025: bigint('foreign_visits_2025', { mode: 'number' }),
    top5Attractions: jsonb('top_5_attractions').$type<string[]>().notNull().default([]),
    dataSource: text('data_source')
      .notNull()
      .default('Ministry of Tourism, Government of India & ASI (2021–2025)'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('state_tourism_summaries_state_idx').on(table.state)]
);

export const tourismYearlyStatistics = pgTable(
  'tourism_yearly_statistics',
  {
    id: serial('id').primaryKey(),
    uniqueKey: text('unique_key').notNull().unique(),
    level: text('level').notNull(), // 'state' | 'monument'
    state: text('state').notNull(),
    placeId: text('place_id'), // e.g., IN-UP-0080 for monuments
    name: text('name').notNull(),
    year: text('year').notNull(), // '2021' or '2021-22'
    yearType: text('year_type').notNull(), // 'calendar' | 'financial'
    domesticVisitors: bigint('domestic_visitors', { mode: 'number' }),
    foreignVisitors: bigint('foreign_visitors', { mode: 'number' }),
    totalVisitors: bigint('total_visitors', { mode: 'number' }),
    dataStatus: text('data_status').notNull(), // 'official' | 'unavailable'
    dataSource: text('data_source').notNull(),
    sourceUrl: text('source_url'),
    note: text('note'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('tourism_yearly_stats_level_state_idx').on(table.level, table.state),
    index('tourism_yearly_stats_place_id_idx').on(table.placeId),
    index('tourism_yearly_stats_year_idx').on(table.year),
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  profiles: many(travellerProfiles),
  itineraries: many(generatedItineraries),
  feedback: many(userFeedback),
}));

export const touristPlacesRelations = relations(touristPlaces, ({ many, one }) => ({
  openingHours: many(placeOpeningHours),
  reviews: many(touristReviews),
  reviewAnalysis: one(reviewAnalyses, {
    fields: [touristPlaces.id],
    references: [reviewAnalyses.placeId],
  }),
}));

export const generatedItinerariesRelations = relations(generatedItineraries, ({ many, one }) => ({
  stops: many(itineraryPlaces),
  user: one(users, {
    fields: [generatedItineraries.userId],
    references: [users.id],
  }),
}));
