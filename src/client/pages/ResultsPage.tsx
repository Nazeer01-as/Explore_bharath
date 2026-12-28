import { lazy, Suspense, useState } from 'react';
import { CheckCircle2, CloudSun, ExternalLink, Printer, Share2, Trash2, TriangleAlert } from 'lucide-react';
import type { PlaceRecord, TransportMode } from '../../shared/types';
import { api, generateItinerary, post, replan, type Itinerary, type ReplanAction } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { crowdSource, duration, inr, mapsDirectionsUrl, prettyDate, TRANSPORT_LABELS } from '../utils/format';
import { Button, Empty, ErrorBox, Link, Spinner } from '../components/ui';

const RouteMap = lazy(() => import('../components/RouteMap'));

function AddStop({ city, exclude, disabled, onAdd }: { city: string; exclude: string[]; disabled: boolean; onAdd: (name: string) => void }) {
  const { data, error } = useAsync(() => api<{ places: PlaceRecord[] }>(`/api/places?city=${encodeURIComponent(city)}`), [city]);
  const options = (data?.places ?? []).filter((p) => !exclude.includes(p.name)).slice(0, 100);
  if (error) return <p className="text-sm text-earth">{error}</p>;
  return (
    <select className="input !w-auto max-w-full" aria-label="Add a place" disabled={disabled || !options.length} value=""
      onChange={(e) => e.target.value && onAdd(e.target.value)}>
      <option value="">Add a place…</option>
      {options.map((p) => <option key={p.id} value={p.name}>{p.name}</option>)}
    </select>
  );
}

export default function ResultsPage({ itinerary, previous, onChange, onEdit }: {
  itinerary: Itinerary | null;
  previous: Itinerary | null;
  onChange: (next: Itinerary, keepUndo?: boolean) => void;
  onEdit: () => void;
}) {
  const [day, setDay] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (!itinerary) {
    return (
      <div className="mx-auto max-w-xl px-4 py-16">
        <Empty title="No itinerary yet">
          <Link to="/plan" variant="primary">Plan your trip</Link>
        </Empty>
      </div>
    );
  }

  const days = itinerary.multiDayPlans?.length ? itinerary.multiDayPlans : null;
  const current = days?.[Math.min(day, days.length - 1)];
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
  const editable = !itinerary.readOnly;

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const modify = (action: ReplanAction, extra: Parameters<typeof replan>[2], done: string) =>
    run(action, async () => {
      onChange(await replan(itinerary, action, extra), true);
      setNotice(done);
    });

  const save = () => run('save', async () => {
    await post(`/api/travel/itineraries/${itinerary.itineraryId}/save`);
    onChange({ ...itinerary, savedByUser: true });
    setNotice('Saved. Find it under My trips.');
  });

  const share = () => run('share', async () => {
    const { shareToken } = await post<{ shareToken: string }>(`/api/travel/itineraries/${itinerary.itineraryId}/share`);
    const link = `${window.location.origin}/trip?share=${shareToken}`;
    try {
      await navigator.clipboard.writeText(link);
      setNotice(`Link copied: ${link}`);
    } catch {
      setNotice(`Copy this link: ${link}`);
    }
    onChange({ ...itinerary, shareToken, savedByUser: true });
  });

  const undo = () => previous && run('undo', async () => {
    onChange(await generateItinerary(previous.profile, itinerary.itineraryId), false);
    setNotice('Previous plan restored.');
  });

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">Your {profile.city} itinerary</h1>
          <p className="mt-1 text-ink/65">
            {prettyDate(current?.travelDate ?? profile.travelDate)} · from {origin.name} · {TRANSPORT_LABELS[profile.transportMode]}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {editable ? (
            <>
              <Button onClick={save} busy={busy === 'save'} disabled={itinerary.savedByUser}>{itinerary.savedByUser ? 'Saved' : 'Save trip'}</Button>
              <Button variant="outline" onClick={share} busy={busy === 'share'}><Share2 className="size-4" /> Share</Button>
              <Button variant="outline" onClick={onEdit}>Edit details</Button>
            </>
          ) : (
            <span className="rounded-full bg-sand px-4 py-2 text-sm font-semibold">Shared trip · view only</span>
          )}
          <Button variant="ghost" onClick={() => window.print()}><Printer className="size-4" /> Print</Button>
        </div>
      </div>

      <div aria-live="polite" className="mt-4 space-y-2">
        {itinerary.warningMessage && <p className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">{itinerary.warningMessage}</p>}
        {notice && <p className="break-all rounded-xl bg-brand-soft p-3 text-sm">{notice}</p>}
        {error && <ErrorBox message={error} />}
      </div>

      {days && (
        <div className="mt-4 flex flex-wrap gap-2 print:hidden" role="group" aria-label="Trip day">
          {days.map((d, i) => (
            <button key={d.dayNumber} type="button" aria-pressed={i === day} className={`chip ${i === day ? 'chip-on' : ''}`} onClick={() => setDay(i)}>
              {d.dayLabel}
            </button>
          ))}
        </div>
      )}
      {current?.transferFromPrevious && (
        <p className="mt-3 rounded-xl bg-sand p-3 text-sm">
          Travel from {current.transferFromPrevious.fromCity} to {current.transferFromPrevious.toCity}: about {Math.round(current.transferFromPrevious.distanceKm)} km ({current.transferFromPrevious.estimatedTransitLabel}). Fare not included.
        </p>
      )}

      <dl className="mt-5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Places', String(route.stops.length)],
          ['Total time', duration(route.totalJourneyMins)],
          ['Distance', `${(route.stops.reduce((s, x) => s + x.distanceFromPrevKm, 0) + route.returnDistanceKm).toFixed(1)} km`],
          ['Estimated cost', inr(route.estimatedBudgetInr)],
        ].map(([k, v]) => (
          <div key={k} className="card !p-4">
            <dt className="text-xs text-ink/60">{k}</dt>
            <dd className="font-display text-xl font-bold">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section aria-label="Visiting order">
          <ol className="space-y-3">
            <li className="text-sm"><strong>{profile.startTime}</strong> · Leave {origin.name}</li>
            {route.stops.map((s, i) => (
              <li key={s.placeId} className="card !p-4">
                <p className="mb-2 text-xs text-ink/55">{duration(s.travelFromPrevMins)} · {s.distanceFromPrevKm.toFixed(1)} km from {i ? route.stops[i - 1].name : 'start'}</p>
                <div className="flex gap-3">
                  <span className="map-pin shrink-0">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <h2 className="font-bold">{s.name}</h2>
                    <p className="text-sm font-semibold text-brand">{s.arrivalTime} – {s.departureTime} · {duration(s.visitDurationMins)}</p>
                    <p className="mt-1 text-sm">
                      {s.crowdLevel} crowd · about {s.estimatedWaitMins} min wait · {s.entryFeeInr ? `${inr(s.entryFeeInr)} per person` : 'no entry fee listed'}
                    </p>
                    <p className="text-xs text-ink/55">Crowd: {crowdSource(s.crowdProvenanceTag)} · Hours: {s.openingHoursLabel}</p>
                    {s.weatherSuitabilityNote && <p className="mt-1 text-xs text-earth">{s.weatherSuitabilityNote}</p>}
                  </div>
                  {editable && (
                    <button type="button" className="h-fit rounded-full p-2 text-ink/50 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 print:hidden"
                      aria-label={`Remove ${s.name}`} title="Remove" disabled={!!busy}
                      onClick={() => modify('remove_attraction', { targetAttraction: s.name }, `${s.name} removed.`)}>
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </li>
            ))}
            <li className="text-sm"><strong>{route.returnArrivalTime}</strong> · Back at {origin.name} ({route.returnDistanceKm.toFixed(1)} km)</li>
          </ol>
        </section>

        <div className="space-y-5">
          <Suspense fallback={<Spinner label="Loading map…" />}>
            <RouteMap origin={origin} stops={route.stops} />
          </Suspense>
          <div>
            <a href={mapsDirectionsUrl(origin, route.stops, profile.transportMode)} target="_blank" rel="noreferrer"
              className="inline-flex items-center gap-2 text-sm font-semibold text-brand underline">
              Turn-by-turn directions in Google Maps <ExternalLink className="size-4" />
            </a>
            <p className="text-xs text-ink/55">Lines show visiting order. Travel times: {itinerary.routingSource}.</p>
          </div>

          {editable && (
            <section className="card print:hidden" aria-label="Change this plan">
              <h2 className="mb-3 font-bold">Change this plan</h2>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" disabled={!!busy} busy={busy === 'avoid_crowds'} onClick={() => modify('avoid_crowds', {}, 'Re-planned to favour quieter places.')}>Fewer crowds</Button>
                <Button variant="outline" disabled={!!busy} busy={busy === 'reduce_travel'} onClick={() => modify('reduce_travel', {}, 'Re-planned with less travel.')}>Less travel</Button>
                <Button variant="outline" disabled={!!busy} busy={busy === 'weather_safe'} onClick={() => modify('weather_safe', {}, 'Re-planned with an 8:30 start.')}>Start early</Button>
                <select className="input !w-auto" aria-label="Change transport" disabled={!!busy} value={profile.transportMode}
                  onChange={(e) => modify('change_transport', { newTransportMode: e.target.value }, 'Transport updated.')}>
                  {(Object.keys(TRANSPORT_LABELS) as TransportMode[]).map((m) => <option key={m} value={m}>{TRANSPORT_LABELS[m]}</option>)}
                </select>
                <AddStop city={current?.destinationCity ?? profile.city} exclude={allStops.map((s) => s.name)} disabled={!!busy}
                  onAdd={(name) => modify('add_attraction', { targetAttraction: name }, `Re-planned to include ${name} if it fits your time and budget.`)} />
                {previous && <Button variant="ghost" busy={busy === 'undo'} disabled={!!busy} onClick={undo}>Undo last change</Button>}
              </div>
              {busy && busy !== 'save' && busy !== 'share' && <Spinner label="Updating your route…" />}
            </section>
          )}

          <section className="card" aria-label="Weather">
            <h2 className="mb-2 flex items-center gap-2 font-bold"><CloudSun className="size-5 text-earth" /> Weather</h2>
            {weather ? (
              <p className="text-sm">{weather.conditionLabel}, {Math.round(weather.tempMinC)}–{Math.round(weather.tempMaxC)} °C, {weather.precipProbabilityMaxPct}% chance of rain.<br />{weather.advisory}<span className="mt-1 block text-xs text-ink/55">Source: {weather.source}</span></p>
            ) : (
              <p className="text-sm text-ink/65">No forecast is available for this date right now.</p>
            )}
          </section>

          {budget && (
            <section className="card" aria-label="Expenses">
              <h2 className="mb-2 font-bold">Estimated expenses{days ? ' (whole trip)' : ''}</h2>
              <table className="w-full text-sm">
                <tbody>
                  {[
                    ['Entry tickets', budget.entryTicketsInr],
                    ['Local transport', budget.localTransportInr],
                    ['Meals and water', budget.mealsAndWaterInr],
                    ['10% buffer', budget.contingencyBufferInr],
                  ].map(([k, v]) => <tr key={k}><td>{k}</td><td className="text-right tabular-nums">{inr(v as number)}</td></tr>)}
                  <tr className="border-t border-brand/20 font-bold"><td>Total</td><td className="text-right">{inr(budget.totalEstimatedInr)}</td></tr>
                </tbody>
              </table>
              <p className={`mt-2 text-sm font-semibold ${budget.withinBudget ? 'text-brand' : 'text-red-700'}`}>
                {budget.withinBudget ? 'Within' : 'Over'} your budget of {inr(budget.budgetEnvelopeInr)}
              </p>
              <p className="text-xs text-ink/55">Estimates only. Hotels and intercity fares are not included.</p>
            </section>
          )}

          <section className="card" aria-label="Why this route">
            <h2 className="mb-2 font-bold">Why this route</h2>
            <p className="whitespace-pre-line text-sm">{rationale}</p>
          </section>

          <details className="card">
            <summary className="flex cursor-pointer items-center gap-2 font-bold">
              {validation.valid ? <CheckCircle2 className="size-5 text-brand" /> : <TriangleAlert className="size-5 text-red-700" />}
              {validation.valid ? 'Time, budget and opening hours checked' : 'This plan has problems'}
            </summary>
            <ul className="mt-3 space-y-2 text-sm">
              {validation.checks.map((c) => <li key={c.rule}><strong>{c.passed ? '✓' : '✗'} {c.rule}</strong> — {c.detail}</li>)}
            </ul>
          </details>
        </div>
      </div>
    </div>
  );
}
