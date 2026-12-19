# GuardianPi 2.0 — UX redesign brief (historical)

> **Historical document.** This is the first analysis and persona debate. The product was later rebuilt with a sidebar and seven workspace pages; see `redesign-report.md` and `ui-architecture.md` for the current design.

Status when written: the dashboard, shared incident page, phone web page and Android companion UI have been redesigned (see section 8b for the visual direction). Nothing is committed. The remote gateway and the APK still need rebuilding to show the new UI. This file records *who uses what, the one job per screen, and what got cut*.

## 1. How the product works (plain version)

1. **ESP32-CAM + MPU6050** on the bike detects an impact, takes up to 5 photos, and registers an incident (LAN only).
2. The server opens a **15-second cancel window**. A watchdog sends the SMS even if the browser is closed.
3. If not cancelled: **Twilio SMS** to one emergency contact (vehicle, impact, map link, incident link) **and** a call request to the rider's **Android phone**, which dials the same contact as an attention alert (never 100/108/112).
4. The contact opens `/i/<token>` (read-only, expires 48 h): location, photos, what was sent, nearby hospitals.
5. An **operator** works the incident on the laptop: Acknowledge → Assistance arranged → Resolved (all manual log entries).
6. The **phone companion** (APK or `/location-companion`) streams GPS every 5 s so the crash snapshot has a real location.
7. Access: local laptop = full access, no login. Remote via tunnel = login + restricted. `companion_gateway.py` is the only public process.

Surfaces today: command centre (7 nav items + 3 overlays), `/i/<token>` shared page, `/location-companion` web page, Android APK (one long scroll of ~7 cards).

## 2. Scope: what is actually live

- **In scope (live):** Login, Overview, Emergency Response, Digital Black Box, Incident History, Device Monitoring, System Logs, About, Alert countdown modal, Simulation modal, Image lightbox, Shared incident page, Location companion page, Android APK.
- **Orphaned (not routed from `App.jsx`, leave out of redesign / candidates for deletion):** `DashboardPage`, `AccidentDetailPage`, `GalleryPage`, `Header`, `AccidentCard`, `StatCard`. Only `DashboardPage` imports the last two, and nothing imports `DashboardPage`.

## 3. Personas (implied by the code)

| Persona | Device | State of mind | The one thing they need |
|---|---|---|---|
| **Rider** | Phone, maybe injured, one hand | Stressed or hurt | "Is it armed? Can I stop a false alarm?" |
| **Operator** (teammate / rider at laptop) | Laptop | Focused, time-pressured | "Which incident needs me now, and what do I do next?" |
| **Emergency contact (family)** | Phone, opened from an SMS | Panicked | "Where is he, is he hurt, who has been told?" |
| **Responder** (ambulance / hospital) | Phone via same link | Task-driven | "Exact place, photos of the scene, nearest hospital." |
| **Setup technician / admin** | Laptop, once | Patient, technical | "Pair phone, set tunnel URL, confirm it works." |
| **Judge / demo presenter** | Laptop, projector | Evaluating | "Show the flow in 60 seconds, clearly labelled as a simulation." |

## 4. Noise audit (quoted from the code)

**Implementation words shown to users:** "Recorded in SQLite", "Flask backend API is currently unreachable… verify python server.py", "Backend-Controlled Cancellation Window", "Twilio SMS Status", "SID: …", `Intent.ACTION_CALL`, "CALL_PHONE Permission", "Remote Scope B", "MPU6050 gyroscope", "iQOO/OriginOS" battery tip, "Tunnel Gateway & Device Pairing", "HTTPS Companion Gateway Base URL".

**Raw enums as UI text:** `UNACKNOWLEDGED`, `ASSISTANCE_ARRANGED`, `FALSE_ALARM_CANCELLED`, `SKIPPED_SIMULATION`, `GPS: WAITING_FIX`, `Net: Online`.

**Badge overload:** four badges per queue row (status, source, SMS, response); six header badges/buttons plus a ticking seconds clock; badges used as plain text.

**Repeated blocks:** the same telemetry grid appears on Overview, alert modal, Emergency, Black Box and the shared page. `EmergencyCallCard` and `IncidentShareControl` appear on both Emergency and Black Box. History and Black Box overlap. Device Monitoring mixes live health with one-time setup.

**Meta/credits in the product chrome:** "IIT Madras Hackathon 2027 / Theme 03" in the sidebar footer, a full About page in main nav, "Read-Only Scoped Link" badge on the family page.

**Dev patterns:** `alert()` for errors, inline styles everywhere, ~6 stat tiles on Overview (Total, Hardware, Simulated, Active, Frames, SMS deliveries) that no persona acts on.

**AI-template tells (from the installed frontend-design checklist):** near-black background with one bright accent, monospace on small labels, ALL-CAPS micro-labels, middle-dot meta strings, identical rounded cards everywhere.

## 5. Persona debate, screen by screen

Format: who uses it → the one job → verdict.

### 5.1 Android companion (Rider)
- **Rider:** "I will never read seven cards on a handlebar mount. Tell me one thing: am I protected?"
- **Technician:** "But pairing needs URL + token, permissions, battery whitelisting."
- **Judge:** "I need to see it is live without scrolling."
- **Resolution:** Home = one status screen: big state (**Protected** / **Needs attention: why, and one button to fix it**), contact name (masked), last location update. Everything else (gateway URL, token, call permission, battery, test call) moves into a first-run setup flow and a Settings screen. Raw GPS/Net/Service badges collapse into the single status. Test call stays in Settings with its confirmation.
- **Open flow question (needs your call):** the 15 s cancel exists **only on the laptop**. The rider is the person who knows it was a false alarm, and has only a phone. Neither the app nor a notification offers Cancel. Adding it changes backend/gateway scope (not just UI). See §8.

### 5.2 Alert countdown modal (Operator, Rider at laptop)
- **Operator:** "Two choices, one second to read. Countdown dominant."
- **Rider:** "'I'm Safe' must be the easiest thing to hit and must not look like a danger button."
- **Verdict:** Keep as full-screen takeover. Keep: giant countdown, "I'm safe — cancel", "Send help now", one line "Impact 4.2 g · near <place>". Cut: "Backend-Controlled Cancellation Window", the backend-deadline paragraph, evidence count, tilt/gyro. Add: sound/vibration cue and keyboard focus on Cancel.

### 5.3 Overview + Emergency Response (Operator) → merge into **Live**
- **Operator:** "Two pages for one job. When nothing is happening I want calm; when something is, I want the case, not stats."
- **Judge:** "Show hardware vs simulated counts." → **Verdict:** counts are not an operator need. Move to a quiet footer line or the demo menu.
- **Verdict:** One **Live** screen. Idle state: "No active incidents", system health in one sentence. Active state: left queue (id, time, plain status), right case view: *Where* (map button), *What was sent* (SMS ✓, call ✓), *Next step* (single primary button that advances Acknowledge → Assistance arranged → Resolved, with note field), then photos, then timeline. Nearby hospitals as a compact list. Share link as a secondary action.
- **Cut from main view:** SID, Twilio raw status, "Verify SMS" (becomes a retry link only when status is stuck), m/s², gyro/tilt/delta (to "Details").

### 5.4 Black Box + History (Operator, Judge) → merge into **Incidents**
- **Operator:** "Same list twice. One archive, filterable."
- **Verdict:** One list with search, 3 filters (date, outcome, real/simulated); opening a row shows the evidence view (5 photos, location, sensor details, print report). Filters reduced from 5 dropdowns of raw enums to human labels.

### 5.5 Device Monitoring (Operator vs Technician) → split
- **Operator:** "I only need: is the bike online, is the phone sharing location?"
- **Technician:** "I need URLs, token, test link."
- **Verdict:** Health = a small panel on Live (Bike · Phone · Server, each ok/not ok + last seen). Setup (pairing token, tunnel/public URL, reachability check, rotate token, credit-free test link) = a separate **Setup** page behind the account menu, shown prominently only until complete.

### 5.6 System Logs (Operator, Admin)
- **Verdict:** Keep as **Activity** for admins; it is an audit trail. Not primary nav for operators. Masking stays.

### 5.7 About (Judge)
- **Judge:** "I want the architecture slide once."
- **Verdict:** Remove from nav. Move to a "Project info" link in the account menu. Hackathon branding off the working screens.

### 5.8 Header + sidebar
- **Verdict:** Header: page title, **one** health chip (All systems OK / Bike offline / Server unreachable), account menu. Cut: seconds clock, subtitle, separate ESP32/API badges, "Remote Scope B", always-visible Simulate button (→ account menu "Demo mode", with a persistent demo ribbon while on). Sidebar: Live, Incidents, Setup, Activity; no version pill, no hackathon footer.

### 5.9 Shared incident page (Family, Responder) — highest-stakes screen, mobile first
- **Family:** "First line: is he alive-state? Second: where. Third: what has been done."
- **Responder:** "Give me the pin, the photos, the nearest hospital. Telemetry only if I ask."
- **Verdict (order):** (1) status + time ("Crash detected 14:32, 6 min ago"); (2) big **Open in Maps** with address text; (3) "What GuardianPi has done": SMS sent, call placed, in plain sentences (reuse existing plain notes); (4) photos (tap to enlarge); (5) nearby hospitals with call/navigate; (6) **Details** (collapsed): impact g, tilt, source, accuracy. Cut: "Read-Only Scoped Link" badge (becomes quiet footer "Link expires in 46 h"), impact delta, sensor source, trigger text, "Frames scoped exclusively to incident…". Cancelled/expired/revoked states get plain, calm copy.

### 5.10 Login (Operator remote)
- **Verdict:** Minimal: product name, username, password, one error line. Remove "setup required / remote mode" language from the default view.

### 5.11 Simulation modal (Judge)
- **Verdict:** Keep, shorter: "Run a demo incident. No real message is sent." Real-SMS checkbox moves behind an "Advanced" toggle with a clear warning. No env-var names in the UI.

## 6. Status vocabulary (proposal)

| Raw | Shown as |
|---|---|
| ACTIVE + sms PENDING | "Deciding: 12 s left" |
| sms SUBMITTED / DELIVERED | "Message sent" / "Message delivered" |
| sms FAILED | "Message failed — retry" |
| call CALL_INITIATED | "Call placed" |
| call USER_INTERACTION_REQUIRED / CALL_BLOCKED | "Phone needs a tap to call" |
| UNACKNOWLEDGED → ACKNOWLEDGED → ASSISTANCE_ARRANGED → RESOLVED | "New" → "Seen" → "Help on the way" → "Resolved" |
| FALSE_ALARM_CANCELLED | "False alarm" |
| SKIPPED_SIMULATION, is_simulated | A single "Demo" tag |

Colour rule: red only for an unresolved real emergency; amber for needs-attention; green for ok; everything else neutral. Max 1–2 badges per row.

## 7. Design principles to carry into the build
1. One job per screen; the primary action is the only filled button.
2. Say what happened and what to do, in the user's words; implementation terms live only in Setup/Details.
3. Calm when idle, loud only for a real emergency.
4. Mobile first for rider/family/responder pages; large touch targets, high contrast, readable outdoors.
5. Accessibility floor: contrast, focus, reduced motion, not colour-only status, screen-reader labels.
6. Use the installed frontend-design skill as an *anti-template checklist* and for its writing rules, **not** its "bold aesthetic risk" mandate; this is an emergency tool, so the look must be calm, familiar and trustworthy.
7. Replace `alert()` with inline errors/toasts; replace inline styles with a small token system.

## 8. Decisions needed from you
1. **Screenshots from GPT** — please share; they drive palette/type/layout. Until then, visual direction (dark vs light operator console, light family page) is open.
2. **Rider cancel on phone:** in scope? It needs backend + gateway + APK work, not just UI. If out of scope, the design must be honest that cancel is laptop-only.
3. **Merging pages** (Live, Incidents, Setup, Activity) — OK to restructure navigation from 7 to 4?
4. **About / hackathon branding:** move to a menu item, or keep prominent for the demo?
5. **Orphaned files:** OK to delete in the build phase?
6. **Running the app for before/after screenshots:** starting `server.py` against the current DB can fire the watchdog and recovery routines and `.env` has live Twilio settings, so I have not run it. Say if you want a safe test-mode run (e.g. `--hardware-evidence-test`).

## 8b. Visual direction (decided after the GPT references)

The three references are light, card-based dashboards with a blue accent, KPI tiles, a map and a feed. Debate:

- **Operator:** "Light is right for a bright room and a projector. But I don't need five KPI tiles, a fuel chart or an 'AI insight'. Those are fleet-management dashboards; this is one incident at a time."
- **Rider/family:** "Big map button, big status, big buttons. Nothing that looks like a spreadsheet."
- **Judge:** "It should still look like a product, not a form."
- **Designer check (frontend-design checklist):** the references share the generic tells: uppercase micro-labels, identical rounded cards, a KPI row, gradient icon chips. Borrow the calm light surface, soft borders, blue primary and the status-pill language; refuse the KPI row, the charts, the resource gauges and the AI card.

Decisions:
1. **Light theme only** for now (daylight, projector, phones outdoors). A dark theme can be added later through the same tokens.
2. **One accent (blue #1d5bd8) for actions.** Red is reserved for a real, unresolved emergency (alert dialog, the card around a live crash, the nav counter). Amber means "needs attention", green means "done / ok". Demo incidents use violet so they can never be mistaken for a real one.
3. **Type:** system stack (Segoe UI Variable / Roboto / system-ui). No webfonts, so it works offline at a demo and on every phone. Tabular numbers for times and impact. Monospace only for incident numbers and addresses.
4. **Shape:** 12 to 16 px radius, 1 px borders, almost no shadow. Cards group content; they are not used for decoration.
5. **Navigation:** a top bar with 4 destinations (Live, Incidents, Setup, Activity) and a bottom tab bar on phones. One health chip replaces the six header badges. Account menu holds Demo, About and Sign out.
6. **Live screen:** idle = calm "All clear" plus system health plus recent incidents. Active = left rail (active list and system status), right = the case in reading order: status and next step, where, what has been done, photos, hospitals, timeline, details.
7. **No embedded map yet.** A map tile or iframe would send the crash position to a third party and fail offline. The screen uses an "Open in Maps" button and an honest note about GPS quality. Decide later if an embedded map is wanted.
8. The remote gateway only serves a fixed list of page paths (`/dashboard`, `/history`, `/monitoring`, `/about`, ...). It does **not** serve `/logs`, so Activity uses `/dashboard?view=activity`. Live, Incidents and Setup keep `/dashboard`, `/history`, `/monitoring`. The gateway was not changed.

## 9. Skills and tooling status
- Installed: official `frontend-design` (Anthropic) → `~/.claude/skills/frontend-design`.
- Installed after vetting: community `ui-ux-pro-max` v2.15.0 (nextlevelbuilder, MIT) → `~/.claude/skills/ui-ux-pro-max`. Only the core skill folder was copied (not the repo's brand/slides/logo/banner sub-skills or fonts). Vetting: SKILL.md read in full, `search.py` read in full, write paths in `design_system.py` and `preview.py` read, `core.py`/`validate_data.py` grepped rather than read line by line. Scripts use only the Python standard library, no network or subprocess calls, and write files only with `--persist`/`--preview` under a sanitized folder name. Data and reference files were scanned for injection-style instructions and found none. Use `python -I .../scripts/search.py`, and never pass `--persist` without an explicit `--output-dir`.
- Caveat: its product matcher is loose (an "emergency operations dashboard" query returned "Smart Home/IoT Dashboard → Glassmorphism + Dark Mode"). Treat results as inputs to the persona-driven design, not as the design. Glassmorphism/blur is wrong for an emergency console.
- Advisor: `advisorModel: "opus"` written to `~/.claude/settings.json` (applies to Sonnet 5.5 main model per docs).
- New skills in `~/.claude/skills` may need a new session to appear.
