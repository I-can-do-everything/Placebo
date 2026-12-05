import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { handleBarsRequest } from './server/yahoo.ts';
import { handleQuoteRequest } from './server/quote.ts';

/**
 * Serves /api/bars and /api/quote locally during `npm run dev`, mirroring the Vercel/Cloudflare
 * functions. FINNHUB_API_KEY in the shell's environment turns on real-time US quotes here too.
 */
function devApi(): Plugin {
  const route = (handle: (r: Request) => Promise<Response>) => async (req: { originalUrl?: string }, res: any) => {
    const response = await handle(new Request(`http://localhost${req.originalUrl}`));
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(await response.text());
  };
  return {
    name: 'dev-api',
    configureServer(server) {
      server.middlewares.use('/api/bars', route(handleBarsRequest));
      server.middlewares.use('/api/quote', route((r) => handleQuoteRequest(r, { finnhubKey: process.env.FINNHUB_API_KEY || undefined })));
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), devApi()],
  build: {
    chunkSizeWarningLimit: 1000,
    // Three pages: the landing at /, the backtester at /app/ and the validation report at
    // /validation/. Directory index files resolve on Vercel and Cloudflare Pages without rewrites.
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        app: resolve(import.meta.dirname, 'app/index.html'),
        validation: resolve(import.meta.dirname, 'validation/index.html'),
      },
    },
  },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'] },
} as any);
