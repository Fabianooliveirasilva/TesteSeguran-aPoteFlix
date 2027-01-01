import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { textField } from '../input.js';
import { createLoginLimiter } from '../login-limiter.js';
import { isPaidPlan, planById } from '../plans.js';
import { hashPassword, hashToken, verifyPassword } from '../passwords.js';
import { logEvent, logRefusal } from '../security-log.js';

const COOKIE = 'flix_session';
const SESSION_MAX_AGE_SEC = 7 * 24 * 60 * 60;
const MAX_SESSIONS_PER_USER = 20;
const DUMMY_HASH = hashPassword('pote-nao-usado');

function oldestValidSession() {
  return new Date(Date.now() - SESSION_MAX_AGE_SEC * 1000).toISOString();
}

export function isPremium(user) {
  if (!user || !isPaidPlan(user.plan) || !user.premium_until) return false;
  return new Date(user.premium_until).getTime() > Date.now();
}

export function publicUser(user) {
  const premium = isPremium(user);
  const plan = planById(user.plan);
  let accessStatus = 'free';
  if (user.plan !== 'free') accessStatus = premium ? 'ativo' : 'inativo';

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    plan: user.plan,
    planName: plan?.name || user.plan,
    isPremium: premium,
    premiumUntil: user.premium_until,
    accessStatus,
  };
}

export function sessionCookie(token) {
  return `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_MAX_AGE_SEC}`;
}

export function clearSessionCookie() {
  return `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

export function tokenFrom(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    const bearer = header.slice(7).trim();
    if (bearer) return bearer;
  }

  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name !== COOKIE) continue;
    try {
      return decodeURIComponent(rest.join('='));
    } catch {
      return null;
    }
  }
  return null;
}

export function requireAuth(req, res, next) {
  const token = tokenFrom(req);
  if (!token) {
    res.status(401).json({ error: 'Faça login para continuar.' });
    return;
  }

  const user = req.app.locals.db.prepare(`
    SELECT users.*
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token = ? AND sessions.created_at > ?
  `).get(hashToken(token), oldestValidSession());

  if (!user) {
    res.status(401).json({ error: 'Faça login para continuar.' });
    return;
  }

  req.user = user;
  req.sessionToken = token;
  next();
}

export function createAuthRouter() {
  const router = Router();
  const limiter = createLoginLimiter();

  router.post('/login', async (req, res, next) => {
    try {
      const email = textField(req.body?.email).trim().toLowerCase();
      const password = textField(req.body?.password);

      if (!email || !password) {
        res.status(400).json({ error: 'Informe e-mail e senha.' });
        return;
      }
      if (email.length > 120 || password.length > 200) {
        res.status(400).json({ error: 'E-mail ou senha fora do tamanho aceito.' });
        return;
      }

      const ip = req.socket.remoteAddress;
      const wait = limiter.take(ip, email);
      if (wait > 0) {
        logRefusal(req, 'login_bloqueado');
        res.setHeader('Retry-After', String(wait));
        res.status(429).json({ error: `Muitas tentativas. Tente de novo em ${Math.ceil(wait / 60)} min.` });
        return;
      }

      const db = req.app.locals.db;
      const findUser = db.prepare('SELECT * FROM users WHERE email = ?');
      const stored = findUser.get(email)?.password_hash;
      const valid = await verifyPassword(password, stored ?? DUMMY_HASH);
      // A conta pode ter mudado durante a espera, por exemplo em um reset.
      const user = findUser.get(email);
      if (!valid || !user || user.password_hash !== stored) {
        logEvent(req, 'login_falhou', user?.id);
        res.status(401).json({ error: 'E-mail ou senha incorretos.' });
        return;
      }
      limiter.succeed(ip, email);

      const token = randomBytes(32).toString('hex');
      db.prepare('DELETE FROM sessions WHERE created_at <= ?').run(oldestValidSession());
      db.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, ?, ?)').run(
        hashToken(token),
        user.id,
        new Date().toISOString(),
      );
      db.prepare(`
        DELETE FROM sessions
        WHERE user_id = ? AND rowid NOT IN (
          SELECT rowid FROM sessions WHERE user_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?
        )
      `).run(user.id, user.id, MAX_SESSIONS_PER_USER);
      logEvent(req, 'login', user.id);
      res.setHeader('Set-Cookie', sessionCookie(token));
      res.json({ user: publicUser(user) });
    } catch (error) {
      if (error.code === 'LOGIN_BUSY') {
        res.setHeader('Retry-After', '5');
        res.status(503).json({ error: 'Servidor ocupado. Tente de novo em alguns segundos.' });
        return;
      }
      next(error);
    }
  });

  router.post('/logout', requireAuth, (req, res) => {
    req.app.locals.db.prepare('DELETE FROM sessions WHERE token = ?').run(hashToken(req.sessionToken));
    logEvent(req, 'logout', req.user.id);
    res.setHeader('Set-Cookie', clearSessionCookie());
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    const user = req.app.locals.db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
    res.json({ user: publicUser(user) });
  });

  return router;
}
