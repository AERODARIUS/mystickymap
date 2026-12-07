# Spotheon 📍✨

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
- **Multilingual Support**: Fully localized in **English, Spanish, French, and Portuguese** with automatic language detection.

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
The project is configured for **Firebase Hosting**.
```bash
npm run build
firebase deploy
```

Before publishing a new version, increment `version` and replace the localized
`changes` in [`src/release.ts`](src/release.ts). The build includes those notes
in the app bundle. Returning users see them once per browser or installed app
after opening the new version. A redeploy with the same release number keeps
the notice dismissed.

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

---

## Tests

Use Node.js 24. The integration suite also requires Java 21 on your PATH.

```sh
npm ci --legacy-peer-deps
npm ci --prefix functions
npm test
npm run test:integration
```

`npm test` runs the offline Vitest unit and component tests. `npm run test:integration`
starts Auth, Firestore, and Functions for the local `demo-spotheon` project, runs
the integration tests, and stops the emulators. The Firebase CLI downloads
Firestore on first use. Leave loopback ports 4400, 5001, 8080, 9099, and 9150
free. GitHub Actions runs both suites through `npm run test:all` on pull
requests and pushes to `main`.

The test harness loads the checked-in rules for both Firestore databases and
resets Auth and Firestore data between cases. Staged Functions builds and
emulator transcripts are under `.firebase-test/`.

Both the public notes query (`moderationState == 'visible'`) and the Cloud Functions
(`logError` and `onReportCreated`) target the app's configured named Firestore
database. The Functions emulator uses the host's Node 24 when Node 20 is
unavailable, and the Firestore emulator does not verify production composite
index requirements.

---

## 📁 Key Project Files
- `/vite.config.ts`: Main PWA manifest and caching strategy definition.
- `src/hooks/useInstallPrompt.ts`: Logic for detecting and triggering the browser install prompt.
- `public/icon-512.svg`: The master SVG asset for icons, splash screens, and favicons.

---

## 🛡️ Error Logging & Monitoring System

The application includes a production-ready error logging and monitoring system integrated with Firebase and Google Cloud Logging.

### Architecture Overview

1.  **Frontend Logger (`src/services/logger.ts`)**: A central utility that captures errors, normalizes them, and sends them to a backend Cloud Function.
2.  **Centralized Logging Backend**: A Firebase Cloud Function (`logError`) that:
    *   Validates and sanitizes payloads (redacting sensitive fields like tokens, coordinates, etc.).
    *   Writes structured logs to **Google Cloud Logging**.
    *   Persists logs into Firestore for easy auditing and debugging.
3.  **Global Handlers**: Automatically captures `window.onerror`, `unhandledrejection`, and React-level crashes via `ErrorBoundary`.
4.  **Google Cloud Monitoring**: Real-time alerts based on log patterns and severity levels.

### Implementation Details

*   **Deduplication**: Repeated errors within the same session are handled to avoid spam.
*   **Privacy**: Payloads are sanitized to remove PII and credentials before storage.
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

