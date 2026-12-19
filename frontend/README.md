# GuardianPi dashboard (frontend)

React 19 + Vite. Plain CSS with design tokens in `src/styles/`. See the project [README](../README.md) for setup and [docs/ui-architecture.md](../docs/ui-architecture.md) for the page contract and shared components.

```powershell
npm install
npm run dev        # dashboard on :3000, proxies /api and /images to the backend on :5000
npm run dev:mock   # dashboard on :3000 with fake data, no backend needed
npm run build      # production build into dist/ (served by companion_gateway.py)
npm test           # component and logic tests
npm run lint
```
