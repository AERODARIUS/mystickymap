# Spotheon 📍✨

## Local Firebase development

Install dependencies with `npm ci --legacy-peer-deps` and `npm ci --prefix functions`. Use Java 21 or later on PATH.
Run `npm run emulators` in one terminal and `npm run dev` in another.
Set the Google Maps browser key in your local environment as usual. Maps is a separate live service.

Vite development and loopback previews use the demo-spotheon Auth, Firestore and Functions
emulators. The local default database starts empty and uses the repository rules. Local users
and notes are separate from production. Remote Config uses bundled defaults. Stopping the
emulators does not switch the client to live Firebase. Stop them before running integration tests.
For a deliberate live check only, set `VITE_USE_PRODUCTION_FIREBASE=true` and restart Vite.
Unset it immediately afterward. Hosted production builds use the configured named database.


**Spotheon** is an innovative augmented reality (AR) social application that allows users to "stick" digital notes to physical locations in the real world. By combining real-time geolocation with AR visualization, speech technology, and QR sharing, it creates a persistent layer of digital messages on top of the physical environment.

---

## 📱 Progressive Web App (PWA) Capabilities

Spotheon is engineered as a high-performance **Progressive Web App**, providing a native-like experience optimized for mobile utility and offline resilience.

### Core PWA Features
- **One-Tap Installation**: Add the app to your home screen for full-screen immersion, removing browser chrome and address bars.
- **Offline First Architecture**: 
  - **Service Workers**: Essential assets, map components, and core UI are cached for instant loading even without an internet connection.
  - **Firestore Persistence**: Your notes and local data are stored in an on-device database. You can drop notes while offline; they will automatically sync to the cloud once you're back in range.
- **App Shortcuts**: Long-press the icon on your home screen to jump directly to:
  - 🎥 **AR View**: Instant camera calibration and note discovery.
  - ➕ **Drop a Note**: Quick-entry mode for leaving a mark at your current position.
- **Background Sync**: Ensures data integrity during intermittent connectivity common in urban exploring.
- **Standalone Display**: Native look-and-feel with defined theme colors and splash screens.

### How to Install

#### Mobile (iOS & Android)
1.  Open the app in your mobile browser.
2.  **iOS**: Tap the **Share** button and select **"Add to Home Screen"**.
3.  **Android**: Look for the **"Install Spotheon"** prompt or select **"Install App"** from the browser menu.

#### Desktop
-   Click the **Install Icon** in the right side of the address bar (Chrome/Edge) to run Spotheon as a standalone desktop application.

---

## 🚀 Key Features

### 1. 🌍 Perspectives & Discovery
- **2D Map View**: Interactive exploration of notes worldwide powered by Google Maps.
- **AR (Augmented Reality) View**: A heads-up display showing notes floating at their real-world coordinates relative to your camera.
- **Anchor View**: A location-aware list view showing notes sorted by "proximity to you," perfect for finding hidden gems nearby.

### 2. 📝 Advanced Note Creation
- **Voice Dictation**: Tap the microphone to convert your thoughts into text instantly using the Web Speech API.
- **Dynamic Styling**: Color-code your notes to match the mood or message.
- **Privacy Tiers**: 
  - **Public**: Visible to everyone on the map and AR view.
  - **Unlisted**: Only accessible via direct link or QR code.
  - **Private**: Secured for your eyes only.

### 3. 🏁 QR Integration & Sharing
- **QR Scanners**: Built-in scanner to instantly reveal hidden "Unlisted" notes found on physical stickers or signs.
- **QR Generation**: Every note can generate its own unique QR code, allowing you to bridge the physical-digital gap.

### 4. 💬 Social & Interaction
- **Discussions**: Reply to notes to start conversations linked to specific places.
- **Inherited Privacy**: Comments automatically respect the parent note's visibility (Public, Unlisted, or Private).
- **Mobile Optimized**: Smooth, bottom-sheet interaction for seamless mobile usage.

### 5. 🎙️ Accessibility & Localization
- **Text-to-Speech**: Have the app read notes aloud to you—ideal for eyes-up navigation.
- **Multilingual Support**: Fully localized in **English, Spanish, French, and Portuguese** (`en`, `es`, `pt`, `fr`) driven automatically by the user's browser language (`navigator.languages` / `navigator.language`, falling back to `en`), including synchronized `<html lang>`, default note language selection (`src/lib/language.ts`), and localized validation messages.
- **Localization Guardrails**: Strict no-hardcoded-copy and full-parity rules are documented in [`AGENTS.md`](AGENTS.md) and enforced automatically in [`src/lib/__tests__/i18nParity.test.ts`](src/lib/__tests__/i18nParity.test.ts) via `npm test`.

---

## 📱 Permissions Required

To provide the full AR and location experience, the app requires:
- **Location**: To place and find notes at specific coordinates.
- **Camera**: For the Augmented Reality view and QR scanning.
- **Microphone**: For voice-to-text dictation.
- **Motion/Orientation**: To orient the AR view correctly as you turn.

---

## 🛠️ Technology Stack

- **Frontend**: React 19, Vite, Tailwind CSS
- **PWA**: `vite-plugin-pwa` (Workbox)
- **Maps**: @vis.gl/react-google-maps
- **Backend/DB**: Firebase (Auth, Firestore, Hosting, Storage)
- **Configuration**: Firebase Remote Config for dynamic feature toggling.
- **QR Engine**: `html5-qrcode` & `qrcode.react`
- **Animations**: `motion` (Framer Motion)
- **Language**: `i18next`

---

## 👨‍💻 Developer Setup

### Running Locally with PWA Enabled
PWA features like service workers are typically disabled in development to prevent caching issues. To test the full PWA experience:

1.  **Install dependencies**:
    ```bash
    npm install
    ```
2.  **Set Environment Variables**:
    Add `GEMINI_API_KEY` and `GOOGLE_MAPS_PLATFORM_KEY` to your secrets.
3.  **Build & Preview**:
    ```bash
    npm run build
    npm run preview
    ```

### Deployment

[spotheon.app](https://spotheon.app/) runs on Firebase Hosting in the
`mystickymap` project. **Supply `GOOGLE_MAPS_PLATFORM_KEY` before building.**
[Vite](vite.config.ts) embeds the Maps browser key in the JavaScript bundle.
Hosting serves the files in `dist/`. Changing a Firebase Functions secret or
redeploying an existing bundle cannot add a missing key.

See [release verification and retention](docs/operations.md) for the preflight, source SHA,
rollback procedure and Firestore TTL configuration. For user-facing release
announcements, increment `version` and replace the localized
`changes` in [`src/release.ts`](src/release.ts). The build includes those notes
in the app bundle. Returning users see them once per browser or installed app
after opening the new version. A redeploy with the same release number keeps
the notice dismissed.

#### Manually deploy the App Hosting backend

The `mystickymap` App Hosting backend in `us-east4` is separate from the
`spotheon.app` Hosting site and Cloud Functions. Automatic rollouts are off.
After the tests pass on GitHub, replace `COMMIT_SHA` with the tested commit.

```sh
firebase apphosting:rollouts:create mystickymap --project mystickymap --git-commit COMMIT_SHA
```

Check [backend health](https://mystickymap--mystickymap.us-east4.hosted.app/api/health)
for HTTP 200 and `"status":"ok"`. This checks the Express server only.
The server bundle lives in `build/` and the public files live in `dist/`.

#### Build and publish the production site

1. In [Google Cloud Credentials](https://console.cloud.google.com/apis/credentials?project=mystickymap),
   select **GeoNotes AR - Production**. Check that its website restrictions
   allow `spotheon.app` and its API restrictions allow the Maps JavaScript API.
   Use the separate development key for localhost.
2. Supply the production key as `GOOGLE_MAPS_PLATFORM_KEY` in the build job's
   environment. For a manual build, you can instead set it in
   `.env.production.local` beside `package.json`. Git ignores this file.
   Keep the value out of commits and logs.
3. From the repository root, run the following commands together in Bash or
   PowerShell 7. The first command checks Vite's production environment without
   printing the key. The chain stops if the check or build fails.

```sh
node --input-type=module -e "
  import { loadEnv } from 'vite'
  const key = loadEnv('production', '.', '').GOOGLE_MAPS_PLATFORM_KEY?.trim()
  if ([undefined, '', 'undefined', 'YOUR_API_KEY'].includes(key)) {
    throw Error('Set GOOGLE_MAPS_PLATFORM_KEY before building')
  }
" &&
npm run build &&
firebase deploy --only hosting --project mystickymap
```

This check runs only in the command above. A standalone `npm run build` can
still succeed without a Maps key. The Hosting-only deploy leaves Functions,
Firestore rules, indexes, and data unchanged.

#### Verify and recover

Open [spotheon.app](https://spotheon.app/) in a fresh browser session and
confirm that map tiles and street labels render. If an installed PWA still
shows the old screen, close and reopen it to pick up the new service worker.

- **Google Maps API Key Required** means the app started without a usable
  key. Check the build environment, rebuild the intended release, and deploy
  Hosting again. On December 14, 2026, we restored the December 12 release
  (`183cf3b`) this way using the existing production key.
- **InvalidAppCheckTokenMapError** is a separate error. Confirm the browser
  loaded the deployed JavaScript bundle before investigating Firebase App
  Check and reCAPTCHA Enterprise. Keep Maps App Check enforcement enabled.

### Note translation

Spotheon uses [Google Translate](https://cloud.google.com/translate/) to translate notes on request. The app sends the note's plain text and language codes to the Cloud Translation API when the reader selects the translation action. The original stays visible beside the labeled result. See the [Google translation disclaimer](https://docs.cloud.google.com/translate/attribution#disclaimer).

To enable the feature in a Firebase deployment, enable `translate.googleapis.com` in its Google Cloud project with billing enabled. Grant the runtime service account for `translateNoteText` the Cloud Translation API User role (`roles/cloudtranslate.user`). The callable requires Firebase App Check from the web client and supports readers who haven't signed in. Deploy it together with the updated Hosting build.

Follow the [production build steps](#build-and-publish-the-production-site)
above, replacing only the final `firebase deploy` command with the following.

```sh
firebase deploy --only functions:translateNoteText,hosting --project mystickymap
```

### Contact email

The contact form calls the `sendContactMessage` Firebase function in
`mystickymap`. The function reads its Resend configuration from the
`CONTACT_EMAIL_CONFIG` secret in Cloud Secret Manager.

Create a Resend API key with sending access. For production, verify your
sending domain in Resend, use a sender address on that domain, and set the
recipient to the inbox that handles contact messages. For a test without a
verified domain, use `Spotheon <onboarding@resend.dev>` as the sender and
your Resend account email as the recipient.

From the repository root, run the following command and enter the configuration
as one line of JSON at the secret prompt.

```sh
firebase functions:secrets:set CONTACT_EMAIL_CONFIG --project mystickymap
```

```json
{"apiKey":"YOUR_RESEND_API_KEY","from":"Spotheon <contact@your-verified-domain.example>","to":"your-inbox@example.com"}
```

Keep the API key in Secret Manager and out of source control, frontend
environment variables, and logs.

```sh
npm ci --prefix functions
npm run build --prefix functions
firebase deploy --only functions:sendContactMessage --project mystickymap
```

After deployment, submit the contact form with a unique test marker in the
message. Confirm the form reports success, then check the matching email in
the Resend dashboard and the recipient's inbox. Form success confirms that
Resend accepted the request. The dashboard and inbox confirm delivery.

```sh
firebase functions:list --project mystickymap
firebase functions:secrets:get CONTACT_EMAIL_CONFIG --project mystickymap
firebase functions:log --only sendContactMessage --project mystickymap
```

- For a missing endpoint, check the project, function name, region, and
  export in `functions/lib/index.js`.
- For HTTP 401 or 403 before the callable handler runs, check the Cloud Run
  invocation policy against the intended access for the contact form.
- If the logs report missing or invalid configuration, verify the secret JSON,
  the deployed secret version, and the runtime service account's access.
- If Resend rejects the request, use the logged status and the Resend dashboard
  to check the API key, verified sender, and test recipient restriction.
- If Firestore rejects the rate-limit transaction, check the configured
  database and the runtime service account's Firestore permissions.

To rotate the key, create a replacement Resend sending key and run the same
secret command with the full JSON payload. Redeploy `sendContactMessage` so
it picks up the new version. After a successful test submission and delivery,
revoke the old Resend key and retire the old secret version once you no longer
need it for rollback.

### Spatial Geographic Loading (`enable_spatial_loading`)

Spotheon supports session-cached geographic loading over fixed Web Mercator level-15 (`z15`, ~1.2 km × 1.2 km at equator) cells, guarded by the Remote Config flag `enable_spatial_loading` (default **`false`** until deployed, backfilled, and verified).

#### Architecture & Data Model
- **Named Firestore Database**: All spatial collections live in the configured named Enterprise Native database `ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6` (`projectId: "mystickymap"`, region `us-west2`) — never `(default)`.
- **Derived Read Projections** (client writes denied in `firestore.rules`):
  - `spatialCells/{cellKey}`: cell metadata (`z`, `x`, `y`, `revision`, `minChangeSeq`, `activeCount`, `updatedAt`).
  - `spatialCells/{cellKey}/pins/{noteId}`: lightweight public pin payloads (location, style/metadata, `revision`, `expiresAt`, and 240-char plain-text `excerpt` + `contentTruncated` flag). Full `notes/{noteId}` content is lazily hydrated by note ID & `updatedAt`/revision version only when opened, avoiding large markdown payload downloads on initial map browse.
  - `spatialCells/{cellKey}/changes/{seq}`: bounded change feed (`MAX_CHANGES_PER_CELL = 100`) used on cell revisit to fetch only records changed since `lastSyncedSeq`.
  - `spatialClusterCells/{coarseKey}`: `z8` and `z11` regional cluster buckets queried at wide map zoom (`zoom < SPATIAL_PIN_MIN_ZOOM = 12`).
  - `spatialNoteIndex/{noteId}`: server-only idempotency ledger (`allow read, write: if false;` in client rules).
- **Session Store (`src/lib/spatialStore.ts`)**: Keeps loaded `z15` cells in memory for the lifetime of the open browser tab, subscribes to live updates for currently active cells (`MAX_ACTIVE_CELL_LISTENERS = 36`, max 4 concurrent cell fetches), uses revision checks on revisit to skip downloading unchanged payloads, and prunes locally expired notes between checks.

#### Composite Indexes & Query Explain Verification
Required composite indexes in [`firestore.indexes.json`](firestore.indexes.json) (including `pins` collection-group indexes on `expiresAt ASC, createdAt DESC, __name__ ASC` and `createdAt DESC, expiresAt ASC, __name__ ASC` for active expiration-filtered cell queries):

```sh
# Inspect the named database. The unscoped firebase.json Firestore block targets (default).
# Review a named-database config and the live index diff before any rules or index deployment.
firebase firestore:indexes --project mystickymap --database=ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6
```

Run a staging Query Explain check against `ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6` after index creation becomes `READY` to confirm index usage and scanned-document counts:

```sh
npx tsx -e '
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore, Filter, Timestamp } from "firebase-admin/firestore";
const db = getFirestore(initializeApp({ credential: applicationDefault(), projectId: "mystickymap" }), "ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6");
const now = Timestamp.now();
const snap = await db.collection("spatialCells").doc("z15_11268_19773").collection("pins")
  .where(Filter.or(Filter.where("expiresAt", "==", null), Filter.where("expiresAt", ">", now)))
  .orderBy("createdAt", "desc")
  .limit(200)
  .explain({ analyze: true });
console.log(JSON.stringify(snap.metrics.planSummary, null, 2), snap.metrics.executionStats);
'
```

#### Operational Overhead, Bounds & Consistency
- **Extra Metadata & Index Writes**: Each eligible note write updates canonical `notes/{id}` plus `spatialNoteIndex/{id}`, `spatialCells/{cellKey}`, `pins/{id}`, `changes/{seq}`, and two `spatialClusterCells` buckets (`z8`, `z11`), plus composite index entries. Old `changes` beyond `MAX_CHANGES_PER_CELL` (100) are pruned asynchronously in bounded batches.
- **Read Pattern**: Cell revisits perform tiny `spatialCells/{cellKey}` metadata reads/listeners and incremental `changes` reads (`limit(100)`) instead of re-downloading pins.
- **Bounded Active Listeners & Concurrency**: Active cell metadata subscriptions are capped at `MAX_ACTIVE_CELL_LISTENERS = 36`, initial/resync cell fetches at `MAX_CONCURRENT_CELL_FETCHES = 4`, and per-cell pin pages at `SPATIAL_PIN_PAGE_SIZE = 200` (`MAX_PAGES_PER_CELL = 5`).
- **Tab Memory Retention**: Retains visited cells in memory for the open browser tab's lifetime (`sessionStorage`/heap growth scales with unique explored cells) and resets cleanly on logout/account switch or `SpatialNotesProvider` unmount.
- **Eventual Consistency & Drift Healing**: Cloud Function trigger `onNoteWrittenSpatial` typically reflects note creates/edits/moves/moderations within ~100ms–few seconds. Any drift can be repaired per cell via the admin callable `reconcileSpatialCell` or by re-running the idempotent backfill script.

#### Rollout & Rollback Runbook
1. **Deploy Rules & Indexes**: Deploy `firestore.rules` and `firestore.indexes.json` to `ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6` and wait until all `pins` indexes report `READY`.
2. **Deploy Cloud Functions**: Build and deploy `onNoteWrittenSpatial` and `reconcileSpatialCell`:
   ```sh
   npm run build --prefix functions
   firebase deploy --only functions:onNoteWrittenSpatial,functions:reconcileSpatialCell --project mystickymap
   ```
3. **Run Backfill Migration (Dry-Run First)**:
   ```sh
   npm run migrate:spatial-cells
   # Review report counts, then execute resumable backfill against named DB only:
   npm run migrate:spatial-cells -- --execute --checkpoint-file=.spatial-migration-checkpoint.json
   ```
   The script enforces `firestoreDatabaseId === "ai-studio-fe373ee0-539f-469d-ab1f-5d550c2627d6"` and refuses `(default)` or mismatched targets.
4. **Verify Staging**: Confirm `explain({ analyze: true })` output, verify cell `activeCount` and pin documents match canonical `notes`, and test with Remote Config staging condition before broader rollout.
5. **Canary Enable**: Enable `enable_spatial_loading` (`true`) via Remote Config percentile rollout while monitoring read/write volume, function error logs, and latency.
6. **Instant Rollback**: Set `enable_spatial_loading` back to `false` in Remote Config. Clients immediately revert to the legacy `buildPublicActiveNotesQuery` discovery path without data loss.

---

## Tests

GitHub Actions checks unit and component tests, lint, TypeScript, both builds,
tracked Functions output, and emulator tests on pull requests and pushes to `main`.
Use Node.js 24 for the root install, tests, lint and web build. The root install
needs legacy peer resolution while eslint-plugin-react declares support through ESLint 9.
Install both packages before testing because tests import Functions source.

```sh
npm ci --legacy-peer-deps
npm ci --prefix functions
npm test -- --maxWorkers=2
npm run lint
npm run build
```

Use the Node 22 runtime and Java 21 for the Functions and integration checks.

```sh
npm run build --prefix functions
git diff --exit-code -- functions/lib
npm run test:integration
```

`npm run test:integration` starts Auth, Firestore, and Functions for the local
`demo-spotheon` project, runs the tests, and stops the emulators. The Firebase CLI downloads
Firestore on first use. Leave loopback ports 4400, 5001, 8080, 9099, and 9150
free. To run both suites locally, use `npm run test:all`.

The test harness loads the checked-in rules for both Firestore databases and
resets Auth and Firestore data between cases. Staged Functions builds and
emulator transcripts are under `.firebase-test/`.

Both the public notes query (`moderationState == 'visible'`) and the Cloud Functions
(`logError` and `onReportCreated`) target the app's configured named Firestore
database. The Firestore emulator does not verify production composite
index requirements.

---

## 📁 Key Project Files
- `/vite.config.ts`: Main PWA manifest and caching strategy definition.
- `src/hooks/useInstallPrompt.ts`: Logic for detecting and triggering the browser install prompt.
- `public/icon-512.svg`: The master SVG asset for icons, splash screens, and favicons.

---

## 🛡️ Error Logging, Crash Reporting & Performance Monitoring

Spotheon is a Web / Progressive Web App, so observability combines **Firebase Performance Monitoring** (Web SDK) with a **Crashlytics-style Web Crash & Error Reporting** pipeline backed by Firebase Cloud Functions, Google Cloud Logging, and Firestore.

> **Note on Firebase Crashlytics**: Firebase Crashlytics natively supports Android, Apple (iOS/macOS), Flutter, and Unity apps and does not provide a Web/JavaScript SDK. For Spotheon's web runtime, `ErrorBoundary`, `window` global error/rejection handlers, `src/services/logger.ts`, and Google Analytics `exception` events provide equivalent crash capture, breadcrumbs, and alerting.

### Performance Monitoring (`src/services/performance.ts`)

1.  **Automatic Web Vitals & Network Tracing**: `initializePerformance(app)` runs on startup (respecting user consent preferences in `spotheon_consent_mode_v2`) to capture First Paint, First Contentful Paint, page load timing, and network latencies in the Firebase Performance Monitoring console.
2.  **Custom Traces**: Key user journeys are measured via `startTrace` and `measureAsync`:
    *   `notes_initial_load`: Time to initial public and owner notes hydration.
    *   `note_save`: Note creation and update Firestore write latency.
    *   `comment_create`: Comment submission latency.
    *   `qr_note_lookup`: Direct note lookup from QR scanning.
    *   `admin_csv_import`: Batch CSV import duration and row metrics.

### Crash & Error Reporting Architecture

1.  **Frontend Logger (`src/services/logger.ts`)**: Captures errors, attaches the last 20 non-PII diagnostic breadcrumbs, deduplicates repeated session errors, forwards fatal/non-fatal `exception` events to Firebase Analytics, and sends normalized payloads to the `logError` Cloud Function.
2.  **Centralized Logging Backend (`functions/src/index.ts`)**: The `logError` Cloud Function:
    *   Validates and sanitizes payloads (redacting sensitive fields like tokens, coordinates, etc.).
    *   Writes structured logs to **Google Cloud Logging**.
    *   Persists logs into Firestore (`errorLogs`) for auditing and debugging.
3.  **Global & React Crash Capture**: Automatically captures React render crashes via `ErrorBoundary` (`getDerivedStateFromError` / `componentDidCatch`), `window` `error` events, and `unhandledrejection` events.
4.  **Google Cloud Monitoring**: Real-time alerts based on log patterns and severity levels.

### Implementation Details

*   **Deduplication**: Identical errors within a 60-second session window are suppressed to avoid log spam and quota waste.
*   **Breadcrumbs**: Up to 20 navigation and action breadcrumbs are kept in memory and attached to `ERROR` and `CRITICAL` crash reports.
*   **Privacy**: Payloads are sanitized to remove PII and credentials before storage, and Performance Monitoring obeys the user's Cookie & Consent Preferences.
*   **Severity Mapping**:
    *   `INFO`, `WARNING`: Standard operational logs.
    *   `ERROR`: Issues that hinder user experience but are recoverable.
    *   `CRITICAL`: Application crashes or severe data issues.

### 🚨 Setting Up Google Cloud Monitoring Alerts

Follow these steps to receive email notifications when errors occur:

#### 1. Create a Notification Channel
1.  Go to the [Google Cloud Console Monitoring - Settings](https://console.cloud.google.com/monitoring/settings/notifications).
2.  Click **"Manage"** next to "Email".
3.  Click **"Add New"**, enter your email address and a display name (e.g., "Dev Team").
4.  Verify the subscription in your email inbox.

#### 2. Create a Log-Based Alert
1.  Go to the [GCP Logs Explorer](https://console.cloud.google.com/logs/query).
2.  In the query builder, enter a query to filter for errors:
    ```sql
    resource.type="cloud_function"
    resource.labels.function_name="logError"
    severity>="ERROR"
    ```
3.  Click **"Create Alert"** button above the logs results.
4.  **Alert Name**: "Spotheon Error Alert".
5.  **Documentation**: Describe the alert (e.g., "Notify when ERROR or CRITICAL logs are detected").
6.  **Notification Channel**: Select the email channel you created in Step 1.
7.  **Threshold**: Set "Threshold value" to `0` (or higher if you want to allow some noise).
8.  **Save** the alert policy.

### Viewing Logs

*   **Firestore**: Check the `errorLogs` collection in the Firebase Console for a searchable history.
*   **Google Cloud Logging**: Go to Google Cloud Console -> Logging -> Logs Explorer to see structured data and stack traces.

