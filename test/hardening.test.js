import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/app.js';
import * as config from '../src/config.js';
import { DEMO_FREE_EMAIL, DEMO_PASSWORD, DEMO_PREMIUM_EMAIL, openDatabase, resetDatabase } from '../src/db.js';
import * as subscriptions from '../src/modules/subscriptions.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_ARGS = ['--disable-warning=ExperimentalWarning', '--input-type=module'];
const sha256 = (text) => createHash('sha256').update(text).digest('hex');

async function withDir(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'flix-test-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function withServer(fn, filename = ':memory:') {
  const db = openDatabase(filename);
  const { server } = startServer({ db, port: 0 });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, route, { cookie, body, headers } = {}) => fetch(`${base}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
    body: body && JSON.stringify(body),
  });
  const login = (email, password = DEMO_PASSWORD) => call('POST', '/api/auth/login', { body: { email, password } });
  const cookieFor = async (email) => (await login(email)).headers.getSetCookie()[0].split(';')[0];
  try {
    await fn({ db, call, login, cookieFor });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

test('páginas não podem ser abertas em iframe e a API não fica em cache', async () => {
  await withServer(async ({ call, cookieFor }) => {
    for (const route of ['/', '/js/app.js', '/api/auth/me', '/nada']) {
      const { headers } = await call('GET', route);
      assert.equal(headers.get('x-frame-options'), 'DENY', route);
      for (const directive of ["frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'"]) {
        assert.ok(headers.get('content-security-policy').includes(directive), `${route} ${directive}`);
      }
    }
    const cookie = await cookieFor(DEMO_FREE_EMAIL);
    for (const route of ['/api/auth/me', '/api/catalog', '/api/nada', '/API/auth/me']) {
      assert.equal((await call('GET', route, { cookie })).headers.get('cache-control'), 'no-store', route);
    }
  });
});

test('o banco guarda só o hash do token de sessão', async () => {
  await withServer(async ({ db, call, cookieFor }) => {
    const cookie = await cookieFor(DEMO_FREE_EMAIL);
    const token = cookie.split('=')[1];
    const stored = db.prepare('SELECT token FROM sessions').get().token;
    assert.equal(stored, sha256(token));
    assert.equal((await call('GET', '/api/auth/me', { cookie })).status, 200);
    // O valor lido do banco não serve como sessão.
    assert.equal((await call('GET', '/api/auth/me', { cookie: `flix_session=${stored}` })).status, 401);
    assert.equal((await call('POST', '/api/auth/logout', { cookie })).status, 200);
    assert.equal((await call('GET', '/api/auth/me', { cookie })).status, 401);
  });
});

test('sessão gravada por versão anterior continua valendo e some em texto puro', async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, 'flix.db');
    openDatabase(file).close();
    const token = 'a1b2'.repeat(16);
    const old = new DatabaseSync(file);
    old.exec('PRAGMA user_version = 0');
    old.prepare('INSERT INTO sessions (token, user_id, created_at) VALUES (?, 1, ?)').run(token, new Date().toISOString());
    old.close();
    for (let i = 0; i < 2; i += 1) {
      await withServer(async ({ call }) => {
        assert.equal((await call('GET', '/api/auth/me', { cookie: `flix_session=${token}` })).status, 200);
      }, file);
    }
    assert.equal(readFileSync(file).includes(token), false);
  });
});

test('dados apagados no reset não ficam no arquivo', async () => {
  await withDir((dir) => {
    const file = path.join(dir, 'flix.db');
    const db = openDatabase(file);
    db.prepare('UPDATE users SET name = ? WHERE id = 1').run('NOME-MARCADOR-UNICO');
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    assert.ok(readFileSync(file).includes('NOME-MARCADOR-UNICO'));
    resetDatabase(db);
    for (const name of [file, `${file}-wal`]) {
      assert.equal(existsSync(name) && readFileSync(name).includes('NOME-MARCADOR-UNICO'), false, name);
    }
    db.close();
  });
});

test('o banco só é legível pelo dono', { skip: process.platform === 'win32' }, async () => {
  await withDir((dir) => {
    const mode = (name) => statSync(name).mode & 0o777;
    const file = path.join(dir, 'data', 'flix.db');
    let db = openDatabase(file);
    assert.equal(mode(path.dirname(file)), 0o700);
    for (const suffix of ['', '-wal', '-shm']) assert.equal(mode(file + suffix), 0o600, suffix);
    db.close();
    chmodSync(file, 0o644);
    db = openDatabase(file);
    for (const suffix of ['', '-wal', '-shm']) assert.equal(mode(file + suffix), 0o600, suffix);
    db.close();

    const foreign = path.join(dir, 'outro.db');
    const other = new DatabaseSync(foreign);
    other.exec('CREATE TABLE clientes (id INTEGER)');
    other.close();
    chmodSync(foreign, 0o644);
    assert.throws(() => openDatabase(foreign), /outro projeto/);
    assert.equal(mode(foreign), 0o644);
    assert.equal(mode(dir), 0o700);
  });
});

test('as contas de teste têm salts diferentes', () => {
  const db = openDatabase(':memory:');
  const hashes = db.prepare('SELECT password_hash FROM users').all().map((row) => row.password_hash);
  assert.equal(new Set(hashes.map((hash) => hash.split('$')[1])).size, 2);
  db.close();
});

test('eventos de segurança são registrados sem senha, token ou e-mail', async (t) => {
  const log = t.mock.method(console, 'log', () => {});
  await withServer(async ({ call, login, cookieFor }) => {
    await login(DEMO_FREE_EMAIL, 'senha-errada');
    await login('ninguem@pote.local', 'senha-errada');
    const cookie = await cookieFor(DEMO_FREE_EMAIL);
    await call('POST', '/api/auth/logout', { cookie });
    await call('POST', '/api/lab/reset', { cookie: await cookieFor(DEMO_PREMIUM_EMAIL) });
    // Recusas repetidas não podem encher o log.
    for (let i = 0; i < 20; i += 1) {
      await call('POST', '/api/lab/reset', { headers: { Origin: 'https://evil.example' } });
    }
    for (let i = 0; i < 20; i += 1) await login(DEMO_FREE_EMAIL, 'senha-errada');

    const lines = log.mock.calls.map((entry) => entry.arguments[0]);
    const events = lines.map((line) => JSON.parse(line));
    const count = (name) => events.filter((event) => event.evento === name).length;
    assert.deepEqual(events.slice(0, 6).map((event) => [event.evento, event.usuario]), [
      ['login_falhou', 1], ['login_falhou', null], ['login', 1], ['logout', 1], ['login', 2], ['reset', 2],
    ]);
    assert.equal(count('origem_recusada'), 1);
    assert.equal(count('login_bloqueado'), 1);
    for (const event of events) {
      assert.equal(event.ip, '127.0.0.1');
      assert.ok(!Number.isNaN(Date.parse(event.data)));
    }
    assert.doesNotMatch(lines.join('\n'), new RegExp(`senha-errada|${DEMO_PASSWORD}|pote\\.local|${cookie.split('=')[1]}`));
  });
});

test('pedido pendente é reaproveitado e a lista tem limite', async () => {
  await withServer(async ({ db, call, cookieFor }) => {
    const cookie = await cookieFor(DEMO_FREE_EMAIL);
    const order = async (plan) => {
      const response = await call('POST', '/api/subscription/orders', { cookie, body: { plan } });
      return { status: response.status, id: (await response.json()).order.id };
    };
    const first = await order('solo');
    assert.equal(first.status, 201);
    assert.deepEqual(await order('solo'), { status: 200, id: first.id });
    assert.notEqual((await order('familia')).id, first.id);

    const payment = { holder: 'Maria Costa', number: '4242424242424242', expiry: '12/30', cvv: '123' };
    assert.equal((await call('POST', `/api/subscription/orders/${first.id}/pay`, { cookie, body: payment })).status, 200);
    assert.equal((await order('solo')).status, 201);

    // O pedido pendente de outra conta nunca é reaproveitado.
    const other = await call('POST', '/api/subscription/orders', { cookie: await cookieFor(DEMO_PREMIUM_EMAIL), body: { plan: 'familia' } });
    assert.equal(other.status, 201);

    const insert = db.prepare("INSERT INTO orders (user_id, plan, amount_cents, status, created_at) VALUES (1, 'solo', 1890, 'aprovado', '')");
    for (let i = 0; i < 80; i += 1) insert.run();
    const { orders } = await (await call('GET', '/api/subscription', { cookie })).json();
    assert.equal(orders.length, 50);
    assert.ok(orders[0].id > orders[49].id);
  });
});

test('cada conta mantém no máximo 20 sessões e perde as mais antigas', async () => {
  await withServer(async ({ db, call, cookieFor }) => {
    const other = await cookieFor(DEMO_PREMIUM_EMAIL);
    const cookies = [];
    for (let i = 0; i < 21; i += 1) cookies.push(await cookieFor(DEMO_FREE_EMAIL));
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions WHERE user_id = 1').get().total, 20);
    const status = async (cookie) => (await call('GET', '/api/auth/me', { cookie })).status;
    assert.equal(await status(cookies[0]), 401);
    assert.equal(await status(cookies[1]), 200);
    assert.equal(await status(cookies[20]), 200);
    assert.equal(await status(other), 200);
  });
});

test('um mês a partir do fim do mês não transborda', () => {
  const cases = [
    ['2027-01-31T10:00:00.000Z', 1, '2027-02-28T10:00:00.000Z'],
    ['2028-01-31T10:00:00.000Z', 1, '2028-02-29T10:00:00.000Z'],
    ['2027-03-31T10:00:00.000Z', 1, '2027-04-30T10:00:00.000Z'],
    ['2027-12-31T10:00:00.000Z', 2, '2028-02-29T10:00:00.000Z'],
    ['2027-01-15T10:00:00.000Z', 1, '2027-02-15T10:00:00.000Z'],
  ];
  for (const [start, months, end] of cases) {
    assert.equal(subscriptions.addMonths(new Date(start), months).toISOString(), end);
  }
});

test('cada exercício usa o próprio banco, e DB_PATH tem prioridade', () => {
  const previous = process.env.DB_PATH;
  try {
    delete process.env.DB_PATH;
    assert.equal(config.databasePath(null), path.join(root, 'data', 'flix.db'));
    assert.equal(config.databasePath('match-replace'), path.join(root, 'data', 'flix-match-replace.db'));
    process.env.DB_PATH = '/tmp/escolhido.db';
    assert.equal(config.databasePath('match-replace'), '/tmp/escolhido.db');
  } finally {
    if (previous === undefined) delete process.env.DB_PATH;
    else process.env.DB_PATH = previous;
  }
});

test('login espera uma trava curta de outro processo', async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, 'flix.db');
    await withServer(async ({ login }) => {
      const holder = spawn(process.execPath, [...NODE_ARGS, '-e', `
        import { DatabaseSync } from 'node:sqlite';
        const db = new DatabaseSync(${JSON.stringify(file)});
        db.exec('BEGIN IMMEDIATE');
        console.log('travado');
        setTimeout(() => { db.exec('COMMIT'); db.close(); }, 600);
      `], { stdio: ['ignore', 'pipe', 'inherit'] });
      await once(holder.stdout, 'data');
      assert.equal((await login(DEMO_FREE_EMAIL)).status, 200);
      if (holder.exitCode === null) await once(holder, 'exit');
    }, file);
  });
});

test('vários processos podem criar o mesmo banco ao mesmo tempo', async () => {
  await withDir(async (dir) => {
    const file = path.join(dir, 'flix.db');
    const script = `
      import { openDatabase } from ${JSON.stringify(new URL('../src/db.js', import.meta.url).href)};
      openDatabase(${JSON.stringify(file)}).close();
    `;
    const codes = await Promise.all(Array.from({ length: 5 }, async () => {
      const child = spawn(process.execPath, [...NODE_ARGS, '-e', script], { stdio: ['ignore', 'ignore', 'pipe'] });
      let errors = '';
      child.stderr.on('data', (chunk) => { errors += chunk; });
      const [code] = await once(child, 'close');
      return code === 0 ? 0 : errors;
    }));
    assert.deepEqual(codes, [0, 0, 0, 0, 0]);
    const db = openDatabase(file);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM users').get().total, 2);
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM movies').get().total, 12);
    db.close();
  });
});
