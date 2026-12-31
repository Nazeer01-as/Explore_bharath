import { lazy, Suspense, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { CheckCircle2, Compass, ExternalLink, LogIn, MapPin, Plus, Star } from 'lucide-react';
import type { NearbyEssentialsResponse, PlaceRecord, TransportMode, TravellerProfileInput } from '../../shared/types';
import { todayIST } from '../../shared/date';
import { api, ApiError, generateItinerary, type Itinerary } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { inr, interestLabel, TRANSPORT_LABELS } from '../utils/format';
import { LocationPicker } from '../components/LocationPicker';
import { Button, Cover, ErrorBox, Field, Spinner } from '../components/ui';

const NearbyExplorerMap = lazy(() => import('../components/NearbyExplorerMap'));

interface Meta { states: Array<{ name: string; cities: string[] }>; interestOptions: string[] }

function StateFamousPicker({
  states,
  selectedPreferred,
  onSelectFamous,
  onToggleNearby,
}: {
  states: Array<{ name: string; cities: string[] }>;
  selectedPreferred: string[];
  onSelectFamous: (place: PlaceRecord) => void;
  onToggleNearby: (name: string) => void;
}) {
  const [stateName, setStateName] = useState('');
  const [anchor, setAnchor] = useState<PlaceRecord | null>(null);
  const [nearby, setNearby] = useState<NearbyEssentialsResponse | null>(null);
  const [nearbyLoading, setNearbyLoading] = useState(false);
  const [selectedMarker, setSelectedMarker] = useState<string | null>(null);

  const statePlaces = useAsync(
    () =>
      stateName
        ? api<{ places: PlaceRecord[] }>(`/api/places?state=${encodeURIComponent(stateName)}`)
        : Promise.resolve({ places: [] as PlaceRecord[] }),
    [stateName]
  );

  const topPlaces = [...(statePlaces.data?.places ?? [])]
    .sort((a, b) => (b.popularityScore ?? 0) - (a.popularityScore ?? 0))
    .slice(0, 8);

  useEffect(() => {
    if (!anchor) {
      setNearby(null);
      return;
    }
    let live = true;
    setNearbyLoading(true);
    const params = new URLSearchParams({
      lat: String(anchor.latitude),
      lng: String(anchor.longitude),
      placeName: anchor.name,
      city: anchor.city,
      state: anchor.state,
      radiusKm: '80',
    });
    api<NearbyEssentialsResponse>(`/api/places/nearby-essentials?${params}`)
      .then((res) => live && (setNearby(res), setSelectedMarker(null)))
      .catch(() => live && setNearby(null))
      .finally(() => live && setNearbyLoading(false));
    return () => {
      live = false;
    };
  }, [anchor]);

  const activePlaceMarker = nearby?.famousPlaces.find((p) => String(p.id) === selectedMarker);

  return (
    <section className="card space-y-4" aria-label="Choose destination by state and famous place">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-brand-dark">
            <Compass className="size-5 text-brand" aria-hidden />
            Start from a famous place in any state
          </h2>
          <p className="text-xs text-ink/60">
            Pick a state → choose a famous landmark → see nearby famous places, distances, hotels &amp; restaurants on the map.
          </p>
        </div>
        <select
          className="input !w-auto min-w-52 !text-sm"
          aria-label="Choose an Indian state"
          value={stateName}
          onChange={(e) => {
            setStateName(e.target.value);
            setAnchor(null);
            setNearby(null);
          }}
        >
          <option value="">Select a state or UT…</option>
          {states.map((s) => (
            <option key={s.name} value={s.name}>{s.name}</option>
          ))}
        </select>
      </div>

      {statePlaces.loading && <Spinner label={`Loading famous places in ${stateName}…`} />}

      {stateName && !statePlaces.loading && topPlaces.length > 0 && (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {topPlaces.map((p) => {
            const active = anchor?.id === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  setAnchor(p);
                  onSelectFamous(p);
                }}
                className={`flex flex-col overflow-hidden rounded-xl border text-left transition ${
                  active
                    ? 'border-brand bg-brand-soft shadow-sm ring-1 ring-brand/40'
                    : 'border-brand/15 bg-white hover:border-brand/40'
                }`}
              >
                <Cover src={p.imageUrl} name={p.name} category={p.tourismCategory} className="h-20 w-full" />
                <div className="p-2.5">
                  <p className="truncate text-xs font-bold text-ink">{p.name}</p>
                  <p className="mt-0.5 flex items-center justify-between text-[11px] text-ink/65">
                    <span className="truncate">{p.city}</span>
                    <span className="inline-flex shrink-0 items-center gap-0.5">
                      <Star className="size-3 fill-gold text-gold" aria-hidden />
                      {p.verifiedRating.toFixed(1)}
                    </span>
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {anchor && nearbyLoading && <Spinner label={`Finding nearby famous places around ${anchor.name}…`} />}

      {anchor && nearby && !nearbyLoading && nearby.famousPlaces.length > 0 && (
        <div className="space-y-3 border-t border-brand/10 pt-4">
          <p className="text-sm font-bold text-brand-dark">
            Nearby famous places around {anchor.name} <span className="font-normal text-ink/60">(tap to add to your trip)</span>
          </p>
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            <div className="max-h-[26rem] space-y-2 overflow-y-auto pr-1">
              {nearby.famousPlaces.slice(0, 8).map((p) => {
                const included = selectedPreferred.some((n) => n.toLowerCase() === p.name.toLowerCase());
                const focused = selectedMarker === String(p.id);
                return (
                  <div
                    key={p.id}
                    className={`flex items-center gap-3 rounded-xl border p-2.5 transition ${
                      focused ? 'border-brand bg-brand-soft/60' : 'border-brand/10 bg-white'
                    }`}
                  >
                    <Cover src={p.imageUrl} name={p.name} category={p.tourismCategory} className="h-14 w-16 shrink-0 rounded-lg" />
                    <button
                      type="button"
                      onClick={() => setSelectedMarker(String(p.id))}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-xs font-bold text-ink">{p.name}</p>
                      <p className="truncate text-[11px] text-ink/60">{p.city} · {p.tourismCategory}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] font-medium text-brand-dark">
                        <span className="inline-flex items-center gap-0.5"><MapPin className="size-3" /> {p.distanceKm.toFixed(1)} km</span>
                        <span>~{p.estimatedDriveMins} min</span>
                        <span>{p.entryFeeInr ? inr(p.entryFeeInr) : 'Free'}</span>
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleNearby(p.name)}
                      className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${
                        included ? 'bg-brand text-white' : 'bg-brand-soft text-brand hover:bg-brand hover:text-white'
                      }`}
                    >
                      {included ? <CheckCircle2 className="size-3.5" /> : <Plus className="size-3.5" />}
                      {included ? 'Added' : 'Add'}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="space-y-2">
              <Suspense fallback={<Spinner label="Loading map…" />}>
                <NearbyExplorerMap
                  anchor={{ name: anchor.name, latitude: anchor.latitude, longitude: anchor.longitude }}
                  markers={nearby.famousPlaces.slice(0, 8).map((p) => ({
                    id: String(p.id),
                    name: p.name,
                    kind: 'place',
                    subtitle: p.tourismCategory,
                    latitude: p.latitude,
                    longitude: p.longitude,
                    distanceKm: p.distanceKm,
                    estimatedDriveMins: p.estimatedDriveMins,
                  }))}
                  selectedId={selectedMarker}
                  onSelect={setSelectedMarker}
                />
              </Suspense>
              {activePlaceMarker && (
                <a
                  href={activePlaceMarker.directionsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand underline"
                >
                  Directions to {activePlaceMarker.name} ({activePlaceMarker.distanceKm.toFixed(1)} km) <ExternalLink className="size-3.5" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

export default function PlannerPage({ draft, onDraft, onResult, user, onRequireSignIn }: {
  draft: TravellerProfileInput;
  onDraft: (p: TravellerProfileInput) => void;
  onResult: (i: Itinerary) => void;
  user: User | null;
  onRequireSignIn: () => void;
}) {
  const meta = useAsync(() => api<Meta>('/api/destinations/meta'), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (patch: Partial<TravellerProfileInput>) => onDraft({ ...draft, ...patch });
  const places = meta.data?.states.flatMap((s) => [s.name, ...s.cities.map((c) => `${c}, ${s.name}`)]) ?? [];

  const toggleInterest = (i: string) =>
    set({ interests: draft.interests.includes(i) ? draft.interests.filter((x) => x !== i) : [...draft.interests, i].slice(-12) });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireSignIn();
      return;
    }
    if (!draft.interests.length) return setError('Choose at least one interest.');
    if (draft.travelDate < todayIST()) return setError('Choose today or a later travel date.');
    setBusy(true);
    setError('');
    try {
      const [city, state] = draft.city.split(',').map((s) => s.trim());
      const stateNames = new Set(meta.data?.states.map((s) => s.name));
      const result = await generateItinerary({
        ...draft,
        city,
        destinationState: state && stateNames.has(state) ? state : draft.destinationState,
      });
      onResult(result);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onRequireSignIn();
        return;
      }
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const number = (key: 'budgetInr' | 'travellers' | 'availableHours' | 'tripDays', min: number, max: number, step = 1) => (
    <input className="input" type="number" required min={min} max={max} step={step}
      value={draft[key] ?? ''} onChange={(e) => set({ [key]: e.target.value === '' ? undefined : Number(e.target.value) })} />
  );

  return (
    <form onSubmit={submit} className="mx-auto max-w-5xl space-y-5 px-4 py-8">
      <h1 className="text-3xl font-bold">Plan your trip</h1>

      <StateFamousPicker
        states={meta.data?.states ?? []}
        selectedPreferred={draft.preferredAttractions}
        onSelectFamous={(p) =>
          set({
            city: p.city,
            destinationState: p.state,
            preferredAttractions: Array.from(new Set([...draft.preferredAttractions, p.name])).slice(-12),
          })
        }
        onToggleNearby={(name) =>
          set({
            preferredAttractions: draft.preferredAttractions.includes(name)
              ? draft.preferredAttractions.filter((x) => x !== name)
              : [...draft.preferredAttractions, name].slice(-12),
          })
        }
      />

      {draft.preferredAttractions.length > 0 && (
        <p className="rounded-xl bg-brand-soft p-3 text-sm">
          Including <strong>{draft.preferredAttractions.join(', ')}</strong>{' '}
          <button type="button" className="underline" onClick={() => set({ preferredAttractions: [] })}>Remove</button>
        </p>
      )}
      <fieldset className="card grid gap-4 sm:grid-cols-2">
        <legend className="sr-only">Where and when</legend>
        <div className="sm:col-span-2">
          <LocationPicker value={draft} onChange={(v) => set({ startLat: undefined, startLng: undefined, ...v })} />
        </div>
        <div className="sm:col-span-2">
          <Field label="Destination" hint="A city or state in India">
            <input className="input" required minLength={2} list="destinations" placeholder="e.g. Jaipur" value={draft.city}
              onChange={(e) => set({ city: e.target.value, destinationState: undefined, preferredAttractions: [] })} />
            <datalist id="destinations">{places.map((p) => <option key={p} value={p} />)}</datalist>
          </Field>
        </div>
        <Field label="Travel date">
          <input className="input" type="date" required min={todayIST()} value={draft.travelDate} onChange={(e) => set({ travelDate: e.target.value })} />
        </Field>
        <Field label="Start time">
          <input className="input" type="time" required value={draft.startTime} onChange={(e) => set({ startTime: e.target.value })} />
        </Field>
        <Field label="Hours per day">{number('availableHours', 2, 14, 0.5)}</Field>
        <Field label="Number of days">{number('tripDays', 1, 14)}</Field>
        <Field label="Travellers">{number('travellers', 1, 20)}</Field>
        <Field label="Budget per day (₹)" hint="For the whole group. Hotels and intercity fares are not included.">{number('budgetInr', 200, 200000, 100)}</Field>
      </fieldset>

      <fieldset className="card">
        <legend className="sr-only">Interests</legend>
        <p className="mb-3 text-sm font-semibold">What do you enjoy?</p>
        <div className="flex flex-wrap gap-2">
          {(meta.data?.interestOptions ?? draft.interests).map((i) => (
            <button key={i} type="button" aria-pressed={draft.interests.includes(i)} onClick={() => toggleInterest(i)}
              className={`chip ${draft.interests.includes(i) ? 'chip-on' : ''}`}>
              {interestLabel(i)}
            </button>
          ))}
        </div>
        {meta.error && <div className="mt-3"><ErrorBox message={meta.error} onRetry={meta.retry} /></div>}
      </fieldset>

      <fieldset className="card grid gap-4 sm:grid-cols-2">
        <legend className="sr-only">Preferences</legend>
        <Field label="Getting around">
          <select className="input" value={draft.transportMode} onChange={(e) => set({ transportMode: e.target.value as TransportMode })}>
            {Object.entries(TRANSPORT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
        <Field label="Pace">
          <select className="input" value={draft.travelPace} onChange={(e) => set({ travelPace: e.target.value as TravellerProfileInput['travelPace'] })}>
            <option value="relaxed">Relaxed</option><option value="moderate">Balanced</option><option value="fast">Fast</option>
          </select>
        </Field>
        <Field label="Crowds">
          <select className="input" value={draft.crowdTolerance} onChange={(e) => set({ crowdTolerance: e.target.value as TravellerProfileInput['crowdTolerance'] })}>
            <option value="low">Avoid them</option><option value="moderate">Some is fine</option><option value="high">I don't mind</option>
          </select>
        </Field>
        <Field label="Ticket prices for">
          <select className="input" value={draft.visitorType} onChange={(e) => set({ visitorType: e.target.value as 'indian' | 'foreign' })}>
            <option value="indian">Indian visitors</option><option value="foreign">Foreign visitors</option>
          </select>
        </Field>
      </fieldset>

      {error && <ErrorBox message={error} />}
      {!user && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand/20 bg-brand-soft p-4 text-sm text-brand-dark">
          <p>
            <strong>Sign in required:</strong> Sign in with Google to generate and save your personalized itinerary.
          </p>
          <Button variant="outline" onClick={onRequireSignIn}>
            <LogIn className="size-4" aria-hidden /> Sign in
          </Button>
        </div>
      )}
      <Button type="submit" busy={busy} className="w-full !py-3 !text-base">
        {busy ? 'Building your route…' : user ? 'Generate itinerary' : 'Sign in & Generate itinerary'}
      </Button>
    </form>
  );
}
