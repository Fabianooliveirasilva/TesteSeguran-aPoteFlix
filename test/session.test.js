import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { startServer } from '../src/app.js';
import { DEMO_FREE_EMAIL, DEMO_PASSWORD, DEMO_PREMIUM_EMAIL, openDatabase } from '../src/db.js';
import { createLoginLimiter } from '../src/login-limiter.js';
import { hashPassword, verifyPassword } from '../src/passwords.js';

const DAY_MS = 24 * 60 * 60 * 1000;

async function withServer(fn) {
  const db = openDatabase(':memory:');
  const { server } = startServer({ db, port: 0 });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = (email, password = DEMO_PASSWORD) => fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  try {
    await fn({ db, base, login });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

const cookieOf = (response) => response.headers.getSetCookie()[0].split(';')[0];

test('a sessão vence em 7 dias no servidor e é removida no login seguinte', async () => {
  await withServer(async ({ db, base, login }) => {
    const cookie = cookieOf(await login(DEMO_FREE_EMAIL));
    const age = (days) => db.prepare('UPDATE sessions SET created_at = ?')
      .run(new Date(Date.now() - days * DAY_MS).toISOString());
    const me = async () => (await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie } })).status;

    age(6);
    assert.equal(await me(), 200);
    age(8);
    assert.equal(await me(), 401);

    await login(DEMO_PREMIUM_EMAIL);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions').get().total, 1);
  });
});

test('dez senhas erradas bloqueiam a conta, sem bloquear a outra', async () => {
  await withServer(async ({ login }) => {
    for (let i = 0; i < 10; i += 1) assert.equal((await login(DEMO_FREE_EMAIL, 'errada')).status, 401);
    const blocked = await login(DEMO_FREE_EMAIL);
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal((await login(DEMO_PREMIUM_EMAIL)).status, 200);
  });
});

test('tentativas simultâneas e com contas variadas também respeitam o limite', async () => {
  await withServer(async ({ login }) => {
    const same = await Promise.all(Array.from({ length: 15 }, () => login(DEMO_FREE_EMAIL, 'errada')));
    assert.equal(same.filter((response) => response.status === 401).length, 10);
    const varied = await Promise.all(Array.from({ length: 30 }, (_, i) => login(`conta${i}@pote.local`, 'errada')));
    assert.equal(varied.filter((response) => response.status === 401).length, 20);
  });
});

test('logins corretos não consomem o limite', async () => {
  await withServer(async ({ login }) => {
    for (let i = 0; i < 35; i += 1) assert.equal((await login(DEMO_FREE_EMAIL)).status, 200);
  });
});

test('uma página responde antes de terminar uma fila de logins', async () => {
  await withServer(async ({ base, login }) => {
    let finished = 0;
    const logins = Array.from({ length: 10 }, () => login(DEMO_FREE_EMAIL).then((response) => {
      finished += 1;
      return response.status;
    }));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.equal((await fetch(base)).status, 200);
    assert.ok(finished < 5, `${finished} logins terminaram antes da página`);
    assert.deepEqual(new Set(await Promise.all(logins)), new Set([200]));
  });
});

test('senha alterada durante o login não cria sessão', async () => {
  await withServer(async ({ db, login }) => {
    const pending = login(DEMO_FREE_EMAIL);
    await new Promise((resolve) => setTimeout(resolve, 10));
    db.prepare("UPDATE users SET password_hash = 'scrypt$00$00' WHERE email = ?").run(DEMO_FREE_EMAIL);
    assert.equal((await pending).status, 401);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions').get().total, 0);
  });
});

test('a fila de logins tem limite e depois se recupera', async () => {
  const stored = hashPassword('certa');
  const results = await Promise.allSettled(Array.from({ length: 60 }, () => verifyPassword('certa', stored)));
  assert.equal(results.filter((result) => result.value === true).length, 52);
  assert.ok(results.filter((result) => result.status === 'rejected').every((result) => result.reason.code === 'LOGIN_BUSY'));
  assert.equal(await verifyPassword('certa', stored), true);
  assert.equal(await verifyPassword('errada', stored), false);
});

test('o bloqueio termina depois de cinco minutos', () => {
  let time = 0;
  const limiter = createLoginLimiter({ now: () => time });
  for (let i = 0; i < 10; i += 1) assert.equal(limiter.take('ip', 'conta'), 0);
  assert.equal(limiter.take('ip', 'conta'), 300);
  assert.equal(limiter.take('outro-ip', 'conta'), 0);
  time = 300_000;
  assert.equal(limiter.take('ip', 'conta'), 0);
});

// Executa o app.js real com um DOM mínimo.
async function openInterface(logoutResponse) {
  const listeners = {};
  const app = { innerHTML: '' };
  const user = { name: 'Maria', email: DEMO_FREE_EMAIL, plan: 'free', planName: 'Free', isPremium: false, accessStatus: 'free' };
  const routes = {
    '/api/auth/me': { user },
    '/api/catalog': { movies: [] },
    '/api/coupons': { coupons: [], redemptions: [] },
    '/api/subscription': { user, plans: [], orders: [] },
  };
  const fetchStub = async (route) => {
    if (route === '/api/auth/logout') return logoutResponse();
    return { ok: true, status: 200, json: async () => routes[route] };
  };
  const context = vm.createContext({
    document: {
      querySelector: () => app,
      addEventListener: (type, handler) => { listeners[type] = handler; },
    },
    window: {}, HTMLFormElement: class {}, FormData, Intl, fetch: fetchStub,
  });
  vm.runInContext(readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8'), context);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  await settle();
  assert.match(app.innerHTML, /data-action="logout"/);
  listeners.click({ target: { closest: () => ({ dataset: { action: 'logout' } }) } });
  await settle();
  return app.innerHTML;
}

const reply = (status, body) => async () => ({ ok: status < 400, status, json: async () => body });

test('logout que falha avisa e mantém a tela da conta', async () => {
  for (const response of [async () => { throw new TypeError('rede'); }, reply(500, { error: 'Erro interno.' })]) {
    const html = await openInterface(response);
    assert.doesNotMatch(html, /login-form/);
    assert.match(html, /role="alert">[^<]*continua conectada/);
  }
});

test('logout concluído ou sessão já encerrada mostram o login', async () => {
  for (const response of [reply(200, { ok: true }), reply(401, { error: 'Faça login para continuar.' })]) {
    assert.match(await openInterface(response), /login-form/);
  }
});
