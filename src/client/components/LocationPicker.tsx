import { useEffect, useId, useState } from 'react';
import { LocateFixed, Loader2 } from 'lucide-react';
import { api } from '../services/api';

export interface StartPoint { startingLocation: string; startLat?: number; startLng?: number }
interface Option { id: string; label: string; subtitle: string; lat: number; lng: number }

export function LocationPicker({ value, onChange }: { value: StartPoint; onChange: (v: StartPoint) => void }) {
  const listId = useId();
  const [options, setOptions] = useState<Option[]>([]);
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState('');
  const [locating, setLocating] = useState(false);
  const query = value.startingLocation.trim();
  const picked = value.startLat !== undefined;

  useEffect(() => {
    if (!open || picked || query.length < 2) {
      setOptions([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      api<{ items: Option[] }>(`/api/location/search-start?q=${encodeURIComponent(query)}`)
        .then((r) => {
          if (!live) return;
          setOptions(r.items.slice(0, 8));
          setMessage(r.items.length ? '' : 'No matching place found. Try a nearby city or district.');
        })
        .catch((e: Error) => live && setMessage(e.message));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, open, picked]);

  const locate = () => {
    if (!navigator.geolocation) return setMessage('Your browser cannot share its location. Type a place instead.');
    setLocating(true);
    setMessage('');
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const lat = Number(coords.latitude.toFixed(5));
        const lng = Number(coords.longitude.toFixed(5));
        let label = `${lat}, ${lng}`;
        try {
          const r = await api<{ location: { label: string } }>(`/api/location/reverse-geocode?lat=${lat}&lng=${lng}`);
          label = r.location.label;
        } catch { setMessage('Using your coordinates; the place name could not be looked up.'); }
        setLocating(false);
        onChange({ startingLocation: label, startLat: lat, startLng: lng });
      },
      () => {
        setLocating(false);
        setMessage('Location permission was not granted. Type a place instead.');
      },
      { timeout: 10000 },
    );
  };

  return (
    <div className="relative">
      <label htmlFor={listId} className="mb-1 block text-sm font-semibold">Starting from</label>
      <div className="flex gap-2">
        <input
          id={listId}
          className="input"
          required
          autoComplete="off"
          placeholder="Hotel, station, area or city"
          value={value.startingLocation}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onChange={(e) => {
            setOpen(true);
            setMessage('');
            onChange({ startingLocation: e.target.value });
          }}
        />
        <button type="button" onClick={locate} aria-label="Use my current location" title="Use my current location"
          className="rounded-xl border border-brand/25 px-3 text-brand hover:bg-brand-soft">
          {locating ? <Loader2 className="size-5 animate-spin" /> : <LocateFixed className="size-5" />}
        </button>
      </div>
      {open && options.length > 0 && (
        <ul className="absolute z-30 mt-1 max-h-72 w-full overflow-y-auto rounded-xl border border-brand/15 bg-white shadow-lg">
          {options.map((o) => (
            <li key={o.id}>
              <button type="button" className="w-full px-3 py-2 text-left hover:bg-brand-soft"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onChange({ startingLocation: o.label, startLat: o.lat, startLng: o.lng });
                  setOptions([]);
                  setOpen(false);
                }}>
                <span className="block text-sm font-semibold">{o.label}</span>
                <span className="block text-xs text-ink/60">{o.subtitle}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {message && <p role="status" className="mt-1 text-xs text-earth">{message}</p>}
    </div>
  );
}
