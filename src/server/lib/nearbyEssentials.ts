import type {
  NearbyEssentialItem,
  NearbyEssentialsResponse,
  NearbyPlaceSuggestion,
  PlaceRecord,
} from '../../shared/types.ts';

interface OverpassElement {
  id: number;
  type: 'node' | 'way' | 'relation';
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const overpassCache = new Map<
  string,
  { expiresAt: number; hotels: NearbyEssentialItem[]; restaurants: NearbyEssentialItem[]; source: string }
>();

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateDriveMins(distanceKm: number): number {
  // Urban/semi-urban road estimate: ~25 km/h inside 10 km, ~40 km/h beyond, minimum 4 min.
  const speed = distanceKm <= 10 ? 25 : 40;
  return Math.max(4, Math.round((distanceKm / speed) * 60 * 1.25));
}

function formatAddress(tags: Record<string, string>): string | null {
  const parts = [
    tags['addr:housenumber'],
    tags['addr:street'],
    tags['addr:suburb'] || tags['addr:neighbourhood'],
    tags['addr:city'],
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : null;
}

function googleMapsPlaceUrl(name: string, lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${name} ${lat.toFixed(5)},${lng.toFixed(5)}`)}`;
}

function googleMapsDirectionsUrl(
  fromLat: number,
  fromLng: number,
  toLat: number,
  toLng: number
): string {
  return `https://www.google.com/maps/dir/?api=1&origin=${fromLat.toFixed(5)},${fromLng.toFixed(5)}&destination=${toLat.toFixed(5)},${toLng.toFixed(5)}&travelmode=driving`;
}

function bookingSearchUrl(name: string, city?: string): string {
  const q = city ? `${name} ${city}` : name;
  return `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(q)}`;
}

function formatOsmType(raw: string | undefined, kind: 'hotel' | 'restaurant'): string {
  if (!raw) return kind === 'hotel' ? 'Hotel' : 'Restaurant';
  return raw
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchOsmNearby(
  lat: number,
  lng: number,
  city?: string,
  radiusMeters = 6000
): Promise<{
  hotels: NearbyEssentialItem[];
  restaurants: NearbyEssentialItem[];
  source: string;
}> {
  const cacheKey = `${lat.toFixed(3)},${lng.toFixed(3)},${radiusMeters}`;
  const cached = overpassCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { hotels: cached.hotels, restaurants: cached.restaurants, source: cached.source };
  }

  const query = `[out:json][timeout:10];(
    node["tourism"~"^(hotel|resort|guest_house|hostel|motel)$"]["name"](around:${radiusMeters},${lat},${lng});
    way["tourism"~"^(hotel|resort|guest_house|hostel|motel)$"]["name"](around:${radiusMeters},${lat},${lng});
    node["amenity"~"^(restaurant|cafe)$"]["name"](around:${Math.min(radiusMeters, 5000)},${lat},${lng});
    way["amenity"~"^(restaurant|cafe)$"]["name"](around:${Math.min(radiusMeters, 5000)},${lat},${lng});
  );out center 80;`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 11000);

  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: {
        'User-Agent': 'ExploreBarath/1.0 (academic travel planner)',
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`Overpass API returned ${res.status}`);
    }

    const data = (await res.json()) as { elements?: OverpassElement[] };
    const seenHotels = new Set<string>();
    const seenRestaurants = new Set<string>();
    const hotels: NearbyEssentialItem[] = [];
    const restaurants: NearbyEssentialItem[] = [];

    for (const el of data.elements ?? []) {
      const tags = el.tags ?? {};
      const name = tags.name?.trim();
      const elLat = el.lat ?? el.center?.lat;
      const elLng = el.lon ?? el.center?.lon;
      if (!name || elLat === undefined || elLng === undefined) continue;

      const distKm = Number(haversineKm(lat, lng, elLat, elLng).toFixed(2));
      const key = name.toLowerCase();

      if (tags.tourism && !seenHotels.has(key)) {
        seenHotels.add(key);
        const starsNum = tags.stars ? Number(tags.stars) : NaN;
        hotels.push({
          id: `osm-h-${el.type}-${el.id}`,
          kind: 'hotel',
          name,
          category: formatOsmType(tags.tourism, 'hotel'),
          latitude: elLat,
          longitude: elLng,
          distanceKm: distKm,
          estimatedDriveMins: estimateDriveMins(distKm),
          address: formatAddress(tags),
          cuisine: null,
          stars: Number.isFinite(starsNum) && starsNum >= 1 && starsNum <= 5 ? starsNum : null,
          openingHours: tags.opening_hours ?? null,
          phone: tags.phone || tags['contact:phone'] || null,
          website: tags.website || tags['contact:website'] || null,
          mapsUrl: googleMapsPlaceUrl(name, elLat, elLng),
          directionsUrl: googleMapsDirectionsUrl(lat, lng, elLat, elLng),
          bookingUrl: bookingSearchUrl(name, city),
        });
      } else if (tags.amenity && !seenRestaurants.has(key)) {
        seenRestaurants.add(key);
        restaurants.push({
          id: `osm-r-${el.type}-${el.id}`,
          kind: 'restaurant',
          name,
          category: formatOsmType(tags.amenity, 'restaurant'),
          latitude: elLat,
          longitude: elLng,
          distanceKm: distKm,
          estimatedDriveMins: estimateDriveMins(distKm),
          address: formatAddress(tags),
          cuisine: tags.cuisine ? tags.cuisine.replace(/;/g, ', ') : null,
          stars: null,
          openingHours: tags.opening_hours ?? null,
          phone: tags.phone || tags['contact:phone'] || null,
          website: tags.website || tags['contact:website'] || null,
          mapsUrl: googleMapsPlaceUrl(name, elLat, elLng),
          directionsUrl: googleMapsDirectionsUrl(lat, lng, elLat, elLng),
          bookingUrl: null,
        });
      }
    }

    // Sort hotels preferring rated/closer options; restaurants preferring tagged cuisine/closer options
    hotels.sort((a, b) => {
      const scoreA = (a.stars ? -0.8 : 0) + (a.website ? -0.4 : 0) + a.distanceKm;
      const scoreB = (b.stars ? -0.8 : 0) + (b.website ? -0.4 : 0) + b.distanceKm;
      return scoreA - scoreB;
    });
    restaurants.sort((a, b) => {
      const scoreA = (a.cuisine ? -0.7 : 0) + (a.openingHours ? -0.3 : 0) + a.distanceKm;
      const scoreB = (b.cuisine ? -0.7 : 0) + (b.openingHours ? -0.3 : 0) + b.distanceKm;
      return scoreA - scoreB;
    });

    const result = {
      hotels: hotels.slice(0, 12),
      restaurants: restaurants.slice(0, 12),
      source: 'Live OpenStreetMap (Overpass API) + PostgreSQL catalogue',
    };
    if (overpassCache.size >= 150) {
      const firstKey = overpassCache.keys().next().value;
      if (firstKey) overpassCache.delete(firstKey);
    }
    overpassCache.set(cacheKey, { ...result, expiresAt: Date.now() + CACHE_TTL_MS });
    return result;
  } catch (error) {
    console.warn(
      'Overpass nearby lookup unavailable:',
      error instanceof Error ? error.message : String(error)
    );
    return {
      hotels: [],
      restaurants: [],
      source:
        'Live OpenStreetMap hotels/restaurants lookup is temporarily unavailable — use the direct search links below.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function getNearbyEssentials(options: {
  lat: number;
  lng: number;
  placeName?: string;
  city?: string;
  state?: string;
  radiusKm?: number;
  excludeNames?: string[];
  allPlaces: PlaceRecord[];
}): Promise<NearbyEssentialsResponse> {
  const { lat, lng, placeName, city, state, radiusKm = 60, excludeNames = [], allPlaces } = options;
  const excludeSet = new Set(excludeNames.map((n) => n.trim().toLowerCase()));
  if (placeName) excludeSet.add(placeName.trim().toLowerCase());

  const famousPlaces: NearbyPlaceSuggestion[] = allPlaces
    .filter((p) => !excludeSet.has(p.name.trim().toLowerCase()))
    .map((p) => {
      const distKm = Number(haversineKm(lat, lng, p.latitude, p.longitude).toFixed(2));
      return {
        id: p.id,
        name: p.name,
        city: p.city,
        state: p.state,
        tourismCategory: String(p.tourismCategory),
        verifiedRating: p.verifiedRating,
        entryFeeInr: p.entryFeeInr,
        estimatedVisitMins: p.estimatedVisitMins,
        popularityScore: p.popularityScore,
        imageUrl: p.imageUrl,
        latitude: p.latitude,
        longitude: p.longitude,
        distanceKm: distKm,
        estimatedDriveMins: estimateDriveMins(distKm),
        mapsUrl: googleMapsPlaceUrl(p.name, p.latitude, p.longitude),
        directionsUrl: googleMapsDirectionsUrl(lat, lng, p.latitude, p.longitude),
      };
    })
    .filter((p) => p.distanceKm <= radiusKm && p.distanceKm > 0.05)
    .sort((a, b) => {
      // Blend proximity with popularity so famous nearby landmarks rise to the top
      const scoreA = a.distanceKm - a.popularityScore * 12;
      const scoreB = b.distanceKm - b.popularityScore * 12;
      return scoreA - scoreB;
    })
    .slice(0, 12);

  const osm = await fetchOsmNearby(lat, lng, city);
  const label = placeName || city || state || 'India';

  return {
    anchor: {
      name: label,
      city: city ?? '',
      state: state ?? '',
      latitude: lat,
      longitude: lng,
    },
    famousPlaces,
    hotels: osm.hotels,
    restaurants: osm.restaurants,
    source: osm.source,
    searchLinks: {
      hotelsGoogleMaps: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`hotels near ${label} ${city ?? ''}`.trim())}`,
      hotelsBooking: `https://www.booking.com/searchresults.html?ss=${encodeURIComponent(`${label} ${city ?? ''}`.trim())}`,
      restaurantsGoogleMaps: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`famous restaurants near ${label} ${city ?? ''}`.trim())}`,
    },
  };
}
