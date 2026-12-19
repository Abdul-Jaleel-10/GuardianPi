# GuardianPi 2.0

**Intelligent Motorcycle Safety & Emergency Response.** *Every Ride. Protected.*

GuardianPi detects a motorcycle crash, gives the rider a short window to cancel a false alarm, and then alerts an emergency contact with the rider's position, photos from the scene and sensor readings. A command-centre dashboard lets an operator follow the incident, and a private read-only page lets the contact (or a responder) see everything on a phone.

Built as a working prototype for the **IIT Madras Road Safety Hackathon 2027, Theme 03**.

> **Prototype notice.** GuardianPi is research and demonstration software. It is not certified safety equipment. Evidence it records is informational, not certified forensic evidence. Hospital information comes from OpenStreetMap and is never checked for availability. The system never dispatches ambulances or emergency services by itself.

![Overview](docs/screenshots/01-overview-desktop.jpg)

## Contents
- [How it works](#how-it-works)
- [Features](#features)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Server modes and flags](#server-modes-and-flags)
- [Remote access and the restricted gateway](#remote-access-and-the-restricted-gateway)
- [Android companion](#android-companion)
- [Hardware](#hardware)
- [The dashboard](#the-dashboard)
- [Security model](#security-model)
- [API overview](#api-overview)
- [Testing](#testing)
- [Design system and docs](#design-system-and-docs)
- [Known limitations](#known-limitations)

## How it works
1. An **ESP32-CAM** with an **MPU6050** motion sensor on the motorcycle detects an impact and uploads up to five photos plus the sensor readings to the backend.
2. The backend opens a **15-second cancel window** (configurable). The rider or an operator can mark it a false alarm. A server-side watchdog sends the alert even if no browser is open.
3. If nobody cancels, the backend sends a **text message through Twilio** with the vehicle, impact, a map link and (when a trusted public address is configured) a private incident link, and queues a **call request** for the rider's Android phone.
4. The **Android companion** places a normal SIM call to the same emergency contact as an attention alert (it never dials public emergency numbers). If Android blocks the automatic call because the phone is locked, the app posts a notification the rider can tap.
5. The contact opens `/i/<token>`: a read-only, expiring page with the location, photos, what has been sent, and nearby hospitals.
6. An **operator** on the dashboard acknowledges the incident, records that assistance is arranged, adds notes and resolves it. Every step is written to an audit log.
7. The rider's phone streams **GPS** every five seconds so the crash snapshot has a real position (phone GPS, else the last known position, else "unavailable").

## Features
- Crash detection from the MPU6050 threshold, with up to five evidence frames per incident and incident-time telemetry (acceleration in g and m/s², angular velocity, estimated tilt relative to the recorded baseline, impact delta).
- Digital black box with an evidence gallery (zoom, keyboard navigation, download), honest sensor gauges and a printable A4 incident report.
- 15-second cancel window with a global alert dialog, plus an immediate "send help now" action.
- Twilio text messages with delivery verification, and automatic SIM calling through the Android companion with expiry and duplicate-call protection.
- Secure incident links: hashed tokens, 48-hour default expiry, revocation, per-incident scope.
- Nearby hospitals (OpenStreetMap Overpass, cached) with distance, call and directions.
- Command-centre dashboard: Overview analytics, Emergency Response workspace, Digital Black Box, Incident History, Device Monitoring with a live system topology, System Activity audit log, About page.
- Authenticated remote dashboard through a **restricted companion gateway** behind a free HTTPS tunnel, with sessions, CSRF protection and login rate limiting.
- Offline and stale-data handling: cached information is labelled, hardware is never shown online when the backend is unreachable, and GPS age keeps counting.
- Test modes for hardware evidence and call workflows that never send real messages.
- Dev-only mock API so the whole UI can be reviewed without any hardware, database or Twilio account.

## Architecture
```mermaid
flowchart LR
  subgraph Motorcycle
    ESP[ESP32-CAM + MPU6050]
  end
  Phone[Rider's phone<br/>Android companion]
  subgraph Laptop
    API[Flask backend :5000<br/>SQLite + images]
    GW[Restricted gateway :5050]
    UI[React dashboard]
  end
  Tunnel[HTTPS tunnel]
  Twilio[Twilio SMS]
  OSM[OpenStreetMap Overpass]
  Contact[Emergency contact<br/>incident page]
  Remote[Remote operator]

  ESP -- Wi-Fi LAN: photos, readings, heartbeat --> API
  Phone -- GPS, call requests --> GW
  GW --> API
  API --> Twilio --> Contact
  API --> OSM
  GW --- Tunnel
  Tunnel --> Contact
  Tunnel --> Remote
  UI --> API
```
- **`server.py`** is the Flask API (port 5000). It serves no UI. It is the only component that writes to the database, talks to Twilio and receives hardware uploads (LAN only).
- **`companion_gateway.py`** is the only process meant to face the internet (port 5050, or 5443 with `--https`). It allow-lists a small set of routes and proxies them to the backend. Admin, simulation, pairing, share-link creation, test and hardware endpoints return 403 through it.
- **`frontend/`** is the React dashboard. In development Vite serves it on port 3000 and proxies `/api` and `/images` to the backend. In production the gateway serves `frontend/dist`.
- **`android-companion/`** is a Capacitor app with native Java for the foreground safety service and SIM calling.

## Repository layout
```
server.py                 Flask backend (API, SMS, watchdog, auth, hospitals)
companion_gateway.py      Restricted public gateway
database.py               SQLite schema and helpers
test_guardianpi.py        Backend + gateway regression suite (mocked Twilio, temp DB)
test_endpoints.py         Manual smoke script against a RUNNING backend (see Testing)
test_upload_burst.py      Manual 5-image upload script against a RUNNING backend
requirements.txt          Python dependencies
.env.example              Configuration template (copy to .env)
frontend/                 React + Vite dashboard, shared viewer, phone page
  src/styles/             Design tokens, components, shell, print
  src/components/         Shell, kit, charts, emergency, evidence, topology, ...
  src/pages/              Overview, Emergency, Black Box, History, Devices, Activity, About, auth
  dev-mock/               Dev-only mock API (never bundled)
android-companion/        Capacitor Android app (React UI + native Java)
docs/                     Design system notes, redesign report, screenshots
images/                   Captured evidence (created at runtime, git-ignored)
guardianpi.db             SQLite database (created at runtime, git-ignored)
```

## Quick start
### Prerequisites
- Python 3.10 or newer (developed on 3.13)
- Node.js 20.19 or newer (developed on 22)
- A Twilio account (optional: the system runs without one, texts are then reported as failed)
- For the APK: Android Studio (its bundled JDK 21 works) and an Android phone

### 1. Backend
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
copy .env.example .env      # then edit .env (see Configuration)
python server.py
```
The API listens on `http://localhost:5000`. The SQLite database (`guardianpi.db`) and the `images/` folder are created on first start.

> **Network note.** `python server.py` binds to `0.0.0.0` with Flask debug mode on so the ESP32 can reach it on the local network. Run it on a network you trust. Do not expose port 5000 to the internet; use the gateway for that.

For a safe first run with no messages or calls:
```powershell
python server.py --hardware-evidence-test
```

### 2. Dashboard (development)
```powershell
cd frontend
npm install
npm run dev
```
Open `http://localhost:3000`. On this computer no login is required unless you start the server with `--require-local-auth`.

### 3. Dashboard without any backend (mock data)
```powershell
cd frontend
npm run dev:mock
```
Serves the full UI on port 3000 with realistic fake data. Switch scenarios at `/__mock/scenarios` (for example `idle`, `countdown`, `active`, `degraded`, `empty`, `offline`, `login`). It never contacts Twilio, the database or the real backend. Shared-incident tokens must be at least 16 characters, for example `/i/demo-aaaaaaaaaaaaaaaa`.

### 4. Production build
```powershell
cd frontend
npm run build
python companion_gateway.py
```
The gateway serves `frontend/dist` for the dashboard, the shared incident viewer and the phone page.

### 5. First operator account (remote access)
```powershell
python server.py --setup-user
```
Prompts for a username and password (10+ characters, two character types) and exits. Remote sessions require this account. The first account cannot be created over the tunnel.

## Configuration
Copy `.env.example` to `.env`. `.env` is git-ignored; never commit it.

| Variable | Default | Purpose |
|---|---|---|
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | empty | Twilio credentials |
| `TWILIO_PHONE_NUMBER` | empty | Sender number |
| `DESTINATION_PHONE_NUMBER` | empty | The single emergency contact |
| `VEHICLE_ID`, `DEFAULT_DEVICE_ID` | `TN-01-GP-2027`, `ESP32-CAM-01` | Identifiers shown in the UI and SMS |
| `DEMO_LATITUDE`, `DEMO_LONGITUDE`, `DEMO_LOCATION_NAME` | St. Paul's Block | Fixed location for simulations and legacy records only |
| `SMS_CANCEL_WINDOW_SECONDS` | `15` | Cancel window length |
| `DEVICE_OFFLINE_THRESHOLD_SECONDS` | `25` | Heartbeat age after which the ESP32 shows offline |
| `ENABLE_SIMULATION_SMS` | `false` | Allow demo incidents to send a real text (also needs explicit confirmation in the UI) |
| `ENABLE_HARDWARE_EVIDENCE_TEST` | `false` | Same as `--hardware-evidence-test` |
| `ENABLE_SHARE_LINK_TEST` | `false` | Enable the credit-free sample share link tool |
| `AUTO_EMERGENCY_CALL_ENABLED` | `true` | Server-side switch for automatic SIM call requests |
| `MOBILE_GPS_MAX_AGE_SECONDS`, `MOBILE_GPS_MAX_ACCURACY_METERS` | `30`, `100` | Freshness and accuracy limits for using phone GPS in an incident |
| `EMERGENCY_CALL_EXPIRY_SECONDS`, `EMERGENCY_CALL_CLAIM_TIMEOUT_SECONDS` | `120`, `45` | Call request lifetime and claim timeout |
| `INCIDENT_TOKEN_EXPIRY_HOURS` | `48` | Default lifetime of shared incident links |
| `SESSION_EXPIRY_HOURS` | `12` | Remote dashboard session length (1 to 168) |
| `LOGIN_RATE_LIMIT_MAX_ATTEMPTS`, `LOGIN_RATE_LIMIT_WINDOW_SECONDS` | `10`, `300` | Per-IP login rate limit |
| `REQUIRE_LOCAL_AUTH` | `false` | Require login even on localhost (same as `--require-local-auth`) |
| `PUBLIC_BASE_URL` | empty | Trusted public HTTPS address used in text messages. Normally set from the dashboard (Device Monitoring, Gateway and public URL) |
| `HOSPITAL_CACHE_TTL_SECONDS`, `OVERPASS_API_URL` | `900`, public Overpass | Facility lookup cache and endpoint (hospitals, trauma clinics, police stations) |
| `SEVERITY_ENABLED`, `SEVERITY_PROVIDER`, `SEVERITY_MODEL` | `false`, `mock`, `gemini-2.5-flash` | Enable photo + sensor severity detection (`mock`, `gemini`, `openai`, `ollama`) |
| `SEVERITY_API_KEY` (`GEMINI_API_KEY` / `OPENAI_API_KEY`) | empty | API key for cloud vision LLM providers (not needed for `mock` or local `ollama`) |
| `SEVERITY_HIGH_SKIPS_CANCEL_WINDOW` | `true` | Skip remaining 15 s cancel window immediately when photo analysis confirms `HIGH` severity |
| `SEVERITY_SENSOR_HIGH_FLOOR_G`, `SEVERITY_WAIT_GRACE_SECONDS` | `8.0`, `5` | Extreme impact floor forcing `HIGH` severity, and max extra wait if analysis is still running at deadline |
| `SEVERITY_MEDIUM_AUTO_CALL` | `false` | When `false`, `MEDIUM` incidents send `[MEDIUM]` SMS without auto SIM call (operator can override/escalate) |
| `GUARDIANPI_BACKEND_URL` | `http://127.0.0.1:5000` | Where the gateway forwards to |
| `COMPANION_GATEWAY_PORT` | `5050` | Gateway port |
| `GUARDIANPI_DB_FILE`, `GUARDIANPI_IMAGES_DIR` | repo defaults | Override database and image locations |

## Server modes and flags
| Flag | Effect |
|---|---|
| `--hardware-evidence-test` | Real hardware capture, GPS and the 15 s window run, but **text messages and automatic SIM calls are suppressed**. The dashboard shows a banner. |
| `--skip-sms-for-call-test` | Text messages are suppressed; **automatic calls stay active**. For testing the call path without SMS credit. |
| `--enable-share-test` | Enables the credit-free sample incident link generator. |
| `--require-local-auth` | Require login even for requests from this computer. |
| `--setup-user` | Create or update an operator account, then exit. |

The dashboard banner describes exactly which of these are active.

## Remote access and the restricted gateway
Local use needs no login. To reach the dashboard or share incident pages from outside your network:

1. Build the frontend (`npm run build` in `frontend/`).
2. Start the gateway: `python companion_gateway.py` (HTTP on 5050 for use behind a tunnel) or `python companion_gateway.py --https` (self-signed certificate on 5443 for LAN testing).
3. Start a free HTTPS tunnel to it, for example Cloudflare Tunnel or `ssh -R 80:127.0.0.1:5050 nokey@localhost.run`.
4. In the dashboard open **Device Monitoring, Gateway and public URL**, save the tunnel address and run **Verify**. Text messages then include the private incident link.

Through the gateway only these are reachable: the shared incident page and its API (read-only, rate limited), the phone companion endpoints, the login endpoints, and the dashboard pages and read APIs behind a session. Incident actions need a session and a CSRF token. The dashboard page paths served remotely are `/`, `/login`, `/dashboard`, `/overview`, `/emergency`, `/blackbox`, `/history`, `/monitoring`, `/about` and `/unauthorized`; System Activity lives at `/dashboard?view=activity` for that reason.

## Android companion
The companion app keeps the phone's GPS flowing, polls for call requests and places the emergency call.

```powershell
cd android-companion
npm install
npm run build
npx cap sync android
cd android
$env:JAVA_HOME = "<path to JDK 21, for example Android Studio's jbr>"
.\gradlew.bat assembleDebug testDebugUnitTest
```
The APK is written to `android-companion/android/app/build/outputs/apk/debug/app-debug.apk`. Install it by USB debugging or by sharing the file to the phone.

Pairing: in the dashboard open **Device Monitoring, Pairing**, enter the tunnel address, copy the phone link or pairing code, and enter the gateway address and code in the app. A web-only version of the phone page is available at `/location-companion` (it needs HTTPS for GPS).

Notes: grant location and phone permissions, allow notifications, and exempt the app from battery optimisation so the foreground service keeps running with the screen locked. Automatic calling is off until you enable it in the app.

## Hardware
The ESP32-CAM firmware is not part of this repository. The backend expects the device to use these LAN-only endpoints (they are refused when a request arrives through the gateway or a tunnel):

- `POST /api/device/heartbeat` for status, signal strength and sensor availability
- `POST /api/accidents/register` (JSON: `accel_g`, `accel_ms2`, `gyro_dps`, `tilt_deg`, `impact_delta_g`, device and vehicle ids) to open an incident
- `POST /upload` (raw JPEG, with an incident id when the firmware supplies one) for the evidence frames

The prototype uses an AI-Thinker ESP32-CAM, an MPU6050 and a buzzer on GPIO 12 that sounds for 1.5 seconds on impact. The buzzer is controlled on the device and cannot be triggered from the dashboard.

## The dashboard
| Page | What it is for |
|---|---|
| Overview | Counts, activity over time, response status, impact distribution, communication outcomes, system health and the latest incident |
| Emergency Response | Incident queue and case workspace: next step, location, communication, evidence, hospitals, timeline, share links |
| Digital Black Box | Evidence frames, sensor snapshot and printable report |
| Incident History | Searchable, sortable, filterable records |
| Device Monitoring | Hardware and phone status, live topology, pairing, gateway and public URL, testing tools |
| System Activity | Categorised audit trail with masking of phone numbers and identifiers |
| About GuardianPi | Product overview, architecture, limitations and roadmap |

Other surfaces: the login page, the shared incident viewer (`/i/<token>`), the phone location page (`/location-companion`) and the Android app.

All figures come from recorded data. Where the backend does not provide something (for example Twilio configuration, the emergency contact number or gateway up/down status), the UI says it is not shown or not verified rather than guessing.

## Security model
- **Two scopes.** Local (this computer, no login) has full control. Remote (anything arriving through the gateway or with proxy headers) needs a session cookie and, for actions, a CSRF token.
- **Passwords** are hashed with scrypt, accounts lock for five minutes after five failures, and logins are rate limited per IP.
- **Incident links** store only a SHA-256 hash of the token, expire, can be revoked, and expose one incident read-only. They hide operator notes, response status, logs and other incidents.
- **Privacy.** Phone numbers and message SIDs are masked in logs and the UI. Pairing tokens and share tokens are never shown to remote users.
- **Hardware endpoints** accept LAN requests only.
- **Never commit** `.env`, `guardianpi.db`, `images/` or `.certs/` (all are in `.gitignore`).

## API overview
Grouped by use. See the route decorators in `server.py` for the complete list.

| Area | Endpoints |
|---|---|
| Hardware (LAN) | `POST /upload`, `POST /api/accidents/register`, `POST /api/device/heartbeat` |
| Dashboard data | `GET /api/stats`, `/api/accidents`, `/api/accidents/<id>`, `/api/accidents/<id>/hospitals`, `/api/logs`, `/api/device/status`, `/images/<file>` |
| Incident actions | `POST /api/accidents/<id>/cancel`, `send-sos`, `verify-sms`, `acknowledge`, `assistance-arranged`, `resolve`, `images` (later photo upload), `analyze-severity`, `severity-override` |
| Sharing | `POST /api/accidents/<id>/share-link`, `revoke-share-tokens` (local only); `GET /api/shared-incidents/<token>` (+ `/hospitals`, `/images/<id>`) |
| Phone companion | `GET/POST /api/mobile-location`, `/api/mobile-location/stop`, `/api/mobile-calls/config`, `/pending`, `/<id>/claim`, `/<id>/ack`, `/<id>/notification-authorize` |
| Configuration (local) | `GET /api/location/status`, `POST /api/location/rotate-token`, `POST /api/location/public-url`, `GET /api/location/public-url/check` |
| Auth | `GET /api/auth/session`, `POST /api/auth/login`, `/api/auth/logout`, `/api/auth/setup` (local) |
| Demo and tests (local) | `POST /api/simulate-accident`, `POST /api/test/incident-share-link` |

Incident states: `status` is `ACTIVE`, `CANCELLED` or `RESOLVED`; `sms_status` follows `PENDING`, `DISPATCHING`, `SUBMITTED`, `DELIVERED` (or `FAILED`, `CANCELLED`, `SKIPPED_*`); `response_status` follows `UNACKNOWLEDGED`, `ACKNOWLEDGED`, `ASSISTANCE_ARRANGED`, `RESOLVED`. The UI shows plain-language labels for these.

## Testing
```powershell
# Backend and gateway regression suite: isolated temporary database, mocked Twilio and Overpass
python -m unittest test_guardianpi -v      # or: pip install pytest; python -m pytest test_guardianpi.py -q

# Dashboard
cd frontend
npm test
npm run lint
npm run build

# Android companion (JavaScript layer)
cd ../android-companion
npm test
npm run lint

# Native Android unit tests (needs JDK 21)
cd android
.\gradlew.bat testDebugUnitTest
```
`test_endpoints.py` and `test_upload_burst.py` are manual scripts that call a **running backend on port 5000** and create real incidents in its database. Only run them against a throwaway instance.

Automated tests never send a real text or place a call. Hardware, the real Twilio path, SIM calling with the screen locked and printing to PDF need physical checks.

## Design system and docs
- [docs/ui-architecture.md](docs/ui-architecture.md): the page contract, shared components, data-accuracy rules and palette
- [docs/redesign-report.md](docs/redesign-report.md): what the premium redesign changed, behaviour changes, test results and limitations
- [docs/ux-redesign-brief.md](docs/ux-redesign-brief.md): earlier analysis and persona debate (historical)
- [docs/theme-options](docs/theme-options): the alternative themes that were evaluated

The interface uses a graphite and brass identity on a bright workspace, Manrope for text and IBM Plex Mono for identifiers and sensor values, both bundled locally. A motorcycle illustration and the GuardianPi crest are original artwork.

![Emergency Response](docs/screenshots/03-emergency-response.jpg)
![Digital Black Box](docs/screenshots/05-sensor-intelligence.jpg)
![Device Monitoring](docs/screenshots/07-device-monitoring-topology.jpg)
![Shared incident page on a phone](docs/screenshots/09-shared-incident-mobile.jpg)

(Screenshots use the dev-only mock data.)

## Known limitations
- One emergency contact, configured on the server.
- The 15-second cancel exists on the dashboard only; the rider cannot cancel from the phone yet.
- Whether a SIM call was answered is never known; the UI reports that a call was placed.
- Phone GPS keeps only the latest fix per device; there is no track history, so sensor views are single-incident snapshots, not waveforms.
- Hospital data is straight-line distance from OpenStreetMap, without availability checks.
- The remote gateway does not report up/down events, so the UI marks it "not verified" unless a check is run.
- Remote sessions do not receive the server's test-mode flags, so the test-mode banner is local only.
- The ESP32 firmware is not included in this repository.
- No licence file is included. All rights remain with the authors unless a licence is added.

## Credits
Built for the IIT Madras Road Safety Hackathon 2027 (Theme 03). Map and hospital data © OpenStreetMap contributors.
