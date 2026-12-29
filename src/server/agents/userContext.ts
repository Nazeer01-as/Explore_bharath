import { getPlaceById } from '../db/repository.ts';
import { predictCrowdForSlot } from './crowdAgent.ts';
import { and, isNull, or } from 'drizzle-orm';
import { todayIST } from '../../shared/date.ts';
import { desc, eq, inArray } from 'drizzle-orm';
import {
  crowdObservations,
  db,
  generatedItineraries,
  getLatestEwmaObservation,
  invalidatePlacesCache,
  itineraryPlaces,
  touristReviews,
  userFeedback,
  users,
} from '../db/repository.ts';
import { invalidateCrowdModelCache } from './crowdAgent.ts';
import { analyzePlaceReviewsWithGroq } from './visitorExperience.ts';
import { STARTING_HUBS, INDIAN_HERITAGE_SEED } from '../data/indianHeritageSeed.ts';
import {
  INDIAN_STATES_AND_UTS,
  PAN_INDIA_DESTINATIONS,
  PAN_INDIA_INTEREST_OPTIONS,
  PAN_INDIA_STARTING_HUBS,
  type PanIndiaStartingHub,
} from '../data/panIndiaDestinations.ts';
import { GROQ_FAST_MODEL, generateStructuredJson } from '../lib/groqClient.ts';
import { resolveAnyIndianStartingPlace } from '../lib/indiaLocationSearch.ts';
import type { TravellerProfileInput } from '../../shared/types.ts';

const INDIA_BOUNDS = {
  minLat: 6.0,
  maxLat: 37.5,
  minLng: 68.0,
  maxLng: 97.5,
};

export function isWithinIndiaBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDIA_BOUNDS.minLat &&
    lat <= INDIA_BOUNDS.maxLat &&
    lng >= INDIA_BOUNDS.minLng &&
    lng <= INDIA_BOUNDS.maxLng
  );
}

/**
 * =========================================================================
 * User Context Module (Consolidated Profile & Persistent Memory Module)
 * Combines:
 *  - Natural-language profile extraction & Pan-India origin resolution
 *  - Persistent PostgreSQL preference learning, travel history & feedback storage
 *  - EWMA real-wait-time feedback ingestion (Estimate_new = 0.2*Obs + 0.8*Old)
 * =========================================================================
 */

export class InvalidDestinationQueryError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'InvalidDestinationQueryError';
  }
}

const legacyHubsWithState: PanIndiaStartingHub[] = STARTING_HUBS.map((h) => ({
  ...h,
  state: h.city === 'Agra' ? 'Uttar Pradesh' : 'Delhi',
}));

const hubMap = new Map<string, PanIndiaStartingHub>();
for (const h of [...legacyHubsWithState, ...PAN_INDIA_STARTING_HUBS]) {
  const key = h.name.toLowerCase();
  if (!hubMap.has(key)) {
    hubMap.set(key, h);
  }
}

export const ALL_INDIA_STARTING_HUBS: PanIndiaStartingHub[] = Array.from(hubMap.values());

function normalizeIndiaText(value: string): string {
  return value.trim().toLowerCase().replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ');
}

export function splitDestinationSegments(raw: string): string[] {
  const cleaned = raw.trim();
  if (!cleaned) return [];

  // Protect official Indian state/UT names containing "and" or "&" before splitting
  const compoundNames = [
    'jammu and kashmir',
    'jammu & kashmir',
    'andaman and nicobar islands',
    'andaman & nicobar islands',
    'andaman and nicobar',
    'andaman & nicobar',
    'dadra and nagar haveli and daman and diu',
    'dadra and nagar haveli',
    'daman and diu',
  ];

  let masked = cleaned;
  const restored = new Map<string, string>();
  compoundNames.forEach((phrase, idx) => {
    const regex = new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    masked = masked.replace(regex, (match) => {
      const token = `__COMPOUND_${idx}__`;
      restored.set(token, match.replace(/\s*&\s*/g, ' and '));
      return token;
    });
  });

  const parts = masked
    .split(/\s*(?:,|;|\||->|\/|\band\b|\bto\b)\s*/i)
    .map((part) => {
      let val = part.trim();
      for (const [token, orig] of restored.entries()) {
        val = val.replace(token, orig);
      }
      return val.trim();
    })
    .filter((part) => part.length >= 2);

  // Deduplicate preserving order
  const seen = new Set<string>();
  return parts.filter((part) => {
    const key = normalizeIndiaText(part);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export const INDIAN_CITY_ALIASES: Record<string, string> = {
  kanniyakumari: 'kanyakumari',
  'cape comorin': 'kanyakumari',
  banaras: 'varanasi',
  benaras: 'varanasi',
  kashi: 'varanasi',
  'kashi vishwanath': 'varanasi',
  'kashi vishwanath temple': 'varanasi',
  bombay: 'mumbai',
  calcutta: 'kolkata',
  madras: 'chennai',
  bangalore: 'bengaluru',
  trivandrum: 'thiruvananthapuram',
  cochin: 'kochi',
  pondicherry: 'puducherry',
  simla: 'shimla',
  vizag: 'visakhapatnam',
  gurgaon: 'gurugram',
  allahabad: 'prayagraj',
  ootacamund: 'ooty',
  udhagamandalam: 'ooty',
  alleppey: 'alappuzha',
  mysuru: 'mysore',
  kodagu: 'coorg',
  baroda: 'vadodara',
  trichy: 'tiruchirappalli',
  srirangam: 'tiruchirappalli',
  calicut: 'kozhikode',
  macleodganj: 'mcleod ganj',
  // Famous temples, pilgrimage sites, alternate spellings & regional landmarks
  arunachalam: 'tiruvannamalai',
  'arunachalam temple': 'tiruvannamalai',
  arunachaleswarar: 'tiruvannamalai',
  'arunachaleswarar temple': 'tiruvannamalai',
  annamalaiyar: 'tiruvannamalai',
  'annamalaiyar temple': 'tiruvannamalai',
  thiruvannamalai: 'tiruvannamalai',
  rameshwaram: 'rameswaram',
  'rameshwaram temple': 'rameswaram',
  ramanathaswamy: 'rameswaram',
  kodaikkanal: 'kodaikanal',
  tirumala: 'tirupati',
  balaji: 'tirupati',
  'tirupati balaji': 'tirupati',
  'venkateswara temple': 'tirupati',
  tanjore: 'thanjavur',
  brihadeeswara: 'thanjavur',
  brihadeeswarar: 'thanjavur',
  'brihadeeswara temple': 'thanjavur',
  'meenakshi temple': 'madurai',
  'meenakshi amman temple': 'madurai',
  kanchi: 'kanchipuram',
  covelong: 'kovalam',
  mamallapuram: 'mahabalipuram',
  'golden temple': 'amritsar',
  'harmandir sahib': 'amritsar',
  'vaishno devi': 'katra',
  vaishnodevi: 'katra',
  'jagannath puri': 'puri',
  'jagannath temple': 'puri',
  mahakal: 'ujjain',
  mahakaleshwar: 'ujjain',
  devagiri: 'aurangabad',
  daulatabad: 'aurangabad',
  gomateshwara: 'shravanabelagola',
  toranamal: 'toranmal',
  'amarnath cave': 'pahalgam',
  'amarnath temple': 'pahalgam',
  'sabarimala temple': 'sabarimala',
  'trimbakeshwar temple': 'nashik',
  trimbakeshwar: 'nashik',
  'baba baidyanath': 'deoghar',
  baidyanath: 'deoghar',
  'somnath temple': 'somnath',
  'dwarkadhish temple': 'dwarka',
  'siddhivinayak temple': 'mumbai',
  'akshardham temple': 'delhi',
  'padmanabhaswamy temple': 'thiruvananthapuram',
};

/** Strips generic tourism suffixes so e.g. "Arunachalam Temple" matches "Arunachaleswarar". */
export function coreDestinationTerm(raw: string): string {
  return normalizeIndiaText(raw)
    .replace(/\b(temple|mandir|kovil|koil|shrine|church|mosque|dargah|gurudwara|stupa|beach|hill|hills|mountain|mountains|falls|waterfall|waterfalls|fort|palace|caves|cave|lake|sanctuary|national park|wildlife|park|island|islands|ghat|ghats|dam|valley|peak|pass|ashram|monastery|gompa|city|town|district)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchesPlaceLoose(
  place: { name: string; city: string; state: string; slug: string; district?: string | null; nearbyHighlights?: string[] },
  query: string
): boolean {
  const normQ = normalizeIndiaText(query);
  if (!normQ) return false;
  const aliasQ = INDIAN_CITY_ALIASES[normQ] ?? normQ;
  const coreQ = coreDestinationTerm(normQ);
  const coreAlias = INDIAN_CITY_ALIASES[coreQ] ?? coreQ;

  const pCity = normalizeIndiaText(place.city);
  const pName = normalizeIndiaText(place.name);
  const pSlug = place.slug.toLowerCase();
  const pDistrict = normalizeIndiaText(place.district ?? '');
  const highlights = (place.nearbyHighlights ?? []).map(normalizeIndiaText);

  if (pCity === normQ || pCity === aliasQ || pCity === coreAlias) return true;
  if (pDistrict && (pDistrict === normQ || pDistrict === aliasQ || pDistrict === coreAlias)) return true;

  for (const cand of [normQ, aliasQ, coreQ, coreAlias]) {
    if (cand.length < 4) continue;
    if (pName.includes(cand) || pSlug.includes(cand)) return true;
    if (highlights.some((h) => h.includes(cand))) return true;
    // Transliteration/suffix stem match (e.g., "arunachalam" <-> "arunachaleswarar" via "arunachal")
    if (cand.length >= 7) {
      const stem = cand.slice(0, 7);
      if (pName.includes(stem) || pCity.includes(stem) || pSlug.includes(stem)) return true;
    }
  }
  return false;
}

const EXTRA_INDIAN_DESTINATIONS: Array<{
  city: string;
  state: string;
  lat: number;
  lng: number;
}> = [
  { city: 'Kanyakumari', state: 'Tamil Nadu', lat: 8.0883, lng: 77.5385 },
  { city: 'Pushkar', state: 'Rajasthan', lat: 26.4897, lng: 74.5511 },
  { city: 'Ajmer', state: 'Rajasthan', lat: 26.4499, lng: 74.6399 },
  { city: 'Bikaner', state: 'Rajasthan', lat: 28.0229, lng: 73.3119 },
  { city: 'Mount Abu', state: 'Rajasthan', lat: 24.5926, lng: 72.7156 },
  { city: 'Mathura', state: 'Uttar Pradesh', lat: 27.4924, lng: 77.6737 },
  { city: 'Vrindavan', state: 'Uttar Pradesh', lat: 27.5806, lng: 77.7006 },
  { city: 'Prayagraj', state: 'Uttar Pradesh', lat: 25.4358, lng: 81.8463 },
  { city: 'Haridwar', state: 'Uttarakhand', lat: 29.9457, lng: 78.1642 },
  { city: 'Mussoorie', state: 'Uttarakhand', lat: 30.4598, lng: 78.0644 },
  { city: 'Jim Corbett', state: 'Uttarakhand', lat: 29.53, lng: 78.7747 },
  { city: 'Kedarnath', state: 'Uttarakhand', lat: 30.7346, lng: 79.0669 },
  { city: 'Badrinath', state: 'Uttarakhand', lat: 30.7433, lng: 79.4938 },
  { city: 'Dwarka', state: 'Gujarat', lat: 22.2442, lng: 68.9685 },
  { city: 'Somnath', state: 'Gujarat', lat: 20.888, lng: 70.4012 },
  { city: 'Surat', state: 'Gujarat', lat: 21.1702, lng: 72.8311 },
  { city: 'Vadodara', state: 'Gujarat', lat: 22.3072, lng: 73.1812 },
  { city: 'Shirdi', state: 'Maharashtra', lat: 19.7645, lng: 74.4762 },
  { city: 'Nashik', state: 'Maharashtra', lat: 19.9975, lng: 73.7898 },
  { city: 'Lonavala', state: 'Maharashtra', lat: 18.7557, lng: 73.4091 },
  { city: 'Mahabaleshwar', state: 'Maharashtra', lat: 17.9307, lng: 73.6477 },
  { city: 'Nagpur', state: 'Maharashtra', lat: 21.1458, lng: 79.0882 },
  { city: 'Gokarna', state: 'Karnataka', lat: 14.5479, lng: 74.3188 },
  { city: 'Chikmagalur', state: 'Karnataka', lat: 13.3161, lng: 75.772 },
  { city: 'Udupi', state: 'Karnataka', lat: 13.3409, lng: 74.7421 },
  { city: 'Mangalore', state: 'Karnataka', lat: 12.9141, lng: 74.856 },
  { city: 'Wayanad', state: 'Kerala', lat: 11.6854, lng: 76.132 },
  { city: 'Kovalam', state: 'Kerala', lat: 8.3988, lng: 76.982 },
  { city: 'Varkala', state: 'Kerala', lat: 8.7379, lng: 76.7163 },
  { city: 'Thiruvananthapuram', state: 'Kerala', lat: 8.5241, lng: 76.9366 },
  { city: 'Thekkady', state: 'Kerala', lat: 9.6031, lng: 77.1615 },
  { city: 'Coimbatore', state: 'Tamil Nadu', lat: 11.0168, lng: 76.9558 },
  { city: 'Rameswaram', state: 'Tamil Nadu', lat: 9.2876, lng: 79.3129 },
  { city: 'Tiruchirappalli', state: 'Tamil Nadu', lat: 10.7905, lng: 78.7047 },
  { city: 'Mahabalipuram', state: 'Tamil Nadu', lat: 12.6208, lng: 80.1945 },
  { city: 'Vijayawada', state: 'Andhra Pradesh', lat: 16.5062, lng: 80.648 },
  { city: 'Araku Valley', state: 'Andhra Pradesh', lat: 18.3273, lng: 82.8775 },
  { city: 'Spiti', state: 'Himachal Pradesh', lat: 32.2461, lng: 78.0349 },
  { city: 'Kasol', state: 'Himachal Pradesh', lat: 32.01, lng: 77.315 },
  { city: 'Dalhousie', state: 'Himachal Pradesh', lat: 32.5387, lng: 75.971 },
  { city: 'McLeod Ganj', state: 'Himachal Pradesh', lat: 32.2426, lng: 76.3213 },
  { city: 'Kullu', state: 'Himachal Pradesh', lat: 31.9579, lng: 77.1095 },
  { city: 'Orchha', state: 'Madhya Pradesh', lat: 25.3519, lng: 78.6419 },
  { city: 'Ujjain', state: 'Madhya Pradesh', lat: 23.1765, lng: 75.7885 },
  { city: 'Indore', state: 'Madhya Pradesh', lat: 22.7196, lng: 75.8577 },
  { city: 'Gwalior', state: 'Madhya Pradesh', lat: 26.2183, lng: 78.1828 },
  { city: 'Patna', state: 'Bihar', lat: 25.5941, lng: 85.1376 },
  { city: 'Gurugram', state: 'Haryana', lat: 28.4595, lng: 77.0266 },
  { city: 'Daman', state: 'Dadra and Nagar Haveli and Daman and Diu', lat: 20.3974, lng: 72.8328 },
  { city: 'Silvassa', state: 'Dadra and Nagar Haveli and Daman and Diu', lat: 20.2763, lng: 73.0083 },
];

const ALL_CATALOG_SEED = [...INDIAN_HERITAGE_SEED, ...PAN_INDIA_DESTINATIONS];

function resolveSingleDestinationStrict(
  cityOrPlace: string,
  state?: string
): { name: string; city: string; state: string; lat: number; lng: number } | null {
  const rawQ = normalizeIndiaText(cityOrPlace);
  const q = INDIAN_CITY_ALIASES[rawQ] ?? rawQ;
  const s = normalizeIndiaText(state ?? '');
  if (!q) return null;

  const allSeed = ALL_CATALOG_SEED;

  // 1. Exact city match in Pan-India or Heritage seed
  const byCity = allSeed.find(
    (p) =>
      normalizeIndiaText(p.city) === q &&
      (!s || normalizeIndiaText(p.state) === s)
  );
  if (byCity) {
    return {
      name: byCity.city,
      city: byCity.city,
      state: byCity.state,
      lat: byCity.latitude,
      lng: byCity.longitude,
    };
  }

  // 2. Match by destination name, slug, district, alias, or transliteration stem
  const byName = allSeed.find((p) => matchesPlaceLoose(p, rawQ));
  if (byName) {
    return {
      name: byName.name,
      city: byName.city,
      state: byName.state,
      lat: byName.latitude,
      lng: byName.longitude,
    };
  }

  // 3. Match by Pan-India starting hub city
  const byHub = ALL_INDIA_STARTING_HUBS.find(
    (h) =>
      normalizeIndiaText(h.city) === q ||
      (q.length >= 4 && normalizeIndiaText(h.name).includes(q))
  );
  if (byHub) {
    return {
      name: byHub.city,
      city: byHub.city,
      state: byHub.state,
      lat: byHub.lat,
      lng: byHub.lng,
    };
  }

  // 4. Match by state or UT name (e.g., "Jammu and Kashmir", "Kerala", "Goa")
  const byState = INDIAN_STATES_AND_UTS.find(
    (st) =>
      normalizeIndiaText(st.name) === q ||
      (s && normalizeIndiaText(st.name) === s) ||
      normalizeIndiaText(st.capitalOrHub) === q
  );
  if (byState) {
    return {
      name: byState.capitalOrHub,
      city: byState.capitalOrHub,
      state: byState.name,
      lat: byState.lat,
      lng: byState.lng,
    };
  }

  // 5. Match by expanded popular Indian cities & tourist towns (e.g., Kanyakumari, Pushkar, Rameswaram)
  const byExtra = EXTRA_INDIAN_DESTINATIONS.find(
    (d) =>
      normalizeIndiaText(d.city) === q &&
      (!s || normalizeIndiaText(d.state) === s)
  );
  if (byExtra) {
    return {
      name: byExtra.city,
      city: byExtra.city,
      state: byExtra.state,
      lat: byExtra.lat,
      lng: byExtra.lng,
    };
  }

  return null;
}

export function resolveDestinationCoordinatesStrict(
  cityOrPlace: string,
  state?: string
): { name: string; city: string; state: string; lat: number; lng: number } | null {
  const single = resolveSingleDestinationStrict(cityOrPlace, state);
  if (single) return single;

  const segments = splitDestinationSegments(cityOrPlace);
  if (segments.length <= 1) return null;

  const resolvedSegments = segments
    .map((seg) => resolveSingleDestinationStrict(seg))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  if (resolvedSegments.length === 0) return null;

  return {
    name: resolvedSegments[0].name,
    city: resolvedSegments.map((r) => r.city).join(', '),
    state:
      resolvedSegments.length === 1
        ? resolvedSegments[0].state
        : Array.from(new Set(resolvedSegments.map((r) => r.state))).join(', '),
    lat: resolvedSegments[0].lat,
    lng: resolvedSegments[0].lng,
  };
}

export async function resolveIndianDestinationAsync(
  segment: string,
  state?: string
): Promise<{ name: string; city: string; state: string; lat: number; lng: number } | null> {
  const staticHit = resolveSingleDestinationStrict(segment, state);
  if (staticHit) return staticHit;

  const tokens = segment
    .toLowerCase()
    .split(/[\s,]+/)
    .filter((t) => t.length >= 3);
  if (tokens.length === 0) return null;

  // OpenStreetMap Nominatim (India-only countrycodes=in) fallback for verified towns not in static seed
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      segment.trim()
    )}&countrycodes=in&format=json&addressdetails=1&limit=3`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ExploreBarath-IndiaPlanner/1.0',
      },
    });
    if (res.ok) {
      const rows = (await res.json()) as Array<{
        lat?: string;
        lon?: string;
        display_name?: string;
        class?: string;
        type?: string;
        address?: { country_code?: string; state?: string; city?: string; town?: string };
      }>;
      const hit = rows.find((r) => {
        const lat = Number(r.lat);
        const lng = Number(r.lon);
        const hay = `${r.display_name ?? ''}`.toLowerCase();
        const isGeographicOrTourism =
          r.class === 'boundary' ||
          r.class === 'place' ||
          r.class === 'tourism' ||
          r.class === 'historic' ||
          r.class === 'natural' ||
          r.class === 'leisure' ||
          r.class === 'waterway' ||
          (r.class === 'amenity' && r.type === 'place_of_worship');
        return (
          r.address?.country_code === 'in' &&
          isWithinIndiaBounds(lat, lng) &&
          isGeographicOrTourism &&
          tokens.some((tok) => hay.includes(tok))
        );
      });
      if (hit) {
        return {
          name: segment.trim(),
          city: hit.address?.city || hit.address?.town || segment.trim(),
          state: hit.address?.state || state?.trim() || 'India',
          lat: Number(hit.lat),
          lng: Number(hit.lon),
        };
      }
    }
  } catch {
    // Handled by caller
  } finally {
    clearTimeout(timer);
  }

  return null;
}

function resolveDestinationCoordinates(
  cityOrPlace: string,
  state?: string
): { name: string; city: string; state: string; lat: number; lng: number } {
  const strict = resolveDestinationCoordinatesStrict(cityOrPlace, state);
  if (strict) return strict;

  return {
    name: cityOrPlace || 'Delhi',
    city: cityOrPlace || 'Delhi',
    state: state || 'Delhi',
    lat: 28.6139,
    lng: 77.209,
  };
}

function matchStaticStartingCoordinates(
  startingLocation: string
): { name: string; lat: number; lng: number } | null {
  const normalized = startingLocation.toLowerCase().trim();
  if (!normalized) return null;

  const exactHub = ALL_INDIA_STARTING_HUBS.find(
    (h) =>
      h.name.toLowerCase() === normalized ||
      h.name.toLowerCase().includes(normalized) ||
      normalized.includes(h.name.toLowerCase().split(',')[0])
  );
  if (exactHub) {
    return { name: exactHub.name, lat: exactHub.lat, lng: exactHub.lng };
  }

  const hubByCityText = ALL_INDIA_STARTING_HUBS.find(
    (h) =>
      normalized.includes(h.city.toLowerCase()) ||
      (h.area.length >= 4 && normalized.includes(h.area.toLowerCase()))
  );
  if (hubByCityText) {
    return { name: startingLocation.trim(), lat: hubByCityText.lat, lng: hubByCityText.lng };
  }

  const allSeed = [...INDIAN_HERITAGE_SEED, ...PAN_INDIA_DESTINATIONS];
  const seedMatch = allSeed.find(
    (p) =>
      normalized.includes(p.name.toLowerCase().split('(')[0].trim()) ||
      normalized.includes(p.city.toLowerCase())
  );
  if (seedMatch) {
    return { name: startingLocation.trim(), lat: seedMatch.latitude, lng: seedMatch.longitude };
  }

  const stateMatch = INDIAN_STATES_AND_UTS.find(
    (s) =>
      normalized.includes(s.name.toLowerCase()) ||
      normalized.includes(s.capitalOrHub.toLowerCase())
  );
  if (stateMatch) {
    return { name: startingLocation.trim(), lat: stateMatch.lat, lng: stateMatch.lng };
  }

  return null;
}

export function resolveStartingCoordinates(
  city: string,
  startingLocation: string,
  providedLat?: number,
  providedLng?: number
): { name: string; lat: number; lng: number } {
  // Accept any valid Indian coordinate supplied by the client (supports intercity trips!)
  if (
    typeof providedLat === 'number' &&
    typeof providedLng === 'number' &&
    isWithinIndiaBounds(providedLat, providedLng)
  ) {
    return { name: startingLocation, lat: providedLat, lng: providedLng };
  }

  const staticMatch = matchStaticStartingCoordinates(startingLocation);
  if (staticMatch) {
    return staticMatch;
  }

  // Fallback to default hub for the target destination city
  const cityNorm = city.toLowerCase().trim();
  const cityHub = ALL_INDIA_STARTING_HUBS.find((h) => h.city.toLowerCase() === cityNorm);
  if (cityHub) {
    return {
      name: startingLocation || cityHub.name,
      lat: cityHub.lat,
      lng: cityHub.lng,
    };
  }

  const destCoords = resolveDestinationCoordinates(city);
  return {
    name: startingLocation || `${destCoords.city} Central Hub`,
    lat: destCoords.lat,
    lng: destCoords.lng,
  };
}

/**
 * Resolves any Indian starting place (hub, state, district, city, town, village, or landmark)
 * using curated hubs first, then Pan-India PostgreSQL districts/cities/places and live OpenStreetMap India geocoding.
 */
export async function resolveStartingCoordinatesLive(
  city: string,
  startingLocation: string
): Promise<{ name: string; lat: number; lng: number }> {
  const clean = startingLocation.trim();
  if (clean) {
    const exactHub = ALL_INDIA_STARTING_HUBS.find(
      (h) => h.name.toLowerCase() === clean.toLowerCase()
    );
    if (exactHub) {
      return { name: exactHub.name, lat: exactHub.lat, lng: exactHub.lng };
    }
    const resolved = await resolveAnyIndianStartingPlace(clean);
    if (resolved) {
      return { name: resolved.name, lat: resolved.lat, lng: resolved.lng };
    }
    const staticMatch = matchStaticStartingCoordinates(clean);
    if (staticMatch) return staticMatch;
  }
  return resolveStartingCoordinates(city, clean);
}

interface ParsedNlProfileWithValidation extends TravellerProfileInput {
  isValidIndianDestination?: boolean;
  queryIssue?: string;
}

function escapeRegexChars(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function deterministicFallbackParsePrompt(
  cleanPrompt: string,
  defaults?: Partial<TravellerProfileInput>
): ParsedNlProfileWithValidation {
  const today = todayIST();
  const lower = cleanPrompt.toLowerCase();

  // Extract optional explicit origin ("from <place>" / "starting at <place>")
  let startingLocation = '';
  let promptWithoutOrigin = cleanPrompt;
  const originMatch = cleanPrompt.match(
    /\b(?:starting\s+(?:from|at)|from)\s+([a-zA-Z][a-zA-Z\s.,'-]{1,45}?)(?=\s+(?:to|under|for|with|on|at|in|by|avoiding|visiting|$)|\s*,|$)/i
  );
  if (originMatch?.[1]) {
    startingLocation = originMatch[1].trim();
    promptWithoutOrigin = cleanPrompt.replace(originMatch[0], ' ');
  }

  const scanText = promptWithoutOrigin.toLowerCase();
  const matchedDestinations: string[] = [];
  const pushDest = (name: string) => {
    if (!matchedDestinations.some((d) => d.toLowerCase() === name.toLowerCase())) {
      matchedDestinations.push(name);
    }
  };

  // Match aliases, catalog cities, and Indian states by word boundary
  for (const [alias, canonical] of Object.entries(INDIAN_CITY_ALIASES)) {
    if (new RegExp(`\\b${escapeRegexChars(alias)}\\b`, 'i').test(scanText)) {
      pushDest(canonical);
    }
  }
  const uniqueCities = Array.from(
    new Set([...INDIAN_HERITAGE_SEED, ...PAN_INDIA_DESTINATIONS].map((p) => p.city))
  ).sort((a, b) => b.length - a.length);
  for (const cityName of uniqueCities) {
    if (cityName.length >= 3 && new RegExp(`\\b${escapeRegexChars(cityName)}\\b`, 'i').test(scanText)) {
      pushDest(cityName);
    }
  }
  for (const st of INDIAN_STATES_AND_UTS) {
    if (new RegExp(`\\b${escapeRegexChars(st.name)}\\b`, 'i').test(scanText)) {
      pushDest(st.name);
    }
  }

  const daysMatch = lower.match(/\b([1-3])\s*-?\s*day(?:s)?\b/i);
  const hoursMatch = lower.match(/\b(\d{1,2})\s*(?:hours?|hrs?)\b/i);
  const budgetKMatch = lower.match(/(?:₹|rs\.?|inr|under|budget)?\s*(\d{1,2})\s*k\b/i);
  const budgetNumMatch = lower.match(/(?:₹|rs\.?|inr|under|budget(?:\s+of)?)\s*([0-9][0-9,]{2,5})\b/i);
  const timeMatch = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/i);

  let startTime = defaults?.startTime || '09:00';
  if (timeMatch) {
    if (timeMatch[3]) {
      let hr = Number(timeMatch[1]);
      const mn = timeMatch[2] ? Number(timeMatch[2]) : 0;
      if (timeMatch[3].toLowerCase() === 'pm' && hr < 12) hr += 12;
      if (timeMatch[3].toLowerCase() === 'am' && hr === 12) hr = 0;
      startTime = `${String(hr).padStart(2, '0')}:${String(mn).padStart(2, '0')}`;
    } else if (timeMatch[4] !== undefined) {
      startTime = `${String(Number(timeMatch[4])).padStart(2, '0')}:${timeMatch[5]}`;
    }
  }

  let travelDate = defaults?.travelDate || today;
  if (/\btomorrow\b/i.test(lower)) {
    travelDate = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  } else if (/\btoday\b/i.test(lower)) {
    travelDate = today;
  } else {
    const isoMatch = cleanPrompt.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
    if (isoMatch) travelDate = isoMatch[1];
  }

  let budgetInr = Number(defaults?.budgetInr) || 3000;
  if (budgetKMatch) {
    budgetInr = Number(budgetKMatch[1]) * 1000;
  } else if (budgetNumMatch) {
    budgetInr = Number(budgetNumMatch[1].replace(/,/g, '')) || budgetInr;
  }

  const transportMode: TravellerProfileInput['transportMode'] =
    /\b(walk|walking|foot)\b/i.test(lower)
      ? 'WALK'
      : /\b(scooter|bike|two.?wheeler|motorcycle)\b/i.test(lower)
        ? 'TWO_WHEELER'
        : /\b(metro|bus|train|transit|public)\b/i.test(lower)
          ? 'TRANSIT'
          : 'DRIVE';

  const crowdTolerance: TravellerProfileInput['crowdTolerance'] =
    /\b(avoid\s+crowd|less\s+crowd|quiet|peaceful|low\s+crowd)\b/i.test(lower)
      ? 'low'
      : /\b(busy|popular|crowded)\b/i.test(lower)
        ? 'high'
        : 'moderate';

  const matchedInterests = PAN_INDIA_INTEREST_OPTIONS.filter((tag) =>
    lower.includes(tag.toLowerCase())
  );

  return {
    city: matchedDestinations.join(', '),
    startingLocation,
    isValidIndianDestination: matchedDestinations.length > 0,
    queryIssue:
      matchedDestinations.length > 0
        ? ''
        : 'Please name an Indian destination city or state (e.g., Jaipur, Goa, Munnar, Hyderabad, Delhi, or Agra).',
    travelDate,
    startTime,
    availableHours: hoursMatch ? Math.min(14, Math.max(2, Number(hoursMatch[1]))) : Number(defaults?.availableHours) || 7,
    tripDays: daysMatch ? Math.min(14, Math.max(1, Number(daysMatch[1]))) : matchedDestinations.length > 1 ? Math.min(14, matchedDestinations.length) : 1,
    budgetInr,
    interests: matchedInterests.length > 0 ? matchedInterests : ['history', 'culture', 'nature'],
    preferredAttractions: [],
    excludedAttractions: [],
    travelPace: /\b(relaxed|slow|easy)\b/i.test(lower) ? 'relaxed' : /\b(fast|packed)\b/i.test(lower) ? 'fast' : 'moderate',
    crowdTolerance,
    groupType: /\bfamily\b/i.test(lower)
      ? 'family'
      : /\bcouple\b/i.test(lower)
        ? 'couple'
        : /\bfriends\b/i.test(lower)
          ? 'friends'
          : /\bseniors?\b/i.test(lower)
            ? 'seniors'
            : 'solo',
    transportMode,
  };
}

export async function parseNaturalLanguageProfile(
  prompt: string,
  defaults?: Partial<TravellerProfileInput>
): Promise<TravellerProfileInput> {
  const cleanPrompt = prompt.trim();
  if (cleanPrompt.length < 3 || !/[a-zA-Z]{2,}/.test(cleanPrompt)) {
    throw new InvalidDestinationQueryError(
      'Please speak or type a complete trip request with an Indian destination (e.g., "2-day Jaipur trip under ₹5000").'
    );
  }

  const today = todayIST();
  const schema = {
    type: 'object',
    properties: {
      city: {
        type: 'string',
        description:
          'ONLY the Indian destination city, town, state, or attraction explicitly requested by the user (e.g., Jaipur, Goa, Munnar, Varanasi, Hampi, Manali, Leh, Udaipur, Hyderabad, Mumbai, Delhi, Agra). For multi-destination India trips, preserve the comma-separated list of destinations (e.g., "Delhi, Agra, Jaipur" or "Delhi, Agra, Kanyakumari, Jammu and Kashmir"). If the user did NOT name any destination, or the query is incomplete/gibberish/non-travel, return empty string "". NEVER default to Delhi.',
      },
      destinationState: {
        type: 'string',
        description: 'Indian State or Union Territory of the destination (optional)',
      },
      startingLocation: {
        type: 'string',
        description:
          'ONLY fill if the traveler explicitly named a starting city, airport, railway station, neighborhood, or landmark (e.g. "from Bandra Mumbai", "starting at Connaught Place"). Otherwise return empty string "".',
      },
      isValidIndianDestination: {
        type: 'boolean',
        description:
          'True ONLY if the user explicitly named one or more real destination cities, towns, hill stations, beaches, temples, states, or tourist places in India (single or multi-destination circuits). False if no destination is given, if any destination is fictional (e.g. Atlantis), gibberish, or outside India (e.g. Paris, Dubai, London, Tokyo).',
      },
      queryIssue: {
        type: 'string',
        description:
          'If isValidIndianDestination is false, write a short clear message explaining the issue (e.g., "Please specify a valid destination in India." or "Atlantis is not a valid tourist destination in India. Please provide an Indian city, state, or attraction."). Otherwise return "".',
      },
      travelDate: { type: 'string', description: 'YYYY-MM-DD' },
      startTime: { type: 'string', description: 'HH:MM in 24-hour format' },
      availableHours: { type: 'number' },
      tripDays: { type: 'integer', description: 'Number of days (1 to 14)' },
      travellers: { type: 'integer', description: 'Number of people travelling' },
      budgetInr: { type: 'integer' },
      interests: { type: 'array', items: { type: 'string' } },
      preferredAttractions: { type: 'array', items: { type: 'string' } },
      excludedAttractions: { type: 'array', items: { type: 'string' } },
      travelPace: { type: 'string', enum: ['relaxed', 'moderate', 'fast'] },
      crowdTolerance: { type: 'string', enum: ['low', 'moderate', 'high'] },
      groupType: { type: 'string', enum: ['solo', 'couple', 'family', 'friends', 'seniors'] },
      transportMode: { type: 'string', enum: ['DRIVE', 'TRANSIT', 'WALK', 'TWO_WHEELER'] },
    },
    required: [
      'city',
      'startingLocation',
      'isValidIndianDestination',
      'queryIssue',
      'travelDate',
      'startTime',
      'availableHours',
      'budgetInr',
      'interests',
      'preferredAttractions',
      'travelPace',
      'crowdTolerance',
      'groupType',
      'transportMode',
    ],
  };

  let parsed: ParsedNlProfileWithValidation;
  try {
    parsed = await Promise.race([
      generateStructuredJson<ParsedNlProfileWithValidation>({
        input: `Extract a structured Pan-India tourist profile from this traveler request:
"${cleanPrompt}"

Reference date: ${today}.
Valid interest tags: ${PAN_INDIA_INTEREST_OPTIONS.join(', ')}.
Existing user starting location: ${defaults?.startingLocation ?? 'none'}.
CRITICAL RULES:
- NEVER assume, guess, or default to "Delhi" or any other destination city if the user did not explicitly mention a destination in their request.
- If no destination is mentioned or the query is incomplete/unclear/nonsensical, set isValidIndianDestination to false, city to "", and explain why in queryIssue.
- If any destination is fictional (e.g. Atlantis, Wakanda, Hogwarts) or outside India (e.g. Paris, Dubai, London, Tokyo, Bali), set isValidIndianDestination to false, set queryIssue explaining this planner supports destinations across India, and set city to that place name.
- Set isValidIndianDestination to true for ANY real Indian city, town, state, UT, or tourist place (including multi-destination Indian lists like "Delhi, Agra, Kanyakumari, Jammu and Kashmir" and smaller towns like Spiti, Ziro, Chikmagalur, Kanyakumari, Orchha, Gokarna).
- Set startingLocation ONLY if the request explicitly specifies a starting point ("from <place>", "starting at <place>"). Otherwise return "" for startingLocation.
Default start time if unspecified: ${defaults?.startTime ?? '09:00'}.
Default hours if unspecified: ${defaults?.availableHours ?? 7}.
Default budget in INR if unspecified: ${defaults?.budgetInr ?? 3000}.`,
        systemInstruction:
          'You are the User Context & Personalization Module of Explore Barath covering all 28 Indian States and 8 Union Territories. Accurately extract structured trip parameters, support multi-destination Indian circuits, and NEVER silently default missing, fictional, non-Indian, or invalid destinations to Delhi.',
        schema,
        model: GROQ_FAST_MODEL,
        thinkingLevel: 'minimal',
      }),
      new Promise<never>((_resolve, reject) =>
        setTimeout(() => reject(new Error('Groq NL parser timed out after 12s')), 12000)
      ),
    ]);
  } catch (err) {
    console.warn(
      'Groq NL profile parser unavailable; using deterministic Pan-India fallback:',
      err instanceof Error ? err.message : String(err)
    );
    parsed = deterministicFallbackParsePrompt(cleanPrompt, defaults);
  }

  const rawCity = parsed.city?.trim() ?? '';
  if (!rawCity || parsed.isValidIndianDestination === false) {
    throw new InvalidDestinationQueryError(
      parsed.queryIssue?.trim() ||
        (rawCity
          ? `"${rawCity}" is not recognized as a valid tourist destination in India. Please give a correct Indian city, state, or tourist destination (e.g., Jaipur, Goa, Munnar, Hampi, Varanasi, Manali, Delhi, or Agra).`
          : 'No destination was found in your request. Please speak or type a valid destination in India (e.g., Jaipur, Goa, Munnar, Varanasi, Hyderabad, or Agra).')
    );
  }

  // Validate single OR multi-destination string segment-by-segment
  const singleResolved = resolveSingleDestinationStrict(rawCity, parsed.destinationState);
  const resolvedSegments: Array<{
    name: string;
    city: string;
    state: string;
    lat: number;
    lng: number;
  }> = [];

  if (singleResolved) {
    resolvedSegments.push(singleResolved);
  } else {
    const segments = splitDestinationSegments(rawCity);
    const unresolvedSegments: string[] = [];

    const checked = await Promise.all(
      (segments.length > 0 ? segments : [rawCity]).map(async (seg) => ({
        seg,
        match: await resolveIndianDestinationAsync(
          seg,
          segments.length <= 1 ? parsed.destinationState : undefined
        ),
      }))
    );

    for (const entry of checked) {
      if (entry.match) {
        resolvedSegments.push(entry.match);
      } else {
        unresolvedSegments.push(entry.seg);
      }
    }

    if (unresolvedSegments.length > 0 || resolvedSegments.length === 0) {
      const badLabel = unresolvedSegments.join(', ') || rawCity;
      throw new InvalidDestinationQueryError(
        parsed.queryIssue?.trim() ||
          `"${badLabel}" is not recognized as a valid tourist destination in India. Please give a correct Indian city, state, or tourist destination (e.g., Jaipur, Goa, Munnar, Hampi, Varanasi, Manali, Delhi, or Agra).`
      );
    }
  }

  const primaryDest = resolvedSegments[0];
  const city =
    resolvedSegments.length > 1
      ? Array.from(new Set(resolvedSegments.map((r) => r.city))).join(', ')
      : primaryDest.city;
  const resolvedState =
    resolvedSegments.length > 1
      ? Array.from(new Set(resolvedSegments.map((r) => r.state))).slice(0, 4).join(', ')
      : parsed.destinationState?.trim() || primaryDest.state;

  const explicitStart = parsed.startingLocation?.trim() ?? '';
  let hub: { name: string; lat: number; lng: number };

  if (
    explicitStart &&
    explicitStart.toLowerCase() !== 'none' &&
    !explicitStart.toLowerCase().includes('unspecified')
  ) {
    hub = await resolveStartingCoordinatesLive(primaryDest.city, explicitStart);
  } else if (
    defaults?.startingLocation &&
    typeof defaults.startLat === 'number' &&
    typeof defaults.startLng === 'number' &&
    isWithinIndiaBounds(defaults.startLat, defaults.startLng)
  ) {
    hub = {
      name: defaults.startingLocation,
      lat: defaults.startLat,
      lng: defaults.startLng,
    };
  } else {
    const cityNorm = primaryDest.city.toLowerCase().trim();
    const cityHub = ALL_INDIA_STARTING_HUBS.find((h) => h.city.toLowerCase() === cityNorm);
    hub = cityHub
      ? { name: cityHub.name, lat: cityHub.lat, lng: cityHub.lng }
      : {
          name: `${primaryDest.city} Central Hub`,
          lat: primaryDest.lat,
          lng: primaryDest.lng,
        };
  }

  return {
    city,
    destinationState: resolvedState,
    startingLocation: hub.name,
    startLat: hub.lat,
    startLng: hub.lng,
    travelDate: parsed.travelDate || defaults?.travelDate || today,
    startTime: parsed.startTime || defaults?.startTime || '09:00',
    availableHours: Math.min(14, Math.max(2, Number(parsed.availableHours) || 7)),
    tripDays: Math.min(14, Math.max(1, Math.round(Number(parsed.tripDays) || 1))),
    budgetInr: Math.min(200000, Math.max(200, Number(parsed.budgetInr) || 3000)),
    travellers: Math.min(20, Math.max(1, Math.round(Number(parsed.travellers) || defaults?.travellers || 1))),
    interests:
      Array.isArray(parsed.interests) && parsed.interests.length > 0
        ? parsed.interests.map((i) => i.toLowerCase())
        : ['history', 'culture', 'nature'],
    preferredAttractions: Array.isArray(parsed.preferredAttractions)
      ? parsed.preferredAttractions
      : [],
    excludedAttractions: Array.isArray(parsed.excludedAttractions)
      ? parsed.excludedAttractions
      : [],
    travelPace: parsed.travelPace || 'moderate',
    crowdTolerance: parsed.crowdTolerance || 'low',
    groupType: parsed.groupType || 'friends',
    transportMode: parsed.transportMode || 'DRIVE',
    naturalLanguagePrompt: cleanPrompt,
  };
}


// --- Persistent Memory, Preference Learning & Feedback Storage ---

export interface UserMemorySnapshot {
  isReturningUser: boolean;
  previouslyVisitedPlaceIds: number[];
  dislikedPlaceIds: number[];
  favoritePlaceIds: number[];
  preferredInterests: string[];
  averageBudgetInr: number | null;
  preferredTransportMode: string | null;
  ewmaObservationCount: number;
  summary: string;
}

/**
 * Intelligent Processing Layer — Persistent Memory Retrieval (PostgreSQL)
 * Incorporates user preferences, saved/past itineraries, feedback ratings, and actual
 * waiting-time observations (EWMA).
 */
export async function retrieveUserMemory(userId?: number | null): Promise<UserMemorySnapshot> {
  try {
    const obsRows = await db.select({ id: crowdObservations.id }).from(crowdObservations);
    const ewmaObservationCount = obsRows.length;

    if (!userId) {
      return {
        isReturningUser: false,
        previouslyVisitedPlaceIds: [],
        dislikedPlaceIds: [],
        favoritePlaceIds: [],
        preferredInterests: [],
        averageBudgetInr: null,
        preferredTransportMode: null,
        ewmaObservationCount,
        summary:
          ewmaObservationCount > 0
            ? `Guest session — applying ${ewmaObservationCount} community EWMA wait-time observations from PostgreSQL.`
            : 'Guest session — using trained GBDT crowd predictions and fresh personalization.',
      };
    }

    const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    const pastFeedback = await db
      .select()
      .from(userFeedback)
      .where(eq(userFeedback.userId, userId))
      .orderBy(desc(userFeedback.createdAt))
      .limit(50);

    const pastItineraries = await db
      .select()
      .from(generatedItineraries)
      .where(eq(generatedItineraries.userId, userId))
      .orderBy(desc(generatedItineraries.createdAt))
      .limit(15);

    const savedItinIds = pastItineraries.filter((i) => i.savedByUser).map((i) => i.id);
    const savedStops =
      savedItinIds.length > 0
        ? await db
            .select({ placeId: itineraryPlaces.placeId })
            .from(itineraryPlaces)
            .where(inArray(itineraryPlaces.itineraryId, savedItinIds))
        : [];

    const visitedSet = new Set<number>();
    const dislikedSet = new Set<number>();
    const favoriteSet = new Set<number>();

    for (const fb of pastFeedback) {
      if (fb.placeId && fb.visited) visitedSet.add(fb.placeId);
      if (fb.placeId && fb.rating <= 2) dislikedSet.add(fb.placeId);
      if (fb.placeId && fb.rating >= 5) favoriteSet.add(fb.placeId);
    }
    for (const s of savedStops) {
      visitedSet.add(s.placeId);
    }

    const averageBudgetInr =
      pastItineraries.length > 0
        ? Math.round(
            pastItineraries.reduce((sum, it) => sum + it.estimatedBudgetInr, 0) /
              pastItineraries.length
          )
        : null;

    const modeCounts = new Map<string, number>();
    for (const it of pastItineraries) {
      modeCounts.set(it.transportMode, (modeCounts.get(it.transportMode) ?? 0) + 1);
    }
    const preferredTransportMode =
      Array.from(modeCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;

    const isReturningUser = pastItineraries.length > 0 || pastFeedback.length > 0;
    const preferredInterests = userRow?.preferredInterests ?? [];

    return {
      isReturningUser,
      previouslyVisitedPlaceIds: Array.from(visitedSet),
      dislikedPlaceIds: Array.from(dislikedSet),
      favoritePlaceIds: Array.from(favoriteSet),
      preferredInterests,
      averageBudgetInr,
      preferredTransportMode,
      ewmaObservationCount,
      summary: isReturningUser
        ? `Returning traveler memory loaded: ${pastItineraries.length} past trips, ${visitedSet.size} visited/saved sites, ${pastFeedback.length} ratings, and ${ewmaObservationCount} EWMA wait logs.`
        : `Signed-in profile ready — applying ${ewmaObservationCount} community EWMA wait observations.`,
    };
  } catch (error) {
    console.error('Failed to retrieve user memory:', error);
    return {
      isReturningUser: false,
      previouslyVisitedPlaceIds: [],
      dislikedPlaceIds: [],
      favoritePlaceIds: [],
      preferredInterests: [],
      averageBudgetInr: null,
      preferredTransportMode: null,
      ewmaObservationCount: 0,
      summary: 'Memory temporarily unavailable; continuing with fresh planning.',
    };
  }
}

export async function updateUserLearnedPreferences(
  userId: number | null | undefined,
  profile: TravellerProfileInput
): Promise<void> {
  if (!userId) return;
  try {
    const [existing] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!existing) return;

    const mergedInterests = Array.from(
      new Set([...(existing.preferredInterests ?? []), ...profile.interests])
    ).slice(0, 12);

    await db
      .update(users)
      .set({
        preferredInterests: mergedInterests,
        defaultCrowdTolerance: profile.crowdTolerance,
        defaultPace: profile.travelPace,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  } catch (error) {
    console.warn('Unable to update learned user preferences:', error);
  }
}

/**
 * Records user trip feedback, appends real traveler review to `tourist_reviews`
 * (clearly tagged `isDemoData: false`), applies EWMA waiting-time update:
 *   Estimate_new = 0.2 * Observed + 0.8 * Estimate_old
 * and invalidates the GBDT crowd model cache so the next prediction retrains with the real data point.
 */
export async function recordFeedbackAndUpdateMemory(options: {
  userId: number | null;
  itineraryId?: number | null;
  placeId?: number | null;
  rating: number;
  actualWaitMins?: number | null;
  crowdExperienced?: string | null;
  comment: string;
  visited: boolean;
  hourOfDay?: number;
  dayOfWeek?: number;
}) {
  const [insertedFeedback] = await db
    .insert(userFeedback)
    .values({
      userId: options.userId,
      itineraryId: options.itineraryId ?? null,
      placeId: options.placeId ?? null,
      rating: options.rating,
      actualWaitMins: options.actualWaitMins ?? null,
      crowdExperienced: options.crowdExperienced ?? null,
      comment: options.comment,
      visited: options.visited,
    })
    .returning();

  // Also store real traveler review text (clearly tagged isDemoData: false) for ABSA
  if (options.placeId && options.comment.trim().length >= 8) {
    try {
      const month = new Date().getMonth() + 1;
      const season =
        month >= 11 || month <= 2
          ? 'Winter Visit'
          : month >= 3 && month <= 6
            ? 'Summer Visit'
            : 'Monsoon / Autumn Visit';
      await db.insert(touristReviews).values({
        placeId: options.placeId,
        authorLabel: options.userId ? `Verified Traveler #${options.userId}` : 'Guest Traveler',
        rating: options.rating,
        reviewText: options.comment.trim(),
        visitSeason: season,
        isDemoData: false,
        dataSourceLabel: 'Real Traveler Submission (User Feedback)',
      });
      invalidatePlacesCache();
      analyzePlaceReviewsWithGroq(options.placeId).catch(() => {
        // Non-fatal background ABSA refresh
      });
    } catch {
      // Non-fatal
    }
  }

  let ewmaUpdated: { oldEstimate: number; observed: number; newEstimate: number } | null = null;

  if (options.placeId && typeof options.actualWaitMins === 'number') {
    const now = new Date();
    const dayOfWeek = options.dayOfWeek ?? now.getDay();
    const hourOfDay = options.hourOfDay ?? Math.min(18, Math.max(7, now.getHours()));
    const prev = await getLatestEwmaObservation(options.placeId, dayOfWeek, hourOfDay);
    let oldEstimate = prev?.ewmaWaitMins;
    if (oldEstimate === undefined) {
      // First report for this slot: blend it with the model's prediction, not a constant.
      const detail = await getPlaceById(options.placeId);
      oldEstimate = detail
        ? (await predictCrowdForSlot({ place: detail.place, dayOfWeek, hourOfDay, useEwmaMemory: false })).estimatedWaitMins
        : options.actualWaitMins;
    }
    const newEstimate = Number((0.2 * options.actualWaitMins + 0.8 * oldEstimate).toFixed(1));

    await db.insert(crowdObservations).values({
      placeId: options.placeId,
      userId: options.userId,
      dayOfWeek,
      hourOfDay,
      observedWaitMins: options.actualWaitMins,
      ewmaWaitMins: newEstimate,
      observedCrowdLevel:
        options.crowdExperienced ??
        (newEstimate <= 12 ? 'Low' : newEstimate <= 24 ? 'Moderate' : 'High'),
      sourceType: 'user_feedback',
    });

    // Trigger GBDT model retraining with this new real PostgreSQL observation
    invalidateCrowdModelCache();

    ewmaUpdated = {
      oldEstimate: Number(oldEstimate.toFixed(1)),
      observed: options.actualWaitMins,
      newEstimate,
    };
  }

  return {
    feedback: insertedFeedback,
    ewmaUpdated,
  };
}

export async function getUserTravelHistory(userId: number | null, sessionId?: string) {
  // Only the caller's own trips: account trips, plus guest trips made in this browser.
  const owned = [
    userId ? eq(generatedItineraries.userId, userId) : undefined,
    sessionId
      ? and(isNull(generatedItineraries.userId), eq(generatedItineraries.sessionId, sessionId))
      : undefined,
  ].filter((c) => c !== undefined);
  const itineraries = owned.length
    ? await db
        .select()
        .from(generatedItineraries)
        .where(or(...owned))
        .orderBy(desc(generatedItineraries.createdAt))
        .limit(20)
    : [];

  // Scoped IN query (fixes previous full table scan on itinerary_places!)
  const itinIds = itineraries.map((it) => it.id);
  const stopsRows =
    itinIds.length > 0
      ? await db
          .select()
          .from(itineraryPlaces)
          .where(inArray(itineraryPlaces.itineraryId, itinIds))
      : [];

  const stopsByItin = new Map<number, typeof stopsRows>();
  for (const s of stopsRows) {
    const arr = stopsByItin.get(s.itineraryId) ?? [];
    arr.push(s);
    stopsByItin.set(s.itineraryId, arr);
  }

  const feedback = userId
    ? await db
        .select()
        .from(userFeedback)
        .where(eq(userFeedback.userId, userId))
        .orderBy(desc(userFeedback.createdAt))
        .limit(30)
    : [];

  const [userRow] = userId
    ? await db.select().from(users).where(eq(users.id, userId)).limit(1)
    : [undefined];

  const memorySnapshot = await retrieveUserMemory(userId);

  return {
    itineraries: itineraries.map((it) => ({
      ...it,
      stops: (stopsByItin.get(it.id) ?? []).sort((a, b) => a.visitOrder - b.visitOrder),
    })),
    feedback,
    preferences: userRow
      ? {
          preferredInterests: userRow.preferredInterests,
          defaultCrowdTolerance: userRow.defaultCrowdTolerance,
          defaultPace: userRow.defaultPace,
          averageBudgetInr: memorySnapshot.averageBudgetInr,
          preferredTransportMode: memorySnapshot.preferredTransportMode,
          previouslyVisitedCount: memorySnapshot.previouslyVisitedPlaceIds.length,
          ewmaObservationCount: memorySnapshot.ewmaObservationCount,
        }
      : {
          preferredInterests: [],
          defaultCrowdTolerance: 'moderate',
          defaultPace: 'moderate',
          averageBudgetInr: memorySnapshot.averageBudgetInr,
          preferredTransportMode: memorySnapshot.preferredTransportMode,
          previouslyVisitedCount: memorySnapshot.previouslyVisitedPlaceIds.length,
          ewmaObservationCount: memorySnapshot.ewmaObservationCount,
        },
  };
}
