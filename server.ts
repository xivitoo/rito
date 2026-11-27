import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {createServer as createViteServer} from 'vite';
import {syncGridData} from './scripts/fetch-data.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3000);
const isProd = process.env.NODE_ENV === 'production';

const DATA_DIR = path.resolve(__dirname, 'public', 'data');
const SCHEDULE_PATH = path.join(DATA_DIR, 'schedule.json');
const MATCHES_DIR = path.join(DATA_DIR, 'matches');
const REFRESH_TTL_MS = 60 * 1000; // 1 minuto exacto entre actualizaciones
const MIN_SYNC_INTERVAL_MS = 60 * 1000; // Nunca actualizar en menos de 1 minuto (protege cuota 120/h)

let inFlightSync: Promise<unknown> | null = null;
let lastSyncAttemptMs = 0;

function readScheduleMeta(): {exists: boolean; hasData: boolean; updatedMs: number} {
  try {
    if (!fs.existsSync(SCHEDULE_PATH)) {
      return {exists: false, hasData: false, updatedMs: 0};
    }
    const raw = JSON.parse(fs.readFileSync(SCHEDULE_PATH, 'utf-8'));
    const updatedMs = Date.parse(raw?.updatedAt || '') || 0;
    const hasData = raw?.sourceMode === 'live-feed' && Array.isArray(raw?.series) && raw.series.length > 0;
    return {exists: true, hasData, updatedMs};
  } catch {
    return {exists: false, hasData: false, updatedMs: 0};
  }
}

function triggerServerSync(force = false): Promise<unknown> | null {
  const apiKey = (process.env.GRID_API_KEY || '').trim();
  if (!apiKey) return null;

  if (inFlightSync) return inFlightSync;

  const now = Date.now();
  const meta = readScheduleMeta();
  const elapsedSinceUpdate = now - meta.updatedMs;
  const elapsedSinceAttempt = now - lastSyncAttemptMs;
  const minIntervalPassed =
    elapsedSinceAttempt >= MIN_SYNC_INTERVAL_MS &&
    (!meta.hasData || elapsedSinceUpdate >= MIN_SYNC_INTERVAL_MS);

  // Regla estricta: si ya hay datos cargados, nunca llamar antes de 1 minuto (ni siquiera con ?refresh=1)
  if (meta.hasData && !minIntervalPassed) {
    return null;
  }
  if (!meta.hasData && elapsedSinceAttempt < 15_000 && lastSyncAttemptMs > 0) {
    return null;
  }

  const isStale = !meta.hasData || elapsedSinceUpdate >= REFRESH_TTL_MS;
  if (!force && !isStale) return null;

  lastSyncAttemptMs = now;
  inFlightSync = syncGridData()
    .catch((err) => {
      console.error('[server] GRID sync error:', err);
    })
    .finally(() => {
      inFlightSync = null;
    });

  return inFlightSync;
}

async function startServer() {
  const app = express();

  // Trigger initial server-side GRID fetch if key is available in runtime env
  const initialPromise = triggerServerSync(false);
  if (initialPromise) {
    console.log('[server] GRID_API_KEY detected in server environment; fetching real schedule...');
  }

  // Serve schedule.json fresh (and run/await GRID sync on server when GRID_API_KEY is present)
  app.get('/data/schedule.json', async (req, res, next) => {
    try {
      const wantsRefresh = req.query.refresh === '1';
      const pending = triggerServerSync(wantsRefresh) || inFlightSync;
      if (pending) {
        await Promise.race([
          pending,
          new Promise((resolve) => setTimeout(resolve, 20_000)),
        ]);
      }
      if (fs.existsSync(SCHEDULE_PATH)) {
        res.setHeader('Cache-Control', 'no-store');
        res.sendFile(SCHEDULE_PATH);
        return;
      }
    } catch (err) {
      console.error('[server] Error serving schedule.json:', err);
    }
    next();
  });

  app.get('/data/matches/:fileName', async (req, res, next) => {
    try {
      if (inFlightSync) {
        await Promise.race([
          inFlightSync,
          new Promise((resolve) => setTimeout(resolve, 20_000)),
        ]);
      }
      const safeName = path.basename(req.params.fileName);
      if (safeName.endsWith('.json')) {
        const target = path.join(MATCHES_DIR, safeName);
        if (fs.existsSync(target)) {
          res.setHeader('Cache-Control', 'no-store');
          res.sendFile(target);
          return;
        }
      }
    } catch {
      // Fall through
    }
    next();
  });

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`rito server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start rito server:', err);
  process.exit(1);
});
