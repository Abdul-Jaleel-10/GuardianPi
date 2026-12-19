# GuardianPi 2.0 premium redesign: implementation report

Branch `ui/premium-redesign`. Restore points: `03b256c` (light redesign v1), `da861e7` (original project). No backend (`*.py`) or native Android (`android-companion/android/**`) file was changed: `git diff da861e7 --stat -- '*.py' android-companion/android` is empty.

## Design concept
A classic, calm, premium motorcycle-technology product. Graphite structure (sidebar, technical panels) around a bright warm-neutral workspace. Blue is for actions. A restrained brass accent is used only for identity details (logo, hairlines, active marker). Red is reserved for real emergencies and failures, green for verified-OK states, amber for "needs attention", grey for unknown or unverified, violet for demo records.

## Motorcycle-specific identity
- **Logo**: a protective crest holding a motorcycle front wheel and fork, with a signal arc (`components/brand/Logo.jsx`). Works at 24 px (favicon), in light and dark tones.
- **Illustration**: an original side-profile motorcycle in a technical line style (`components/art/MotorcycleArt.jsx`), with callouts that point at general areas only. It never claims exact hardware mounting positions.
- Vocabulary: Rider, Motorcycle, Motorcycle unit, Emergency response. No car or fleet imagery, no fuel, engine, ABS, tyre or speed features.

## Colour and type
Canvas `#f5f6f8`, surface `#ffffff`, ink `#101828`, graphite `#17212e`, navy `#14243c`, brand blue `#2455d6`, brass `#b8924a`, emergency `#c62828`, operational `#087f5b`, warning `#b7791f`, demo violet `#5b3fc4`. Muted text `#586579` (AA on white and on tinted rows). Manrope (variable, Latin subset) for the interface and IBM Plex Mono for incident IDs, coordinates, sensor values and technical timestamps, both bundled locally (no network font requests). Tokens: `frontend/src/styles/tokens.css`.

## Navigation
Collapsible graphite sidebar with Workspace (Overview, Emergency Response, Digital Black Box, Incident History), System (Device Monitoring, System Activity) and Information (About GuardianPi); active marker, live emergency count, compact system health, account menu. Header: breadcrumbs, emergency chip, backend and ESP32-CAM connectivity, date/time and sync age. Phones get a drawer. Existing paths are kept (`/dashboard`, `/emergency`, `/blackbox`, `/history`, `/monitoring`, `/about`); Activity is `/dashboard?view=activity` because the restricted gateway only serves a fixed list of page paths (it does not serve `/logs`, and the gateway was not changed).

## Pages
- **Overview**: KPI band, incident activity, response status, impact histogram and communication outcomes (all aggregated from recorded incidents; date-range control), latest-incident card with evidence preview, motorcycle ecosystem panel, system health that separates live measurement from configuration, recent incidents table.
- **Emergency Response**: queue with search, filters and sorting; case workspace with a single recognisable next step, confirmation dialogs for sensitive actions, telemetry, location, communication, evidence, hospitals, a timeline built only from recorded events, secure-link controls (local only).
- **Digital Black Box**: record list, five-slot evidence gallery with zoom, keyboard navigation, download and honest missing-file states; graphite sensor panel whose gauge scales are relative to the highest recorded values (explicitly "not a safety threshold"); estimated tilt dial labelled relative to the recorded baseline; no invented waveforms.
- **Incident History**: sortable, filterable, paginated table (cards on phones).
- **Device Monitoring**: live SVG topology of the real system (statuses only from heartbeat, GPS freshness, backend reachability and on-page checks), hardware and companion panels, configuration centre (pairing, gateway and public URL, emergency contact and calling, testing).
- **System Activity**: categorised, filterable audit timeline with expandable rows, masking preserved.
- **About**: editorial product page with implemented features, architecture diagram, workflow, limitations and future scope kept separate.
- **Login / Unauthorized**, **Shared emergency viewer**, **phone location page**, **A4 incident report** (print host + report), **Android companion UI**.

## Reusable architecture
`styles/` (tokens, base, components, shell, print), `components/kit` (PageHeader, SectionHeader, Kpi, Metric, Skeleton, Tabs, StatusDot), `components/ui.jsx` (Pill, Banner, Empty, Dialog), per-area folders (`charts`, `emergency`, `evidence`, `topology`, `devices`, `activity`, `about`, `shared`), `utils/labels.js` (plain-language statuses), page contract in `docs/ui-architecture.md`. Pages are lazy-loaded; the first bundle is about 268 kB (85 kB gzip). A dev-only mock API (`frontend/dev-mock`, `npm run dev:mock`) is never part of the production bundle.

## Existing functionality: preservation checklist
Preserved (API calls unchanged, same endpoints and payloads): stats and incident polling, 15 s cancel window and the global alert dialog, cancel / send SOS / acknowledge / assistance / resolve, notes, hospitals lookup, secure link create and revoke, evidence gallery and download, incident history, audit log with masking, device pairing and token rotation, trusted public URL save and reachability check, test share link, demo incident, login / logout / first-account setup / session expiry handling, remote scope restrictions, shared viewer token handling, phone GPS sharing, Android companion logic and native bridge.

## Behaviour changes (all intentional, disclosed)
- Resolve is hidden while the text message is still pending (the server's resolve does not stop the countdown timer).
- Send SOS and Cancel alert from the case workspace ask for confirmation. The global countdown dialog keeps its immediate buttons.
- The shared viewer refreshes itself every 12 s while the incident is active.
- The phone web page stops sharing locally if its pairing code is rejected.
- The Android app clears "last sync" when monitoring starts (display only).
- Notes are sent with acknowledge, assist or resolve (there is no standalone note endpoint); the latest note replaces the previous one, and the UI says so.
- Remote sessions keep print and download; share-link, pairing, public URL, demo and test tools stay local-only.

## Tests and checks run
- Backend regression suite `test_guardianpi.py` (includes the restricted-gateway tests; mocked Twilio, temporary database): 40 passed.
- Frontend: `npm test` 7 passed (includes new masking test: timestamps untouched, phone numbers still masked), `oxlint` clean, production build passes.
- Android companion: `npm test` 2 passed, `oxlint` clean, web build and `npx cap sync android` done.
- Visual review in the browser pane against the mock API (desktop 1440x900 and 1366x768, phone 390 and 360) and against the real backend in test mode (read-only). Real-data review found and fixed: source labels shown as place names, a "phone connected" pill that contradicted stale GPS, and timestamps being masked as phone numbers.
- Contrast script over Overview, Black Box, Devices, History and About found no text below AA after darkening muted text and sidebar labels (only disabled buttons and a decorative breadcrumb slash remain).
- Not run, on purpose: `test_endpoints.py` and `test_upload_burst.py` call the live backend on port 5000 and would create real incidents.

## Known limitations
- **Android APK not rebuilt here.** Gradle could not open its loopback connection inside this tool environment (`Unable to establish loopback connection`). Web assets are built and synced into the Android project. Build on your machine (commands below). The existing `app-debug.apk` is the old build.
- Native Android unit tests were not run (same reason).
- Print output was checked as a screen preview with page guides and by DOM and CSS review, not through a real print or PDF dialog.
- Remote sessions never receive the test-mode flags from the server, so remote viewers do not see the test-mode banner.
- Twilio configuration, the emergency contact number and gateway or tunnel up/down status are not exposed to the dashboard by the backend, so the UI says "not shown" or "not verified" rather than guessing.
- GPS gauges and charts use only stored incident snapshots; there is no time-series data to plot.

## Required restart and rebuild
Backend does not need to change. If it is running, no restart is required for the web app. Rebuild the web app (done in this session) with `cd frontend; npm run build`, then restart the gateway (`python companion_gateway.py`) so it serves the new `dist`.

APK (run in PowerShell on your computer):
```powershell
cd android-companion
npm run build
npx cap sync android
cd android
$env:JAVA_HOME = "<path to JDK 21, for example Android Studio's jbr folder>"
.\gradlew.bat assembleDebug testDebugUnitTest
```
APK path after a successful build: `android-companion/android/app/build/outputs/apk/debug/app-debug.apk`. An updated APK is required to see the new Android UI. Install it as before (USB debugging or sharing the file to the phone).

## Physical regression tests still required
Crash trigger with the ESP32-CAM, evidence upload, 15 s cancel window on a real phone and laptop, real text message delivery, SIM call with screen locked and notification fallback, secure incident link over mobile data via the tunnel, background GPS, and printing the A4 report to a real PDF.

## New dependencies and costs
`@fontsource-variable/manrope` and `@fontsource/ibm-plex-mono` (open-source fonts, bundled locally, no cost, no runtime network use). No paid services, no new infrastructure.

## Testing side effects to know about
During visual testing against the real backend, two operator actions were recorded on test incident `GPI-20261219-0042` (acknowledged, then assistance arranged, 19:05) and hospital lookups were logged for several test incidents. Nothing was sent (test mode). They are visible in System Activity.
