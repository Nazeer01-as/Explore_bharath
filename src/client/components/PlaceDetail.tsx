import type { CrowdPredictionData, PlaceRecord } from '../../shared/types';
import { api } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { crowdSource, duration, inr } from '../utils/format';
import { Button, Cover, ErrorBox, Modal, Spinner } from './ui';

interface Detail {
  place: PlaceRecord;
  hourlyCrowd: CrowdPredictionData[];
  nearbyPlaces: PlaceRecord[];
  reviews: Array<{ id: number; comment?: string; reviewText?: string; rating: number; isDemoData: boolean }>;
}

export function PlaceDetail({ id, onClose, onPlan, onView }: {
  id: number; onClose: () => void; onPlan: (p: PlaceRecord) => void; onView: (id: number) => void;
}) {
  const { data, error, loading, retry } = useAsync(() => api<Detail>(`/api/places/${id}`), [id]);
  const place = data?.place.id === id ? data.place : null;

  return (
    <Modal title={place?.name ?? 'Destination'} onClose={onClose}>
      {loading && <Spinner />}
      {error && <ErrorBox message={error} onRetry={retry} />}
      {place && data && !loading && (
        <div className="space-y-5 text-sm">
          <Cover src={place.imageUrl} name={place.name} category={place.tourismCategory} className="h-52 w-full rounded-2xl" />
          <p className="text-ink/65">{place.city}, {place.state} · {place.tourismCategory}{place.unescoSite ? ' · UNESCO site' : ''}</p>
          <p>{place.description}</p>
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {[
              ['Entry fee', place.entryFeeInr ? inr(place.entryFeeInr) : 'None listed'],
              ['Typical visit', duration(place.estimatedVisitMins)],
              ['Rating', `${place.verifiedRating.toFixed(1)} / 5`],
              ['Best time', place.bestTimeToVisit],
              ['Railway station', place.nearestRailwayStation],
              ['Airport', place.nearestAirport],
            ].filter(([, v]) => v).map(([k, v]) => (
              <div key={k} className="rounded-xl bg-brand-soft p-3">
                <dt className="text-xs text-ink/60">{k}</dt>
                <dd className="font-semibold">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-ink/55">Fees, timings and ratings come from the project dataset and may be estimates. Check the official site before you travel.</p>

          {data.hourlyCrowd.length > 0 && (
            <div>
              <h3 className="mb-2 font-bold">Expected crowd today</h3>
              <div className="flex h-24 items-end gap-1" aria-hidden>
                {data.hourlyCrowd.map((h) => (
                  <div key={h.hourOfDay} className="flex h-full flex-1 flex-col justify-end text-center">
                    <div className="rounded-t bg-brand/70" style={{ height: `${Math.max(6, h.predictedOccupancyPct)}%` }} />
                  </div>
                ))}
              </div>
              <div className="flex gap-1 text-[10px] text-ink/60" aria-hidden>
                {data.hourlyCrowd.map((h) => <span key={h.hourOfDay} className="flex-1 text-center">{h.hourOfDay}</span>)}
              </div>
              <p className="sr-only">{data.hourlyCrowd.map((h) => `${h.hourOfDay}:00 ${h.crowdLevel}`).join(', ')}</p>
              <p className="mt-1 text-xs text-ink/55">By hour of day · {crowdSource(data.hourlyCrowd[0].provenanceTag)}</p>
            </div>
          )}

          {place.reviewAnalysis && (
            <div>
              <h3 className="mb-1 font-bold">Visitor experience</h3>
              <p>{place.reviewAnalysis.summary}</p>
              {data.reviews.some((r) => r.isDemoData) && <p className="mt-1 text-xs text-ink/55">Includes sample reviews prepared for this academic project.</p>}
            </div>
          )}

          {data.nearbyPlaces.length > 0 && (
            <div>
              <h3 className="mb-2 font-bold">Nearby</h3>
              <div className="flex flex-wrap gap-2">
                {data.nearbyPlaces.map((p) => <Button key={p.id} variant="outline" onClick={() => onView(p.id)}>{p.name}</Button>)}
              </div>
            </div>
          )}
          <Button className="w-full" onClick={() => onPlan(place)}>Plan a trip here</Button>
        </div>
      )}
    </Modal>
  );
}
