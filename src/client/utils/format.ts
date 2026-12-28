import type { CrowdProvenanceTag, TransportMode } from '../../shared/types';

export const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export function duration(mins: number) {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return h ? `${h} h${m ? ` ${m} min` : ''}` : `${m} min`;
}

export function prettyDate(iso: string) {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
}

export const TRANSPORT_LABELS: Record<TransportMode, string> = {
  DRIVE: 'Car / Taxi',
  TRANSIT: 'Public transport',
  TWO_WHEELER: 'Two-wheeler',
  WALK: 'Walking',
};

export const INTEREST_LABELS: Record<string, string> = {
  history: 'History', monuments: 'Monuments', temples: 'Temples', pilgrimage: 'Pilgrimage',
  beaches: 'Beaches', hills: 'Hill stations', nature: 'Nature', waterfalls: 'Waterfalls',
  wildlife: 'Wildlife', adventure: 'Adventure', culture: 'Culture', architecture: 'Architecture',
  photography: 'Photography', museums: 'Museums', spiritual: 'Spiritual', food: 'Food',
  shopping: 'Shopping', lakes: 'Lakes', heritage: 'Heritage',
};

export const interestLabel = (key: string) =>
  INTEREST_LABELS[key] ?? key.replace(/[-_]/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

/** Plain-language provenance so estimates are never mistaken for measurements. */
export function crowdSource(tag?: CrowdProvenanceTag) {
  if (tag === 'real_observed') return 'From visitor reports';
  if (tag === 'trained_gbdt_model') return 'Model prediction';
  return 'Simulated estimate';
}

export function mapsDirectionsUrl(
  origin: { lat: number; lng: number },
  stops: Array<{ latitude: number; longitude: number }>,
  mode: TransportMode,
) {
  const points = stops.map((s) => `${s.latitude},${s.longitude}`);
  const params = new URLSearchParams({
    api: '1',
    origin: `${origin.lat},${origin.lng}`,
    destination: points[points.length - 1] ?? `${origin.lat},${origin.lng}`,
    travelmode: mode === 'WALK' ? 'walking' : mode === 'TRANSIT' ? 'transit' : 'driving',
  });
  if (points.length > 1) params.set('waypoints', points.slice(0, -1).join('|'));
  return `https://www.google.com/maps/dir/?${params}`;
}
