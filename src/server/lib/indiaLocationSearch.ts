import { db, touristPlaces } from '../db/repository.ts';
import { STARTING_HUBS } from '../data/indianHeritageSeed.ts';
import {
  INDIAN_STATES_AND_UTS,
  PAN_INDIA_STARTING_HUBS,
  type PanIndiaStartingHub,
} from '../data/panIndiaDestinations.ts';

export type StartingPlaceSource = 'hub' | 'district' | 'city' | 'state' | 'place' | 'osm';

export interface StartingPlaceSuggestion {
  id: string;
  label: string;
  subtitle: string;
  city?: string;
  district?: string;
  state?: string;
  lat: number;
  lng: number;
  source: StartingPlaceSource;
}

export interface DistrictDirectoryEntry {
  name: string;
  state: string;
  lat: number;
  lng: number;
  placeCount: number;
  kind: 'district' | 'city';
}

export interface StateDistrictDirectory {
  name: string;
  type: 'State' | 'Union Territory';
  region: string;
  capitalOrHub: string;
  lat: number;
  lng: number;
  districts: DistrictDirectoryEntry[];
}

const INDIA_BOUNDS = {
  minLat: 6.0,
  maxLat: 37.5,
  minLng: 68.0,
  maxLng: 97.5,
};

function isInsideIndia(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= INDIA_BOUNDS.minLat &&
    lat <= INDIA_BOUNDS.maxLat &&
    lng >= INDIA_BOUNDS.minLng &&
    lng <= INDIA_BOUNDS.maxLng
  );
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function slugifyId(input: string): string {
  return input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ');
}

function getAllHubs(): PanIndiaStartingHub[] {
  const legacy: PanIndiaStartingHub[] = STARTING_HUBS.map((h) => ({
    ...h,
    state: h.city === 'Agra' ? 'Uttar Pradesh' : 'Delhi',
  }));
  const map = new Map<string, PanIndiaStartingHub>();
  for (const h of [...legacy, ...PAN_INDIA_STARTING_HUBS]) {
    const key = h.name.toLowerCase();
    if (!map.has(key)) map.set(key, h);
  }
  return Array.from(map.values());
}

const ALL_HUBS = getAllHubs();

// ---- Cached PostgreSQL District/City/Place Index ----
interface PlaceIndexRow {
  id: number;
  name: string;
  city: string;
  district: string | null;
  state: string;
  latitude: number;
  longitude: number;
}

interface CatalogLocationIndex {
  loadedAt: number;
  statesDirectory: StateDistrictDirectory[];
  districts: DistrictDirectoryEntry[];
  cities: DistrictDirectoryEntry[];
  places: PlaceIndexRow[];
}

const INDEX_TTL_MS = 10 * 60 * 1000;
let cachedIndex: CatalogLocationIndex | null = null;
let indexPromise: Promise<CatalogLocationIndex> | null = null;

async function getCatalogLocationIndex(): Promise<CatalogLocationIndex> {
  if (cachedIndex && Date.now() - cachedIndex.loadedAt < INDEX_TTL_MS) {
    return cachedIndex;
  }
  if (indexPromise) return indexPromise;

  indexPromise = (async () => {
    const rows = await db
      .select({
        id: touristPlaces.id,
        name: touristPlaces.name,
        city: touristPlaces.city,
        district: touristPlaces.district,
        state: touristPlaces.state,
        latitude: touristPlaces.latitude,
        longitude: touristPlaces.longitude,
      })
      .from(touristPlaces);

    const districtAcc = new Map<
      string,
      { name: string; state: string; sumLat: number; sumLng: number; count: number }
    >();
    const cityAcc = new Map<
      string,
      { name: string; state: string; sumLat: number; sumLng: number; count: number }
    >();

    for (const r of rows) {
      if (!isInsideIndia(r.latitude, r.longitude)) continue;

      const state = (r.state || '').trim();
      if (!state) continue;

      const rawDistrict = (r.district || '').trim();
      if (rawDistrict) {
        const dKey = `${normalizeText(state)}::${normalizeText(rawDistrict)}`;
        const curr = districtAcc.get(dKey) ?? {
          name: rawDistrict,
          state,
          sumLat: 0,
          sumLng: 0,
          count: 0,
        };
        curr.sumLat += r.latitude;
        curr.sumLng += r.longitude;
        curr.count += 1;
        districtAcc.set(dKey, curr);
      }

      const rawCity = (r.city || '').trim();
      if (rawCity) {
        const cKey = `${normalizeText(state)}::${normalizeText(rawCity)}`;
        const curr = cityAcc.get(cKey) ?? {
          name: rawCity,
          state,
          sumLat: 0,
          sumLng: 0,
          count: 0,
        };
        curr.sumLat += r.latitude;
        curr.sumLng += r.longitude;
        curr.count += 1;
        cityAcc.set(cKey, curr);
      }
    }

    const districts: DistrictDirectoryEntry[] = Array.from(districtAcc.values())
      .map((d) => ({
        name: d.name,
        state: d.state,
        lat: Number((d.sumLat / d.count).toFixed(5)),
        lng: Number((d.sumLng / d.count).toFixed(5)),
        placeCount: d.count,
        kind: 'district' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const cities: DistrictDirectoryEntry[] = Array.from(cityAcc.values())
      .map((c) => ({
        name: c.name,
        state: c.state,
        lat: Number((c.sumLat / c.count).toFixed(5)),
        lng: Number((c.sumLng / c.count).toFixed(5)),
        placeCount: c.count,
        kind: 'city' as const,
      }))
      .sort((a, b) => a.name.localeCompare(b.name));

    const districtsByState = new Map<string, DistrictDirectoryEntry[]>();
    for (const d of districts) {
      const k = normalizeText(d.state);
      const list = districtsByState.get(k) ?? [];
      list.push(d);
      districtsByState.set(k, list);
    }

    // Merge cities that aren't already represented as a district name in the same state
    for (const c of cities) {
      const k = normalizeText(c.state);
      const list = districtsByState.get(k) ?? [];
      const alreadyExists = list.some(
        (d) => normalizeText(d.name) === normalizeText(c.name)
      );
      if (!alreadyExists) {
        list.push(c);
        districtsByState.set(k, list);
      }
    }

    const statesDirectory: StateDistrictDirectory[] = INDIAN_STATES_AND_UTS.map((s) => {
      const list = [...(districtsByState.get(normalizeText(s.name)) ?? [])].sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === 'district' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
      return {
        name: s.name,
        type: s.type,
        region: s.region,
        capitalOrHub: s.capitalOrHub,
        lat: s.lat,
        lng: s.lng,
        districts: list,
      };
    });

    const built: CatalogLocationIndex = {
      loadedAt: Date.now(),
      statesDirectory,
      districts,
      cities,
      places: rows.filter((r) => isInsideIndia(r.latitude, r.longitude)),
    };
    cachedIndex = built;
    indexPromise = null;
    return built;
  })().catch((err) => {
    indexPromise = null;
    throw err;
  });

  return indexPromise;
}

export async function getIndiaStatesAndDistricts(): Promise<StateDistrictDirectory[]> {
  try {
    const idx = await getCatalogLocationIndex();
    return idx.statesDirectory;
  } catch (err) {
    console.error('Failed to load DB districts index, returning states fallback:', err);
    return INDIAN_STATES_AND_UTS.map((s) => ({
      name: s.name,
      type: s.type,
      region: s.region,
      capitalOrHub: s.capitalOrHub,
      lat: s.lat,
      lng: s.lng,
      districts: [],
    }));
  }
}

// ---- Live OpenStreetMap Nominatim Cache (India-only) ----
const NOMINATIM_CACHE_TTL_MS = 15 * 60 * 1000;
const NOMINATIM_MAX_CACHE = 400;
const nominatimSearchCache = new Map<
  string,
  { expiresAt: number; items: StartingPlaceSuggestion[] }
>();
const reverseGeocodeCache = new Map<
  string,
  {
    expiresAt: number;
    location: {
      label: string;
      formattedAddress: string;
      city?: string;
      district?: string;
      state?: string;
      lat: number;
      lng: number;
      withinIndia: boolean;
      source: string;
    };
  }
>();

interface NominatimAddress {
  country_code?: string;
  state?: string;
  state_district?: string;
  county?: string;
  city?: string;
  town?: string;
  village?: string;
  suburb?: string;
  neighbourhood?: string;
  hamlet?: string;
  municipality?: string;
  postcode?: string;
}

interface NominatimRow {
  place_id?: number;
  lat?: string;
  lon?: string;
  name?: string;
  display_name?: string;
  class?: string;
  type?: string;
  address?: NominatimAddress;
}

function setBoundedCache<T>(
  map: Map<string, T>,
  key: string,
  val: T,
  maxSize = NOMINATIM_MAX_CACHE
) {
  if (map.size >= maxSize) {
    const firstKey = map.keys().next().value;
    if (firstKey !== undefined) map.delete(firstKey);
  }
  map.set(key, val);
}

function cleanDistrictName(raw?: string): string | undefined {
  if (!raw) return undefined;
  return raw.replace(/\s+district$/i, '').trim() || undefined;
}

function formatNominatimSuggestion(row: NominatimRow): StartingPlaceSuggestion | null {
  const lat = Number(row.lat);
  const lng = Number(row.lon);
  if (row.address?.country_code !== 'in' || !isInsideIndia(lat, lng)) return null;

  const addr = row.address ?? {};
  const state = addr.state?.trim() || undefined;
  const district = cleanDistrictName(addr.state_district);
  const city =
    addr.city?.trim() ||
    addr.town?.trim() ||
    addr.village?.trim() ||
    addr.municipality?.trim() ||
    addr.county?.trim() ||
    district;

  const primaryName =
    row.name?.trim() ||
    (row.display_name ? row.display_name.split(',')[0].trim() : '') ||
    city ||
    district ||
    state;
  if (!primaryName) return null;

  const labelParts = [primaryName];
  if (district && normalizeText(district) !== normalizeText(primaryName)) {
    labelParts.push(`${district} Dist.`);
  }
  if (state && normalizeText(state) !== normalizeText(primaryName)) {
    labelParts.push(state);
  }
  const label =
    labelParts.length > 1
      ? `${primaryName}, ${labelParts.slice(1).join(', ')}`
      : primaryName;

  const subtitleParts: string[] = [];
  if (addr.suburb && normalizeText(addr.suburb) !== normalizeText(primaryName)) {
    subtitleParts.push(addr.suburb);
  }
  if (city && normalizeText(city) !== normalizeText(primaryName)) {
    subtitleParts.push(city);
  }
  if (district && normalizeText(district) !== normalizeText(city ?? '')) {
    subtitleParts.push(`${district} District`);
  }
  if (state) subtitleParts.push(state);
  if (addr.postcode) subtitleParts.push(addr.postcode);

  const isDistrictBoundary =
    row.type === 'administrative' &&
    (Boolean(row.display_name?.toLowerCase().includes('district')) ||
      (district !== undefined && normalizeText(primaryName) === normalizeText(district)));

  return {
    id: `osm-${row.place_id ?? slugifyId(label)}`,
    label,
    subtitle:
      subtitleParts.length > 0
        ? subtitleParts.join(', ')
        : row.display_name?.replace(/,\s*India$/i, '') || 'India',
    city,
    district,
    state,
    lat: Number(lat.toFixed(5)),
    lng: Number(lng.toFixed(5)),
    source: isDistrictBoundary ? 'district' : 'osm',
  };
}

async function queryNominatimIndia(
  query: string,
  stateFilter?: string
): Promise<StartingPlaceSuggestion[]> {
  const fullQuery = stateFilter?.trim()
    ? `${query.trim()}, ${stateFilter.trim()}, India`
    : `${query.trim()}, India`;
  const cacheKey = normalizeText(fullQuery);
  const cached = nominatimSearchCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.items;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(
      fullQuery
    )}&countrycodes=in&format=json&addressdetails=1&limit=8`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'ExploreBarath-IndiaPlanner/1.0',
      },
    });
    if (!res.ok) return [];
    const rows = (await res.json()) as NominatimRow[];
    const stateNorm = stateFilter ? normalizeText(stateFilter) : '';

    const items: StartingPlaceSuggestion[] = [];
    for (const row of rows) {
      const formatted = formatNominatimSuggestion(row);
      if (!formatted) continue;
      if (stateNorm) {
        const rowStateNorm = normalizeText(formatted.state ?? '');
        if (
          rowStateNorm &&
          !rowStateNorm.includes(stateNorm) &&
          !stateNorm.includes(rowStateNorm)
        ) {
          continue;
        }
      }
      items.push(formatted);
    }

    setBoundedCache(nominatimSearchCache, cacheKey, {
      expiresAt: Date.now() + NOMINATIM_CACHE_TTL_MS,
      items,
    });
    return items;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function scoreMatch(candidate: string, queryNorm: string): number {
  const c = normalizeText(candidate);
  if (c === queryNorm) return 100;
  if (c.startsWith(queryNorm)) return 80;
  if (c.split(/[\s,()/-]+/).some((tok) => tok.startsWith(queryNorm))) return 65;
  if (c.includes(queryNorm)) return 45;
  return 0;
}

function dedupeSuggestions(items: StartingPlaceSuggestion[], limit = 16): StartingPlaceSuggestion[] {
  const out: StartingPlaceSuggestion[] = [];
  for (const item of items) {
    const normLabel = normalizeText(item.label.split(',')[0]);
    const isDup = out.some(
      (existing) =>
        normalizeText(existing.label) === normalizeText(item.label) ||
        (normalizeText(existing.label.split(',')[0]) === normLabel &&
          haversineKm(existing.lat, existing.lng, item.lat, item.lng) < 4)
    );
    if (!isDup) out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}

export async function searchIndiaStartingPlaces(
  rawQuery: string,
  stateFilter?: string
): Promise<{ items: StartingPlaceSuggestion[]; source: string }> {
  const clean = rawQuery.trim();
  if (clean.length < 2) {
    return { items: [], source: 'Pan-India Directory' };
  }

  const queryNorm = normalizeText(clean);
  const stateNorm = stateFilter?.trim() ? normalizeText(stateFilter) : '';
  const scored: Array<{ score: number; item: StartingPlaceSuggestion }> = [];

  const matchesState = (candidateState?: string) => {
    if (!stateNorm) return true;
    const cs = normalizeText(candidateState ?? '');
    return cs === stateNorm || cs.includes(stateNorm) || stateNorm.includes(cs);
  };

  // 1. Verified Hubs
  for (const h of ALL_HUBS) {
    if (!matchesState(h.state)) continue;
    const s = Math.max(
      scoreMatch(h.name, queryNorm),
      scoreMatch(h.city, queryNorm),
      scoreMatch(h.area, queryNorm)
    );
    if (s > 0) {
      scored.push({
        score: s + 8,
        item: {
          id: `hub-${slugifyId(h.name)}`,
          label: h.name,
          subtitle: `${h.city}${h.state ? `, ${h.state}` : ''} · Verified Hub`,
          city: h.city,
          state: h.state,
          lat: h.lat,
          lng: h.lng,
          source: 'hub',
        },
      });
    }
  }

  // 2. All 36 Indian States & UTs
  if (!stateNorm) {
    for (const st of INDIAN_STATES_AND_UTS) {
      const s = scoreMatch(st.name, queryNorm);
      if (s > 0) {
        scored.push({
          score: s + 5,
          item: {
            id: `state-${slugifyId(st.name)}`,
            label: `${st.name} (${st.capitalOrHub})`,
            subtitle: `${st.type} · ${st.region} India`,
            city: st.capitalOrHub,
            state: st.name,
            lat: st.lat,
            lng: st.lng,
            source: 'state',
          },
        });
      }
    }
  }

  // 3. PostgreSQL Districts, Cities & Places across all 36 States & UTs
  try {
    const index = await getCatalogLocationIndex();

    for (const d of index.districts) {
      if (!matchesState(d.state)) continue;
      const s = scoreMatch(d.name, queryNorm);
      if (s > 0) {
        scored.push({
          score: s + 7,
          item: {
            id: `district-${slugifyId(d.state)}-${slugifyId(d.name)}`,
            label: `${d.name} District, ${d.state}`,
            subtitle: `${d.state} · District (${d.placeCount} catalog ${d.placeCount === 1 ? 'site' : 'sites'})`,
            city: d.name,
            district: d.name,
            state: d.state,
            lat: d.lat,
            lng: d.lng,
            source: 'district',
          },
        });
      }
    }

    for (const c of index.cities) {
      if (!matchesState(c.state)) continue;
      const s = scoreMatch(c.name, queryNorm);
      if (s > 0) {
        scored.push({
          score: s + 6,
          item: {
            id: `city-${slugifyId(c.state)}-${slugifyId(c.name)}`,
            label: `${c.name}, ${c.state}`,
            subtitle: `${c.state} · City / Town`,
            city: c.name,
            state: c.state,
            lat: c.lat,
            lng: c.lng,
            source: 'city',
          },
        });
      }
    }

    for (const p of index.places) {
      if (!matchesState(p.state)) continue;
      const s = Math.max(
        scoreMatch(p.name, queryNorm),
        p.district ? scoreMatch(p.district, queryNorm) - 12 : 0
      );
      if (s >= 45) {
        const distText = p.district ? `${p.district} Dist., ` : '';
        scored.push({
          score: s + 1,
          item: {
            id: `place-${p.id}`,
            label: p.name,
            subtitle: `${p.city}, ${distText}${p.state}`,
            city: p.city,
            district: p.district ?? undefined,
            state: p.state,
            lat: Number(p.latitude.toFixed(5)),
            lng: Number(p.longitude.toFixed(5)),
            source: 'place',
          },
        });
      }
    }
  } catch (err) {
    console.error('searchIndiaStartingPlaces DB index error:', err);
  }

  scored.sort((a, b) => b.score - a.score);
  const localItems = dedupeSuggestions(
    scored.map((x) => x.item),
    10
  );

  // 4. Live OpenStreetMap Nominatim lookup for ANY Indian district, taluk, town, village, station, or address
  const hasExactLocal = scored.some((x) => x.score >= 85);
  const shouldQueryOsm =
    clean.length >= 3 && (localItems.length < 6 || !hasExactLocal || clean.includes(' ') || clean.includes(','));

  let osmItems: StartingPlaceSuggestion[] = [];
  if (shouldQueryOsm) {
    osmItems = await queryNominatimIndia(clean, stateFilter);
  }

  const combined = dedupeSuggestions([...localItems, ...osmItems], 15);
  return {
    items: combined,
    source:
      osmItems.length > 0
        ? 'Pan-India Hubs, Districts & OpenStreetMap India'
        : 'Pan-India Hubs & Districts Directory',
  };
}

export async function reverseGeocodeIndiaLocation(lat: number, lng: number) {
  const roundedLat = Number(lat.toFixed(5));
  const roundedLng = Number(lng.toFixed(5));
  const withinIndia = isInsideIndia(roundedLat, roundedLng);
  const cacheKey = `${roundedLat.toFixed(3)},${roundedLng.toFixed(3)}`;

  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.location;
  }

  // Try live OSM Nominatim reverse geocoding first for exact Indian town/district/state name
  if (withinIndia) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?lat=${roundedLat}&lon=${roundedLng}&format=json&addressdetails=1`;
      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'ExploreBarath-IndiaPlanner/1.0',
        },
      });
      if (res.ok) {
        const data = (await res.json()) as NominatimRow;
        if (data.address?.country_code === 'in') {
          const addr = data.address;
          const district = cleanDistrictName(addr.state_district);
          const state = addr.state?.trim() || undefined;
          const locality =
            addr.city?.trim() ||
            addr.town?.trim() ||
            addr.village?.trim() ||
            addr.suburb?.trim() ||
            addr.hamlet?.trim() ||
            addr.county?.trim() ||
            district;
          const labelParts = [locality, district && district !== locality ? `${district} Dist.` : undefined, state].filter(
            Boolean
          ) as string[];
          const label =
            labelParts.length > 0
              ? labelParts.join(', ')
              : `Location (${roundedLat.toFixed(3)}°N, ${roundedLng.toFixed(3)}°E)`;
          const location = {
            label,
            formattedAddress: data.display_name || label,
            city: locality || district,
            district,
            state,
            lat: roundedLat,
            lng: roundedLng,
            withinIndia: true,
            source: 'OpenStreetMap India',
          };
          setBoundedCache(reverseGeocodeCache, cacheKey, {
            expiresAt: Date.now() + NOMINATIM_CACHE_TTL_MS,
            location,
          });
          return location;
        }
      }
    } catch {
      // Fall back to nearest hub/district
    } finally {
      clearTimeout(timer);
    }
  }

  // Fallback: nearest hub or district in catalog
  let nearestHub = ALL_HUBS[0];
  let minHubDist = Infinity;
  for (const hub of ALL_HUBS) {
    const d = haversineKm(roundedLat, roundedLng, hub.lat, hub.lng);
    if (d < minHubDist) {
      minHubDist = d;
      nearestHub = hub;
    }
  }

  let bestName = nearestHub.name;
  let bestCity: string | undefined = nearestHub.city;
  let bestDistrict: string | undefined;
  let bestState: string | undefined = nearestHub.state;
  let bestDist = minHubDist;

  try {
    const index = await getCatalogLocationIndex();
    for (const d of index.districts) {
      const dist = haversineKm(roundedLat, roundedLng, d.lat, d.lng);
      if (dist < bestDist) {
        bestDist = dist;
        bestName = `${d.name} District, ${d.state}`;
        bestCity = d.name;
        bestDistrict = d.name;
        bestState = d.state;
      }
    }
  } catch {
    // Non-fatal
  }

  const label =
    withinIndia && bestDist <= 100
      ? bestName
      : `Location (${roundedLat.toFixed(3)}°N, ${roundedLng.toFixed(3)}°E)`;
  return {
    label,
    formattedAddress:
      withinIndia && bestDist <= 100
        ? `${bestName}${bestState && !bestName.includes(bestState) ? `, ${bestState}` : ''}`
        : `${roundedLat}, ${roundedLng}`,
    city: withinIndia && bestDist <= 100 ? bestCity : undefined,
    district: withinIndia && bestDist <= 100 ? bestDistrict : undefined,
    state: withinIndia && bestDist <= 100 ? bestState : undefined,
    lat: roundedLat,
    lng: roundedLng,
    withinIndia,
    source: 'Pan-India Districts & Hubs',
  };
}

export async function resolveAnyIndianStartingPlace(
  query: string
): Promise<{ name: string; lat: number; lng: number; city?: string; district?: string; state?: string } | null> {
  const clean = query.trim();
  if (clean.length < 2) return null;
  const { items } = await searchIndiaStartingPlaces(clean);
  if (items.length === 0) return null;
  const top = items[0];
  return {
    name: top.label,
    lat: top.lat,
    lng: top.lng,
    city: top.city,
    district: top.district,
    state: top.state,
  };
}
