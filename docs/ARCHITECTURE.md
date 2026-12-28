# Explore Barath — System Architecture & Research Alignment

**Project Type:** Agentic AI-Based Crowd-Aware Hybrid-RAG Travel Planner for India  
**Methodology:** Agentic AI Workflow + Hybrid RAG + ML Crowd Prediction (GBDT + EWMA) + Mathematical Route Optimization (Branch-and-Bound)

---

## 1. Base Paper vs. Proposed Explore Barath Architecture

> **Critical Research Distinction:**  
> The existing base paper uses **Multi-Agent Reinforcement Learning (MARL)** with **Deep Q-Network (DQN)** to generate tourist destination sequences.  
> **Explore Barath** does **NOT** use MARL, DQN, Q-learning, shared policy networks, target networks, replay buffers, or multi-agent RL coordination.

```
┌──────────────────────────────────────────────────────────────────────────────┐
│  EXISTING BASE PAPER (NOT USED IN EXPLORE BARATH)                            │
│  Multi-Agent Reinforcement Learning (MARL) + Deep Q-Network (DQN)            │
│                                                                              │
│  Simulated Tourist Agents ──► Shared Policy / Target Networks ──► Q-Values   │
│         ▲                           ▲                                │       │
│         └────────────────── Replay Buffer ◄── Reward Updates ◄───────┘       │
│                                                                              │
│  Limitations: No explicit RAG grounding, opaque learned policy selection,    │
│  no deterministic hard-constraint verifier, limited explanation fidelity.    │
└──────────────────────────────────────────────────────────────────────────────┘

                                     VS.

┌──────────────────────────────────────────────────────────────────────────────┐
│  PROPOSED SYSTEM: EXPLORE BARATH                                             │
│  Agentic AI Workflow + Hybrid RAG + GBDT/EWMA + Branch-and-Bound Optimizer   │
│                                                                              │
│  [Input Layer]       Web UI · Text-Based AI Assistant · Trip Requirements    │
│          │                                                                   │
│          ▼                                                                   │
│  [Orchestration]     Central Agentic AI Orchestrator (orchestrator.ts)       │
│          │                                                                   │
│          ▼                                                                   │
│  [Intelligent Processing Layer]                                              │
│     • User Context & Personalization + Persistent Memory (userContext.ts)    │
│     • Weather Context (Open-Meteo inside routeOptimizer.ts)                  │
│     • Hybrid RAG Retrieval (BM25 + Gemini Embeddings + RRF, hybridRag.ts)    │
│     • Visitor Experience Scoring (5-Aspect ABSA, visitorExperience.ts)       │
│     • Crowd Intelligence (CART GBDT + EWMA Calibration, crowdAgent.ts)       │
│          │                                                                   │
│          ▼                                                                   │
│  [Optimization Layer] (OWNER OF ROUTE SELECTION)                             │
│     • Constraint-Aware Branch-and-Bound Solver (routeOptimizer.ts)           │
│     • Single User-Selected Mode via Google Routes API (+ Haversine fallback) │
│     • selectBestFeasibleRoute() locks the final feasible route               │
│          │                                                                   │
│          ▼                                                                   │
│  [Decision & Verification Layer]                                             │
│     • Gemini Explanation Module (decisionAgent.ts) — EXPLAIN-ONLY            │
│       (Never selects, reorders, invents stops, or overrides constraints)     │
│     • Independent Deterministic Validation (validationAgent.ts)              │
│       (Verifies catalogue grounding, hours, buffers, budget, return leg)     │
│          │                                                                   │
│          ▼                                                                   │
│  [Feedback Layer]    User Ratings · Preference Learning · EWMA Wait Updates  │
│                                                                              │
│  [Separate Research Layer] (decoupled from normal itinerary generation)      │
│     • Research Evaluation Engine (evaluationEngine.ts)                       │
│       6-Config Ablation · Crowd MAE/RMSE/±5m · Review Acc & Macro F1         │
└──────────────────────────────────────────────────────────────────────────────┘
```

| Dimension | Base Paper (MARL / DQN) | Explore Barath (Proposed) |
| :--- | :--- | :--- |
| **Core Paradigm** | Multi-Agent Reinforcement Learning (MARL) | Agentic AI Workflow (specialized functional modules) |
| **Route Selection** | Deep Q-Network (DQN) policy network | Deterministic Branch-and-Bound mathematical optimizer |
| **Experience Replay** | Replay buffer & target network updates | No RL replay buffers or target networks |
| **Destination Grounding** | Simulated/static environment nodes | PostgreSQL catalogue (about 1,940 places, mixed verification levels) + Hybrid RAG (BM25 + Gemini Embeddings + RRF) |
| **Crowd Modeling** | RL environment congestion state | Trained TypeScript CART GBDT + EWMA feedback calibration with explicit provenance (`real_observed`, `trained_gbdt_model`, `simulated_prior`) |
| **Routing & Mode** | Implicit transition costs | Single user-selected transport mode (`DRIVE`, `TRANSIT`, `TWO_WHEELER`, `WALK`) via Google Routes API + Haversine fallback |
| **LLM Responsibility** | Not applicable | Gemini (`decisionAgent.ts`) strictly **explains** the locked optimizer route and parses text replans |
| **Constraint Safety** | Soft reward penalties | Independent deterministic verifier (`validationAgent.ts`) checking hours, last entry, budget, and return-to-origin |

---

## 2. Seven-Stage Proposed Itinerary Workflow

```
Stage 1: User Context & Memory Loading (userContext.ts)
   └─ Parse plain-English/form trip requirements (city/state, date, hours, budget, single transport mode)
   └─ Retrieve persistent preferences, saved trip signals, and EWMA observation count from PostgreSQL
          │
          ▼
Stage 2: Hybrid RAG Candidate Retrieval (hybridRag.ts)
   └─ Retrieve catalogue destinations from PostgreSQL (primary source; no live Google Places discovery)
   └─ Score via BM25 lexical matching + Gemini semantic embeddings + Reciprocal Rank Fusion (RRF)
          │
          ▼
Stage 3: Visitor Experience & Crowd Intelligence (visitorExperience.ts, crowdAgent.ts)
   └─ Load aspect-based review scores (curated sample reviews where available)
   └─ Predict time-slot queue waits via trained CART GBDT + EWMA memory with provenance tags
          │
          ▼
Stage 4: Travel Matrix & Weather Context (routeOptimizer.ts)
   └─ Fetch Open-Meteo weather forecast for the trip date/destination
   └─ Compute single-mode travel time & distance matrix via Google Routes API (routes.googleapis.com)
   └─ Automatically fall back to transparent Haversine matrix if Routes API is unavailable
          │
          ▼
Stage 5: Mathematical Route Optimization & Selection (routeOptimizer.ts)
   └─ Run constraint-aware Branch-and-Bound solver (time windows, 25-min pre-closing buffer, budget, return leg)
   └─ Call selectBestFeasibleRoute(alternatives, profile) to LOCK the final feasible route
          │
          ▼
Stage 6: Gemini Route Explanation (decisionAgent.ts)
   └─ Pass locked optimizer-selected route to explainOptimizerSelectedRoute()
   └─ Generate natural-language explanation of trade-offs, crowd timing, travel time, and budget
   └─ Strict rule: Gemini cannot select, reorder, invent destinations, or override constraints
          │
          ▼
Stage 7: Independent Validation & Persistence (validationAgent.ts, repository.ts)
   └─ Audit final itinerary for catalogue authenticity, opening hours, last entry, overlap, budget, and return feasibility
   └─ Persist validated itinerary snapshot and telemetry to PostgreSQL for future personalization & research
```

---

## 3. Data-Flow Diagram (DFD)

```
 [Traveller]
    │  (1) Trip requirements / text replan prompt / single transport mode
    ▼
 [React Web UI]  ───────►  [Express REST API (server.ts)]
    ▲                                │
    │ (7) Validated                  ▼
    │     Itinerary +         [Central Orchestrator]
    │     Explanation          │      │      │      │
    │                          ▼      ▼      ▼      ▼
    │                   [PostgreSQL] [Open-Meteo] [Google Routes] [Gemini API]
    │                   • Catalogue  • Weather    • Distance &    • Embeddings
    │                   • Reviews      forecast     duration        (Hybrid RAG)
    │                   • Prefs                     (single mode) • Route
    │                   • EWMA logs                                 explanation
    │                   • Eval runs                               • ABSA scoring
    │                          │
    │                          ▼
    │                   [Feedback Loop]
    │                   POST /api/travel/feedback
    │                   ──► updates user preferences
    │                   ──► logs actual wait mins into crowd_observations (EWMA)
    └──────────────────────────┘
```

---

## 4. Source layout

The folder structure is listed in the [README](../README.md#folder-structure). The agents are in
`src/server/agents/`, the React app in `src/client/`, and persistence in `src/server/db/`.

---

## 5. Google Maps vs. Google Places Separation

- **Retained:** **Google Routes API** (`routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix`) for travel-time and distance estimation on the user's single selected transport mode (`DRIVE`, `TRANSIT`, `TWO_WHEELER`, `WALK`), with automatic Haversine fallback when the API key is missing or unavailable.
- **Removed:** Automatic live tourist destination discovery via **Google Places API** (and related nearby facilities endpoints/components). All tourist attractions come strictly from the verified Pan-India PostgreSQL catalogue (about 1,940 places across 28 States & 8 UTs, at mixed verification levels).

---

## 6. Separate Research Evaluation Methodology (`evaluationEngine.ts`)

Decoupled from normal user itinerary generation and accessible via the **Evaluation Lab** (`POST /api/evaluation/run`, `GET /api/evaluation/history`):

1. **6-Configuration Ablation Benchmark:** Compares live backend solver runs across 6 feature configurations (persisted to PostgreSQL for run-over-run inspection).
2. **Held-Out Crowd Prediction Diagnostics:** Computes genuine **MAE**, **RMSE**, **±5m Accuracy %**, **R²**, and **Crowd Level Match %** against Mean Constant and Static Heuristic baselines, tagging data provenance transparently (`real_observed`, `trained_gbdt_model`, `simulated_prior`).
3. **Labelled Review Classification Benchmark:** Evaluates live Gemini ABSA outputs against `LABELLED_REVIEW_SAMPLES` reporting both **Accuracy %** and **Macro F1-score %** across dimension (`dimensionAccuracyPct`, `dimensionMacroF1Pct`), sentiment (`sentimentAccuracyPct`, `sentimentMacroF1Pct`), and crowd complaint flag (`crowdComplaintAccuracyPct`, `crowdComplaintF1Pct`).
4. **Integrity Policy:** Zero fabricated metrics or hardcoded improvements.

## 7. Limits to state in an evaluation

- The GBDT is bootstrapped from formula-generated priors until real observations exist.
- The review benchmark runs only with a Gemini key; the LLM-only ablation row is otherwise "Not run".
- Branch-and-Bound searches a shortlisted candidate set, so it is optimal within that shortlist only.
