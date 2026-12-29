import { useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { PlaceRecord } from '../../shared/types';
import { api } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { PlaceCard, PlaceGrid } from '../components/PlaceCard';
import { Cover, ErrorBox, Link, Section, Spinner } from '../components/ui';

export interface PlaceActions { onView: (id: number) => void; onPlan: (place: PlaceRecord) => void }
interface Category { slug: string; label: string; tourismCategory: string; imageUrl: string | null; count: number }
interface SearchResult { items: PlaceRecord[]; total: number }

const FEATURED = [
  ['Rajasthan', 'Forts and palaces', '/images/region_rajasthan_heritage_1797661435444.jpg'],
  ['Kerala', 'Backwaters and hills', '/images/region_kerala_backwaters_1797661435650.jpg'],
  ['Goa', 'Beaches and old churches', '/images/region_goa_coast_1797661436382.jpg'],
  ['Himachal Pradesh', 'Mountain towns', '/images/region_himalaya_peaks_1797661436871.jpg'],
] as const;

const INTEREST_OPTIONS: Array<{ label: string; category?: string; q?: string }> = [
  { label: 'Temples & Pilgrimage', category: 'Temples & Pilgrimage' },
  { label: 'Beaches & Coastal', category: 'Beaches & Coastal' },
  { label: 'Hill Stations & Mountains', category: 'Hill Stations & Mountains' },
  { label: 'Historical & Heritage', category: 'Historical & Heritage' },
  { label: 'Waterfalls & Nature', category: 'Waterfalls & Nature' },
  { label: 'Wildlife & National Parks', category: 'Wildlife & National Parks' },
  { label: 'Lakes & Adventure', category: 'Lakes & Adventure' },
  { label: 'Cultural & Cities', category: 'Cultural & Cities' },
  { label: 'UNESCO Sites', q: 'UNESCO' },
  { label: 'Forts & Palaces', q: 'Fort' },
  { label: 'Caves & Rock-Cut', q: 'Cave' },
  { label: 'Spiritual & Ashrams', q: 'Ashram' },
];

export default function HomePage(actions: PlaceActions) {
  const categories = useAsync(() => api<{ categories: Category[] }>('/api/places/categories'), []);
  const [selected, setSelected] = useState(INTEREST_OPTIONS[0]);

  const params = new URLSearchParams({ sort: 'popular', page: '1', limit: '6' });
  if (selected.category) params.set('category', selected.category);
  if (selected.q) params.set('q', selected.q);
  const query = params.toString();

  const matches = useAsync(() => api<SearchResult>(`/api/destinations?${query}`), [query]);

  const exploreHref = selected.category
    ? `/explore?category=${encodeURIComponent(selected.category)}`
    : selected.q
      ? `/explore?q=${encodeURIComponent(selected.q)}`
      : '/explore';

  return (
    <>
      <section className="relative isolate overflow-hidden bg-brand-dark text-white">
        <img src="/images/hero_explore_barath_1797661435258.jpg" alt="" className="absolute inset-0 -z-10 size-full object-cover opacity-40" />
        <div className="mx-auto max-w-6xl px-4 py-20 sm:py-28">
          <h1 className="max-w-2xl text-4xl font-bold leading-tight sm:text-6xl">Plan your India trip around the crowds</h1>
          <p className="mt-5 max-w-xl text-lg text-white/90">
            Tell Explore Barath where you are, how much time you have and what you enjoy. It builds a timed route that fits your budget, the weather and expected queues.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to="/plan" variant="light" className="!px-7 !py-3 !text-base">Plan Your Trip</Link>
            <Link to="/explore" variant="outline" className="!border-white/60 !bg-transparent !px-7 !py-3 !text-base !text-white">Explore destinations</Link>
          </div>
        </div>
      </section>

      <Section title="Featured destinations">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {FEATURED.map(([state, line, image]) => (
            <Link key={state} to={`/explore?state=${encodeURIComponent(state)}`} className="group relative h-56 overflow-hidden rounded-2xl text-white">
              <img src={image} alt="" loading="lazy" className="absolute inset-0 size-full object-cover transition-transform duration-500 group-hover:scale-105" />
              <span className="absolute inset-0 bg-gradient-to-t from-ink/85 to-transparent" />
              <span className="absolute bottom-0 p-4">
                <span className="block font-display text-xl font-bold">{state}</span>
                <span className="text-sm text-white/85">{line}</span>
              </span>
            </Link>
          ))}
        </div>
      </Section>

      <Section
        title="Browse by interest"
        action={<Link to={exploreHref} variant="ghost">See all in {selected.label} <ArrowRight className="size-4" /></Link>}
      >
        {/* Visual category cards */}
        {categories.loading && <Spinner />}
        {categories.error && <ErrorBox message={categories.error} onRetry={categories.retry} />}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {categories.data?.categories.map((c) => {
            const active = selected.category === c.tourismCategory && !selected.q;
            return (
              <button
                key={c.slug}
                type="button"
                aria-pressed={active}
                onClick={() => setSelected({ label: c.tourismCategory, category: c.tourismCategory })}
                className={`overflow-hidden rounded-2xl border bg-white text-left transition hover:shadow-md ${
                  active ? 'border-brand ring-2 ring-brand/30 shadow-md' : 'border-brand/10'
                }`}
              >
                <Cover src={c.imageUrl} name={c.label} className="h-28 w-full" />
                <span className="block p-3">
                  <span className="block font-bold text-ink">{c.label}</span>
                  <span className="text-sm text-ink/60">{c.count.toLocaleString('en-IN')} places</span>
                </span>
              </button>
            );
          })}
        </div>

        {/* Different interest chips */}
        <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Filter destinations by interest">
          {INTEREST_OPTIONS.map((opt) => {
            const active = selected.label === opt.label;
            return (
              <button
                key={opt.label}
                type="button"
                aria-pressed={active}
                onClick={() => setSelected(opt)}
                className={`chip ${active ? 'chip-on' : ''}`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        {/* Live results for chosen interest */}
        <div className="mt-5">
          {matches.loading && <Spinner label={`Loading ${selected.label.toLowerCase()}…`} />}
          {matches.error && <ErrorBox message={matches.error} onRetry={matches.retry} />}
          {matches.data && !matches.loading && (
            <>
              <p className="mb-3 text-sm text-ink/65">
                Showing top <strong>{matches.data.items.length}</strong> of <strong>{matches.data.total.toLocaleString('en-IN')}</strong> {selected.label} destinations
              </p>
              <PlaceGrid>
                {matches.data.items.map((p) => <PlaceCard key={p.id} place={p} {...actions} />)}
              </PlaceGrid>
            </>
          )}
        </div>
      </Section>
    </>
  );
}
