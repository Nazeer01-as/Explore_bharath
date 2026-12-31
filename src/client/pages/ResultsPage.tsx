import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowRight,
  BedDouble,
  CalendarDays,
  CheckCircle2,
  Clock,
  CloudSun,
  Download,
  ExternalLink,
  IndianRupee,
  LogIn,
  MapPin,
  MessageSquareHeart,
  Minus,
  Navigation,
  Phone,
  Plane,
  Plus,
  RefreshCw,
  Route,
  Search,
  Share2,
  Sparkles,
  Star,
  Trash2,
  TriangleAlert,
  Utensils,
  Wallet,
  X,
} from 'lucide-react';
import type { MultiDayPlanEntry, NearbyEssentialsResponse, PlaceRecord, PlannedStop, TransportMode } from '../../shared/types';
import { api, ApiError, generateItinerary, post, replan, type Itinerary, type ReplanAction } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { crowdSource, duration, inr, mapsDirectionsUrl, prettyDate, TRANSPORT_LABELS } from '../utils/format';
import { Button, Cover, Empty, ErrorBox, Link, Modal, Spinner } from '../components/ui';

const RouteMap = lazy(() => import('../components/RouteMap'));
const NearbyExplorerMap = lazy(() => import('../components/NearbyExplorerMap'));

function shortDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

function tripDistanceKm(stops: PlannedStop[], returnKm: number): number {
  return stops.reduce((s, x) => s + x.distanceFromPrevKm, 0) + returnKm;
}

function AddStop({ city, exclude, disabled, onAdd }: {
  city: string; exclude: string[]; disabled: boolean; onAdd: (name: string) => void;
}) {
  const { data, error } = useAsync(
    () => api<{ places: PlaceRecord[] }>(`/api/places?city=${encodeURIComponent(city)}`),
    [city]
  );
  const options = (data?.places ?? []).filter((p) => !exclude.includes(p.name)).slice(0, 100);
  if (error) return <p className="text-sm text-earth">{error}</p>;
  return (
    <select
      className="input !w-auto max-w-full"
      aria-label="Add a place"
      disabled={disabled || !options.length}
      value=""
      onChange={(e) => e.target.value && onAdd(e.target.value)}
    >
      <option value="">Add a place…</option>
      {options.map((p) => (
        <option key={p.id} value={p.name}>{p.name}</option>
      ))}
    </select>
  );
}

function NearbyEssentialsExplorer({
  anchorOptions,
  city,
  state,
  excludeNames,
  disabled,
  onAddPlace,
}: {
  anchorOptions: Array<{ label: string; name: string; lat: number; lng: number }>;
  city: string;
  state?: string;
  excludeNames: string[];
  disabled: boolean;
  onAddPlace: (name: string) => void;
}) {
  const [anchorIdx, setAnchorIdx] = useState(0);
  const [tab, setTab] = useState<'places' | 'hotels' | 'restaurants'>('places');
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const safeIdx = Math.min(anchorIdx, Math.max(0, anchorOptions.length - 1));
  const anchor = anchorOptions[safeIdx];

  const { data, loading, error, retry } = useAsync(
    () => {
      if (!anchor) return Promise.resolve(null);
      const params = new URLSearchParams({
        lat: String(anchor.lat),
        lng: String(anchor.lng),
        placeName: anchor.name,
        city,
        ...(state ? { state } : {}),
        radiusKm: '60',
        exclude: excludeNames.slice(0, 20).join('|'),
      });
      return api<NearbyEssentialsResponse>(`/api/places/nearby-essentials?${params}`);
    },
    [anchor?.lat, anchor?.lng, anchor?.name, city, state]
  );

  if (!anchor) return null;

  const places = data?.famousPlaces ?? [];
  const hotels = data?.hotels ?? [];
  const restaurants = data?.restaurants ?? [];

  const markers =
    tab === 'places'
      ? places.map((p) => ({
          id: `p-${p.id}`,
          name: p.name,
          kind: 'place' as const,
          subtitle: p.tourismCategory,
          latitude: p.latitude,
          longitude: p.longitude,
          distanceKm: p.distanceKm,
          estimatedDriveMins: p.estimatedDriveMins,
        }))
      : tab === 'hotels'
        ? hotels.map((h) => ({
            id: h.id,
            name: h.name,
            kind: 'hotel' as const,
            subtitle: h.stars ? `${h.stars}★ ${h.category}` : h.category,
            latitude: h.latitude,
            longitude: h.longitude,
            distanceKm: h.distanceKm,
            estimatedDriveMins: h.estimatedDriveMins,
          }))
        : restaurants.map((r) => ({
            id: r.id,
            name: r.name,
            kind: 'restaurant' as const,
            subtitle: r.cuisine ? `${r.category} · ${r.cuisine}` : r.category,
            latitude: r.latitude,
            longitude: r.longitude,
            distanceKm: r.distanceKm,
            estimatedDriveMins: r.estimatedDriveMins,
          }));

  const activeMarker = markers.find((m) => m.id === selectedId);
  const activeDirectionsUrl =
    tab === 'places'
      ? places.find((p) => `p-${p.id}` === selectedId)?.directionsUrl
      : tab === 'hotels'
        ? hotels.find((h) => h.id === selectedId)?.directionsUrl
        : restaurants.find((r) => r.id === selectedId)?.directionsUrl;

  return (
    <section className="card mt-6 space-y-4 !p-5 sm:!p-6 print:hidden" aria-label="Nearby places, hotels and restaurants">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-ink">
            <Sparkles className="size-5 text-gold" aria-hidden />
            Nearby Places, Hotels &amp; Restaurants
          </h2>
          <p className="text-sm text-ink/60">
            Distance &amp; route map from your destination to nearby famous spots, stays, and dining.
          </p>
        </div>
        {anchorOptions.length > 1 && (
          <label className="flex items-center gap-2 text-xs font-semibold text-ink/70">
            <span>Near:</span>
            <select
              className="input !w-auto !py-1.5 !text-xs"
              value={safeIdx}
              onChange={(e) => {
                setAnchorIdx(Number(e.target.value));
                setSelectedId(null);
              }}
            >
              {anchorOptions.map((opt, idx) => (
                <option key={opt.name + idx} value={idx}>{opt.label}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Category tabs */}
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Nearby categories">
        {[
          { id: 'places' as const, label: `Famous Places (${places.length})`, Icon: MapPin },
          { id: 'hotels' as const, label: `Hotels to Stay (${hotels.length})`, Icon: BedDouble },
          { id: 'restaurants' as const, label: `Restaurants (${restaurants.length})`, Icon: Utensils },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              setTab(id);
              setSelectedId(null);
            }}
            className={`chip inline-flex items-center gap-1.5 ${tab === id ? 'chip-on' : ''}`}
          >
            <Icon className="size-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>

      {loading && <Spinner label={`Finding famous places, hotels & restaurants near ${anchor.name}…`} />}
      {error && <ErrorBox message={error} onRetry={retry} />}

      {data && !loading && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
          {/* Cards List */}
          <div className="max-h-[28rem] space-y-2.5 overflow-y-auto pr-1">
            {tab === 'places' && (
              places.length === 0 ? (
                <p className="rounded-xl bg-[#F4F2EB] p-4 text-sm text-ink/70">No additional famous places found within 60 km of {anchor.name}.</p>
              ) : (
                places.map((p) => {
                  const id = `p-${p.id}`;
                  const focused = selectedId === id;
                  return (
                    <article
                      key={p.id}
                      onClick={() => setSelectedId(id)}
                      className={`flex cursor-pointer gap-3 rounded-2xl border p-3 transition ${
                        focused ? 'border-brand bg-brand-soft/60 shadow-sm' : 'border-brand/10 bg-white hover:border-brand/30'
                      }`}
                    >
                      <Cover src={p.imageUrl} name={p.name} category={p.tourismCategory} className="h-20 w-24 shrink-0 rounded-xl" />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-sm font-bold text-ink">{p.name}</h3>
                        <p className="truncate text-xs text-ink/60">{p.city}, {p.state} · {p.tourismCategory}</p>
                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-xs text-ink/80">
                          <span className="font-semibold text-brand-dark">{p.distanceKm.toFixed(1)} km (~{p.estimatedDriveMins} min)</span>
                          <span className="inline-flex items-center gap-0.5"><Star className="size-3.5 fill-gold text-gold" /> {p.verifiedRating.toFixed(1)}</span>
                          <span>{p.entryFeeInr ? inr(p.entryFeeInr) : 'Free / unlisted'}</span>
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={disabled}
                            onClick={(e) => {
                              e.stopPropagation();
                              onAddPlace(p.name);
                            }}
                            className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand hover:text-white disabled:opacity-40"
                          >
                            <Plus className="size-3" /> Add to plan
                          </button>
                          <a
                            href={p.directionsUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand underline"
                          >
                            Route <ExternalLink className="size-3" />
                          </a>
                        </div>
                      </div>
                    </article>
                  );
                })
              )
            )}

            {tab === 'hotels' && (
              <>
                {hotels.length === 0 ? (
                  <p className="rounded-xl bg-[#F4F2EB] p-4 text-sm text-ink/70">
                    No hotels returned from live OpenStreetMap lookup right now. Use the live booking links below to browse stays near {anchor.name}.
                  </p>
                ) : (
                  hotels.map((h) => {
                    const focused = selectedId === h.id;
                    return (
                      <article
                        key={h.id}
                        onClick={() => setSelectedId(h.id)}
                        className={`cursor-pointer rounded-2xl border p-3.5 transition ${
                          focused ? 'border-[#1D4ED8] bg-blue-50/70 shadow-sm' : 'border-brand/10 bg-white hover:border-blue-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-bold text-ink">{h.name}</h3>
                            <p className="text-xs text-ink/60">
                              {h.category}
                              {h.stars ? ` · ${h.stars}★` : ''}
                              {h.address ? ` · ${h.address}` : ''}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-blue-50 px-2.5 py-0.5 text-[11px] font-bold text-blue-900">
                            {h.distanceKm.toFixed(1)} km
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-ink/70">
                          ~{h.estimatedDriveMins} min drive from {anchor.name}
                          {h.phone ? (
                            <span className="ml-2 inline-flex items-center gap-1">
                              <Phone className="size-3" /> {h.phone}
                            </span>
                          ) : null}
                        </p>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          {h.bookingUrl && (
                            <a
                              href={h.bookingUrl}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex items-center gap-1 rounded-full bg-[#1D4ED8] px-3 py-1 text-[11px] font-semibold text-white hover:bg-blue-800"
                            >
                              Check prices &amp; book <ExternalLink className="size-3" />
                            </a>
                          )}
                          <a
                            href={h.directionsUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 rounded-full border border-brand/25 px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-brand-soft"
                          >
                            Directions <ExternalLink className="size-3" />
                          </a>
                          {h.website && (
                            <a
                              href={h.website}
                              target="_blank"
                              rel="noreferrer"
                              onClick={(e) => e.stopPropagation()}
                              className="text-[11px] font-semibold text-ink/70 underline"
                            >
                              Website
                            </a>
                          )}
                        </div>
                      </article>
                    );
                  })
                )}
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  <a href={data.searchLinks.hotelsBooking} target="_blank" rel="noreferrer" className="font-semibold text-[#1D4ED8] underline">
                    More hotels on Booking.com →
                  </a>
                  <a href={data.searchLinks.hotelsGoogleMaps} target="_blank" rel="noreferrer" className="font-semibold text-brand underline">
                    Browse on Google Maps →
                  </a>
                </div>
              </>
            )}

            {tab === 'restaurants' && (
              <>
                {restaurants.length === 0 ? (
                  <p className="rounded-xl bg-[#F4F2EB] p-4 text-sm text-ink/70">
                    No restaurants returned from live OpenStreetMap lookup right now. Search directly on Google Maps below.
                  </p>
                ) : (
                  restaurants.map((r) => {
                    const focused = selectedId === r.id;
                    return (
                      <article
                        key={r.id}
                        onClick={() => setSelectedId(r.id)}
                        className={`cursor-pointer rounded-2xl border p-3.5 transition ${
                          focused ? 'border-[#B45309] bg-amber-50/70 shadow-sm' : 'border-brand/10 bg-white hover:border-amber-300'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h3 className="truncate text-sm font-bold text-ink">{r.name}</h3>
                            <p className="text-xs text-ink/60">
                              {r.category}
                              {r.cuisine ? ` · ${r.cuisine}` : ''}
                              {r.address ? ` · ${r.address}` : ''}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
                            {r.distanceKm.toFixed(1)} km
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-ink/70">
                          ~{r.estimatedDriveMins} min drive from {anchor.name}
                          {r.openingHours ? ` · Hours: ${r.openingHours}` : ''}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <a
                            href={r.directionsUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="inline-flex items-center gap-1 rounded-full bg-earth px-3 py-1 text-[11px] font-semibold text-white hover:bg-amber-900"
                          >
                            Route &amp; directions <ExternalLink className="size-3" />
                          </a>
                          <a
                            href={r.mapsUrl}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="text-[11px] font-semibold text-brand underline"
                          >
                            Reviews &amp; photos on Maps
                          </a>
                        </div>
                      </article>
                    );
                  })
                )}
                <div className="pt-1 text-xs">
                  <a href={data.searchLinks.restaurantsGoogleMaps} target="_blank" rel="noreferrer" className="font-semibold text-earth underline">
                    Browse more famous restaurants on Google Maps →
                  </a>
                </div>
              </>
            )}
          </div>

          {/* Interactive Distance & Route Map */}
          <div className="space-y-2.5">
            <Suspense fallback={<Spinner label="Loading nearby map…" />}>
              <NearbyExplorerMap
                anchor={data.anchor}
                markers={markers}
                selectedId={selectedId}
                onSelect={setSelectedId}
              />
            </Suspense>
            {activeMarker && activeDirectionsUrl ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-brand-soft px-3.5 py-2.5 text-xs">
                <span>
                  <strong>{activeMarker.name}</strong> · {activeMarker.distanceKm.toFixed(1)} km (~{activeMarker.estimatedDriveMins} min from {data.anchor.name})
                </span>
                <a href={activeDirectionsUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-bold text-brand underline">
                  Open route <ExternalLink className="size-3.5" />
                </a>
              </div>
            ) : (
              <p className="text-xs text-ink/60">
                Click any {tab === 'places' ? 'place' : tab === 'hotels' ? 'hotel' : 'restaurant'} card or map pin to see its distance and route line from {data.anchor.name}.
              </p>
            )}
            <p className="text-[11px] text-ink/50">
              Source: {data.source}. Hotel availability and live room prices are checked on external booking sites.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

function ModifyTripPanel({
  city,
  currentDays,
  currentHours,
  currentBudget,
  scheduledNames,
  busy,
  onRegenerate,
}: {
  city: string;
  currentDays: number;
  currentHours: number;
  currentBudget: number;
  scheduledNames: string[];
  busy: boolean;
  onRegenerate: (opts: {
    tripDays: number;
    availableHours: number;
    budgetInr: number;
    addPlaces: string[];
  }) => void;
}) {
  const [days, setDays] = useState(currentDays);
  const [hours, setHours] = useState(currentHours);
  const [budget, setBudget] = useState(currentBudget);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    setDays(currentDays);
    setHours(currentHours);
    setBudget(currentBudget);
  }, [currentDays, currentHours, currentBudget]);

  const { data, loading } = useAsync(
    () => api<{ places: PlaceRecord[] }>(`/api/places?city=${encodeURIComponent(city)}`),
    [city]
  );

  const scheduledSet = new Set(scheduledNames.map((n) => n.toLowerCase()));
  const q = search.trim().toLowerCase();
  const candidates = (data?.places ?? [])
    .filter((p) => !scheduledSet.has(p.name.toLowerCase()))
    .filter((p) => !q || p.name.toLowerCase().includes(q) || p.tourismCategory.toLowerCase().includes(q))
    .sort((a, b) => (b.popularityScore ?? 0) - (a.popularityScore ?? 0))
    .slice(0, 12);

  const togglePlace = (name: string) =>
    setSelected((prev) =>
      prev.includes(name) ? prev.filter((x) => x !== name) : [...prev, name].slice(-10)
    );

  const changed =
    days !== currentDays ||
    hours !== currentHours ||
    budget !== currentBudget ||
    selected.length > 0;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {/* Trip Days Stepper */}
        <div className="rounded-xl border border-brand/15 bg-white p-3">
          <span className="block text-xs font-semibold text-ink/65">Number of days</span>
          <div className="mt-1.5 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy || days <= 1}
              onClick={() => setDays((d) => Math.max(1, d - 1))}
              aria-label="Decrease days"
              className="flex size-8 items-center justify-center rounded-full border border-brand/25 text-brand hover:bg-brand-soft disabled:opacity-40"
            >
              <Minus className="size-4" />
            </button>
            <span className="font-display text-lg font-bold tabular-nums">{days} {days === 1 ? 'Day' : 'Days'}</span>
            <button
              type="button"
              disabled={busy || days >= 14}
              onClick={() => setDays((d) => Math.min(14, d + 1))}
              aria-label="Increase days"
              className="flex size-8 items-center justify-center rounded-full border border-brand/25 text-brand hover:bg-brand-soft disabled:opacity-40"
            >
              <Plus className="size-4" />
            </button>
          </div>
        </div>

        {/* Hours per Day */}
        <label className="rounded-xl border border-brand/15 bg-white p-3">
          <span className="block text-xs font-semibold text-ink/65">Hours per day</span>
          <input
            type="number"
            min={2}
            max={14}
            step={0.5}
            disabled={busy}
            value={hours}
            onChange={(e) => setHours(Math.min(14, Math.max(2, Number(e.target.value) || 2)))}
            className="input mt-1 !py-1.5 !text-sm font-semibold"
          />
        </label>

        {/* Budget per Day */}
        <label className="rounded-xl border border-brand/15 bg-white p-3">
          <span className="block text-xs font-semibold text-ink/65">Budget / day (₹)</span>
          <input
            type="number"
            min={200}
            max={200000}
            step={100}
            disabled={busy}
            value={budget}
            onChange={(e) => setBudget(Math.min(200000, Math.max(200, Number(e.target.value) || 200)))}
            className="input mt-1 !py-1.5 !text-sm font-semibold"
          />
        </label>
      </div>

      {/* Multi-place selector */}
      <div className="rounded-xl border border-brand/15 bg-white p-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-brand-dark">
            Add more places to visit in {city}
          </span>
          <span className="text-[11px] text-ink/55">{selected.length} selected (max 10)</span>
        </div>

        {selected.length > 0 && (
          <div className="mb-2.5 flex flex-wrap gap-1.5">
            {selected.map((name) => (
              <span
                key={name}
                className="inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-1 text-xs font-semibold text-white"
              >
                {name}
                <button
                  type="button"
                  onClick={() => togglePlace(name)}
                  aria-label={`Remove ${name} from selection`}
                  className="rounded-full p-0.5 hover:bg-white/20"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="relative mb-2.5">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink/45" aria-hidden />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search places in ${city}…`}
            aria-label={`Search additional places in ${city}`}
            className="input !pl-9 !py-1.5 !text-sm"
          />
        </div>

        {loading ? (
          <p className="py-2 text-xs text-ink/60">Loading verified places…</p>
        ) : candidates.length === 0 ? (
          <p className="py-2 text-xs text-ink/60">No additional matching places found for {city}.</p>
        ) : (
          <div className="grid max-h-48 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
            {candidates.map((p) => {
              const checked = selected.includes(p.name);
              return (
                <button
                  key={p.id}
                  type="button"
                  disabled={busy}
                  aria-pressed={checked}
                  onClick={() => togglePlace(p.name)}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-xs transition ${
                    checked
                      ? 'border-brand bg-brand-soft font-semibold text-brand-dark'
                      : 'border-brand/10 bg-[#FAF9F5] text-ink/80 hover:border-brand/30'
                  }`}
                >
                  <span className="min-w-0 truncate">
                    <span className="block truncate">{p.name}</span>
                    <span className="text-[10px] font-normal text-ink/55">
                      {p.verifiedRating.toFixed(1)}★ · {p.entryFeeInr ? inr(p.entryFeeInr) : 'Free'} · ~{p.estimatedVisitMins}m
                    </span>
                  </span>
                  <span className={`flex size-5 shrink-0 items-center justify-center rounded-full ${checked ? 'bg-brand text-white' : 'border border-brand/30 text-brand'}`}>
                    {checked ? <CheckCircle2 className="size-3.5" /> : <Plus className="size-3" />}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink/60">
          Regenerating re-runs the route optimizer with your updated days, time, budget, and added stops.
        </p>
        <Button
          disabled={busy || !changed}
          busy={busy}
          onClick={() => {
            onRegenerate({ tripDays: days, availableHours: hours, budgetInr: budget, addPlaces: selected });
            setSelected([]);
          }}
        >
          <RefreshCw className="size-4" aria-hidden />
          Update &amp; Regenerate Plan
        </Button>
      </div>
    </div>
  );
}

const REVIEWED_KEY = 'eb_reviewed_trips';

function loadReviewedIds(): Set<number> {
  try {
    const raw = localStorage.getItem(REVIEWED_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((n): n is number => typeof n === 'number') : []);
  } catch {
    return new Set();
  }
}

function markReviewedId(id: number) {
  try {
    const set = loadReviewedIds();
    set.add(id);
    localStorage.setItem(REVIEWED_KEY, JSON.stringify(Array.from(set).slice(-100)));
  } catch { /* ignore storage errors */ }
}

function TripReviewForm({
  itineraryId,
  stops,
  city,
  user,
  onRequireSignIn,
  onSubmitted,
}: {
  itineraryId: number;
  stops: PlannedStop[];
  city: string;
  user: User | null;
  onRequireSignIn: (reason?: string) => void;
  onSubmitted: () => void;
}) {
  const [rating, setRating] = useState(5);
  const [hoverRating, setHoverRating] = useState(0);
  const [placeId, setPlaceId] = useState<string>(''); // '' = overall trip plan
  const [actualWaitMins, setActualWaitMins] = useState('');
  const [crowdExperienced, setCrowdExperienced] = useState('');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireSignIn('Please sign in with Google to submit your trip review.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await post('/api/travel/feedback', {
        itineraryId,
        placeId: placeId ? Number(placeId) : null,
        rating,
        actualWaitMins: actualWaitMins === '' ? null : Number(actualWaitMins),
        crowdExperienced: crowdExperienced || null,
        comment: comment.trim(),
        visited: true,
      });
      markReviewedId(itineraryId);
      onSubmitted();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        onRequireSignIn('Please sign in with Google to submit your trip review.');
      } else {
        setError((err as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="space-y-3" onSubmit={handleSubmit}>
      <div>
        <span className="mb-1 block text-xs font-semibold text-ink/75">
          How useful is your {city} trip plan?
        </span>
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Trip rating">
          {[1, 2, 3, 4, 5].map((star) => {
            const filled = star <= (hoverRating || rating);
            return (
              <button
                key={star}
                type="button"
                role="radio"
                aria-checked={rating === star}
                aria-label={`${star} star${star === 1 ? '' : 's'}`}
                onMouseEnter={() => setHoverRating(star)}
                onMouseLeave={() => setHoverRating(0)}
                onClick={() => setRating(star)}
                className="rounded-full p-1 transition hover:scale-110"
              >
                <Star className={`size-6 ${filled ? 'fill-gold text-gold' : 'text-ink/25'}`} />
              </button>
            );
          })}
          <span className="ml-2 text-sm font-bold text-brand-dark">{rating} / 5</span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <label className="sm:col-span-1">
          <span className="mb-1 block text-xs font-semibold text-ink/75">Review target</span>
          <select className="input !py-1.5 !text-sm" value={placeId} onChange={(e) => setPlaceId(e.target.value)}>
            <option value="">Overall trip plan</option>
            {stops.map((s) => (
              <option key={s.placeId} value={String(s.placeId)}>{s.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-ink/75">Wait time (mins, optional)</span>
          <input
            type="number"
            min={0}
            max={240}
            placeholder="e.g. 20"
            value={actualWaitMins}
            onChange={(e) => setActualWaitMins(e.target.value)}
            className="input !py-1.5 !text-sm"
          />
        </label>
        <label>
          <span className="mb-1 block text-xs font-semibold text-ink/75">Crowd level (optional)</span>
          <select className="input !py-1.5 !text-sm" value={crowdExperienced} onChange={(e) => setCrowdExperienced(e.target.value)}>
            <option value="">Not sure</option>
            <option value="Low">Low</option>
            <option value="Moderate">Moderate</option>
            <option value="High">High</option>
            <option value="Very High">Very High</option>
          </select>
        </label>
      </div>

      <label className="block">
        <span className="mb-1 block text-xs font-semibold text-ink/75">Your review</span>
        <textarea
          required
          minLength={2}
          maxLength={1000}
          rows={3}
          placeholder={`Share what you liked or what could be improved in your ${city} plan…`}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          className="input !text-sm"
        />
      </label>

      {error && <ErrorBox message={error} />}

      <div className="flex flex-wrap items-center justify-between gap-2">
        {!user ? (
          <Button variant="outline" onClick={() => onRequireSignIn('Please sign in with Google to submit your trip review.')}>
            <LogIn className="size-4" aria-hidden /> Sign in to submit review
          </Button>
        ) : (
          <Button type="submit" busy={busy}>
            <MessageSquareHeart className="size-4" aria-hidden /> Submit Review
          </Button>
        )}
        <span className="text-[11px] text-ink/55">
          Saved to your account &amp; improves future crowd/wait estimates.
        </span>
      </div>
    </form>
  );
}

export default function ResultsPage({ itinerary, previous, user, onRequireSignIn, onChange, onEdit }: {
  itinerary: Itinerary | null;
  previous: Itinerary | null;
  user: User | null;
  onRequireSignIn: (reason?: string) => void;
  onChange: (next: Itinerary, keepUndo?: boolean) => void;
  onEdit: () => void;
}) {
  const [day, setDay] = useState(0);
  const [mapScope, setMapScope] = useState<'day' | 'all'>('day');
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [reviewSubmitted, setReviewSubmitted] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const modifyRef = useRef<HTMLElement>(null);

  // Prompt once for a review after generating a fresh editable plan (when signed in)
  useEffect(() => {
    if (!itinerary || itinerary.readOnly || !user) return;
    const seen = loadReviewedIds();
    if (!seen.has(itinerary.itineraryId)) {
      setReviewSubmitted(false);
      const timer = setTimeout(() => setReviewModalOpen(true), 1200);
      return () => clearTimeout(timer);
    }
    setReviewSubmitted(true);
  }, [itinerary?.itineraryId, itinerary?.readOnly, user?.uid]);

  if (!itinerary) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Empty title="No itinerary yet">
          <p className="mb-4">Generate a personalized, crowd-aware route across India to see your day-wise schedule, map, and budget breakdown.</p>
          <Link to="/plan" variant="primary">Plan your trip</Link>
        </Empty>
      </div>
    );
  }

  const days: MultiDayPlanEntry[] | null = itinerary.multiDayPlans?.length ? itinerary.multiDayPlans : null;
  const activeDayIndex = days ? Math.min(day, days.length - 1) : 0;
  const current = days?.[activeDayIndex];
  const route = current?.route ?? itinerary.selectedRoute;
  const weather = current ? current.weather : itinerary.weatherForecast;
  const validation = current?.validation ?? itinerary.validation;
  const rationale = current?.decisionRationale ?? itinerary.decisionRationale;
  const profile = itinerary.profile;
  const budget = itinerary.budgetBreakdown;

  const origin = {
    lat: current?.dayOriginLat ?? route.effectiveOriginLat ?? profile.startLat,
    lng: current?.dayOriginLng ?? route.effectiveOriginLng ?? profile.startLng,
    name: current?.dayOriginName ?? route.effectiveOriginName ?? profile.startingLocation,
  };

  const allStops = days ? days.flatMap((d) => d.route.stops) : route.stops;
  const allCities = Array.from(
    new Set(
      (days ? days.map((d) => d.destinationCity ?? d.route.stops[0]?.city ?? profile.city) : [profile.city]).filter(Boolean)
    )
  );
  const dayCount = days?.length ?? 1;
  const nightCount = Math.max(0, dayCount - 1);
  const totalDistanceKm = days
    ? days.reduce((sum, d) => sum + tripDistanceKm(d.route.stops, d.route.returnDistanceKm) + (d.transferFromPrevious?.distanceKm ?? 0), 0)
    : tripDistanceKm(route.stops, route.returnDistanceKm);
  const totalEstimatedCost = budget?.totalEstimatedInr ?? (days
    ? days.reduce((sum, d) => sum + d.route.estimatedBudgetInr, 0)
    : route.estimatedBudgetInr);
  const heroThumb = route.stops.find((s) => s.imageUrl)?.imageUrl ?? allStops.find((s) => s.imageUrl)?.imageUrl ?? null;
  const mapStops = mapScope === 'all' && days ? allStops : route.stops;
  const mapOrigin = mapScope === 'all' && days
    ? {
        lat: days[0].dayOriginLat ?? profile.startLat,
        lng: days[0].dayOriginLng ?? profile.startLng,
        name: days[0].dayOriginName ?? profile.startingLocation,
      }
    : origin;

  const editable = !itinerary.readOnly;
  const activeCity = current?.destinationCity ?? profile.city;

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        onRequireSignIn('Please sign in with Google to update or save your trip plan.');
      } else {
        setError((e as Error).message);
      }
    } finally {
      setBusy('');
    }
  };

  const modify = (action: ReplanAction, extra: Parameters<typeof replan>[2], done: string) => {
    if (!user) {
      onRequireSignIn('Please sign in with Google to modify and regenerate your itinerary.');
      return;
    }
    return run(action, async () => {
      onChange(await replan(itinerary, action, extra), true);
      setNotice(done);
    });
  };

  const regenerateWithChanges = (opts: {
    tripDays: number;
    availableHours: number;
    budgetInr: number;
    addPlaces: string[];
  }) => {
    if (!user) {
      onRequireSignIn('Please sign in with Google to modify and regenerate your itinerary.');
      return;
    }
    return run('regenerate', async () => {
      const mergedPreferred = Array.from(
        new Set([...(profile.preferredAttractions ?? []), ...opts.addPlaces])
      );
      const next = await generateItinerary(
        {
          ...profile,
          tripDays: opts.tripDays,
          availableHours: opts.availableHours,
          budgetInr: opts.budgetInr,
          preferredAttractions: mergedPreferred,
        },
        itinerary.itineraryId
      );
      onChange(next, true);
      setDay(0);
      setNotice(
        `Plan regenerated for ${opts.tripDays} day${opts.tripDays === 1 ? '' : 's'}${
          opts.addPlaces.length ? ` with ${opts.addPlaces.length} added place${opts.addPlaces.length === 1 ? '' : 's'}` : ''
        }.`
      );
    });
  };

  const save = () => run('save', async () => {
    await post(`/api/travel/itineraries/${itinerary.itineraryId}/save`);
    onChange({ ...itinerary, savedByUser: true });
    setNotice('Saved. Find it under My Trips.');
  });

  const share = () => run('share', async () => {
    const { shareToken } = await post<{ shareToken: string }>(`/api/travel/itineraries/${itinerary.itineraryId}/share`);
    const link = `${window.location.origin}/trip?share=${shareToken}`;
    try {
      await navigator.clipboard.writeText(link);
      setNotice(`Share link copied: ${link}`);
    } catch {
      setNotice(`Copy this share link: ${link}`);
    }
    onChange({ ...itinerary, shareToken, savedByUser: true });
  });

  const undo = () => previous && run('undo', async () => {
    onChange(await generateItinerary(previous.profile, itinerary.itineraryId), false);
    setNotice('Previous plan restored.');
  });

  const summaryRows = days ?? [
    {
      dayNumber: 1,
      travelDate: profile.travelDate,
      dayLabel: `Day 1`,
      destinationCity: profile.city,
      route,
      weather: itinerary.weatherForecast ?? null,
      validation: itinerary.validation,
      decisionRationale: itinerary.decisionRationale,
    } as MultiDayPlanEntry,
  ];

  const budgetRows = budget
    ? [
        { label: 'Entry tickets', value: budget.entryTicketsInr, Icon: CheckCircle2 },
        { label: 'Local transport', value: budget.localTransportInr, Icon: Navigation },
        { label: 'Meals & water', value: budget.mealsAndWaterInr, Icon: Utensils },
        { label: '10% buffer', value: budget.contingencyBufferInr, Icon: Wallet },
      ]
    : [];

  return (
    <div className="mx-auto max-w-[1320px] px-4 pt-4 sm:px-6">
      {/* Compact Hero Banner matching the Explore Barath theme */}
      <section className="relative mb-5 overflow-hidden rounded-3xl bg-brand-dark text-white shadow-md print:hidden">
        <img
          src="/images/hero_explore_barath_1797661435258.jpg"
          alt=""
          className="absolute inset-0 size-full object-cover opacity-55"
        />
        <div className="relative flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-brand-dark/85 via-brand-dark/55 to-transparent px-6 py-6 sm:px-8 sm:py-8">
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-4xl">
              Your Smart Travel Companion
            </h1>
            <p className="mt-1 text-sm font-medium tracking-wide text-white/90 sm:text-base">
              Plan &nbsp;•&nbsp; Explore &nbsp;•&nbsp; Experience
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {editable ? (
              <>
                <Button variant="light" onClick={save} busy={busy === 'save'} disabled={itinerary.savedByUser}>
                  {itinerary.savedByUser ? 'Saved' : 'Save trip'}
                </Button>
                <Button variant="outline" className="!border-white/50 !bg-white/10 !text-white hover:!bg-white/20" onClick={share} busy={busy === 'share'}>
                  <Share2 className="size-4" aria-hidden /> Share
                </Button>
                <Button variant="outline" className="!border-white/50 !bg-white/10 !text-white hover:!bg-white/20" onClick={onEdit}>
                  Edit details
                </Button>
              </>
            ) : (
              <span className="rounded-full bg-white/90 px-4 py-2 text-xs font-bold text-brand-dark">
                Shared trip · view only
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Alerts / status feedback */}
      <div aria-live="polite" className="mb-4 space-y-2">
        {itinerary.warningMessage && (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
            {itinerary.warningMessage}
          </p>
        )}
        {notice && (
          <p className="break-all rounded-2xl border border-brand/20 bg-brand-soft p-3 text-sm font-medium text-brand-dark">
            {notice}
          </p>
        )}
        {error && <ErrorBox message={error} />}
      </div>

      {/* Main 2-column dashboard matching mockup */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(320px,0.9fr)]">
        {/* LEFT COLUMN: Trip Overview + Day-Wise Timeline + Detailed Travel Timings */}
        <div className="space-y-5">
          {/* Your Trip Plan Card */}
          <section className="card !p-5 sm:!p-6" aria-label="Your Trip Plan">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="flex items-center gap-2.5 text-2xl font-bold text-ink">
                <CalendarDays className="size-6 text-brand" aria-hidden />
                Your Trip Plan
              </h2>
              <div className="flex flex-wrap gap-2 print:hidden">
                {editable && (
                  <Button
                    variant="outline"
                    onClick={() => modifyRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                  >
                    <RefreshCw className="size-4" aria-hidden /> Modify Days / Places
                  </Button>
                )}
                <Button variant="outline" onClick={() => window.print()}>
                  <Download className="size-4" aria-hidden /> Download Itinerary
                </Button>
              </div>
            </div>

            {/* Personalized Trip Overview Strip */}
            <div className="flex flex-col gap-4 rounded-2xl border border-brand/10 bg-[#F4F2EB] p-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-4">
                <Cover
                  src={heroThumb}
                  name={profile.city}
                  category={allStops[0]?.category ?? 'India'}
                  className="h-20 w-28 shrink-0 rounded-xl shadow-sm"
                />
                <div className="min-w-0">
                  <h3 className="text-xl font-bold leading-tight text-brand-dark">
                    {allCities.length > 1 ? `${allCities[0]} Circuit Tour` : `${profile.city} Explorer`}
                  </h3>
                  <p className="mt-1 flex flex-wrap items-center gap-1 text-sm text-ink/75">
                    <MapPin className="size-4 shrink-0 text-brand" aria-hidden />
                    <span>{allCities.join(' → ')}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-ink/60">
                    Starting from {origin.name} · {TRANSPORT_LABELS[profile.transportMode]}
                    {profile.travellers && profile.travellers > 1 ? ` · ${profile.travellers} travellers` : ''}
                  </p>
                </div>
              </div>
              <div className="shrink-0 rounded-2xl bg-brand-soft px-4 py-2.5 text-center sm:text-right">
                <p className="inline-flex items-center gap-1.5 text-sm font-bold text-brand-dark">
                  <Clock className="size-4" aria-hidden />
                  {dayCount === 1
                    ? `1 Day · ${duration(route.totalJourneyMins)}`
                    : `${dayCount} Days · ${nightCount} Night${nightCount === 1 ? '' : 's'}`}
                </p>
                <p className="mt-0.5 text-xs text-ink/70">
                  {prettyDate(profile.travelDate)}
                  {weather ? ` · ${Math.round(weather.tempMinC)}–${Math.round(weather.tempMaxC)}°C` : ''}
                </p>
              </div>
            </div>

            {/* Day-Wise Timeline Schedule */}
            <div className="mt-6">
              <div className="relative space-y-5">
                {summaryRows.map((entry, idx) => {
                  const isSelected = idx === activeDayIndex;
                  const isLast = idx === summaryRows.length - 1;
                  const dayCity = entry.destinationCity ?? entry.route.stops[0]?.city ?? profile.city;
                  const dayThumb = entry.route.stops.find((s) => s.imageUrl)?.imageUrl ?? null;

                  return (
                    <div
                      key={entry.dayNumber}
                      className={`group relative grid grid-cols-1 gap-3 rounded-2xl border p-3.5 transition sm:grid-cols-[88px_124px_minmax(0,1fr)_auto] sm:items-center ${
                        isSelected
                          ? 'border-brand/40 bg-brand-soft/45 shadow-sm'
                          : 'border-brand/10 bg-white hover:border-brand/25'
                      }`}
                    >
                      {/* Day pill + timeline dot */}
                      <button
                        type="button"
                        onClick={() => setDay(idx)}
                        aria-pressed={isSelected}
                        className="flex flex-row items-center gap-2 text-left sm:flex-col sm:items-center sm:gap-1"
                      >
                        <span
                          className={`inline-flex flex-col items-center rounded-xl px-3 py-1.5 text-xs font-bold leading-tight ${
                            isSelected ? 'bg-brand text-white' : 'bg-brand-soft text-brand-dark'
                          }`}
                        >
                          <span>Day {entry.dayNumber}</span>
                          <span className={`font-normal ${isSelected ? 'text-white/85' : 'text-ink/65'}`}>
                            {shortDate(entry.travelDate)}
                          </span>
                        </span>
                        <span
                          aria-hidden
                          className={`hidden size-3 rounded-full border-2 border-white shadow sm:block ${
                            isSelected ? 'bg-brand' : 'bg-[#63A86E]'
                          }`}
                        />
                      </button>

                      {/* Day Destination Image */}
                      <Cover
                        src={dayThumb}
                        name={dayCity}
                        category={entry.route.stops[0]?.category ?? dayCity}
                        className="h-24 w-full rounded-xl object-cover sm:h-20 sm:w-[124px]"
                      />

                      {/* Day Title & Stop Checklist */}
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => setDay(idx)}
                          className="text-left"
                        >
                          <h3 className="text-base font-bold text-ink group-hover:text-brand">
                            {dayCity} — {entry.route.stops.length} Stop{entry.route.stops.length === 1 ? '' : 's'}
                          </h3>
                        </button>
                        <ul className="mt-1.5 space-y-1 text-sm text-ink/80">
                          {entry.route.stops.slice(0, 4).map((s) => (
                            <li key={s.placeId} className="flex items-start gap-1.5">
                              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#529B5E]" aria-hidden />
                              <span className="min-w-0 truncate">
                                <strong className="font-semibold">{s.name}</strong>{' '}
                                <span className="text-xs text-ink/55">({s.arrivalTime}–{s.departureTime})</span>
                              </span>
                            </li>
                          ))}
                          {entry.route.stops.length > 4 && (
                            <li className="pl-5 text-xs text-ink/60">
                              + {entry.route.stops.length - 4} more stop{entry.route.stops.length - 4 === 1 ? '' : 's'} below
                            </li>
                          )}
                        </ul>
                        {entry.transferFromPrevious && (
                          <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-sand px-2.5 py-0.5 text-xs text-earth">
                            <Route className="size-3" aria-hidden />
                            Transfer from {entry.transferFromPrevious.fromCity}: ~{Math.round(entry.transferFromPrevious.distanceKm)} km ({entry.transferFromPrevious.estimatedTransitLabel})
                          </p>
                        )}
                      </div>

                      {/* Accommodation / Return Badge */}
                      <div className="flex shrink-0 items-center sm:flex-col sm:items-end">
                        {isLast ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#ECE7DC] px-3 py-1.5 text-xs font-semibold text-ink/80">
                            <Plane className="size-3.5 text-earth" aria-hidden />
                            Return · {entry.route.returnArrivalTime}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 rounded-full bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand-dark">
                            <BedDouble className="size-3.5 text-brand" aria-hidden />
                            Stay: {dayCity}
                          </span>
                        )}
                        <span className="ml-2 text-xs text-ink/55 sm:ml-0 sm:mt-1.5">
                          {tripDistanceKm(entry.route.stops, entry.route.returnDistanceKm).toFixed(1)} km · {inr(entry.route.estimatedBudgetInr)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-3 text-xs text-ink/55">
                <BedDouble className="mr-1 inline size-3.5 text-brand" aria-hidden />
                <strong>Accommodation note:</strong> Suggested overnight stay areas follow each day&apos;s final hub city. Hotel bookings and intercity fares are not included in the budget estimate below.
              </p>
            </div>
          </section>

          {/* Detailed Travel Timings for Selected Day */}
          <section className="card !p-5 sm:!p-6" aria-label="Travel timings and stop details">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-xl font-bold">
                  {days ? `Day ${current?.dayNumber} Travel Timings — ${activeCity}` : `Detailed Travel Timings — ${activeCity}`}
                </h2>
                <p className="text-sm text-ink/60">
                  Leave {origin.name} at <strong>{profile.startTime}</strong> · Return by <strong>{route.returnArrivalTime}</strong> · Total {duration(route.totalJourneyMins)}
                </p>
              </div>
              {days && (
                <div className="flex flex-wrap gap-1.5 print:hidden" role="group" aria-label="Select day details">
                  {days.map((d, i) => (
                    <button
                      key={d.dayNumber}
                      type="button"
                      aria-pressed={i === activeDayIndex}
                      className={`chip !px-3 !py-1 !text-xs ${i === activeDayIndex ? 'chip-on' : ''}`}
                      onClick={() => setDay(i)}
                    >
                      Day {d.dayNumber}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ol className="space-y-3">
              <li className="flex items-center gap-3 rounded-xl bg-[#F3EFE6] px-4 py-2.5 text-sm">
                <span className="map-pin map-pin-start shrink-0">S</span>
                <span>
                  <strong>{profile.startTime}</strong> · Depart from <strong>{origin.name}</strong>
                </span>
              </li>
              {route.stops.map((s, i) => (
                <li key={s.placeId} className="rounded-2xl border border-brand/10 bg-white p-3.5 shadow-sm">
                  <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-ink/55">
                    <Navigation className="size-3 text-brand" aria-hidden />
                    {duration(s.travelFromPrevMins)} ({s.distanceFromPrevKm.toFixed(1)} km) from {i ? route.stops[i - 1].name : origin.name}
                  </p>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                    <div className="flex items-start gap-3 sm:w-auto">
                      <span className="map-pin shrink-0">{i + 1}</span>
                      <Cover
                        src={s.imageUrl}
                        name={s.name}
                        category={s.category}
                        className="h-20 w-28 shrink-0 rounded-xl"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <h3 className="font-bold leading-snug">{s.name}</h3>
                          <p className="text-sm font-semibold text-brand">
                            {s.arrivalTime} – {s.departureTime} · {duration(s.visitDurationMins)}
                          </p>
                        </div>
                        {editable && (
                          <button
                            type="button"
                            className="rounded-full p-2 text-ink/45 transition hover:bg-red-50 hover:text-red-700 disabled:opacity-40 print:hidden"
                            aria-label={`Remove ${s.name}`}
                            title="Remove stop"
                            disabled={!!busy}
                            onClick={() => modify('remove_attraction', { targetAttraction: s.name }, `${s.name} removed.`)}
                          >
                            <Trash2 className="size-4" />
                          </button>
                        )}
                      </div>
                      <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-sm text-ink/80">
                        <span><strong>{s.crowdLevel}</strong> crowd · ~{s.estimatedWaitMins} min wait</span>
                        <span>{s.entryFeeInr ? `${inr(s.entryFeeInr)} entry` : 'No entry fee listed'}</span>
                        <span className="inline-flex items-center gap-0.5">
                          <Star className="size-3.5 fill-gold text-gold" aria-hidden />
                          {s.verifiedRating.toFixed(1)}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-ink/55">
                        Crowd: {crowdSource(s.crowdProvenanceTag)} · Hours: {s.openingHoursLabel}
                      </p>
                      {s.weatherSuitabilityNote && (
                        <p className="mt-1 text-xs font-medium text-earth">{s.weatherSuitabilityNote}</p>
                      )}
                    </div>
                  </div>
                </li>
              ))}
              <li className="flex items-center gap-3 rounded-xl bg-[#F3EFE6] px-4 py-2.5 text-sm">
                <span className="map-pin map-pin-start shrink-0">R</span>
                <span>
                  <strong>{route.returnArrivalTime}</strong> · Return to <strong>{origin.name}</strong> ({route.returnDistanceKm.toFixed(1)} km · {duration(route.returnTravelMins)})
                </span>
              </li>
            </ol>
          </section>

          {/* Adjust Days, Add Multiple Places & Replan Controls */}
          {editable && (
            <section ref={modifyRef} id="modify-trip" className="card space-y-5 print:hidden" aria-label="Modify days and add places">
              <div>
                <h2 className="flex items-center gap-2 text-xl font-bold">
                  <RefreshCw className="size-5 text-brand" aria-hidden />
                  Modify Days &amp; Add Places
                </h2>
                <p className="text-sm text-ink/60">
                  Change trip length, hours, budget, or pick more destinations — then regenerate your optimized route.
                </p>
              </div>

              <ModifyTripPanel
                city={activeCity}
                currentDays={dayCount}
                currentHours={profile.availableHours}
                currentBudget={profile.budgetInr}
                scheduledNames={allStops.map((s) => s.name)}
                busy={!!busy}
                onRegenerate={regenerateWithChanges}
              />

              <div className="border-t border-brand/10 pt-4">
                <p className="mb-2.5 text-xs font-bold uppercase tracking-wide text-ink/60">Quick adjustments</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" disabled={!!busy} busy={busy === 'avoid_crowds'} onClick={() => modify('avoid_crowds', {}, 'Re-planned to favour quieter places.')}>
                    Fewer crowds
                  </Button>
                  <Button variant="outline" disabled={!!busy} busy={busy === 'reduce_travel'} onClick={() => modify('reduce_travel', {}, 'Re-planned with less travel.')}>
                    Less travel
                  </Button>
                  <Button variant="outline" disabled={!!busy} busy={busy === 'weather_safe'} onClick={() => modify('weather_safe', {}, 'Re-planned with an 8:30 start.')}>
                    Start early
                  </Button>
                  <select
                    className="input !w-auto"
                    aria-label="Change transport"
                    disabled={!!busy}
                    value={profile.transportMode}
                    onChange={(e) => modify('change_transport', { newTransportMode: e.target.value }, 'Transport updated.')}
                  >
                    {(Object.keys(TRANSPORT_LABELS) as TransportMode[]).map((m) => (
                      <option key={m} value={m}>{TRANSPORT_LABELS[m]}</option>
                    ))}
                  </select>
                  <AddStop
                    city={activeCity}
                    exclude={allStops.map((s) => s.name)}
                    disabled={!!busy}
                    onAdd={(name) => modify('add_attraction', { targetAttraction: name }, `Re-planned to include ${name} if it fits your time and budget.`)}
                  />
                  {previous && (
                    <Button variant="ghost" busy={busy === 'undo'} disabled={!!busy} onClick={undo}>
                      Undo last change
                    </Button>
                  )}
                </div>
              </div>
              {busy && busy !== 'save' && busy !== 'share' && <Spinner label="Regenerating your optimized route…" />}
            </section>
          )}
        </div>

        {/* RIGHT COLUMN: Trip Route Map, Sage Trip Summary & Budget Breakdown, Weather, Why Explore Barath */}
        <aside className="space-y-5">
          {/* Trip Route Card */}
          <section className="card !p-5" aria-label="Optimized route map">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 text-xl font-bold">
                <MapPin className="size-5 text-brand" aria-hidden />
                Trip Route
              </h2>
              <button
                type="button"
                onClick={() => setMapModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-full border border-brand/25 bg-white px-3 py-1.5 text-xs font-semibold text-brand transition hover:bg-brand-soft print:hidden"
              >
                View Map <ArrowRight className="size-3.5" aria-hidden />
              </button>
            </div>
            {days && (
              <div className="mb-3 flex gap-1.5 print:hidden">
                <button
                  type="button"
                  className={`chip !px-3 !py-1 !text-xs ${mapScope === 'day' ? 'chip-on' : ''}`}
                  onClick={() => setMapScope('day')}
                >
                  Day {current?.dayNumber} route
                </button>
                <button
                  type="button"
                  className={`chip !px-3 !py-1 !text-xs ${mapScope === 'all' ? 'chip-on' : ''}`}
                  onClick={() => setMapScope('all')}
                >
                  Full trip ({allStops.length} stops)
                </button>
              </div>
            )}
            <Suspense fallback={<Spinner label="Loading map…" />}>
              <RouteMap origin={mapOrigin} stops={mapStops} />
            </Suspense>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <a
                href={mapsDirectionsUrl(origin, route.stops, profile.transportMode)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand underline"
              >
                Google Maps directions <ExternalLink className="size-3.5" aria-hidden />
              </a>
              <span className="text-[11px] text-ink/55">Times: {itinerary.routingSource}</span>
            </div>
          </section>

          {/* Soft Sage Trip Summary + Budget Breakdown Card */}
          <section className="card-sage !p-5" aria-label="Trip summary and budget breakdown">
            <h2 className="mb-3 flex items-center gap-2 text-xl font-bold text-brand-dark">
              <Route className="size-5 text-brand" aria-hidden />
              Trip Summary
            </h2>
            <dl className="space-y-2.5 text-sm">
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-ink/75">
                  <Navigation className="size-4 text-brand" aria-hidden /> Total Distance
                </dt>
                <dd className="font-bold tabular-nums text-ink">~ {totalDistanceKm.toFixed(1)} km</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-ink/75">
                  <Clock className="size-4 text-brand" aria-hidden /> Daily Travel Time
                </dt>
                <dd className="font-bold tabular-nums text-ink">{duration(route.totalJourneyMins)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-ink/75">
                  <IndianRupee className="size-4 text-brand" aria-hidden /> Estimated Cost
                </dt>
                <dd className="font-bold tabular-nums text-brand-dark">{inr(totalEstimatedCost)}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-ink/75">
                  <BedDouble className="size-4 text-brand" aria-hidden /> Stays Suggested
                </dt>
                <dd className="font-bold text-ink">
                  {nightCount === 0 ? 'Day trip (0 nights)' : `${nightCount} night${nightCount === 1 ? '' : 's'}`}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="flex items-center gap-2 text-ink/75">
                  <MapPin className="size-4 text-brand" aria-hidden /> Travel Mode
                </dt>
                <dd className="font-bold text-ink">{TRANSPORT_LABELS[profile.transportMode]}</dd>
              </div>
            </dl>

            {budget && (
              <div className="mt-4 border-t border-brand/15 pt-4">
                <h3 className="mb-2 text-sm font-bold text-brand-dark">
                  Budget Breakdown{days ? ' (whole trip)' : ''}
                </h3>
                <ul className="space-y-1.5 text-sm">
                  {budgetRows.map(({ label, value, Icon }) => (
                    <li key={label} className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 text-ink/75">
                        <Icon className="size-3.5 text-brand" aria-hidden /> {label}
                      </span>
                      <span className="tabular-nums font-medium">{inr(value)}</span>
                    </li>
                  ))}
                  <li className="mt-1 flex items-center justify-between border-t border-brand/20 pt-1.5 font-bold text-brand-dark">
                    <span>Total Estimated</span>
                    <span className="tabular-nums">{inr(budget.totalEstimatedInr)}</span>
                  </li>
                </ul>
                <p className={`mt-2 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                  budget.withinBudget
                    ? 'bg-white/80 text-brand-dark'
                    : 'bg-red-100 text-red-900'
                }`}>
                  {budget.withinBudget ? '✓ Within' : '⚠ Over'} your budget envelope of {inr(budget.budgetEnvelopeInr)}
                </p>
                <p className="mt-1.5 text-[11px] text-ink/60">
                  Estimates only. Hotels and intercity fares are not included.
                </p>
              </div>
            )}
          </section>

          {/* Weather Card */}
          <section className="card !p-5" aria-label="Weather forecast">
            <h2 className="mb-2 flex items-center gap-2 text-lg font-bold">
              <CloudSun className="size-5 text-earth" aria-hidden /> Weather Forecast
            </h2>
            {weather ? (
              <div className="space-y-1 text-sm">
                <p className="font-semibold text-ink">
                  {weather.conditionLabel} · {Math.round(weather.tempMinC)}–{Math.round(weather.tempMaxC)}°C
                </p>
                <p className="text-ink/75">
                  {weather.precipProbabilityMaxPct}% chance of rain · {weather.advisory}
                </p>
                <p className="text-xs text-ink/55">Source: {weather.source}</p>
              </div>
            ) : (
              <p className="text-sm text-ink/65">No forecast is available for this date right now.</p>
            )}
          </section>

          {/* Why Explore Barath? + AI Route Explanation */}
          <section className="card-warm !p-5" aria-label="Why Explore Barath">
            <h2 className="mb-2 flex items-center gap-2 text-lg font-bold text-ink">
              <Star className="size-5 fill-gold text-gold" aria-hidden />
              Why Explore Barath?
            </h2>
            <p className="mb-3 whitespace-pre-line text-sm text-ink/80">{rationale}</p>
            <ul className="space-y-1.5 text-sm text-ink/85">
              {[
                'Branch-and-Bound optimized timing',
                'Crowd & queue-aware stop ordering',
                'Verified Indian catalogue & hours',
                'Groq-explained route rationales',
              ].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <CheckCircle2 className="size-4 shrink-0 text-[#529B5E]" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>

          {/* Validation Checklist */}
          <details className="card !p-4">
            <summary className="flex cursor-pointer items-center gap-2 text-sm font-bold">
              {validation.valid
                ? <CheckCircle2 className="size-5 text-brand" aria-hidden />
                : <TriangleAlert className="size-5 text-red-700" aria-hidden />}
              {validation.valid ? 'Time, budget & opening hours checked' : 'This plan has validation issues'}
            </summary>
            <ul className="mt-3 space-y-2 text-sm">
              {validation.checks.map((c) => (
                <li key={c.rule}>
                  <strong>{c.passed ? '✓' : '✗'} {c.rule}</strong> — {c.detail}
                </li>
              ))}
            </ul>
          </details>
        </aside>
      </div>

      {/* Nearby Famous Places, Hotels to Stay, Famous Restaurants & Interactive Distance Map */}
      <NearbyEssentialsExplorer
        anchorOptions={[
          ...route.stops.map((s) => ({
            label: s.name,
            name: s.name,
            lat: s.latitude,
            lng: s.longitude,
          })),
          {
            label: `${activeCity} (start point)`,
            name: origin.name,
            lat: origin.lat,
            lng: origin.lng,
          },
        ]}
        city={activeCity}
        state={current?.destinationState ?? profile.destinationState}
        excludeNames={allStops.map((s) => s.name)}
        disabled={!editable || !!busy}
        onAddPlace={(name) => modify('add_attraction', { targetAttraction: name }, `Re-planned to include ${name} if it fits your time and budget.`)}
      />

      {/* Post-Generation User Review Card */}
      {editable && (
        <section className="card-warm mt-6 !p-5 sm:!p-6 print:hidden" aria-label="Rate and review your trip plan">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-xl font-bold text-ink">
              <MessageSquareHeart className="size-5 text-earth" aria-hidden />
              Rate &amp; Review Your Trip Plan
            </h2>
            {reviewSubmitted && (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand-soft px-3 py-1 text-xs font-bold text-brand-dark">
                <CheckCircle2 className="size-3.5" aria-hidden /> Review saved
              </span>
            )}
          </div>
          {reviewSubmitted ? (
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-ink/80">
              <p>Thank you for reviewing your <strong>{profile.city}</strong> plan! Your feedback helps improve future recommendations and wait estimates.</p>
              <Button variant="outline" onClick={() => setReviewSubmitted(false)}>Write another review</Button>
            </div>
          ) : (
            <TripReviewForm
              itineraryId={itinerary.itineraryId}
              stops={allStops}
              city={profile.city}
              user={user}
              onRequireSignIn={onRequireSignIn}
              onSubmitted={() => {
                setReviewSubmitted(true);
                setReviewModalOpen(false);
                setNotice('Thank you! Your trip review has been saved.');
              }}
            />
          )}
        </section>
      )}

      {/* Gentle one-time post-generation review modal */}
      {reviewModalOpen && editable && !reviewSubmitted && (
        <Modal
          title={`Share a quick review of your ${profile.city} plan`}
          onClose={() => {
            markReviewedId(itinerary.itineraryId);
            setReviewModalOpen(false);
          }}
        >
          <p className="mb-3 text-sm text-ink/70">
            Your plan is ready! Take a moment to rate the itinerary or leave a note — you can also review anytime below on the page.
          </p>
          <TripReviewForm
            itineraryId={itinerary.itineraryId}
            stops={allStops}
            city={profile.city}
            user={user}
            onRequireSignIn={onRequireSignIn}
            onSubmitted={() => {
              setReviewSubmitted(true);
              setReviewModalOpen(false);
              setNotice('Thank you! Your trip review has been saved.');
            }}
          />
        </Modal>
      )}

      {/* Full Map Modal */}
      {mapModalOpen && (
        <Modal title={`Route Map — ${mapScope === 'all' && days ? 'Full Trip' : activeCity}`} onClose={() => setMapModalOpen(false)}>
          <div className="space-y-3">
            <Suspense fallback={<Spinner label="Loading map…" />}>
              <div className="[&>div]:!h-[60vh]">
                <RouteMap origin={mapOrigin} stops={mapStops} />
              </div>
            </Suspense>
            <a
              href={mapsDirectionsUrl(origin, route.stops, profile.transportMode)}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 text-sm font-semibold text-brand underline"
            >
              Open turn-by-turn directions in Google Maps <ExternalLink className="size-4" aria-hidden />
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}
