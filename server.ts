import cookieParser from 'cookie-parser';
import dotenv from 'dotenv';
import express from 'express';
import next from 'next';

dotenv.config({ path: '.env.local' });
dotenv.config();

async function startServer() {
  const dev = process.env.NODE_ENV !== 'production';
  const port = Number(process.env.PORT || 3000);

  const nextApp = next({ dev, hostname: '0.0.0.0', port });
  const handle = nextApp.getRequestHandler();

  let readyError: Error | null = null;
  let isReady = false;
  let mountedApiRouter: express.Router | null = null;
  let overdueTimer: ReturnType<typeof setInterval> | null = null;
  let initialEmailRetryTimer: ReturnType<typeof setTimeout> | null = null;
  let emailQueueTimer: ReturnType<typeof setInterval> | null = null;

  const readyPromise = Promise.all([
    nextApp.prepare(),
    import('./src/server/database.ts').then(({ initializeDatabase }) => initializeDatabase()),
    import('./src/server/routes.ts'),
    import('./src/server/emailQueueService.ts'),
  ])
    .then(([, , routesMod, emailMod]) => {
      mountedApiRouter = routesMod.apiRouter;
      isReady = true;

      void routesMod.syncOverdueInstallments().catch((err) => {
        console.warn('[Scheduler] Initial overdue installment scan failed:', err);
      });
      void routesMod.runMonthlyPdfSummaryJobIfDue().catch((err) => {
        console.warn('[Scheduler] Initial monthly PDF email check failed:', err);
      });
      void routesMod.runMeetingReminderSweep().catch((err) => {
        console.warn('[Scheduler] Initial 30-min meeting reminder check failed:', err);
      });

      overdueTimer = setInterval(() => {
        routesMod.syncOverdueInstallments().catch((err) => {
          console.warn('[Scheduler] Periodic overdue scan error:', err);
        });
        routesMod.runMonthlyPdfSummaryJobIfDue().catch((err) => {
          console.warn('[Scheduler] Periodic monthly PDF email error:', err);
        });
        emailMod.processDueEmailQueue().catch((err) => {
          console.warn('[EmailQueue] Periodic retry sweep error:', err);
        });
      }, 15 * 60 * 1000);
      overdueTimer.unref();

      initialEmailRetryTimer = setTimeout(() => {
        emailMod.processDueEmailQueue().catch((err) => {
          console.warn('[EmailQueue] Startup retry sweep error:', err);
        });
      }, 15 * 1000);
      initialEmailRetryTimer.unref();

      emailQueueTimer = setInterval(() => {
        routesMod.runMeetingReminderSweep().catch((err) => {
          console.warn('[Scheduler] Periodic 30-min meeting reminder sweep error:', err);
        });
      }, 60 * 1000);
      emailQueueTimer.unref();
    })
    .catch((err) => {
      readyError = err instanceof Error ? err : new Error(String(err));
      console.error('Failed to initialize server dependencies:', readyError);
    });

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, res, nextFn) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('X-Download-Options', 'noopen');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '');
    if (req.secure || forwardedProto.split(',').some((p) => p.trim().toLowerCase() === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    nextFn();
  });

  app.get('/api/health', (_req, res) => {
    if (readyError) {
      return res.status(500).json({ ok: false, status: 'error' });
    }
    return res.status(200).json({ ok: true, status: isReady ? 'ready' : 'warming' });
  });

  // Mount Express API routes (JSON + Cookies + SSE) before Next.js request handler
  app.use(
    '/api',
    express.json({ limit: '16mb' }),
    cookieParser(),
    async (req, res, nextFn) => {
      await readyPromise;
      if (readyError || !mountedApiRouter) {
        return res.status(503).json({ error: 'Server is still initializing. Please retry shortly.' });
      }
      return mountedApiRouter(req, res, nextFn);
    }
  );

  app.use(
    (
      err: Error & { name?: string; type?: string; status?: number },
      req: express.Request,
      res: express.Response,
      nextFn: express.NextFunction
    ) => {
      if (err instanceof SyntaxError && 'body' in err) {
        return res.status(400).json({ error: 'Invalid JSON request body.' });
      }
      if (err?.type === 'entity.too.large' || err?.status === 413) {
        return res.status(413).json({ error: 'Request payload exceeds the maximum allowed size.' });
      }
      if (
        err &&
        (err.name === 'MongooseError' ||
          err.name === 'MongoNetworkError' ||
          err.name === 'MongoServerSelectionError' ||
          err.message?.includes('buffering timed out'))
      ) {
        console.warn('[Server] Database offline — returning 503 response');
        return res.status(503).json({ error: 'Service temporarily unavailable (database offline).' });
      }
      if (req.path.startsWith('/api') || req.originalUrl?.startsWith('/api')) {
        console.error('[Server] Unhandled /api error:', err);
        if (!res.headersSent) {
          return res.status(500).json({ error: 'Server error while processing request.' });
        }
      }
      nextFn(err);
      return;
    }
  );

  app.get('/favicon.ico', (_req, res) => {
    res.sendFile('favicon.ico', { root: 'public' });
  });

  // Delegate all Next.js App Router pages, assets, and RSC requests to Next.js
  app.all(/.*/, async (req, res) => {
    await readyPromise;
    if (readyError) {
      return res.status(503).send('Server initialization failed. Please check server logs.');
    }
    return handle(req, res);
  });

  const httpServer = app.listen(port, '0.0.0.0', () => {
    console.log(
      `Amanah Co-op Treasury (Next.js + Express) listening on http://0.0.0.0:${port} (Local: http://localhost:${port}) [${dev ? 'dev' : 'prod'}]`
    );
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[Server] Received ${signal} — draining connections and shutting down cleanly.`);
    if (overdueTimer) clearInterval(overdueTimer);
    if (initialEmailRetryTimer) clearTimeout(initialEmailRetryTimer);
    if (emailQueueTimer) clearInterval(emailQueueTimer);
    const forceExit = setTimeout(() => {
      console.warn('[Server] Graceful shutdown timed out — exiting forcefully.');
      process.exit(1);
    }, 10_000);
    forceExit.unref();
    httpServer.close(() => {
      clearTimeout(forceExit);
      process.exit(0);
    });
  };
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
