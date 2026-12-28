# Explore Barath: audit and rebuild report (28 December 2026)

## 1. Issues found (by priority)

**Security and privacy**
- Travel history could return other people's trips and feedback.
- A share token allowed actions on someone else's trip.
- An invalid sign-in token was silently treated as a guest.
- The analytics endpoint exposed recent itineraries.

**Correctness**
- `npm install` failed on a dependency conflict (`esbuild` against Vite 8).
- The dataset loader was never called, so "Most Visited" was empty.
- Route alternatives scored with different weights were compared with each other.
- The route search did not bound and prune like Branch-and-Bound.
- A batch of texts was embedded as a single vector, so semantic retrieval was wrong.
- Rank fusion included rankers with no signal, adding arbitrary order.
- Wait-time smoothing started from a constant instead of the model's prediction.
- Crowd data was loaded with about 120 queries per optimisation.
- Evaluation showed hard-coded or unsupported figures.

**Interface**
- About 10,000 lines of overlapping screens, with technical detail shown to ordinary users.

## 2. Errors fixed
All of the above, plus: ownership checks on view, save, share and delete; rate limits on costly
endpoints; input validation; generic server error messages; clear messages for impossible plans
(422) and a missing Gemini key (503); `npm start` now works on Windows.

## 3. Features improved
- True Branch-and-Bound: on three test cities it visits 53-69% fewer nodes than exhaustive search
  and returns the same best route.
- One cost model (tickets, transport, meals, buffer) with number of travellers.
- New responsive interface: Home, Explore, Planner, Results, Assistant, My trips, Research.
- Results: timeline, map, weather, expenses, validation, remove/add place, undo, share, multi-day.
- Crowd figures labelled as visitor reports, model prediction or simulated estimate.
- Main JavaScript bundle reduced from 1,116 kB to about 353 kB; other pages load on demand.

## 4. Removed
The presentation layer was rewritten rather than patched. These were not carried over; the code is
in your original zip if you want any of them back:
- Hotel, flight, car, bike and bus partner links, and the booking screen
- Floating assistant button (the Assistant page replaces it)
- Map-marker explorer on Explore, and "nearest" sorting
- Official tourism statistics panel and the state/district directory picker
- Route and review weight sliders; natural-language box on the planner (use the Assistant)
- Automatic reading aloud of replies (a "Read aloud" button remains)
- `recharts`, unused images, AI Studio folder and screenshots, `bun.lock`, `metadata.json`

Research PDFs moved from the public web folder to `docs/reference/`.

## 5. Folder structure
See the README.

## 6. Tested
On a clean copy of the delivered zip with a fresh database:
- Type check and production build.
- 5 unit tests (optimizer, cost model, Gemini request shape against a local stub).
- 8 API tests (catalogue, filters, validation, planning, replanning, ownership, save/share/delete,
  accounts with a local auth stub, multi-day, assistant unavailable, evaluation).
- Browser journeys: home, destination details, search and filters, planner and location search,
  results and map markers, remove/undo/add/crowd/transport changes, reload, save, share (view only),
  open and delete trips, preferences, assistant unavailable, multi-day, unknown destination, research
  comparison, server unreachable, sign-in failure without network, 390 px mobile width.

## 7. Needs credentials or internet (NOT tested)
- Live Gemini: assistant replies and modifications, embeddings, explanations, review classification.
- Google Maps display and Routes API (needs keys).
- Live Open-Meteo forecast and OpenStreetMap map tiles.
- Real Google sign-in, sign-out, and the feedback form in the browser (the feedback API is tested
  with the auth stub).
- Voice input, device location, printing, `docker compose`, Windows and macOS.

## 8. Remaining limits
- The crowd model is bootstrapped from formula-generated data. Its holdout error measures fit to
  that formula, not real footfall.
- Reviews include template-written samples, and review scores partly come from a formula.
- Imported places may have default hours, estimated fees, neutral ratings and unverified coordinates.
- Optimality holds within the 8 shortlisted places, not the whole catalogue.
- Budgets exclude hotels and intercity fares.
- Many places have no photo. Several bundled photos appear to be AI-generated; replace them with
  licensed real photos if that matters for your submission.
- `npm audit` reports 4 moderate issues from an old `esbuild` inside `drizzle-kit`, which is used
  here only to create tables.
