# GuardianPi dev mock API (DEV ONLY)

Previews the React UI with realistic data without the Flask backend. **The mock never talks to Twilio, the real SQLite DB, `.env`, or any network;** it only exists while Vite's dev server runs (not in `dist`).

**Run** (from `frontend/`): `npm run dev:mock` (= `node dev-mock/run.mjs`, port 3000, strict) — or in PowerShell `$env:MOCK_API=1; npm run dev`. Plain `npm run dev` still proxies to Flask on :5000.

**Switch scenario** at runtime: `GET /__mock/scenario?name=<n>` (rebuilds state and restarts timers every call); list with `GET /__mock/scenarios`. Default is `active`.

| scenario | what you get |
|---|---|
| `idle` | 8 historic incidents, none active, device online, phone GPS fresh |
| `countdown` | new incident, SMS PENDING, 15 s cancel window (restarts on each select); auto-dispatches if not cancelled |
| `active` | one ACTIVE incident (SMS delivered, call initiated, unacknowledged) + history |
| `degraded` | ESP32 offline ~3 min, phone GPS stale, LAST_KNOWN_GPS / LOCATION_UNAVAILABLE / USER_INTERACTION_REQUIRED incidents |
| `empty` | no incidents |
| `offline` | every `/api` call 503 except `/api/auth/session` (so the unreachable banner shows, not login) |
| `login` | remote mode, signed out; any username + password `demo` signs in, else 401 |
| `setup` | first-run "create account" (local) |

Actions (cancel, send SOS, acknowledge, assist, resolve, share links, simulate) mutate in-memory state and add timeline/log events. State resets on scenario switch or server restart.

Shared incident page tokens must be 16-64 chars: `/i/demo-aaaaaaaaaaaaaaaa-incident-token-0001` (valid), `expired-…` (410), `revoked-…` / `cancelled-…` (403), `missing-…` (404). Evidence photos are served round-robin from `../images/` (SVG placeholders if empty). Hospitals and phone numbers are fictional.
