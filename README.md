# Explore Barath

Agentic AI travel planner for India. It builds a timed route from your start point that respects
opening hours, time, budget, weather and expected crowds.

## Run it

You need Node.js 22.12 or newer (24.12+ avoids Firebase engine warnings) and PostgreSQL 14+
(or Docker).

```bash
npm install
cp .env.example .env        # then fill in the SQL_* values (see below)
docker compose up -d        # skip if you already run PostgreSQL
npm run db:push             # create the tables (answer yes if asked)
npm run dev                 # http://localhost:3000
```

For a local database, this in `.env` is enough:

```
SQL_HOST=localhost
SQL_PORT=5432
SQL_USER=explore
SQL_PASSWORD=choose-a-password
SQL_DB_NAME=explore
```

The first start loads the destination catalogue and datasets; give it a minute.

Production:

```bash
npm run build
npm start
```

## Credentials

| Feature | Needs | Without it |
| --- | --- | --- |
| Catalogue, planning, optimisation, validation | PostgreSQL | App cannot run |
| AI assistant | `GROQ_API_KEY` | Shows "not available" |
| Semantic retrieval (RAG) | External embeddings (not provided by Groq) | BM25 keyword ranking only |
| Route explanation | `GROQ_API_KEY` | Template sentence |
| Google map and road travel times | Maps keys (Maps JavaScript API, Routes API) | OpenStreetMap and distance-based estimates |
| Weather | Internet access (Open-Meteo, no key) | "No forecast available" |
| Google sign-in | A Firebase project | Guest mode |

`firebase-applet-config.json` points to the project's original Firebase project. To sign in from a
domain other than `localhost`, add it under Firebase Authentication > Settings > Authorized domains,
or replace the file with your own project's web config.

## Tests

```bash
npm run lint       # TypeScript check
npm test           # optimizer, cost model and Groq request shape (offline; no key needed)
```

API tests need a running server started with a local auth stub. **Use this only for testing**, never
in production, and on a test database because it creates trips and reports:

```bash
FIREBASE_AUTH_EMULATOR_HOST=localhost:9099 npm run dev     # terminal 1
npm run test:api                                           # terminal 2
```

In Windows PowerShell, terminal 1 is `$env:FIREBASE_AUTH_EMULATOR_HOST="localhost:9099"; npm run dev`.
Close that terminal afterwards so the setting is not reused.

## Folder structure

```
server.ts               entry point
src/client/             React app
  pages/                Home, Explore, Planner, Results, Assistant, Dashboard, Research
  components/           layout, cards, destination details, location picker, map, UI basics
  services/             API client, Firebase auth
  hooks/ utils/         voice input, routing, formatting, preferences
src/server/
  routes/               Express endpoints
  agents/               orchestrator, RAG, crowd, optimizer, explanation, validation, evaluation
  db/                   Drizzle schema and queries
  data/                 catalogue and dataset loader
  lib/ services/        Groq client, location search, access control
  middleware/ validation/
src/shared/             types, date and cost rules used by both sides
data/datasets/          CSV datasets
public/images/          images
tests/
docs/                   architecture and reference papers
```

## Data honesty

- **Crowd figures** are labelled as visitor reports, model predictions or simulated estimates. With
  few real reports the model learns from formula-generated data, so its holdout error is not
  real-world accuracy.
- **Reviews** include sample reviews written for this academic project.
- **Imported places** may use default opening hours (09:00–18:00), estimated fees, a neutral rating
  and coordinates from a single unverified source.
- **Budget** covers tickets, local transport, meals and a 10% buffer per day for the group. It does
  not include hotels or intercity fares.

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the research design.
