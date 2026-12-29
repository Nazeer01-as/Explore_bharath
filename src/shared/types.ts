export type TravelPace = 'relaxed' | 'moderate' | 'fast';
export type CrowdTolerance = 'low' | 'moderate' | 'high';
export type GroupType = 'solo' | 'couple' | 'family' | 'friends' | 'seniors';
export type TransportMode = 'DRIVE' | 'TRANSIT' | 'WALK' | 'TWO_WHEELER';
export type CrowdLevel = 'Low' | 'Moderate' | 'High' | 'Very High';
export type VisitorType = 'indian' | 'foreign';

export interface RouteWeights {
  interest: number;
  popularity: number;
  reviewScore: number;
  crowd: number;
  travelTime: number;
}

export interface ReviewWeights {
  physical: number;
  atmosphere: number;
  cultural: number;
}

export interface AspectSentimentScore {
  aspect: string;
  score: number; // 0..1
  sentiment: 'positive' | 'neutral' | 'negative';
  mentions: number;
}

export interface AspectSentimentSummary {
  aspects: AspectSentimentScore[];
  demoReviewCount: number;
  realUserReviewCount: number;
  corpusProvenance: string;
}

export type TourismCategory =
  | 'Historical & Heritage'
  | 'Hill Stations & Mountains'
  | 'Beaches & Coastal'
  | 'Temples & Pilgrimage'
  | 'Wildlife & National Parks'
  | 'Waterfalls & Nature'
  | 'Lakes & Adventure'
  | 'Cultural & Cities';

export type IndiaRegion =
  | 'North'
  | 'South'
  | 'East'
  | 'West'
  | 'Central'
  | 'Northeast'
  | 'Islands';

export interface TravellerProfileInput {
  startingLocation: string;
  startLat?: number;
  startLng?: number;
  city: string; // Any Indian city, town, or destination hub
  destinationState?: string;
  travelDate: string; // YYYY-MM-DD
  startTime: string; // HH:MM
  availableHours: number;
  tripDays?: number; // 1..14
  visitorType?: VisitorType;
  weatherAware?: boolean;
  budgetInr: number; // per day, for the whole group
  travellers?: number;
  interests: string[];
  preferredAttractions: string[];
  excludedAttractions?: string[];
  travelPace: TravelPace;
  crowdTolerance: CrowdTolerance;
  groupType: GroupType;
  transportMode: TransportMode;
  naturalLanguagePrompt?: string;
  weights?: RouteWeights;
  reviewWeights?: ReviewWeights;
}

export interface OpeningHourWindow {
  dayOfWeek: number;
  isOpen: boolean;
  openMinutes: number;
  closeMinutes: number;
  notes?: string | null;
}

export interface ReviewAnalysisData {
  physicalScore: number;
  atmosphereScore: number;
  culturalScore: number;
  compositeScore: number;
  positiveRatio: number;
  neutralRatio: number;
  negativeRatio: number;
  crowdComplaintRate: number;
  waitComplaintRate: number;
  summary: string;
  keyHighlights: string[];
  cautionPoints: string[];
  weightsUsed: ReviewWeights;
  analyzedBy: string;
  aspectBreakdown?: AspectSentimentSummary | null;
}

export type CrowdProvenanceTag = 'real_observed' | 'trained_gbdt_model' | 'simulated_prior';

export interface CrowdPredictionData {
  placeId: number;
  dayOfWeek: number;
  hourOfDay: number;
  crowdLevel: CrowdLevel;
  crowdNumeric: number; // 0..1
  predictedOccupancyPct: number;
  estimatedWaitMins: number;
  confidence: number;
  modelName: string;
  dataSource: string;
  provenanceTag?: CrowdProvenanceTag;
  predictionTimestamp: string;
  ewmaAdjusted: boolean;
}

export interface WeatherForecastDay {
  date: string;
  city: string;
  weatherCode: number;
  conditionLabel: string;
  tempMaxC: number;
  tempMinC: number;
  precipProbabilityMaxPct: number;
  riskLevel: 'favorable' | 'caution' | 'adverse';
  advisory: string;
  hourly: Array<{
    hour: number;
    tempC: number;
    precipProbabilityPct: number;
    weatherCode: number;
    conditionLabel: string;
  }>;
  source: string;
  fetchedAt: string;
}

export interface SmartBudgetBreakdown {
  visitorType: VisitorType;
  entryTicketsInr: number;
  localTransportInr: number;
  mealsAndWaterInr: number;
  contingencyBufferInr: number;
  totalEstimatedInr: number;
  budgetEnvelopeInr: number;
  withinBudget: boolean;
  perDayAverageInr: number;
  notes: string[];
}

export interface PlaceRecord {
  id: number;
  slug: string;
  name: string;
  city: string;
  state: string;
  category: string;
  tourismCategory: TourismCategory | string;
  region: IndiaRegion | string;
  nearbyHighlights: string[];
  tags: string[];
  description: string;
  historicalContext: string;
  latitude: number;
  longitude: number;
  entryFeeInr: number;
  foreignEntryFeeInr: number;
  estimatedVisitMins: number;
  popularityScore: number;
  verifiedRating: number;
  ratingSource: string;
  imageUrl: string | null;
  accentTheme: string;
  unescoSite: boolean;
  address: string;
  bestTimeToVisit: string;
  dataSource?: string;
  lastVerifiedDate?: string;
  externalPlaceId?: string | null;
  district?: string | null;
  subCategory?: string | null;
  popularityLevel?: string | null;
  visitorCount?: number | null;
  visitorCountYear?: string | null;
  domesticVisitorCount?: number | null;
  foreignVisitorCount?: number | null;
  nearestRailwayStation?: string | null;
  railwayStationDistanceKm?: number | null;
  nearestAirport?: string | null;
  airportDistanceKm?: number | null;
  coordinateStatus?: string | null;
  visitorDataStatus?: string | null;
  estimateFields?: string[] | null;
  sourceUrl?: string | null;
  visitorSourceUrl?: string | null;
  wikidataId?: string | null;
  distanceKm?: number;
  openingHours: OpeningHourWindow[];
  reviewAnalysis?: ReviewAnalysisData | null;
}

export interface StateTourismSummaryRecord {
  id: number;
  state: string;
  attractionCount: number;
  districtsCovered: number;
  highPopularity: number;
  coordinatesCrossChecked: number;
  placesWithOfficialVisitors: number;
  categoryCountsJson: Record<string, number>;
  domesticVisits2021: number | null;
  foreignVisits2021: number | null;
  domesticVisits2022: number | null;
  foreignVisits2022: number | null;
  domesticVisits2023: number | null;
  foreignVisits2023: number | null;
  domesticVisits2024: number | null;
  foreignVisits2024: number | null;
  domesticVisits2025: number | null;
  foreignVisits2025: number | null;
  top5Attractions: string[];
  dataSource: string;
}

export interface TourismYearlyStatisticRecord {
  id: number;
  level: 'state' | 'monument' | string;
  state: string;
  placeId: string | null;
  name: string;
  year: string;
  yearType: 'calendar' | 'financial' | string;
  domesticVisitors: number | null;
  foreignVisitors: number | null;
  totalVisitors: number | null;
  dataStatus: 'official' | 'unavailable' | string;
  dataSource: string;
  sourceUrl: string | null;
  note: string | null;
}

export interface TourismDatasetMeta {
  totalPlaces: number;
  placesWithDatasetId: number;
  placesWithOfficialVisitors: number;
  stateSummariesCount: number;
  yearlyStatsCount: number;
  officialYearlyStatsCount: number;
  unavailableYearlyStatsCount: number;
  monumentCountWithYearlyStats: number;
  sources: string[];
}

export interface HybridRagEvidence {
  place: PlaceRecord;
  bm25Score: number;
  semanticScore: number;
  fusedScore: number;
  matchedTerms: string[];
  retrievalMethod: string;
}

export interface PlannedStop {
  placeId: number;
  slug: string;
  name: string;
  city: string;
  state?: string;
  category: string;
  description: string;
  imageUrl: string | null;
  accentTheme: string;
  latitude: number;
  longitude: number;
  address: string;
  unescoSite: boolean;
  verifiedRating: number;
  ratingSource: string;
  openingHoursLabel: string;
  visitOrder: number;
  arrivalTime: string;
  departureTime: string;
  arrivalMinutes: number;
  departureMinutes: number;
  travelFromPrevMins: number;
  distanceFromPrevKm: number;
  visitDurationMins: number;
  estimatedWaitMins: number;
  crowdLevel: CrowdLevel;
  predictedOccupancyPct: number;
  crowdDataSource: string;
  crowdProvenanceTag?: CrowdProvenanceTag;
  crowdConfidence: number;
  entryFeeInr: number;
  reviewScore: number;
  interestMatchScore: number;
  popularityScore: number;
  stopScore: number;
  weatherSuitabilityNote?: string;
  explanation: string;
}

export interface RouteAlternative {
  id: string;
  strategyLabel: string;
  strategyDescription: string;
  stops: PlannedStop[];
  totalScore: number;
  totalJourneyMins: number;
  totalTravelMins: number;
  totalVisitMins: number;
  totalWaitMins: number;
  returnTravelMins: number;
  returnDistanceKm: number;
  returnArrivalTime: string;
  estimatedTransportCostInr: number;
  estimatedTicketCostInr: number;
  estimatedBudgetInr: number;
  attractionCount: number;
  avgCrowdIndex: number;
  crowdExposureLabel: CrowdLevel;
  preferenceMatchPct: number;
  feasible: boolean;
  infeasibilityReason?: string;
  lunchBreakIncluded?: boolean;
  solverNotes?: string;
  effectiveOriginName?: string;
  effectiveOriginLat?: number;
  effectiveOriginLng?: number;
}

export interface DestinationTransferInfo {
  fromCity: string;
  fromState?: string;
  toCity: string;
  toState?: string;
  distanceKm: number;
  estimatedTransitLabel: string;
  fromLat?: number;
  fromLng?: number;
  toLat?: number;
  toLng?: number;
}

export interface MultiDayPlanEntry {
  dayNumber: number;
  travelDate: string;
  dayLabel: string;
  destinationCity?: string;
  destinationState?: string;
  dayOriginName?: string;
  dayOriginLat?: number;
  dayOriginLng?: number;
  transferFromPrevious?: DestinationTransferInfo | null;
  route: RouteAlternative;
  weather: WeatherForecastDay | null;
  validation: ValidationReport;
  decisionRationale: string;
}

export interface ValidationCheckItem {
  rule: string;
  passed: boolean;
  detail: string;
}

export interface ValidationReport {
  valid: boolean;
  checks: ValidationCheckItem[];
  violations: string[];
  checkedAt: string;
}

export interface WorkflowStageResult {
  stage: number;
  name: string;
  status: 'completed' | 'warning';
  durationMs: number;
  summary: string;
}

export interface GeneratedItineraryResponse {
  itineraryId: number;
  shareToken?: string | null;
  savedByUser?: boolean;
  profile: TravellerProfileInput & { startLat: number; startLng: number };
  selectedRoute: RouteAlternative;
  alternatives: RouteAlternative[];
  multiDayPlans?: MultiDayPlanEntry[];
  weatherForecast?: WeatherForecastDay | null;
  budgetBreakdown?: SmartBudgetBreakdown | null;
  decisionRationale: string;
  validation: ValidationReport;
  workflowStages: WorkflowStageResult[];
  routingSource: string;
  memoryContext: {
    isReturningUser: boolean;
    previouslyVisitedCount: number;
    ewmaOverridesApplied: number;
    summary: string;
  };
  weightsUsed: RouteWeights;
  reviewWeightsUsed: ReviewWeights;
  warningMessage?: string;
}

export interface EvaluationMetricRow {
  method: string;
  waitingTimePct: number | null;
  visitingTimePct: number | null;
  travelTimePct: number | null;
  relevanceScore: number | null;
  avgPopularity: number | null;
  attractionsVisited: number | null;
  constraintViolations: number | null;
  inventedDestinations: number | null;
  crowdPredictionMae: number | null;
  crowdPredictionRmse?: number | null;
  crowdAccuracyPct?: number | null;
  responseTimeMs: number;
  notes: string;
}

export interface CrowdHeldOutBenchmarkRow {
  model: string;
  datasetScope: string;
  sampleCount: number;
  maeMins: number;
  rmseMins: number;
  withinFiveMinAccuracyPct: number;
  levelMatchAccuracyPct: number;
}

export interface NearbyPlaceSuggestion {
  id: number;
  name: string;
  city: string;
  state: string;
  tourismCategory: string;
  verifiedRating: number;
  entryFeeInr: number;
  estimatedVisitMins: number;
  popularityScore: number;
  imageUrl: string | null;
  latitude: number;
  longitude: number;
  distanceKm: number;
  estimatedDriveMins: number;
  mapsUrl: string;
  directionsUrl: string;
}

export interface NearbyEssentialItem {
  id: string;
  kind: 'hotel' | 'restaurant';
  name: string;
  category: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  estimatedDriveMins: number;
  address: string | null;
  cuisine: string | null;
  stars: number | null;
  openingHours: string | null;
  phone: string | null;
  website: string | null;
  mapsUrl: string;
  directionsUrl: string;
  bookingUrl: string | null;
}

export interface NearbyEssentialsResponse {
  anchor: {
    name: string;
    city: string;
    state: string;
    latitude: number;
    longitude: number;
  };
  famousPlaces: NearbyPlaceSuggestion[];
  hotels: NearbyEssentialItem[];
  restaurants: NearbyEssentialItem[];
  source: string;
  searchLinks: {
    hotelsGoogleMaps: string;
    hotelsBooking: string;
    restaurantsGoogleMaps: string;
  };
}

