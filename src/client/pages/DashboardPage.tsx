import { useState } from 'react';
import type { User } from 'firebase/auth';
import type { TransportMode } from '../../shared/types';
import { api, post, type Itinerary } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { inr, interestLabel, prettyDate, TRANSPORT_LABELS } from '../utils/format';
import { loadPreferences, savePreferences, type Preferences } from '../utils/preferences';
import { Button, Empty, ErrorBox, Field, Link, Modal, Spinner } from '../components/ui';

interface Trip {
  id: number; title: string; city: string; travelDate: string; savedByUser: boolean;
  attractionCount: number; estimatedBudgetInr: number;
  stops: Array<{ placeId: number }>;
}
interface History {
  itineraries: Trip[];
  placeNamesById: Record<number, string>;
  preferences: { preferredInterests: string[]; previouslyVisitedCount: number; averageBudgetInr: number | null };
}

function FeedbackForm({ trip, names, onDone }: { trip: Trip; names: Record<number, string>; onDone: (msg: string) => void }) {
  const [form, setForm] = useState({ placeId: trip.stops[0]?.placeId, rating: 4, actualWaitMins: '', crowdExperienced: '', comment: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form className="space-y-3" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setError('');
      try {
        await post('/api/travel/feedback', {
          itineraryId: trip.id,
          placeId: form.placeId,
          rating: form.rating,
          actualWaitMins: form.actualWaitMins === '' ? null : Number(form.actualWaitMins),
          crowdExperienced: form.crowdExperienced || null,
          comment: form.comment,
        });
        onDone('Thank you. Your report will improve future wait estimates.');
      } catch (err) {
        setError((err as Error).message);
        setBusy(false);
      }
    }}>
      <Field label="Place">
        <select className="input" value={form.placeId} onChange={(e) => setForm({ ...form, placeId: Number(e.target.value) })}>
          {trip.stops.map((s) => <option key={s.placeId} value={s.placeId}>{names[s.placeId] ?? `Place ${s.placeId}`}</option>)}
        </select>
      </Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Rating">
          <select className="input" value={form.rating} onChange={(e) => setForm({ ...form, rating: Number(e.target.value) })}>
            {[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} / 5</option>)}
          </select>
        </Field>
        <Field label="Minutes waited">
          <input className="input" type="number" min={0} max={240} value={form.actualWaitMins} onChange={(e) => setForm({ ...form, actualWaitMins: e.target.value })} />
        </Field>
        <Field label="Crowd">
          <select className="input" value={form.crowdExperienced} onChange={(e) => setForm({ ...form, crowdExperienced: e.target.value })}>
            <option value="">Not sure</option><option>Low</option><option>Moderate</option><option>High</option><option>Very High</option>
          </select>
        </Field>
      </div>
      <Field label="Comment">
        <textarea className="input" required minLength={2} maxLength={1000} rows={3} value={form.comment} onChange={(e) => setForm({ ...form, comment: e.target.value })} />
      </Field>
      {error && <ErrorBox message={error} />}
      <Button type="submit" busy={busy}>Send feedback</Button>
    </form>
  );
}

function PreferencesForm() {
  const [prefs, setPrefs] = useState<Preferences>(loadPreferences);
  const [message, setMessage] = useState('');
  const set = (patch: Partial<Preferences>) => { setPrefs({ ...prefs, ...patch }); setMessage(''); };
  return (
    <form className="card grid gap-3 sm:grid-cols-2" onSubmit={(e) => {
      e.preventDefault();
      setMessage(savePreferences(prefs) ? 'Saved. New plans will start with these.' : 'This browser does not allow saving preferences.');
    }}>
      <h2 className="font-bold sm:col-span-2">Travel preferences</h2>
      <Field label="Budget per day (₹)">
        <input className="input" type="number" required min={200} max={200000} value={prefs.budgetInr} onChange={(e) => set({ budgetInr: Number(e.target.value) })} />
      </Field>
      <Field label="Travellers">
        <input className="input" type="number" required min={1} max={20} value={prefs.travellers} onChange={(e) => set({ travellers: Number(e.target.value) })} />
      </Field>
      <Field label="Getting around">
        <select className="input" value={prefs.transportMode} onChange={(e) => set({ transportMode: e.target.value as TransportMode })}>
          {Object.entries(TRANSPORT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <Field label="Pace">
        <select className="input" value={prefs.travelPace} onChange={(e) => set({ travelPace: e.target.value as Preferences['travelPace'] })}>
          <option value="relaxed">Relaxed</option><option value="moderate">Balanced</option><option value="fast">Fast</option>
        </select>
      </Field>
      <div className="sm:col-span-2">
        <p className="mb-2 text-sm font-semibold">Interests</p>
        <div className="flex flex-wrap gap-2">
          {['history', 'temples', 'beaches', 'nature', 'wildlife', 'culture', 'architecture', 'photography'].map((i) => (
            <button key={i} type="button" className={`chip ${prefs.interests.includes(i) ? 'chip-on' : ''}`} aria-pressed={prefs.interests.includes(i)}
              onClick={() => set({ interests: prefs.interests.includes(i) ? prefs.interests.filter((x) => x !== i) : [...prefs.interests, i] })}>
              {interestLabel(i)}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        <Button type="submit" disabled={!prefs.interests.length}>Save preferences</Button>
        <span role="status" className="text-sm text-ink/65">{message}</span>
      </div>
    </form>
  );
}

export default function DashboardPage({ user, onSignIn, onSignOut, onOpen, onDeleted }: {
  user: User | null; onSignIn: () => void; onSignOut: () => void;
  onOpen: (i: Itinerary) => void; onDeleted: (id: number) => void;
}) {
  const history = useAsync(() => api<History>('/api/travel/history'), [user?.uid]);
  // Creates/syncs the account row on first sign-in.
  const account = useAsync(() => (user ? api<{ user: { email: string } }>('/api/auth/me') : Promise.resolve(null)), [user?.uid]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busyId, setBusyId] = useState(0);
  const [feedbackFor, setFeedbackFor] = useState<Trip | null>(null);

  const act = async (id: number, work: () => Promise<void>) => {
    setBusyId(id);
    setError('');
    setMessage('');
    try { await work(); } catch (e) { setError((e as Error).message); } finally { setBusyId(0); }
  };

  const list = (title: string, trips: Trip[], empty: string) => (
    <section>
      <h2 className="mb-3 text-xl font-bold">{title}</h2>
      {trips.length === 0 ? <Empty title={empty} /> : (
        <ul className="space-y-3">
          {trips.map((t) => (
            <li key={t.id} className="card flex flex-wrap items-center justify-between gap-3 !p-4">
              <div>
                <p className="font-bold">{t.city}</p>
                <p className="text-sm text-ink/65">{prettyDate(t.travelDate)} · {t.attractionCount} places · {inr(t.estimatedBudgetInr)}</p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button busy={busyId === t.id} onClick={() => act(t.id, async () => onOpen(await api<Itinerary>(`/api/travel/itineraries/${t.id}`)))}>Open</Button>
                {user && t.stops.length > 0 && <Button variant="outline" onClick={() => setFeedbackFor(t)}>Give feedback</Button>}
                <Button variant="ghost" disabled={busyId === t.id} onClick={() => {
                  if (!window.confirm(`Delete the ${t.city} trip? This cannot be undone.`)) return;
                  void act(t.id, async () => {
                    await api(`/api/travel/itineraries/${t.id}`, { method: 'DELETE' });
                    onDeleted(t.id);
                    history.retry();
                  });
                }}>Delete</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );

  const trips = history.data?.itineraries ?? [];
  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-8">
      <h1 className="text-3xl font-bold">My trips</h1>
      <section className="card flex flex-wrap items-center justify-between gap-3">
        {user ? (
          <>
            <div>
              <p className="font-bold">{user.displayName ?? 'Signed in'}</p>
              <p className="text-sm text-ink/65">{user.email}</p>
              {history.data && history.data.preferences.previouslyVisitedCount > 0 && (
                <p className="text-sm text-ink/65">{history.data.preferences.previouslyVisitedCount} places marked as visited</p>
              )}
            </div>
            <Button variant="outline" onClick={onSignOut}>Sign out</Button>
          </>
        ) : (
          <>
            <p className="max-w-md text-sm">You are a guest. Trips are tied to this browser. Sign in to keep them on your account and send feedback.</p>
            <Button onClick={onSignIn}>Sign in with Google</Button>
          </>
        )}
      </section>
      {account.error && <ErrorBox message={account.error} onRetry={account.retry} />}
      {history.loading && <Spinner />}
      {history.error && <ErrorBox message={history.error} onRetry={history.retry} />}
      {error && <ErrorBox message={error} />}
      {message && <p role="status" className="rounded-xl bg-brand-soft p-3 text-sm">{message}</p>}
      {history.data && !history.loading && (
        trips.length === 0 ? <Empty title="No trips yet"><Link to="/plan" variant="primary">Plan your first trip</Link></Empty> : (
          <>
            {list('Saved itineraries', trips.filter((t) => t.savedByUser), 'Nothing saved yet')}
            {list('Recent plans', trips.filter((t) => !t.savedByUser), 'No unsaved plans')}
          </>
        )
      )}
      <PreferencesForm />
      {feedbackFor && (
        <Modal title={`Feedback: ${feedbackFor.city}`} onClose={() => setFeedbackFor(null)}>
          <FeedbackForm trip={feedbackFor} names={history.data?.placeNamesById ?? {}} onDone={(m) => { setFeedbackFor(null); setMessage(m); history.retry(); }} />
        </Modal>
      )}
    </div>
  );
}
