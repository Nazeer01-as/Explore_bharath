import { ArrowRight } from 'lucide-react';
import type { PlaceRecord } from '../../shared/types';
import { api } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { PlaceCard, PlaceGrid } from '../components/PlaceCard';
import { Cover, ErrorBox, Link, Section, Spinner } from '../components/ui';

export interface PlaceActions { onView: (id: number) => void; onPlan: (place: PlaceRecord) => void }
interface Ranked { items: PlaceRecord[] }
interface Category { slug: string; label: string; tourismCategory: string; imageUrl: string | null; count: number }

function RankedSection({ title, url, note, onView, onPlan }: PlaceActions & {
  title: string; url: string; note?: (p: PlaceRecord) => string | undefined;
}) {
  const { data, error, loading, retry } = useAsync(() => api<Ranked>(url), [url]);
  return (
    <Section title={title} action={<Link to="/explore" variant="ghost">See all <ArrowRight className="size-4" /></Link>}>
      {loading && <Spinner />}
      {error && <ErrorBox message={error} onRetry={retry} />}
      {data && !loading && (
        <PlaceGrid>
          {data.items.map((p) => <PlaceCard key={p.id} place={p} note={note?.(p)} onView={onView} onPlan={onPlan} />)}
        </PlaceGrid>
      )}
    </Section>
  );
}

const FEATURED = [
  ['Rajasthan', 'Forts and palaces', '/images/region_rajasthan_heritage_1797661435444.jpg'],
  ['Kerala', 'Backwaters and hills', '/images/region_kerala_backwaters_1797661435650.jpg'],
  ['Goa', 'Beaches and old churches', '/images/region_goa_coast_1797661436382.jpg'],
  ['Himachal Pradesh', 'Mountain towns', '/images/region_himalaya_peaks_1797661436871.jpg'],
] as const;

export default function HomePage(actions: PlaceActions) {
  const categories = useAsync(() => api<{ categories: Category[] }>('/api/places/categories'), []);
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

      <RankedSection title="Most visited places" url="/api/places/most-visited?limit=6" {...actions}
        note={(p) => (p.visitorCount ? `${p.visitorCount.toLocaleString('en-IN')} visitors${p.visitorCountYear ? ` in ${p.visitorCountYear}` : ''}` : undefined)} />
      <RankedSection title="Must visit places" url="/api/places/must-visit?limit=6" {...actions} />

      <Section title="Browse by interest">
        {categories.loading && <Spinner />}
        {categories.error && <ErrorBox message={categories.error} onRetry={categories.retry} />}
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {categories.data?.categories.map((c) => (
            <Link key={c.slug} to={`/explore?category=${encodeURIComponent(c.tourismCategory)}`} className="overflow-hidden rounded-2xl border border-brand/10 bg-white hover:shadow-md">
              <Cover src={c.imageUrl} name={c.label} className="h-28 w-full" />
              <span className="block p-3">
                <span className="block font-bold">{c.label}</span>
                <span className="text-sm text-ink/60">{c.count.toLocaleString('en-IN')} places</span>
              </span>
            </Link>
          ))}
        </div>
      </Section>
    </>
  );
}
