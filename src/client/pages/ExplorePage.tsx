import { useEffect, useState } from 'react';
import type { PlaceRecord } from '../../shared/types';
import { api } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { PlaceCard, PlaceGrid } from '../components/PlaceCard';
import { Button, Empty, ErrorBox, Field, Spinner } from '../components/ui';
import type { PlaceActions } from './HomePage';

interface Meta { states: Array<{ name: string; cities: string[] }> }
interface Result { items: PlaceRecord[]; total: number; page: number; totalPages: number }

const CATEGORIES = [
  ['Beaches & Coastal', 'Beaches'],
  ['Temples & Pilgrimage', 'Temples'],
  ['Hill Stations & Mountains', 'Mountains'],
  ['Historical & Heritage', 'Historical'],
  ['Waterfalls & Nature', 'Waterfalls'],
  ['Wildlife & National Parks', 'Wildlife'],
  ['Cultural & Cities', 'Cultural'],
  ['Lakes & Adventure', 'Lakes & adventure'],
] as const;

export default function ExplorePage({ search, ...actions }: PlaceActions & { search: string }) {
  const initial = new URLSearchParams(search);
  const [filters, setFilters] = useState({
    q: initial.get('q') ?? '',
    state: initial.get('state') ?? '',
    city: initial.get('city') ?? '',
    category: initial.get('category') ?? '',
    sort: 'popular',
  });
  const [page, setPage] = useState(1);
  const [debouncedQ, setDebouncedQ] = useState(filters.q);
  const set = (patch: Partial<typeof filters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(filters.q), 300);
    return () => clearTimeout(t);
  }, [filters.q]);

  const meta = useAsync(() => api<Meta>('/api/destinations/meta'), []);
  const params = new URLSearchParams({ sort: filters.sort, page: String(page), limit: '12' });
  if (debouncedQ.trim()) params.set('q', debouncedQ.trim());
  for (const key of ['state', 'city', 'category'] as const) if (filters[key]) params.set(key, filters[key]);
  const query = params.toString();
  const result = useAsync(() => api<Result>(`/api/destinations?${query}`), [query]);
  const cities = meta.data?.states.find((s) => s.name === filters.state)?.cities ?? [];

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <h1 className="text-3xl font-bold">Explore destinations</h1>
      <div className="mt-5 grid gap-3 rounded-2xl border border-brand/10 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Search">
          <input className="input" type="search" placeholder="Place, city or keyword" value={filters.q} onChange={(e) => set({ q: e.target.value })} />
        </Field>
        <Field label="State or union territory">
          <select className="input" value={filters.state} onChange={(e) => set({ state: e.target.value, city: '' })}>
            <option value="">All of India</option>
            {meta.data?.states.map((s) => <option key={s.name}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="City">
          <select className="input" value={filters.city} disabled={!filters.state} onChange={(e) => set({ city: e.target.value })}>
            <option value="">{filters.state ? 'All cities' : 'Choose a state first'}</option>
            {cities.map((c) => <option key={c}>{c}</option>)}
          </select>
        </Field>
        <Field label="Sort by">
          <select className="input" value={filters.sort} onChange={(e) => set({ sort: e.target.value })}>
            <option value="popular">Popularity</option>
            <option value="rating">Rating</option>
            <option value="fee_asc">Lowest entry fee</option>
            <option value="name">Name</option>
          </select>
        </Field>
      </div>
      {meta.error && <div className="mt-3"><ErrorBox message={meta.error} onRetry={meta.retry} /></div>}
      <div className="my-4 flex flex-wrap gap-2" role="group" aria-label="Category">
        {[['', 'All'] as const, ...CATEGORIES].map(([value, label]) => (
          <button key={label} type="button" aria-pressed={filters.category === value} onClick={() => set({ category: value })}
            className={`chip ${filters.category === value ? 'chip-on' : ''}`}>
            {label}
          </button>
        ))}
      </div>

      {result.loading && <Spinner />}
      {result.error && <ErrorBox message={result.error} onRetry={result.retry} />}
      {result.data && !result.loading && (
        <>
          <p className="mb-4 text-sm text-ink/65" role="status">{result.data.total.toLocaleString('en-IN')} places found</p>
          {result.data.items.length === 0 ? (
            <Empty title="No places match these filters">
              <Button variant="outline" onClick={() => set({ q: '', state: '', city: '', category: '' })}>Clear filters</Button>
            </Empty>
          ) : (
            <PlaceGrid>{result.data.items.map((p) => <PlaceCard key={p.id} place={p} {...actions} />)}</PlaceGrid>
          )}
          {result.data.totalPages > 1 && (
            <div className="mt-6 flex items-center justify-center gap-3">
              <Button variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
              <span className="text-sm">Page {page} of {result.data.totalPages}</span>
              <Button variant="outline" disabled={page >= result.data.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
