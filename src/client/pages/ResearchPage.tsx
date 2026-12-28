import { useState } from 'react';
import type { CrowdHeldOutBenchmarkRow, EvaluationMetricRow } from '../../shared/types';
import { api, post } from '../services/api';
import { useAsync } from '../utils/useAsync';
import { Button, ErrorBox, Field, Spinner } from '../components/ui';

interface Analytics {
  crowdModelMetrics: {
    modelArchitecture: string; estimators: number; maxDepth: number; totalTrainingSamples: number;
    realObservationCount: number; holdoutMaeMins: number; holdoutRmseMins: number; holdoutR2: number;
    provenanceSummary: string; featureImportances: Array<{ feature: string; importancePct: number }>;
  };
  crowdHeldOutBenchmark: { models: CrowdHeldOutBenchmarkRow[]; note: string };
  ragIndexStatus: Record<string, unknown>;
}
interface Evaluation { scenarioLabel: string; results: EvaluationMetricRow[] }

const show = (v: number | null | undefined) => (v === null || v === undefined ? '—' : String(v));
const COLUMNS: Array<[keyof EvaluationMetricRow, string]> = [
  ['attractionsVisited', 'Places'], ['travelTimePct', 'Travel %'], ['waitingTimePct', 'Waiting %'],
  ['relevanceScore', 'Relevance'], ['constraintViolations', 'Violations'], ['inventedDestinations', 'Invented'],
  ['responseTimeMs', 'Time (ms)'],
];

export default function ResearchPage() {
  const analytics = useAsync(() => api<Analytics>('/api/dashboard/analytics'), []);
  const [form, setForm] = useState({ city: 'Delhi', availableHours: 7, budgetInr: 2500 });
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const model = analytics.data?.crowdModelMetrics;

  return (
    <div className="mx-auto max-w-6xl space-y-6 px-4 py-8">
      <h1 className="text-3xl font-bold">Project research</h1>
      <p className="max-w-3xl text-sm text-ink/70">
        For project evaluation. A Branch-and-Bound optimizer selects the route, Gemini only explains it, and a separate validator checks time, budget and opening hours.
      </p>

      <section className="card">
        <h2 className="mb-3 text-xl font-bold">Compare planning methods</h2>
        <form className="flex flex-wrap items-end gap-3" onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError('');
          try { setEvaluation(await post<Evaluation>('/api/evaluation/run', form)); }
          catch (err) { setError((err as Error).message); }
          finally { setBusy(false); }
        }}>
          <Field label="City"><input className="input" required value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} /></Field>
          <Field label="Hours"><input className="input" type="number" min={3} max={12} value={form.availableHours} onChange={(e) => setForm({ ...form, availableHours: Number(e.target.value) })} /></Field>
          <Field label="Budget (₹)"><input className="input" type="number" min={500} max={20000} value={form.budgetInr} onChange={(e) => setForm({ ...form, budgetInr: Number(e.target.value) })} /></Field>
          <Button type="submit" busy={busy}>Run comparison</Button>
        </form>
        {error && <div className="mt-3"><ErrorBox message={error} /></div>}
        {evaluation && (
          <div className="mt-4 overflow-x-auto">
            <p className="mb-2 text-sm font-semibold">{evaluation.scenarioLabel}</p>
            <table className="data-table">
              <thead><tr><th>Method</th>{COLUMNS.map(([, l]) => <th key={l}>{l}</th>)}<th>Notes</th></tr></thead>
              <tbody>
                {evaluation.results.map((r) => (
                  <tr key={r.method}>
                    <th scope="row">{r.method}</th>
                    {COLUMNS.map(([k]) => <td key={k}>{show(r[k] as number | null)}</td>)}
                    <td className="min-w-64 text-ink/65">{r.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {analytics.loading && <Spinner label="Training and measuring the crowd model…" />}
      {analytics.error && <ErrorBox message={analytics.error} onRetry={analytics.retry} />}
      {model && analytics.data && (
        <>
          <section className="card">
            <h2 className="mb-2 text-xl font-bold">Crowd model (CART gradient boosting + EWMA)</h2>
            <p className="text-sm">{model.modelArchitecture} · {model.estimators} trees, depth {model.maxDepth} · {model.totalTrainingSamples} training samples, {model.realObservationCount} real reports</p>
            <p className="mt-1 text-sm">Holdout MAE {model.holdoutMaeMins} min · RMSE {model.holdoutRmseMins} min · R² {model.holdoutR2}</p>
            <p className="mt-2 rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
              Without enough real visitor reports, the model is trained and tested on simulated data. These scores show how well it fits that simulation, not real-world accuracy. {model.provenanceSummary}
            </p>
            <h3 className="mb-2 mt-4 font-bold">Feature importance</h3>
            <ul className="space-y-1 text-sm">
              {model.featureImportances.map((f) => (
                <li key={f.feature} className="grid grid-cols-[minmax(0,14rem)_1fr_3.5rem] items-center gap-2">
                  <span className="truncate">{f.feature}</span>
                  <span className="h-2 rounded bg-brand-soft"><span className="block h-2 rounded bg-brand" style={{ width: `${Math.min(100, f.importancePct)}%` }} /></span>
                  <span className="text-right tabular-nums">{f.importancePct}%</span>
                </li>
              ))}
            </ul>
          </section>
          <section className="card overflow-x-auto">
            <h2 className="mb-2 text-xl font-bold">Held-out benchmark</h2>
            <table className="data-table">
              <thead><tr><th>Model</th><th>Data</th><th>Samples</th><th>MAE</th><th>RMSE</th><th>Within 5 min %</th></tr></thead>
              <tbody>
                {analytics.data.crowdHeldOutBenchmark.models.map((m) => (
                  <tr key={m.model + m.datasetScope}><th scope="row">{m.model}</th><td>{m.datasetScope}</td><td>{m.sampleCount}</td><td>{m.maeMins}</td><td>{m.rmseMins}</td><td>{m.withinFiveMinAccuracyPct}</td></tr>
                ))}
              </tbody>
            </table>
            <p className="mt-2 text-xs text-ink/60">{analytics.data.crowdHeldOutBenchmark.note}</p>
          </section>
          <section className="card">
            <h2 className="mb-2 text-xl font-bold">Hybrid RAG index (BM25 + Gemini embeddings + RRF)</h2>
            <dl className="grid gap-2 text-sm sm:grid-cols-2">
              {Object.entries(analytics.data.ragIndexStatus).filter(([, v]) => typeof v !== 'object').map(([k, v]) => (
                <div key={k}><dt className="text-ink/60">{k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd className="font-semibold">{String(v)}</dd></div>
              ))}
            </dl>
          </section>
        </>
      )}
    </div>
  );
}
