import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { HOST, PORT, databasePath } from './config.js';
import { openDatabase } from './db.js';
import { isAllowedHost, isLoopback } from './network.js';
import { createAuthRouter } from './modules/auth.js';
import { createCatalogRouter } from './modules/catalog.js';
import { createCouponRouter } from './modules/coupons.js';
import { createLabRouter } from './modules/lab.js';
import { createProfileRouter } from './modules/profiles.js';
import { createSubscriptionRouter } from './modules/subscriptions.js';
import { logRefusal } from './security-log.js';

const publicDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');

const CLIENT_ERRORS = {
  413: 'Conteúdo grande demais.',
  415: 'Formato de conteúdo não aceito.',
};

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

// SameSite=Strict não separa portas: outra porta do mesmo host ainda envia o cookie.
// Clientes sem navegador não mandam estes cabeçalhos e continuam aceitos.
function isForeignRequest(req) {
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return true;

  const { origin, host } = req.headers;
  if (!origin) return false;
  try {
    const source = new URL(origin);
    return source.host !== new URL(`${source.protocol}//${host}`).host;
  } catch {
    return true;
  }
}

function rejectForeignWrites(req, res, next) {
  if (!SAFE_METHODS.has(req.method) && isForeignRequest(req)) {
    logRefusal(req, 'origem_recusada');
    res.status(403).json({ error: 'Origem não permitida.' });
    return;
  }
  next();
}

export function createApp(db, { host = HOST } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.locals.db = db;

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; style-src 'self'; img-src 'self'; script-src 'self'; "
      + "frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    );
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.path.toLowerCase().startsWith('/api')) res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.use((req, res, next) => {
    if (!isAllowedHost(req.headers.host, host)) {
      logRefusal(req, 'host_recusado');
      res.status(403).json({ error: 'Host não permitido.' });
      return;
    }
    next();
  });
  app.use(rejectForeignWrites);
  app.use(express.json({ limit: '16kb' }));
  app.use('/api/auth', createAuthRouter());
  app.use('/api/profile', createProfileRouter());
  app.use('/api/subscription', createSubscriptionRouter());
  app.use('/api/catalog', createCatalogRouter());
  app.use('/api/coupons', createCouponRouter());
  app.use('/api/lab', createLabRouter({ canReset: isLoopback(host) }));
  app.use(express.static(publicDir, { dotfiles: 'deny', index: 'index.html' }));

  app.use((req, res) => {
    if (req.path.startsWith('/api')) {
      res.status(404).json({ error: 'Recurso não encontrado.' });
      return;
    }
    res.status(404).type('text/plain; charset=utf-8').send('Não encontrado');
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    if (error instanceof SyntaxError && 'body' in error) {
      res.status(400).json({ error: 'JSON inválido.' });
      return;
    }
    if (error.status >= 400 && error.status < 500) {
      res.status(error.status).json({ error: CLIENT_ERRORS[error.status] ?? 'Requisição inválida.' });
      return;
    }
    console.error(error);
    res.status(500).json({ error: 'Erro interno.' });
  });

  return app;
}

export function startServer({ db, dbPath, port = PORT } = {}) {
  const database = db ?? openDatabase(dbPath ?? databasePath(null));
  const app = createApp(database);
  const server = app.listen(port, HOST);
  return { app, db: database, server };
}
