import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function createBuildId(): { buildId: string; builtAt: string } {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getUTCFullYear()}.${pad(now.getUTCMonth() + 1)}.${pad(now.getUTCDate())}-${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  const hash = crypto.randomBytes(2).toString('hex');
  return {
    buildId: `${stamp}-${hash}`,
    builtAt: now.toISOString(),
  };
}

function pwaVersionStampPlugin(buildId: string, builtAt: string): Plugin {
  let outDir = 'dist';
  let rootDir = process.cwd();

  return {
    name: 'bingwa-pwa-version-stamp',
    configResolved(config) {
      outDir = config.build.outDir || 'dist';
      rootDir = config.root || process.cwd();
    },
    configureServer(server) {
      server.middlewares.use('/version.json', (_req, res) => {
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
        res.end(JSON.stringify({ buildId: 'dev', builtAt }));
      });
    },
    closeBundle() {
      const resolvedOut = path.resolve(rootDir, outDir);
      if (!fs.existsSync(resolvedOut)) return;

      // 1. Emit dist/version.json for reliable update polling across iOS, Android & Desktop PWAs
      const versionPayload = JSON.stringify({ buildId, builtAt }, null, 2);
      fs.writeFileSync(path.join(resolvedOut, 'version.json'), versionPayload, 'utf8');

      // 2. Stamp dist/sw.js with the unique buildId so every deploy triggers a byte-different SW
      const swPath = path.join(resolvedOut, 'sw.js');
      if (fs.existsSync(swPath)) {
        const swRaw = fs.readFileSync(swPath, 'utf8');
        const swStamped = swRaw.replaceAll('__BINGWA_BUILD_ID__', buildId);
        fs.writeFileSync(swPath, swStamped, 'utf8');
      }
    },
  };
}

export default defineConfig(({ command }) => {
  const { buildId, builtAt } =
    command === 'build'
      ? createBuildId()
      : { buildId: 'dev', builtAt: new Date().toISOString() };

  return {
    plugins: [react(), tailwindcss(), pwaVersionStampPlugin(buildId, builtAt)],
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildId),
      __APP_BUILT_AT__: JSON.stringify(builtAt),
    },
    build: {
      target: ['es2019', 'chrome75', 'safari13', 'edge79', 'firefox78'],
      cssTarget: 'chrome75',
    },
  };
});
