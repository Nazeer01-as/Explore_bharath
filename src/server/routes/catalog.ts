import { todayIST } from '../../shared/date.ts';
import type { Express } from 'express';
import { requireAuth, type AuthRequest } from '../middleware/auth.ts';
import { DEFAULT_REVIEW_WEIGHTS, ensureHeritageDataSeeded, getDestinationsCatalogMeta, getExploreCategoriesWithMeta, getMostVisitedPlaces, getMustVisitPlaces, getNearbyPlacesForDetail, getOrCreateUser, getPlaceById, getPlacesByExploreCategory, getPlacesWithDetails, getRecommendedDestinations, getStateTourismSummaries, getTourismDatasetMeta, getTourismYearlyStatistics, searchDestinationsPaginated, type DestinationSortOption } from '../db/repository.ts';
import { PAN_INDIA_INTEREST_OPTIONS, TOURISM_CATEGORIES } from '../data/panIndiaDestinations.ts';
import { ALL_INDIA_STARTING_HUBS } from '../agents/userContext.ts';
import { getCrowdModelMetrics, getHourlyCrowdProfile } from '../agents/crowdAgent.ts';
import { DEFAULT_ROUTE_WEIGHTS, getWeatherForecastForDate } from '../agents/routeOptimizer.ts';
import { getRagIndexStatus } from '../agents/hybridRag.ts';
import { getIndiaStatesAndDistricts, reverseGeocodeIndiaLocation, searchIndiaStartingPlaces } from '../lib/indiaLocationSearch.ts';
import { getNearbyEssentials } from '../lib/nearbyEssentials.ts';
import { apiRateLimit } from '../middleware/rateLimit.ts';

export function registerCatalogRoutes(app: Express) {
  // Health & Metadata
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'Explore Barath' });
  });

  // Real Live Weather Forecast (Open-Meteo Meteorological Data for any Indian destination)
  app.get('/api/weather', async (req, res) => {
    try {
      const city =
        typeof req.query.city === 'string' && req.query.city.trim().length > 0
          ? req.query.city.trim().slice(0, 100)
          : 'Delhi';
      const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
      const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
      const dateStr =
        typeof req.query.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.date)
          ? req.query.date
          : todayIST();
      const forecast = await getWeatherForecastForDate(
        city,
        dateStr,
        Number.isFinite(lat) ? lat : undefined,
        Number.isFinite(lng) ? lng : undefined
      );
      res.json({ forecast });
    } catch (error) {
      console.error('GET /api/weather error:', error);
      res.status(500).json({ error: 'Unable to fetch weather forecast.' });
    }
  });

  // Pan-India States & Districts Directory (all 28 States & 8 UTs with districts & cities)
  app.get('/api/location/states-districts', apiRateLimit, async (_req, res) => {
    try {
      const states = await getIndiaStatesAndDistricts();
      res.json({ states });
    } catch (error) {
      console.error('GET /api/location/states-districts error:', error);
      res.status(500).json({ error: 'Unable to load Indian states and districts directory.' });
    }
  });

  // Reverse Coordinate Lookup across all of India (OpenStreetMap India + nearest district/hub fallback)
  app.get('/api/location/reverse-geocode', apiRateLimit, async (req, res) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        res.status(400).json({ error: 'Valid latitude and longitude coordinates are required.' });
        return;
      }
      const location = await reverseGeocodeIndiaLocation(lat, lng);
      res.json({ location });
    } catch (error) {
      console.error('GET /api/location/reverse-geocode error:', error);
      res.status(500).json({ error: 'Unable to determine place name for these coordinates.' });
    }
  });

  // Pan-India Starting Place Search (Hubs, 36 States & UTs, 396+ DB Districts, Cities, Places & Live OSM India)
  app.get('/api/location/search-start', apiRateLimit, async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const stateFilter = typeof req.query.state === 'string' ? req.query.state.trim() : undefined;
      if (q.length < 2) {
        res.json({ items: [], source: 'Pan-India Hubs & Districts Directory' });
        return;
      }
      const result = await searchIndiaStartingPlaces(q, stateFilter);
      res.json(result);
    } catch (error) {
      console.error('GET /api/location/search-start error:', error);
      res.status(500).json({ error: 'Unable to search starting locations.' });
    }
  });

  // Trained TypeScript GBDT Crowd Model Diagnostics & Holdout Accuracy
  app.get('/api/crowd/model-metrics', async (_req, res) => {
    try {
      await ensureHeritageDataSeeded();
      const metrics = await getCrowdModelMetrics();
      res.json({ metrics });
    } catch (error) {
      console.error('GET /api/crowd/model-metrics error:', error);
      res.status(500).json({ error: 'Failed to load crowd model metrics.' });
    }
  });

  // Hybrid RAG Persistent Vector Storage Diagnostics
  app.get('/api/rag/status', async (_req, res) => {
    try {
      await ensureHeritageDataSeeded();
      const status = await getRagIndexStatus();
      res.json({ status });
    } catch (error) {
      console.error('GET /api/rag/status error:', error);
      res.status(500).json({ error: 'Failed to load Hybrid RAG index status.' });
    }
  });

  // Auth Profile Sync
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const user = await getOrCreateUser(
        req.user!.uid,
        req.user!.email ?? '',
        typeof req.user!.name === 'string' ? req.user!.name : undefined
      );
      res.json({ user });
    } catch (error) {
      console.error('Auth sync error:', error);
      res.status(500).json({ error: 'Unable to sync account profile.' });
    }
  });

  // Pan-India Destination Catalogue APIs (Paginated Search, Metadata, Interactive Map Markers)
  app.get('/api/destinations/meta', async (_req, res) => {
    try {
      const meta = await getDestinationsCatalogMeta();
      res.json({
        ...meta,
        startingHubs: ALL_INDIA_STARTING_HUBS,
        interestOptions: PAN_INDIA_INTEREST_OPTIONS,
        tourismCategories: TOURISM_CATEGORIES,
      });
    } catch (error) {
      console.error('GET /api/destinations/meta error:', error);
      res.status(500).json({ error: 'Failed to load Pan-India catalog metadata.' });
    }
  });

  app.get('/api/destinations/map-markers', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const state = typeof req.query.state === 'string' ? req.query.state : undefined;
      const city = typeof req.query.city === 'string' ? req.query.city : undefined;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const region = typeof req.query.region === 'string' ? req.query.region : undefined;
      const unescoOnly = req.query.unesco === 'true';

      const result = await searchDestinationsPaginated({
        q,
        state,
        city,
        category,
        region,
        unescoOnly,
        page: 1,
        limit: 2500,
      });

      const markers = result.items.map((p) => ({
        id: p.id,
        slug: p.slug,
        name: p.name,
        city: p.city,
        state: p.state,
        category: p.category,
        tourismCategory: p.tourismCategory,
        region: p.region,
        latitude: p.latitude,
        longitude: p.longitude,
        verifiedRating: p.verifiedRating,
        entryFeeInr: p.entryFeeInr,
        estimatedVisitMins: p.estimatedVisitMins,
        bestTimeToVisit: p.bestTimeToVisit,
        dataSource: p.dataSource,
        lastVerifiedDate: p.lastVerifiedDate,
        accentTheme: p.accentTheme,
        unescoSite: p.unescoSite,
        imageUrl: p.imageUrl,
        description: p.description,
        nearbyHighlights: p.nearbyHighlights,
      }));
      res.json({ markers, total: result.total });
    } catch (error) {
      console.error('GET /api/destinations/map-markers error:', error);
      res.status(500).json({ error: 'Failed to load India map markers.' });
    }
  });

  app.get('/api/destinations/recommended', async (req, res) => {
    try {
      const rawInterests = typeof req.query.interests === 'string' ? req.query.interests : '';
      const interests = rawInterests
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const state = typeof req.query.state === 'string' ? req.query.state.trim() : undefined;
      const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
      const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 6;

      const items = await getRecommendedDestinations({
        interests,
        state,
        lat: Number.isFinite(lat) ? lat : undefined,
        lng: Number.isFinite(lng) ? lng : undefined,
        limit: Number.isFinite(limit) ? limit : 6,
      });
      res.json({ items });
    } catch (error) {
      console.error('GET /api/destinations/recommended error:', error);
      res.status(500).json({ error: 'Failed to generate destination recommendations.' });
    }
  });

  app.get('/api/destinations', async (req, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const state = typeof req.query.state === 'string' ? req.query.state : undefined;
      const city = typeof req.query.city === 'string' ? req.query.city : undefined;
      const category = typeof req.query.category === 'string' ? req.query.category : undefined;
      const region = typeof req.query.region === 'string' ? req.query.region : undefined;
      const popularity = typeof req.query.popularity === 'string' ? req.query.popularity : undefined;
      const unescoOnly = req.query.unesco === 'true';
      const rawSort = typeof req.query.sort === 'string' ? req.query.sort : 'popular';
      const validSorts: DestinationSortOption[] = ['popular', 'rating', 'fee_asc', 'nearest', 'name'];
      const sort: DestinationSortOption = validSorts.includes(rawSort as DestinationSortOption)
        ? (rawSort as DestinationSortOption)
        : 'popular';
      const lat = req.query.lat !== undefined ? Number(req.query.lat) : undefined;
      const lng = req.query.lng !== undefined ? Number(req.query.lng) : undefined;
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 12;

      const result = await searchDestinationsPaginated({
        q,
        state,
        city,
        category,
        region,
        popularity,
        unescoOnly,
        sort,
        lat: Number.isFinite(lat) ? lat : undefined,
        lng: Number.isFinite(lng) ? lng : undefined,
        page: Number.isFinite(page) ? page : 1,
        limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 48) : 12,
      });
      res.json(result);
    } catch (error) {
      console.error('GET /api/destinations error:', error);
      res.status(500).json({ error: 'Failed to search Indian destinations.' });
    }
  });

  // Official Tourism Dataset APIs (Ministry of Tourism 2021–2025 & ASI Ticketed Monuments)
  app.get('/api/tourism/dataset-meta', async (_req, res) => {
    try {
      const meta = await getTourismDatasetMeta();
      res.json(meta);
    } catch (error) {
      console.error('GET /api/tourism/dataset-meta error:', error);
      res.status(500).json({ error: 'Failed to load official tourism dataset metadata.' });
    }
  });

  app.get('/api/tourism/states-summary', async (req, res) => {
    try {
      const state = typeof req.query.state === 'string' ? req.query.state.trim() : undefined;
      const items = await getStateTourismSummaries(state);
      res.json({ items, total: items.length });
    } catch (error) {
      console.error('GET /api/tourism/states-summary error:', error);
      res.status(500).json({ error: 'Failed to load state tourism summary statistics.' });
    }
  });

  app.get('/api/tourism/yearly-statistics', async (req, res) => {
    try {
      const level = typeof req.query.level === 'string' ? req.query.level : undefined;
      const state = typeof req.query.state === 'string' ? req.query.state : undefined;
      const placeId = typeof req.query.placeId === 'string' ? req.query.placeId : undefined;
      const name = typeof req.query.name === 'string' ? req.query.name : undefined;
      const year = typeof req.query.year === 'string' ? req.query.year : undefined;
      const limit = req.query.limit !== undefined ? Number(req.query.limit) : 500;
      const result = await getTourismYearlyStatistics({
        level,
        state,
        placeId,
        name,
        year,
        limit: Number.isFinite(limit) ? limit : 500,
      });
      res.json(result);
    } catch (error) {
      console.error('GET /api/tourism/yearly-statistics error:', error);
      res.status(500).json({ error: 'Failed to load yearly tourism statistics.' });
    }
  });

  // Catalog: Places & Pan-India Starting Hubs
  app.get('/api/places', async (req, res) => {
    try {
      const cityParam =
        typeof req.query.city === 'string' && req.query.city.trim().length > 0
          ? req.query.city.trim()
          : undefined;
      const stateParam =
        typeof req.query.state === 'string' && req.query.state.trim().length > 0
          ? req.query.state.trim()
          : undefined;

      let places = await getPlacesWithDetails(cityParam);
      if (stateParam && !cityParam) {
        places = places.filter((p) => p.state.toLowerCase() === stateParam.toLowerCase());
      }

      res.json({
        places,
        startingHubs: ALL_INDIA_STARTING_HUBS,
        interestOptions: PAN_INDIA_INTEREST_OPTIONS,
        tourismCategories: TOURISM_CATEGORIES,
        defaultWeights: DEFAULT_ROUTE_WEIGHTS,
        defaultReviewWeights: DEFAULT_REVIEW_WEIGHTS,
      });
    } catch (error) {
      console.error('GET /api/places error:', error);
      res.status(500).json({ error: 'Failed to load Pan-India destinations.' });
    }
  });

  // Explore Discovery Endpoints (Must precede /api/places/:placeId)
  app.get('/api/places/nearby-essentials', apiRateLimit, async (req, res) => {
    try {
      const lat = Number(req.query.lat);
      const lng = Number(req.query.lng);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < 6 ||
        lat > 37.5 ||
        lng < 68 ||
        lng > 97.5
      ) {
        res.status(400).json({ error: 'Valid Indian latitude and longitude coordinates are required.' });
        return;
      }
      const placeName = typeof req.query.placeName === 'string' ? req.query.placeName.trim().slice(0, 140) : undefined;
      const city = typeof req.query.city === 'string' ? req.query.city.trim().slice(0, 100) : undefined;
      const state = typeof req.query.state === 'string' ? req.query.state.trim().slice(0, 100) : undefined;
      const radiusRaw = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : 60;
      const radiusKm = Number.isFinite(radiusRaw) ? Math.min(200, Math.max(5, radiusRaw)) : 60;
      const excludeRaw = typeof req.query.exclude === 'string' ? req.query.exclude : '';
      const excludeNames = excludeRaw
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);

      const allPlaces = await getPlacesWithDetails();
      const result = await getNearbyEssentials({
        lat,
        lng,
        placeName,
        city,
        state,
        radiusKm,
        excludeNames,
        allPlaces,
      });
      res.json(result);
    } catch (error) {
      console.error('GET /api/places/nearby-essentials error:', error);
      res.status(500).json({ error: 'Failed to load nearby places, hotels, and restaurants.' });
    }
  });

  app.get('/api/places/most-visited', async (req, res) => {
    try {
      const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : 5;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 20) : 5;
      const data = await getMostVisitedPlaces(limit);
      res.json(data);
    } catch (error) {
      console.error('GET /api/places/most-visited error:', error);
      res.status(500).json({ error: 'Failed to load most visited destinations.' });
    }
  });

  app.get('/api/places/must-visit', async (req, res) => {
    try {
      const limitRaw = req.query.limit !== undefined ? Number(req.query.limit) : 5;
      const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 20) : 5;
      const data = await getMustVisitPlaces(limit);
      res.json(data);
    } catch (error) {
      console.error('GET /api/places/must-visit error:', error);
      res.status(500).json({ error: 'Failed to load must-visit destinations.' });
    }
  });

  app.get('/api/places/categories', async (_req, res) => {
    try {
      const categories = await getExploreCategoriesWithMeta();
      res.json({ categories, total: categories.length });
    } catch (error) {
      console.error('GET /api/places/categories error:', error);
      res.status(500).json({ error: 'Failed to load tourism categories.' });
    }
  });

  app.get('/api/places/category/:category', async (req, res) => {
    try {
      const categoryParam = decodeURIComponent(req.params.category);
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const state = typeof req.query.state === 'string' ? req.query.state : undefined;
      const rawSort = typeof req.query.sort === 'string' ? req.query.sort : 'popular';
      const validSorts: DestinationSortOption[] = ['popular', 'rating', 'fee_asc', 'nearest', 'name'];
      const sort: DestinationSortOption = validSorts.includes(rawSort as DestinationSortOption)
        ? (rawSort as DestinationSortOption)
        : 'popular';
      const page = req.query.page ? Number(req.query.page) : 1;
      const limit = req.query.limit ? Number(req.query.limit) : 12;
      const result = await getPlacesByExploreCategory(categoryParam, {
        q,
        state,
        sort,
        page: Number.isFinite(page) ? page : 1,
        limit: Number.isFinite(limit) ? Math.min(Math.max(limit, 1), 48) : 12,
      });
      if (!result) {
        res.status(404).json({ error: `Unknown tourism category: ${categoryParam}` });
        return;
      }
      res.json(result);
    } catch (error) {
      console.error('GET /api/places/category/:category error:', error);
      res.status(500).json({ error: 'Failed to load destinations for category.' });
    }
  });

  app.get('/api/places/:placeId', async (req, res) => {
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
      const [hourlyCrowd, nearbyPlaces] = await Promise.all([
        getHourlyCrowdProfile(
          detail.place,
          Number.isInteger(dayOfWeek) ? dayOfWeek : new Date().getDay()
        ),
        getNearbyPlacesForDetail(detail.place, 6),
      ]);
      const availableTransportModes = [
        'Road / Car',
        'Local Taxi / Auto',
        ...(detail.place.nearestRailwayStation
          ? [`Rail (${detail.place.nearestRailwayStation})`]
          : []),
        ...(detail.place.nearestAirport ? [`Air (${detail.place.nearestAirport})`] : []),
      ];
      res.json({ ...detail, hourlyCrowd, nearbyPlaces, availableTransportModes });
    } catch (error) {
      console.error('GET /api/places/:placeId error:', error);
      res.status(500).json({ error: 'Failed to load destination details.' });
    }
  });
}
