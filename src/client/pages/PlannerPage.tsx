import { useState } from 'react';
import type { TransportMode, TravellerProfileInput } from '../../shared/types';
import { todayIST } from '../../shared/date';
import { api, generateItinerary, type Itinerary } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { interestLabel, TRANSPORT_LABELS } from '../utils/format';
import { LocationPicker } from '../components/LocationPicker';
import { Button, ErrorBox, Field } from '../components/ui';

interface Meta { states: Array<{ name: string; cities: string[] }>; interestOptions: string[] }

export default function PlannerPage({ draft, onDraft, onResult }: {
  draft: TravellerProfileInput;
  onDraft: (p: TravellerProfileInput) => void;
  onResult: (i: Itinerary) => void;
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
    <form onSubmit={submit} className="mx-auto max-w-3xl space-y-5 px-4 py-8">
      <h1 className="text-3xl font-bold">Plan your trip</h1>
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
      <Button type="submit" busy={busy} className="w-full !py-3 !text-base">
        {busy ? 'Building your route…' : 'Generate itinerary'}
      </Button>
    </form>
  );
}
