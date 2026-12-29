import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export interface ExplorerMarker {
  id: string;
  name: string;
  kind: 'place' | 'hotel' | 'restaurant';
  subtitle: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  estimatedDriveMins: number;
}

const PIN_COLOR: Record<ExplorerMarker['kind'], string> = {
  place: '#0E4D2E',
  hotel: '#1D4ED8',
  restaurant: '#B45309',
};

const PIN_GLYPH: Record<ExplorerMarker['kind'], string> = {
  place: '★',
  hotel: 'H',
  restaurant: 'R',
};

export default function NearbyExplorerMap({
  anchor,
  markers,
  selectedId,
  onSelect,
}: {
  anchor: { name: string; latitude: number; longitude: number };
  markers: ExplorerMarker[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current) return;
    if (!mapRef.current) {
      mapRef.current = L.map(containerRef.current, { scrollWheelZoom: false });
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors',
      }).addTo(mapRef.current);
      layerRef.current = L.layerGroup().addTo(mapRef.current);
    }

    const map = mapRef.current;
    const layer = layerRef.current!;
    layer.clearLayers();

    const anchorLatLng: L.LatLngTuple = [anchor.latitude, anchor.longitude];
    const boundsPoints: L.LatLngTuple[] = [anchorLatLng];

    const anchorIcon = L.divIcon({
      className: '',
      html: `<span style="display:inline-flex;width:34px;height:34px;align-items:center;justify-content:center;border-radius:999px;border:3px solid white;background:#0A3A23;color:#FCD34D;font-weight:800;font-size:14px;box-shadow:0 2px 8px rgba(0,0,0,0.4);">A</span>`,
      iconSize: [34, 34],
      iconAnchor: [17, 17],
    });
    L.marker(anchorLatLng, { icon: anchorIcon, title: anchor.name })
      .bindPopup(() => {
        const div = document.createElement('div');
        const b = document.createElement('strong');
        b.textContent = anchor.name;
        div.append(b, document.createElement('br'), 'Selected destination');
        return div;
      })
      .addTo(layer);

    let selectedMarker: ExplorerMarker | undefined;

    for (const m of markers) {
      const pt: L.LatLngTuple = [m.latitude, m.longitude];
      boundsPoints.push(pt);
      const isSelected = m.id === selectedId;
      if (isSelected) selectedMarker = m;
      const size = isSelected ? 32 : 26;
      const icon = L.divIcon({
        className: '',
        html: `<span style="display:inline-flex;width:${size}px;height:${size}px;align-items:center;justify-content:center;border-radius:999px;border:${isSelected ? '3px solid #FCD34D' : '2px solid white'};background:${PIN_COLOR[m.kind]};color:white;font-weight:700;font-size:${isSelected ? '13px' : '11px'};box-shadow:0 2px 6px rgba(0,0,0,0.35);">${PIN_GLYPH[m.kind]}</span>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
      const marker = L.marker(pt, { icon, title: m.name, zIndexOffset: isSelected ? 500 : 0 })
        .on('click', () => onSelect(m.id))
        .bindPopup(() => {
          const div = document.createElement('div');
          const b = document.createElement('strong');
          b.textContent = m.name;
          div.append(
            b,
            document.createElement('br'),
            `${m.subtitle} · ${m.distanceKm.toFixed(1)} km (~${m.estimatedDriveMins} min)`
          );
          return div;
        })
        .addTo(layer);

      if (isSelected) {
        marker.openPopup();
      }
    }

    if (selectedMarker) {
      const destPt: L.LatLngTuple = [selectedMarker.latitude, selectedMarker.longitude];
      L.polyline([anchorLatLng, destPt], {
        color: PIN_COLOR[selectedMarker.kind],
        weight: 4,
        dashArray: '7 7',
        opacity: 0.9,
      }).addTo(layer);
      map.fitBounds(L.latLngBounds([anchorLatLng, destPt]), { padding: [55, 55], maxZoom: 15 });
    } else if (boundsPoints.length > 1) {
      map.fitBounds(L.latLngBounds(boundsPoints), { padding: [38, 38], maxZoom: 14 });
    } else {
      map.setView(anchorLatLng, 12);
    }
  }, [anchor.latitude, anchor.longitude, anchor.name, markers, selectedId, onSelect]);

  useEffect(() => {
    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  return (
    <div className="relative isolate h-80 overflow-hidden rounded-2xl border border-brand/15 bg-[#EAE7DF] sm:h-[26rem]">
      <div ref={containerRef} className="size-full" />
      <div className="pointer-events-none absolute bottom-2 left-2 z-[500] flex flex-wrap gap-1.5 rounded-full bg-white/95 px-2.5 py-1 text-[10px] font-semibold text-ink shadow">
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-[#0A3A23]" /> Destination</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-[#0E4D2E]" /> Places</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-[#1D4ED8]" /> Hotels</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-full bg-[#B45309]" /> Restaurants</span>
      </div>
    </div>
  );
}
