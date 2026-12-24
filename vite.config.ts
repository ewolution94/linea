import { readFile } from 'node:fs/promises';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';
// @ts-expect-error: plain .mjs modules shared with the production server
import { createCensus } from './server/census.mjs';
// @ts-expect-error: as above
import { openStore } from './server/store.mjs';
// @ts-expect-error: as above
import { createApi } from './server/api.mjs';

// The dev server answers the API with the production code, on its own file in data/ (counts nothing
// for Census locally).
function server(): Plugin {
  const census = createCensus({ site: 'linea' });
  let api: { handle(req: unknown, res: unknown, url: URL): Promise<boolean> } | null = null;
  const middleware = async (req: any, res: any, next: (error?: unknown) => void) => {
    try {
      if (await census(req, res)) return;
      api ??= createApi({ store: openStore('data/dev.sqlite') });
      if (await api!.handle(req, res, new URL(req.url ?? '/', 'http://localhost'))) return;
      next();
    } catch (error) {
      next(error);
    }
  };
  return {
    name: 'linea-server',
    configureServer: (s) => void s.middlewares.use(middleware),
    configurePreviewServer: (s) => void s.middlewares.use(middleware),
  };
}

// public/boot.js runs before the first paint (the theme, the splash). As a file it would put a network round trip in
// front of the first pixel, which an installed app shows as a white screen, so the build writes it into the page
// (Fundus's pattern). The server allows it by its hash (server/server.mjs).
function inlineBoot(): Plugin {
  return {
    name: 'linea-inline-boot',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        const tag = '<script src="/boot.js"></script>';
        if (!html.includes(tag)) throw new Error('index.html no longer loads /boot.js the same way');
        const code = await readFile('public/boot.js', 'utf8');
        if (/<\/script/i.test(code)) throw new Error('boot.js holds a </script and cannot be inlined');
        return html.replace(tag, () => `<script>\n${code.trimEnd()}\n    </script>`);
      },
    },
  };
}

export default defineConfig({
  plugins: [svelte(), server(), inlineBoot()],
  // 7500 is the NAS port; locally the app runs beside it.
  server: { port: 7510, strictPort: true },
  preview: { port: 7511, strictPort: true },
  build: {
    target: 'es2022',
    cssTarget: ['chrome123', 'safari17.5', 'firefox120'],
    // The CSP allows fonts from 'self' only, not data: (learnings/toolchain.md).
    assetsInlineLimit: 0,
  },
});
