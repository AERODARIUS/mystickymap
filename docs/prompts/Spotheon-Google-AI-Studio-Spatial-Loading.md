# Implement session-cached geographic loading in Spotheon

Work in the existing Spotheon React, TypeScript, Google Maps and Firebase app. Implement this change in the repository, including tests and rollout instructions. Inspect the current code first, summarize your design briefly, then proceed with the implementation. Preserve the existing UI and user workflows.

## Goal

Load public notes in fixed geographic cells around the area being explored. Keep previously loaded cells in memory for the lifetime of the open app tab. Maintain live updates for active cells. When someone retraces their route, reuse unchanged data and fetch only what changed.

**Acceptance criterion:** On a normal A → B → A trip in one tab with unchanged data, the return leg downloads zero previously loaded note payloads. Small revision checks are allowed and must be counted separately. Deduplicating after receiving the same documents again fails this requirement.

Apply this to public Spotheon notes generally. The Uruguay benefits dataset is a future workload. Do not import it, build a promotions feature, change billing, deploy, publish, or modify production data or configuration. Implement and test locally. Leave the new behavior behind a feature flag, disabled by default until migration and verification are complete.

## Inspect the existing app

- Read AGENTS.md and follow the project conventions. Check src/App.tsx, src/hooks/useNotes.ts, src/lib/notesQuery.ts and src/firebase.ts. Trace all consumers of public notes, owner notes, refresh and tab visibility. The current public subscription can load every active public note.
- Reuse src/hooks/useMapViewport.ts, src/lib/markerClustering.ts and src/components/MapMarkers.tsx. The existing viewport and clustering logic determines what to render. Move geographic selection upstream so it also limits network and database work.
- Inspect AnchorView, ARView, QRNotesView, GroupFilterProvider, custom map editors, EmbedMapView including its fallback query, AdminDashboard, AdminCsvImporter, all note mutation paths, moderation, security rules, indexes, functions and tests.
- Read the database ID from the project's existing configuration. Spotheon uses a named Firestore Enterprise Native database in us-west2. The separate (default) database is not the target. Do not change firebase-applet-config.json. Verify which database the rules, indexes, functions and migration commands would target. Never assume the checked-in indexes are deployed.

## Geographic coverage

1. Use a deterministic fixed grid shared by the app, backend and migration. Start with Web Mercator tiles at fixed level 15, roughly 1 km across at Montevideo's latitude. Store or derive one canonical cell key per note. Keep this grid independent of camera zoom. Test edge ownership, longitude wrap, latitude limits and invalid coordinates.
2. For a small street-level viewport, start with the center cell and eight neighbors. Cover the actual visible bounds plus a modest buffer. Prioritize visible cells and prefetch only adjacent cells likely to be needed. The 3 × 3 area is a starting point, not a hard limit that leaves gaps on larger screens.
3. Use the settled map viewport for map browsing, even when GPS is disabled or the user explores a distant city. Reuse map idle events, avoid requests on every movement, use hysteresis near cell boundaries and skip intermediate cells on long jumps. Do not initialize a global note query while waiting for bounds.
4. Bound cell count, concurrent requests, listeners and response sizes. At wide zoom levels use bounded, precomputed public cluster summaries, then transition to individual pins when coverage is affordable. Never enumerate every fine cell in a country or download all notes to calculate clusters. Prevent double counting between levels. Protect counts from revealing restricted notes. Respect filters or clearly indicate when a finer zoom is needed for filtered results.

## Session cache and synchronization

- Use one shared in-memory store above view components. Maintain notes by stable ID, membership and revision per cell, and pending requests by scope and cell. Cache successful empty results. Distinguish missing, loading, complete, stale, partial and failed cells. A canceled, failed or incomplete request must remain retryable. Do not mark a paginated cell complete before its final page.
- Compute the difference between required and cached cells before fetching. Coalesce overlapping requests, including React Strict Mode remounts. Ignore late responses from retired requests or prior identities. Keep inactive cells cached while detaching their live subscriptions and removing their markers. Reuse data across Map, Nearby and AR where visibility permits.
- Avoid reopening full note listeners on cached cells. Prefer a lightweight per-cell revision listener for active cells plus an authorized, resumable change feed. An equivalent design is acceptable if the tests prove the same network behavior. Unchanged revisions reuse the cache. A newer revision retrieves only changed records and removals. Avoid a global change feed or polling every visited cell.
- Design a race-safe initial snapshot and cursor handoff. Changes during the first load, pagination, reconnection or listener attachment must not be missed. Handle duplicate and out-of-order events, equal timestamps, moves across cells, deletion, moderation, publication changes and rapid edits. Invalidate both old and new cells on moves. An older response must never resurrect a deleted or restricted note.
- Ensure trusted code maintains revisions and changes for every writer, including CSV batches and administrative operations. Prefer atomic writes where practical. If using asynchronous triggers, make them idempotent, reconcile missed or reordered events, and explain consistency windows. Do not rely on a client-supplied timestamp or an updatedAt-only query to detect deletions. Keep change history bounded. If a cursor is lost or too old, reconcile the affected cell only and record why.
- Returning to a visible tab or reconnecting should resynchronize active revisions and local expiration without clearing the entire cache. Hide expired notes locally at the correct time, including while stationary, and recheck on resume. Preserve the existing server clock handling, server-side expiration and authorization. Define the offline behavior for content whose access can no longer be verified. Clear identity-sensitive caches and subscriptions on logout or account changes.
- Keep lightweight marker fields in memory. Lazy-load and cache heavy details by note ID and version where practical. Preserve search, filters and popup behavior. A Firestore client that retrieves a full document and then strips fields has already paid for the transfer. Explain how any lightweight representation actually reduces downloads. Avoid persistent storage of private content. Document memory growth and any exceptional recovery that can cause a refetch.

## Preserve each user workflow

| Surface | Required behavior |
| --- | --- |
| Map | Browse by camera bounds, retain existing clustering, selection, filters and shared map links. |
| Nearby / AnchorView | Use the existing effective origin, including a shared area, and the selected 100 m–10 km radius. Cover all intersecting cells, apply exact distance filtering, and support bounded pagination for large searches. Never label partial results as complete. |
| AR | Use the actual GPS position and preserve the existing 100 m distance and heading logic. |
| Direct links and QR | Resolve a specific authorized note by ID even outside loaded cells. Never download the entire collection to find it. |
| My Notes | Preserve the owner's private, unlisted, expired and managed notes independently of map coverage. Merge by ID without exposing them to others. Avoid eagerly loading a large owner's entire history on every public map visit. |
| Custom maps and embeds | Preserve publication, domain, visibility and preview rules. Remove any hidden global public-note fallback when spatial loading is enabled. Keep embed-only data isolated. |
| Administration | Keep authorized global management, imports, duplicate detection and exports available independently of the visitor cache. Never use a partial map cache as a complete inventory. |

Audit group lists, search, filters and counts that currently assume a complete array. Keep existing global functions complete using separate scoped or paginated queries as needed. Do not silently narrow searches to visited locations.

## Firebase correctness and rollout

- Use bounded indexed reads or direct key lookups. Repeated full collection scans for individual cells defeat the design. Provide the exact indexes, query shapes and a staging Query Explain verification procedure for the named Enterprise database. Distinguish measured results from estimates. Account for metadata reads, listeners, summary updates, index writes and change-history storage.
- Keep the canonical notes as the source of truth. If adding fields, update types, strict Firestore field allowlists, key-count limits, validators and all writers. If adding derived collections, restrict writes to trusted code. Never let a stale projection, change log, tombstone, summary or client cache bypass authorization or expose restricted content. Enforce visibility on the server, including for direct links and server code using the Admin SDK. Preserve existing App Check and authentication protections.
- Add a safe, idempotent, resumable migration with dry-run as the default, an explicit target database guard, bounded batches, validation, progress and a reconciliation report. Handle malformed coordinates and concurrent writes. Do not run it against production. Include the sequence for preparing indexes and rules, enabling change tracking, backfilling existing notes, verifying coverage, gradual activation and rollback.
- Integrate the flag through the existing feature flag system and Remote Config template. Never run legacy and spatial subscriptions simultaneously. A spatial request failure must not silently start a global download. Use bounded retries and localized recovery states.
- Follow AGENTS.md, including full en/es/pt/fr i18n parity, English defaults, browser locale behavior and existing UI conventions. Avoid unrelated changes.

## Prove it works

Instrument the data-access boundary in tests. Count requests, notes actually transferred, revision checks, changed records, active listeners, cache hits, estimated bytes and recovery reloads separately. Do not log personal locations, note bodies or identifiers in production telemetry.

1. Test a fixed 3 × 3 window. A cold start covers nine cells. Moving east one cell adds only three new cells. Returning west downloads zero unchanged note bodies. Repeat the route, oscillate on a boundary, revisit empty cells, switch views and hide/resume the tab. Verify that listeners and memory do not grow with repeated visits to the same areas.
2. While away, create, edit, move, delete, expire, hide and unpublish notes. Verify correct results on return without reloading unrelated records. Test changes during initial load, stale cursors, offline recovery, failed pages, competing requests, permission denial and account switching.
3. Test remote map browsing, GPS denial, low zoom, a dense area, large Nearby radii, AR, group/search filters, QR links outside the current area, custom maps, administrator imports and owner access. Verify that unauthorized clients cannot read or forge derived data.
4. If the local dataset is available, use only coordinates and pin IDs from data_to_import/beneficios_uruguay_20261214/ubicaciones/pines.csv for an offline benchmark. Start at latitude −34.905, longitude −56.186. At fixed grid level 15 move the center tile five columns east and five back, keeping the same row and a 3 × 3 window. The 5,724-pin snapshot produced 387 initial pins, 894 distinct pins across 24 cells, and zero additional pins on return. These are fixture counts, not billed reads. If unavailable, use an equivalent synthetic fixture. Never upload these records or hardcode the results.
5. Run npm test, npm run lint, npm run build, npm run test:integration using emulators, and relevant Functions checks. Verify both flag states. Fix regressions and report any checks you could not run. Do not claim emulator results establish production billing or index performance.

Finish with the files changed, design decisions, measured before/after results, remaining limitations and exact operator steps to enable or roll back safely. Keep the flag off and production untouched.
