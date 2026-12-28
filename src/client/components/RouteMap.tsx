import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { APIProvider, Map, Marker, useMap } from '@vis.gl/react-google-maps';
import type { PlannedStop } from '../../shared/types';

interface Props { origin: { lat: number; lng: number; name: string }; stops: PlannedStop[] }

const googleKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const path = ({ origin, stops }: Props) => [
  { lat: origin.lat, lng: origin.lng },
  ...stops.map((s) => ({ lat: s.latitude, lng: s.longitude })),
];

function OpenStreetMap({ origin, stops }: Props) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!el.current) return;
    const map = L.map(el.current, { scrollWheelZoom: false });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors',
    }).addTo(map);
    const points = path({ origin, stops }).map((p) => [p.lat, p.lng] as L.LatLngTuple);
    const pin = (text: string, start = false) =>
      L.divIcon({ className: '', html: `<span class="map-pin${start ? ' map-pin-start' : ''}">${text}</span>`, iconSize: [30, 30], iconAnchor: [15, 15] });
    const popup = (title: string, sub: string) => {
      const node = document.createElement('div');
      const strong = document.createElement('strong');
      strong.textContent = title;
      node.append(strong, document.createElement('br'), sub);
      return node;
    };
    L.marker(points[0], { icon: pin('S', true), title: origin.name }).addTo(map).bindPopup(popup(origin.name, 'Start'));
    stops.forEach((s, i) =>
      L.marker(points[i + 1], { icon: pin(String(i + 1)), title: s.name }).addTo(map)
        .bindPopup(popup(s.name, `${s.arrivalTime} – ${s.departureTime}`)));
    L.polyline(points, { color: '#0E4D2E', weight: 4, opacity: 0.8 }).addTo(map);
    map.fitBounds(L.latLngBounds(points), { padding: [35, 35], maxZoom: 15 });
    return () => {
      map.remove();
    };
  }, [origin.lat, origin.lng, origin.name, stops]);
  return <div ref={el} className="size-full" />;
}

function GoogleRoute(props: Props) {
  const map = useMap();
  useEffect(() => {
    if (!map) return;
    const points = path(props);
    const line = new google.maps.Polyline({ path: points, strokeColor: '#0E4D2E', strokeWeight: 4, map });
    const bounds = new google.maps.LatLngBounds();
    points.forEach((p) => bounds.extend(p));
    map.fitBounds(bounds, 40);
    return () => line.setMap(null);
  }, [map, props.origin.lat, props.origin.lng, props.stops]);
  return (
    <>
      <Marker position={props.origin} label="S" title={props.origin.name} />
      {props.stops.map((s, i) => (
        <Marker key={s.placeId} position={{ lat: s.latitude, lng: s.longitude }} label={String(i + 1)} title={s.name} />
      ))}
    </>
  );
}

/** Google Maps when a browser key works; otherwise OpenStreetMap. Lines show visiting order. */
export default function RouteMap(props: Props) {
  const [googleFailed, setGoogleFailed] = useState(false);
  useEffect(() => {
    (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => setGoogleFailed(true);
  }, []);
  return (
    <div className="relative isolate h-80 overflow-hidden rounded-2xl border border-brand/15 sm:h-96">
      {googleKey && !googleFailed ? (
        <APIProvider apiKey={googleKey} onError={() => setGoogleFailed(true)}>
          <Map defaultCenter={props.origin} defaultZoom={11} gestureHandling="cooperative">
            <GoogleRoute {...props} />
          </Map>
        </APIProvider>
      ) : (
        <OpenStreetMap {...props} />
      )}
    </div>
  );
}
