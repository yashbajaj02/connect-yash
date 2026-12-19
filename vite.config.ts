import { existsSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function localApiPlugin(env: Record<string, string>): Plugin {
  return {
    name: 'local-api-bridge',
    configureServer(server) {
      Object.entries(env).forEach(([key, value]) => {
        if (process.env[key] === undefined) process.env[key] = value;
      });

      server.middlewares.use(async (req, res, next) => {
        const requestUrl = req.url || '';
        const match = requestUrl.match(/^\/api\/([a-z0-9-]+)(?:\?|$)/i);
        if (!match) {
          next();
          return;
        }

        const handlerPath = fileURLToPath(new URL(`./api/${match[1]}.js`, import.meta.url));
        if (!existsSync(handlerPath)) {
          next();
          return;
        }

        const request = req as typeof req & { body?: unknown; query?: Record<string, string> };
        const response = res as typeof res & {
          status: (code: number) => typeof res;
          json: (payload: unknown) => typeof res;
        };

        request.query = Object.fromEntries(new URL(requestUrl, 'http://localhost').searchParams.entries());
        if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const rawBody = Buffer.concat(chunks).toString('utf8');
          request.body = rawBody ? JSON.parse(rawBody) : {};
        }

        response.status = (code) => {
          res.statusCode = code;
          return res;
        };
        response.json = (payload) => {
          res.setHeader('Content-Type', 'application/json');
          res.end(JSON.stringify(payload));
          return res;
        };

        try {
          const moduleUrl = pathToFileURL(handlerPath).href;
          const handler = (await import(moduleUrl)).default as (request: typeof req, response: typeof res) => Promise<void> | void;
          await handler(request, response);
        } catch (error) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Local API request failed.' }));
          }
        }
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react(), localApiPlugin(env)],
    build: {
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            motion: ['framer-motion'],
            icons: ['lucide-react'],
          },
        },
      },
    },
  };
});
