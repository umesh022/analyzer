'use strict';
/**
 * index.js — Bakery Factory API server entry point
 *
 * Startup sequence:
 *  1. Load .env via explicit absolute path (cwd-independent)
 *  2. Validate required environment variables
 *  3. Register global unhandled-rejection / uncaught-exception handlers
 *  4. Connect Express with async error wrapper on every route
 *  5. Test PostgreSQL connection — log status, do NOT crash on failure
 *     (allows the HTTP server to start so /health can report DB status)
 *  6. Bind HTTP server, handle EADDRINUSE with actionable guidance
 *  7. Register SIGTERM / SIGINT for graceful shutdown
 */

// ── 1. Load environment variables ─────────────────────────────────────────────
const path   = require('path');
const dotenv = require('dotenv');

const ENV_PATH = path.resolve(__dirname, '..', '.env');
const envResult = dotenv.config({ path: ENV_PATH });

if (envResult.error) {
  // Not fatal — fall back to process.env (CI/CD sets vars directly)
  console.warn(`[startup] ⚠  Could not load .env from ${ENV_PATH}`);
  console.warn(`[startup]    ${envResult.error.message}`);
  console.warn('[startup]    Falling back to system environment variables.');
} else {
  console.log(`[startup] ✓  Loaded .env  → ${ENV_PATH}`);
}

// ── 2. Validate required environment variables ────────────────────────────────
const REQUIRED = ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'DB_NAME', 'DB_USER'];
const missing  = REQUIRED.filter(k => !process.env[k]);
if (missing.length) {
  console.error('[startup] ✗  Missing required environment variables:');
  missing.forEach(k => console.error(`[startup]    • ${k}`));
  console.error('[startup]    Add them to server/.env and restart.');
  process.exit(1);
}

const PORT     = parseInt(process.env.PORT, 10) || 5001;
const NODE_ENV = process.env.NODE_ENV || 'development';

console.log('[startup] ──────────────────────────────────────────────');
console.log(`[startup]   Working dir  : ${process.cwd()}`);
console.log(`[startup]   NODE_ENV     : ${NODE_ENV}`);
console.log(`[startup]   PORT         : ${PORT}`);
console.log(`[startup]   DB host      : ${process.env.DB_HOST || 'localhost'}:${process.env.DB_PORT || 5432}`);
console.log(`[startup]   DB name      : ${process.env.DB_NAME}`);
console.log('[startup] ──────────────────────────────────────────────');

// ── 3. Global safety nets ─────────────────────────────────────────────────────
process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled Promise rejection:', reason);
  // Do not crash in production on the first rejection; log and continue.
  if (NODE_ENV !== 'production') process.exit(1);
});

process.on('uncaughtException', (err) => {
  console.error('[process] Uncaught exception:', err);
  process.exit(1);
});

// ── 4. Express application ────────────────────────────────────────────────────
const express = require('express');
const cors    = require('cors');
const cookies = require('cookie-parser');
const db      = require('./db');

const app = express();

// Core middleware
app.use(cors({ origin: process.env.CLIENT_URL || 'http://localhost:3000', credentials: true }));
app.use(cookies());
app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

// Request logger (development only)
if (NODE_ENV === 'development') {
  app.use((req, _res, next) => {
    console.log(`[http]  ${req.method} ${req.path}`);
    next();
  });
}

// ── Async error wrapper ───────────────────────────────────────────────────────
// Wraps every async route handler so a thrown error reaches the error
// middleware instead of causing an unhandled rejection.
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Apply wrap to every route in a router (called once per router below)
function wrapRouter(router) {
  router.stack.forEach(layer => {
    if (layer.route) {
      layer.route.stack.forEach(routeLayer => {
        const original = routeLayer.handle;
        if (original.constructor.name === 'AsyncFunction') {
          routeLayer.handle = wrap(original);
        }
      });
    }
  });
  return router;
}

// ── Mount routes ──────────────────────────────────────────────────────────────
// Each route module is loaded inside a try/catch so a syntax error in one
// file does not silently prevent ALL routes from loading.
function loadRoute(mountPath, filePath) {
  try {
    const router = require(filePath);
    app.use(mountPath, wrapRouter(router));
    console.log(`[routes] ✓  ${mountPath}`);
  } catch (err) {
    console.error(`[routes] ✗  Failed to load route ${mountPath}`);
    console.error(`[routes]    ${err.message}`);
    // Register a placeholder that returns 503 so the rest of the app works
    app.use(mountPath, (_req, res) =>
      res.status(503).json({ error: `Route ${mountPath} failed to initialise`, detail: err.message })
    );
  }
}

loadRoute('/api/auth',        './routes/auth');
loadRoute('/api/dashboard',   './routes/dashboard');
loadRoute('/api/categories',  './routes/categories');  // ← new
loadRoute('/api/products',    './routes/products');
loadRoute('/api/inventory',   './routes/inventory');   // ← new
loadRoute('/api/ingredients', './routes/ingredients');
loadRoute('/api/recipes',     './routes/recipes');
loadRoute('/api/production',  './routes/production');
loadRoute('/api/orders',      './routes/orders');        // ← Order Management
loadRoute('/api/sales',       './routes/sales');
loadRoute('/api/returns',     './routes/returns');
loadRoute('/api/expenses',    './routes/expenses');
loadRoute('/api/reports',     './routes/reports');
loadRoute('/api/seasonal',    './routes/seasonal');
loadRoute('/api/price',       './routes/price');
loadRoute('/api/system',      './routes/system');   // ← schema-check + diagnostics

// ── Health endpoint ───────────────────────────────────────────────────────────
// Does NOT require authentication — used by load balancers, Render, etc.
let _dbStatus = { ok: null, error: null, latencyMs: null };

app.get('/health', async (_req, res) => {
  // Re-test DB every 30 s max to keep the endpoint cheap
  if (_dbStatus.ok === null) {
    _dbStatus = await db.testConnection();
  }

  const payload = {
    status:    'ok',
    service:   'Bakery Factory API',
    version:   process.env.npm_package_version || '1.0.0',
    env:       NODE_ENV,
    port:      PORT,
    uptime_s:  Math.floor(process.uptime()),
    database: {
      connected: _dbStatus.ok,
      latency_ms: _dbStatus.latencyMs ?? null,
      error:      _dbStatus.ok ? undefined : _dbStatus.error,
    },
  };

  // HTTP 200 even when DB is down (so the process itself is healthy)
  // Callers can inspect database.connected to decide action
  res.status(200).json(payload);
});

// Invalidate cached DB status every 30 s
setInterval(() => { _dbStatus = { ok: null, error: null, latencyMs: null }; }, 30_000);

// ── Global error handler ──────────────────────────────────────────────────────
// Must have exactly 4 parameters for Express to treat it as error middleware.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.path} →`, err);
  }
  res.status(status).json({
    error:   err.message || 'Internal server error',
    ...(NODE_ENV === 'development' && { stack: err.stack }),
  });
});

// ── 5. Test DB connection at startup ─────────────────────────────────────────
async function checkDatabase() {
  console.log('[startup] Testing PostgreSQL connection …');
  const result = await db.testConnection();
  if (result.ok) {
    console.log(`[startup] ✓  PostgreSQL connected (${result.latencyMs} ms)`);
  } else {
    console.error('[startup] ⚠  PostgreSQL connection FAILED:', result.error);
    console.error('[startup]    API will start but database calls will fail.');
    console.error('[startup]    Check DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD in .env');
  }
  _dbStatus = result;
}

// ── 6. Start HTTP server ──────────────────────────────────────────────────────
async function startServer() {
  await checkDatabase();

  const server = app.listen(PORT, () => {
    console.log('[startup] ──────────────────────────────────────────────');
    console.log(`[startup] ✓  Bakery Factory API is RUNNING`);
    console.log(`[startup]    http://localhost:${PORT}`);
    console.log(`[startup]    http://localhost:${PORT}/health`);
    console.log('[startup] ──────────────────────────────────────────────');
  });

  // EADDRINUSE — clear diagnostic with kill commands
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`\n[startup] ✗  Port ${PORT} is already in use.`);
      console.error('[startup]    To fix:');
      console.error(`[startup]    Windows → netstat -ano | findstr :${PORT}`);
      console.error(`[startup]             taskkill /PID <PID> /F`);
      console.error(`[startup]    Linux   → lsof -i :${PORT}`);
      console.error(`[startup]             kill -9 <PID>`);
      console.error(`[startup]    Or change PORT in server/.env to a free port.\n`);
    } else {
      console.error('[startup] ✗  HTTP server error:', err);
    }
    process.exit(1);
  });

  // ── 7. Graceful shutdown ─────────────────────────────────────────────────
  const shutdown = async (signal) => {
    console.log(`\n[shutdown] Received ${signal} — shutting down gracefully …`);
    server.close(async () => {
      console.log('[shutdown] HTTP server closed.');
      await db.closePool();
      console.log('[shutdown] PostgreSQL pool closed.');
      console.log('[shutdown] Goodbye. ✓');
      process.exit(0);
    });

    // Force exit after 10 s if graceful shutdown stalls
    setTimeout(() => {
      console.error('[shutdown] Graceful shutdown timed out. Forcing exit.');
      process.exit(1);
    }, 10_000);
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT',  () => shutdown('SIGINT'));
}

startServer();
