// Starts Vite with the DEV-ONLY mock API (no Flask, no Twilio, no DB).
// Usage: node dev-mock/run.mjs   (from frontend/)   |   npm run dev:mock
import { fileURLToPath } from 'node:url';

process.env.MOCK_API = '1';

const { createServer } = await import('vite');
const root = fileURLToPath(new URL('..', import.meta.url));
const server = await createServer({
  configFile: fileURLToPath(new URL('../vite.config.js', import.meta.url)),
  root,
  // strictPort: never silently fall back to another port (or collide with a real dev server on :3000)
  server: { port: 3000, strictPort: true, host: '127.0.0.1' },
});
await server.listen();
server.printUrls();
console.log(`[mock-api] PID ${process.pid} - MOCK MODE: scenarios at /__mock/scenarios (Ctrl+C to stop)`);

const stop = async () => {
  await server.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
