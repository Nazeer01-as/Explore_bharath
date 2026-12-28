import { and, eq, inArray } from 'drizzle-orm';
import { db, touristPlaces } from '../db/repository.ts';
import { embedTexts, GEMINI_EMBEDDING_MODEL } from '../lib/geminiClient.ts';
import type { HybridRagEvidence, PlaceRecord } from '../../shared/types.ts';

const queryEmbeddingCache = new Map<string, { vector: number[]; expiresAt: number }>();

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

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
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

// Versioned so vectors written by an older (incorrect) batching method are rebuilt.
const VECTOR_VERSION = `${GEMINI_EMBEDDING_MODEL}|per-document-v2`;

async function ensurePlaceEmbeddings(places: PlaceRecord[]): Promise<Map<number, number[]>> {
  const map = new Map<number, number[]>();
  if (places.length === 0) return map;
  const rows = await db
    .select({ id: touristPlaces.id, embeddingVector: touristPlaces.embeddingVector })
    .from(touristPlaces)
    .where(
      and(
        inArray(touristPlaces.id, places.map((p) => p.id)),
        eq(touristPlaces.embeddingModel, VECTOR_VERSION)
      )
    );
  for (const r of rows) {
    if (Array.isArray(r.embeddingVector) && r.embeddingVector.length > 0) {
      map.set(r.id, r.embeddingVector);
    }
  }

  const missing = places.filter((p) => !map.has(p.id)).slice(0, 60);
  if (missing.length > 0) {
    try {
      const vectors = await embedTexts(
        missing.map((p) => `title: ${p.name} | text: ${buildPlaceDocument(p)}`)
      );
      if (vectors.length !== missing.length) {
        throw new Error(`Expected ${missing.length} embeddings, received ${vectors.length}.`);
      }
      const now = new Date();
      await Promise.all(
        missing.map((p, i) => {
          if (!vectors[i].length) return undefined;
          map.set(p.id, vectors[i]);
          return db
            .update(touristPlaces)
            .set({ embeddingVector: vectors[i], embeddingModel: VECTOR_VERSION, embeddingUpdatedAt: now })
            .where(eq(touristPlaces.id, p.id));
        })
      );
    } catch (error) {
      console.warn(
        'Embedding generation failed; using lexical scores only:',
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  return map;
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
    embeddingModel: indexedRows[0]?.embeddingModel ?? GEMINI_EMBEDDING_MODEL,
    storageEngine: 'PostgreSQL Persistent Vector Storage (JSONB column on tourist_places)',
    retrievalPipeline:
      'Hybrid BM25 Lexical + Gemini Semantic Cosine Similarity + Reciprocal Rank Fusion (RRF)',
    queryCacheSize: queryEmbeddingCache.size,
    lastIndexedAt: lastIndexedAt > 0 ? new Date(lastIndexedAt).toISOString() : null,
  };
}

/**
 * Intelligent Processing Layer — Hybrid RAG Retrieval Engine
 * Combines BM25 lexical retrieval + Gemini persistent vector embeddings stored in PostgreSQL
 * using Reciprocal Rank Fusion (RRF).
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

  // Semantic retrieval using persistent PostgreSQL embeddings + cached query vector
  const semanticScores = new Map<number, number>();
  let usedEmbeddings = false;

  if (process.env.GEMINI_API_KEY && queryText.trim().length > 0) {
    try {
      const placeVectors = await ensurePlaceEmbeddings(places);
      const cacheKey = queryText.trim().toLowerCase();
      let queryVec: number[] | undefined;

      const cached = queryEmbeddingCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        queryVec = cached.vector;
      } else {
        const [fresh] = await embedTexts([`task: search result | query: ${queryText}`]);
        if (fresh && fresh.length > 0) {
          queryVec = fresh;
          if (queryEmbeddingCache.size >= 200) {
            const firstKey = queryEmbeddingCache.keys().next().value;
            if (firstKey) queryEmbeddingCache.delete(firstKey);
          }
          queryEmbeddingCache.set(cacheKey, {
            vector: fresh,
            expiresAt: Date.now() + 15 * 60 * 1000,
          });
        }
      }

      if (queryVec && queryVec.length > 0 && placeVectors.size > 0) {
        usedEmbeddings = true;
        for (const p of places) {
          const pv = placeVectors.get(p.id);
          if (pv) {
            const rawCos = cosineSimilarity(queryVec, pv);
            semanticScores.set(p.id, Number(Math.max(0, Math.min(1, (rawCos + 1) / 2)).toFixed(4)));
          }
        }
      }
    } catch (error) {
      console.warn(
        'Semantic retrieval fallback to lexical BM25:',
        error instanceof Error ? error.message : String(error)
      );
    }
  }

  // Reciprocal Rank Fusion over the rankers that actually produced a signal. A document with
  // no lexical match, or no vector, is unranked by that ranker (contributes 0).
  const rankMap = (scores: Array<[number, number]>) =>
    new Map(
      scores
        .filter(([, score]) => score > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([id], index) => [id, index + 1])
    );
  const bm25Ranks = rankMap(places.map((p) => [p.id, bm25Map.get(p.id)?.score ?? 0]));
  const semanticRanks = rankMap(Array.from(semanticScores.entries()));
  const rankerCount = usedEmbeddings ? 2 : 1;

  const rrfK = 12;
  const evidence: HybridRagEvidence[] = places.map((place) => {
    const bm25Entry = bm25Map.get(place.id) ?? { score: 0, matched: [] };
    const semScore = semanticScores.get(place.id) ?? 0;

    const reciprocal = (rank?: number) => (rank ? 1 / (rrfK + rank) : 0);
    const rrfRaw =
      reciprocal(bm25Ranks.get(place.id)) + reciprocal(semanticRanks.get(place.id));
    const maxRrf = rankerCount / (rrfK + 1);

    // Explicit boost if traveler explicitly named this attraction
    const explicitlyRequested = preferredAttractions.some(
      (pref) =>
        place.name.toLowerCase().includes(pref.toLowerCase()) ||
        pref.toLowerCase().includes(place.name.toLowerCase().split('(')[0].trim())
    );

    const relevance = usedEmbeddings
      ? 0.25 * bm25Entry.score + 0.2 * semScore
      : 0.45 * bm25Entry.score;
    const fusedScore = Number(
      Math.min(1, 0.55 * (rrfRaw / maxRrf) + relevance + (explicitlyRequested ? 0.25 : 0)).toFixed(4)
    );

    return {
      place,
      bm25Score: bm25Entry.score,
      semanticScore: semScore,
      fusedScore,
      matchedTerms: bm25Entry.matched,
      retrievalMethod: usedEmbeddings
        ? 'Hybrid RAG (BM25 + Gemini embeddings + RRF)'
        : 'BM25 lexical retrieval (embeddings unavailable)',
    };
  });

  return evidence.sort((a, b) => b.fusedScore - a.fusedScore);
}
