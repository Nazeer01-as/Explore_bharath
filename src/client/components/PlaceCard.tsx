import { MapPin, Star } from 'lucide-react';
import type { PlaceRecord } from '../../shared/types';
import { inr } from '../utils/format';
import { Button, Cover } from './ui';

export function PlaceCard({ place, note, onView, onPlan }: {
  place: PlaceRecord; note?: string; onView: (id: number) => void; onPlan: (place: PlaceRecord) => void;
}) {
  return (
    <article className="flex flex-col overflow-hidden rounded-2xl border border-brand/10 bg-white shadow-sm">
      <Cover src={place.imageUrl} name={place.name} category={place.tourismCategory} className="h-40 w-full" />
      <div className="flex flex-1 flex-col gap-2 p-4">
        <h3 className="font-bold leading-snug">{place.name}</h3>
        <p className="flex items-center gap-1 text-sm text-ink/65">
          <MapPin className="size-4 shrink-0" aria-hidden /> {place.city}, {place.state}
        </p>
        <p className="flex flex-wrap gap-x-3 text-sm">
          <span className="flex items-center gap-1"><Star className="size-4 fill-gold text-gold" aria-hidden />{place.verifiedRating.toFixed(1)}</span>
          <span>{place.entryFeeInr ? `Entry ${inr(place.entryFeeInr)}` : 'No entry fee listed'}</span>
        </p>
        {note && <p className="text-sm font-semibold text-earth">{note}</p>}
        <div className="mt-auto flex gap-2 pt-2">
          <Button variant="outline" className="flex-1" onClick={() => onView(place.id)}>View details</Button>
          <Button className="flex-1" onClick={() => onPlan(place)}>Plan trip</Button>
        </div>
      </div>
    </article>
  );
}

export const PlaceGrid = ({ children }: { children: React.ReactNode }) => (
  <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{children}</div>
);
