# GuardianPi UI architecture (premium redesign)

Branch: `ui/premium-redesign`. Checkpoint commit `03b256c` is the restore point.

## Stack and rules
- React 19 + Vite, plain CSS, `lucide-react` icons. No new runtime dependencies. No chart library: charts are small SVG components.
- Fonts are bundled locally: Manrope (variable) for UI, IBM Plex Mono for data (incident IDs, coordinates, sensor values, timestamps).
- Tokens live in `src/styles/tokens.css`. Shared component CSS is `src/styles/components.css`, shell CSS is `src/styles/shell.css`.
  Do not edit those three files from a page task. Put page styles in a new `src/pages/<name>.css` (classes prefixed with the page name, e.g. `ov-`) and import it from the page.
- Use tokens (`var(--surface)`, `var(--line)`, `var(--text-2)`, `var(--r-lg)`, `--s-*`, `--fs-*`). No raw hex in page CSS except inside SVG art.
- Motion: 140 to 250 ms, only for state changes. Never animate on polling updates (the app polls every 2 s). `prefers-reduced-motion` is already handled globally.

## Data rule (non-negotiable)
Every number, status, chart and timeline comes from `ctx` (real API data). Never hardcode demo values, never invent trends, severity,
medical classes, speeds, uptime, response times or hospital availability. If a value is missing show "Not recorded" / "Unavailable".
Do not call an unverified device online. Cached data (backend offline) must be labelled as cached.
Do not say emergency services were dispatched, assistance arrived, or a call was answered unless recorded.
Estimated tilt is "relative to the recorded baseline", not a riding lean angle. Evidence is "informational, not certified forensic evidence".
Motorcycle only: no car imagery, no fleet language, no fuel/engine/ABS/tyre/speed features.

## Page contract
Every workspace page is `export default function XPage({ ctx })`.

```
ctx = {
  page, stats, accidents, logs, live, loaded, nowMs, backendOnline, isRemote, busy, testMode, authUser, syncText,
  go(pageId),                       // 'overview'|'emergency'|'blackbox'|'history'|'devices'|'activity'|'about'
  openIncident(id, target),         // target 'blackbox' (default) or 'emergency'
  selection: { emergencyId, setEmergencyId, blackBoxId, setBlackBoxId },
  logsPaused, setLogsPaused,
  handlers: { cancelAlert(id), sendSos(id), acknowledge(id, notes), assist(id, notes), resolve(id, notes),
              rotateToken(), refresh(force), openImage(image, list), printReport(id), toast(text, tone) }
}
```
- `stats` is `/api/stats` (plus `_receivedAtMs`): counts, `device_status`, `mobile_location`, `pending_alert`, `sms_test_suppressed`, `hardware_evidence_test_mode`, `access_scope`, `prototype_info`.
- `live = evaluateLiveDeviceSnapshot(...)` (see `utils/formatters.js`): `backendConnected`, `esp32Online`, `mobIsFresh`, `mobIsUsable`, `mobBadge`, `secondsSince`, `mobAgeSeconds`, `lastSyncClock`.
- `accidents` is the list from `/api/accidents` (summary rows). Per-incident detail, timeline, images and hospitals come from `services/api.js`
  (`fetchAccidentDetail`, `fetchAccidentHospitals`, `getImageUrl`). Poll detail only for the selected incident, every ~2.5 s while ACTIVE.
- Plain-language helpers: `utils/labels.js` (incidentState, messageState, callState, locationState, nextStep, incidentTitle, placeName, whereHeadline, timeAgo, whenText, fmtG, eventLabel, mapsLink). Raw enums such as `ASSISTANCE_ARRANGED` never reach the screen unless the page is the audit/technical view and labels them.
- Remote scope (`ctx.isRemote`): hide or disable local-only controls (share links, pairing, public URL, simulate, test tools). Never show pairing tokens remotely.

## Shared building blocks you may import (do not edit them)
- `components/kit`: PageHeader, SectionHeader, Kpi, Metric, Skeleton, Tabs, StatusDot.
- `components/ui.jsx`: Pill, Banner, Empty, Dialog (focus trap, Esc), Brand.
- `components/Toasts.jsx` / `useToast`, `components/brand/Logo.jsx` (Logo, LogoMark, Wordmark), `components/art/MotorcycleArt.jsx` (+ `MotorcycleIcon`).
- CSS classes (components.css): card, card-head, card-body, card-pad, panel, instrument, btn (+primary/secondary/danger/safe/ghost/sm/lg/icon), pill (+ok/warn/bad/info/demo), chip, dot, banner, field/label/input/select/textarea/check/search/toolbar/seg/tabs, table/table-wrap, list/list-item, kv, kpi, metric, facts/fact, empty, skeleton, steps/step, timeline/tl-*, photos/photo, details.more, dialog/scrim, menu, bar, `[data-tip]` tooltips.

## Palette
Canvas #f5f6f8, surface #fff, ink #101828, graphite #17212e, navy #14243c, brand blue #2455d6, brass #b8924a (identity details only: logo, hairlines, active marker),
emergency red #c62828 (real emergencies and failures only), green #087f5b (verified OK only), amber #b7791f (needs attention), violet (demo/simulated only).
