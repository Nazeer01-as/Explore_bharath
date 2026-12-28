import { db, touristPlaces } from '../db/repository.ts';
import type { HybridRagEvidence, PlaceRecord } from '../../shared/types.ts';

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 2);
}

function buildPlaceDocument(place: PlaceRecord): string {
  const revSummary = place.reviewAnalysis?.summary ?? '';
  const highlights = (place.reviewAnalysis?.keyHighlights ?? []).join(' ');
  return [
    place.name,
    place.city,
    place.state,
    place.region,
    place.tourismCategory,
    place.category,
    place.tags.join(' '),
    place.nearbyHighlights.join(' '),
    place.description,
    place.historicalContext,
    place.bestTimeToVisit,
    place.unescoSite ? 'unesco world heritage site' : '',
    revSummary,
    highlights,
  ].join(' ');
}

/**
 * Pure TypeScript BM25 lexical scoring over verified destination records.
 */
function computeBm25Scores(
  queryTokens: string[],
  docs: Array<{ id: number; tokens: string[] }>
): Map<number, { score: number; matched: string[] }> {
  const N = docs.length || 1;
  const avgdl = docs.reduce((acc, d) => acc + d.tokens.length, 0) / N || 1;
  const k1 = 1.5;
  const b = 0.75;

  const df = new Map<string, number>();
  for (const token of new Set(queryTokens)) {
    let count = 0;
    for (const d of docs) {
      if (d.tokens.includes(token)) count++;
    }
    df.set(token, count);
  }

  const out = new Map<number, { score: number; matched: string[] }>();
  for (const d of docs) {
    const tfMap = new Map<string, number>();
    for (const t of d.tokens) tfMap.set(t, (tfMap.get(t) ?? 0) + 1);

    let score = 0;
    const matched: string[] = [];
    for (const q of new Set(queryTokens)) {
      const tf = tfMap.get(q) ?? 0;
      if (tf === 0) continue;
      matched.push(q);
      const nq = df.get(q) ?? 0;
      const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (d.tokens.length / avgdl))));
    }
    out.set(d.id, { score, matched });
  }

  const maxScore = Math.max(...Array.from(out.values()).map((v) => v.score), 1e-6);
  for (const [id, v] of out.entries()) {
    out.set(id, { score: Number((v.score / maxScore).toFixed(4)), matched: v.matched });
  }
  return out;
}

export async function getRagIndexStatus() {
  const rows = await db
    .select({
      id: touristPlaces.id,
      city: touristPlaces.city,
      embeddingVector: touristPlaces.embeddingVector,
      embeddingModel: touristPlaces.embeddingModel,
      embeddingUpdatedAt: touristPlaces.embeddingUpdatedAt,
    })
    .from(touristPlaces);

  const indexedRows = rows.filter(
    (r) => Array.isArray(r.embeddingVector) && r.embeddingVector.length > 0
  );
  const vectorDimensions =
    indexedRows.length > 0 ? indexedRows[0].embeddingVector!.length : 0;
  const lastIndexedAt = indexedRows
    .map((r) => r.embeddingUpdatedAt?.getTime() ?? 0)
    .reduce((max, t) => Math.max(max, t), 0);

  return {
    totalPlaces: rows.length,
    indexedVectors: indexedRows.length,
    vectorDimensions,
    embeddingModel: indexedRows[0]?.embeddingModel ?? 'none (Groq does not provide embeddings)',
    storageEngine: 'PostgreSQL Persistent Vector Storage (JSONB column on tourist_places)',
    retrievalPipeline: 'BM25 Lexical Retrieval + Reciprocal Rank Fusion (RRF)',
    queryCacheSize: 0,
    lastIndexedAt: lastIndexedAt > 0 ? new Date(lastIndexedAt).toISOString() : null,
  };
}

/**
 * Intelligent Processing Layer — RAG Retrieval Engine
 * Uses BM25 lexical retrieval over verified destination records stored in PostgreSQL
 * with Reciprocal Rank Fusion (RRF). (Groq does not provide an embeddings API.)
 */
export async function runHybridRagRetrieval(options: {
  places: PlaceRecord[];
  interests: string[];
  preferredAttractions: string[];
  crowdTolerance: string;
  groupType: string;
  naturalLanguagePrompt?: string;
}): Promise<HybridRagEvidence[]> {
  const {
    places,
    interests,
    preferredAttractions,
    crowdTolerance,
    groupType,
    naturalLanguagePrompt,
  } = options;

  const queryParts = [
    ...interests,
    ...preferredAttractions,
    crowdTolerance === 'low' ? 'peaceful serene quiet calm garden uncrowded' : '',
    groupType === 'seniors' ? 'accessible shaded calm flat walkways' : '',
    groupType === 'family' ? 'museum heritage garden cultural' : '',
    naturalLanguagePrompt ?? '',
  ].filter(Boolean);

  const queryText = queryParts.join(' ');
  const queryTokens = tokenize(queryText);

  const docs = places.map((p) => ({
    id: p.id,
    tokens: tokenize(buildPlaceDocument(p)),
  }));
  const bm25Map = computeBm25Scores(queryTokens, docs);

  // Reciprocal Rank Fusion over BM25 lexical matches.
  const bm25Ranks = new Map(
    places
      .map((p) => [p.id, bm25Map.get(p.id)?.score ?? 0] as [number, number])
      .filter(([, score]) => score > 0)
      .sort((a, b) => b[1] - a[1])
      .map(([id], index) => [id, index + 1])
  );

  const rrfK = 12;
  const maxRrf = 1 / (rrfK + 1);
  const evidence: HybridRagEvidence[] = places.map((place) => {
    const bm25Entry = bm25Map.get(place.id) ?? { score: 0, matched: [] };
    const rank = bm25Ranks.get(place.id);
    const rrfRaw = rank ? 1 / (rrfK + rank) : 0;

    // Explicit boost if traveler explicitly named this attraction
    const explicitlyRequested = preferredAttractions.some(
      (pref) =>
        place.name.toLowerCase().includes(pref.toLowerCase()) ||
        pref.toLowerCase().includes(place.name.toLowerCase().split('(')[0].trim())
    );

    const fusedScore = Number(
      Math.min(1, 0.55 * (rrfRaw / maxRrf) + 0.45 * bm25Entry.score + (explicitlyRequested ? 0.25 : 0)).toFixed(4)
    );

    return {
      place,
      bm25Score: bm25Entry.score,
      semanticScore: 0,
      fusedScore,
      matchedTerms: bm25Entry.matched,
      retrievalMethod: 'BM25 lexical retrieval (Groq has no embeddings API)',
    };
  });

  return evidence.sort((a, b) => b.fusedScore - a.fusedScore);
}
