import tailwindcss from '@tailwindcss/vite';
import fs from 'fs';
import path from 'path';
import {defineConfig, type Plugin} from 'vite';

function normalizeBasePath(raw?: string): string {
  let base = (raw || '/').trim();
  if (!base.startsWith('/')) base = `/${base}`;
  if (!base.endsWith('/')) base = `${base}/`;
  return base;
}

function dynamicPwaManifestPlugin(basePath: string): Plugin {
  const buildManifest = () =>
    JSON.stringify(
      {
        id: basePath,
        name: 'rito — LoL & VALORANT Esports',
        short_name: 'rito',
        description:
          'Calendario, cuadro de playoffs, sedes internacionales, resultados en vivo y estadísticas detalladas de League of Legends y VALORANT.',
        theme_color: '#1e2432',
        background_color: '#1e2432',
        display: 'standalone',
        orientation: 'any',
        start_url: basePath,
        scope: basePath,
        lang: 'es',
        categories: ['sports', 'games', 'entertainment'],
        icons: [
          {
            src: `${basePath}pwa-192x192.png`,
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: `${basePath}pwa-512x512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: `${basePath}pwa-maskable-512x512.png`,
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: `${basePath}icon.svg`,
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
        ],
      },
      null,
      2
    );

  return {
    name: 'rito-dynamic-manifest',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url === `${basePath}manifest.webmanifest` || req.url === '/manifest.webmanifest') {
          res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          res.end(buildManifest());
          return;
        }
        next();
      });
    },
    closeBundle(error?: Error) {
      if (error) return;
      const distDir = path.resolve(import.meta.dirname, 'dist');
      if (fs.existsSync(distDir)) {
        fs.writeFileSync(path.join(distDir, 'manifest.webmanifest'), buildManifest(), 'utf-8');
      }
    },
  };
}

export default defineConfig(() => {
  const basePath = normalizeBasePath(process.env.VITE_BASE_PATH);

  return {
    base: basePath,
    plugins: [
      tailwindcss(),
      dynamicPwaManifestPlugin(basePath),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
