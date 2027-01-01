import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/app.js';
import { DEMO_FREE_EMAIL, DEMO_PASSWORD, openDatabase } from '../src/db.js';
import { hashToken } from '../src/passwords.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function withDir(fn) {
  const dir = mkdtempSync(path.join(tmpdir(), 'flix-test-'));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('entrada malformada devolve 4xx e não enche o log', async (t) => {
  const db = openDatabase(':memory:');
  const { server } = startServer({ db, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const send = async (method, route, body, headers = {}) => {
    const request = http.request({
      host: '127.0.0.1', port, method, path: route, agent: false,
      headers: { 'Content-Type': 'application/json', ...headers },
    });
    request.end(body);
    const [response] = await once(request, 'response');
    let text = '';
    for await (const chunk of response) text += chunk;
    return { status: response.statusCode, headers: response.headers, body: JSON.parse(text) };
  };
  const log = t.mock.method(console, 'error', () => {});
  try {
    const credentials = JSON.stringify({ email: DEMO_FREE_EMAIL, password: DEMO_PASSWORD });
    const Cookie = (await send('POST', '/api/auth/login', credentials)).headers['set-cookie'][0].split(';')[0];
    const hostile = (field) => JSON.stringify({ [field]: { toString: 1 } });
    const cases = [
      [401, 'GET', '/api/auth/me', undefined, { Cookie: 'flix_session=%' }],
      [400, 'POST', '/api/auth/login', JSON.stringify({ email: { toString: 1 }, password: 'x' })],
      [400, 'POST', '/api/auth/login', JSON.stringify({ email: 'a', password: { toString: 1 } })],
      [413, 'POST', '/api/auth/login', JSON.stringify({ email: 'a'.repeat(20_000) })],
      [415, 'POST', '/api/auth/login', credentials, { 'Content-Type': 'application/json; charset=latin9' }],
      [415, 'POST', '/api/auth/login', credentials, { 'Content-Encoding': 'xyz' }],
      [400, 'POST', '/api/auth/login', 'lixo', { 'Content-Encoding': 'gzip' }],
      [400, 'POST', '/api/auth/login', '{'],
      [400, 'GET', '/api/catalog/%ZZ', undefined, { Cookie }],
      [400, 'PATCH', '/api/profile', hostile('name'), { Cookie }],
      [400, 'PATCH', '/api/profile', '{"name":{"a":1}}', { Cookie }],
      [400, 'POST', '/api/coupons/redeem', hostile('code'), { Cookie }],
      [404, 'POST', '/api/lab/session', hostile('code'), { Cookie }],
      [400, 'POST', '/api/subscription/orders/1/pay', hostile('holder'), { Cookie }],
    ];
    for (const [status, method, route, body, headers] of cases) {
      const response = await send(method, route, body, headers);
      assert.equal(response.status, status, `${method} ${route} ${String(body).slice(0, 60)}`);
      assert.equal(typeof response.body.error, 'string');
    }
    assert.equal(log.mock.callCount(), 0);

    // Erro interno de verdade continua registrado e sem detalhes para o cliente.
    db.exec('DROP TABLE movies');
    const failure = await send('GET', '/api/catalog', undefined, { Cookie });
    assert.equal(failure.status, 500);
    assert.deepEqual(failure.body, { error: 'Erro interno.' });
    assert.equal(log.mock.callCount(), 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

const LAB_SCRIPT = [process.execPath, ['scripts/start-lab.js', 'match-replace']];
const STOP_CASES = [
  ...['SIGTERM', 'SIGHUP', 'SIGINT', 'SIGKILL'].map((signal) => ['start-lab', signal, ...LAB_SCRIPT]),
  // O npm usa um shell entre ele e o script, e esse shell não repassa o sinal.
  ['shell do npm', 'SIGTERM', 'sh', ['-c', '"$0" scripts/start-lab.js match-replace; true', process.execPath]],
];
for (const [target, signal, command, args] of STOP_CASES) {
  test(`${signal} no ${target} encerra também o servidor`, { skip: process.platform === 'win32' }, async () => {
    await withDir(async (dir) => {
      const probe = createServer().listen(0, '127.0.0.1');
      await once(probe, 'listening');
      const { port } = probe.address();
      await new Promise((resolve) => probe.close(resolve));
      const child = spawn(command, args, {
        cwd: root,
        detached: true,
        stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, HOST: '127.0.0.1', PORT: String(port), DB_PATH: path.join(dir, 'flix.db') },
      });
      // 'close' só ocorre quando o servidor filho também solta a saída.
      const closed = once(child, 'close');
      try {
        let output = '';
        for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
          output += chunk;
          if (output.includes('disponível')) break;
        }
        child.stdout.resume();
        child.kill(signal);
        const timeout = new Promise((resolve) => setTimeout(resolve, 3000, 'ativo').unref());
        const result = await Promise.race([closed, timeout]);
        assert.notEqual(result, 'ativo', 'o servidor continuou ativo');
        assert.equal(result[1], signal);
        await assert.rejects(fetch(`http://127.0.0.1:${port}`));
      } finally {
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch {
          /* o grupo já encerrou */
        }
      }
    });
  });
}

const OLD_SCHEMA = `
  CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    password_hash TEXT NOT NULL, plan TEXT NOT NULL CHECK (plan IN ('free', 'premium')) DEFAULT 'free',
    premium_until TEXT, created_at TEXT NOT NULL);
  CREATE TABLE sessions (token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL);
  CREATE TABLE movies (id INTEGER PRIMARY KEY, title TEXT NOT NULL, synopsis TEXT NOT NULL, year INTEGER NOT NULL,
    genre TEXT NOT NULL, duration_min INTEGER NOT NULL, tier TEXT NOT NULL, tone TEXT NOT NULL, storage_path TEXT NOT NULL);
  CREATE TABLE coupons (code TEXT PRIMARY KEY, description TEXT NOT NULL, months INTEGER NOT NULL,
    max_uses INTEGER NOT NULL, uses INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE redemptions (id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code TEXT NOT NULL REFERENCES coupons(code), redeemed_at TEXT NOT NULL);
  INSERT INTO users VALUES (1, 'ana@pote.local', 'Ana', 'x', 'premium', NULL, '2026-01-01');
  INSERT INTO coupons VALUES ('POTEBEMVINDO', 'd', 1, 20, 1);
  INSERT INTO sessions VALUES ('tok-ana', 1, '2026-01-01');
  INSERT INTO redemptions VALUES (1, 1, 'POTEBEMVINDO', '2026-01-01');
`;

function create(file, sql) {
  const db = new DatabaseSync(file);
  db.exec(sql);
  db.close();
}

function assertMigrated(db) {
  const owner = db.prepare("SELECT email, plan FROM users JOIN sessions ON user_id = users.id WHERE token = ?").get(hashToken('tok-ana'));
  assert.deepEqual({ ...owner }, { email: 'ana@pote.local', plan: 'familia' });
  assert.equal(db.prepare('SELECT COUNT(*) AS total FROM redemptions WHERE user_id = 1 AND lab = 0').get().total, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS total FROM sqlite_master WHERE name LIKE '%_next'").get().total, 0);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
}

function assertSeeded(db) {
  const count = (table) => db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total;
  assert.deepEqual(['users', 'movies', 'coupons', 'lab_secret'].map(count), [2, 12, 2, 1]);
}

// Interrompe a abertura no comando de número `step`. Devolve false quando não há mais comandos.
function openWithFailure(t, file, step) {
  let calls = 0;
  const probe = new DatabaseSync(':memory:');
  const statement = Object.getPrototypeOf(probe.prepare('SELECT 1'));
  probe.close();
  const mocks = [[DatabaseSync.prototype, 'exec'], [statement, 'run']].map(([target, name]) => {
    const original = target[name];
    return t.mock.method(target, name, function call(...args) {
      // Um exec com vários comandos também pode ser interrompido no meio.
      const parts = name === 'exec' ? args[0].split(';').filter((sql) => sql.trim()).map((sql) => [sql]) : [args];
      let result;
      for (const part of parts) {
        calls += 1;
        if (calls === step) throw new Error('queda simulada');
        result = original.apply(this, part);
      }
      return result;
    });
  });
  try {
    openDatabase(file).close();
    return false;
  } catch (error) {
    assert.match(error.message, /queda simulada/);
    return true;
  } finally {
    for (const mock of mocks) mock.mock.restore();
  }
}

for (const [name, sql, check] of [['criação', '', assertSeeded], ['migração', OLD_SCHEMA, assertMigrated]]) {
  test(`${name} interrompida em qualquer comando se recupera na abertura seguinte`, async (t) => {
    await withDir((dir) => {
      let step = 1;
      for (; ; step += 1) {
        const file = path.join(dir, `${step}.db`);
        create(file, sql);
        if (!openWithFailure(t, file, step)) break;
        const db = openDatabase(file);
        try {
          check(db);
        } catch (error) {
          error.message = `queda no comando ${step}: ${error.message}`;
          throw error;
        } finally {
          db.close();
        }
      }
      assert.ok(step > 4, `só ${step} comandos`);
    });
  });
}

test('migração interrompida por uma versão anterior é concluída', async () => {
  await withDir((dir) => {
    const copy = `CREATE TABLE users_next (id INTEGER PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      password_hash TEXT NOT NULL, plan TEXT NOT NULL CHECK (plan IN ('free', 'solo', 'familia', 'ostentacao', 'premium')) DEFAULT 'free',
      premium_until TEXT, created_at TEXT NOT NULL);`;
    const states = {
      antes: `${OLD_SCHEMA} ${copy}`,
      depois: `${OLD_SCHEMA} ${copy} INSERT INTO users_next SELECT id, email, name, password_hash, 'familia', premium_until, created_at FROM users;
        PRAGMA foreign_keys = OFF; DROP TABLE users;`,
    };
    for (const [name, sql] of Object.entries(states)) {
      const file = path.join(dir, `${name}.db`);
      create(file, sql);
      const db = openDatabase(file);
      assertMigrated(db);
      db.close();
    }
  });
});

test('banco de outro projeto é recusado sem nenhuma alteração', async () => {
  await withDir((dir) => {
    const foreign = {
      'colunas-extras': `${OLD_SCHEMA} ALTER TABLE users ADD COLUMN cpf TEXT;`,
      'so-users': 'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, name TEXT, password_hash TEXT, plan TEXT, premium_until TEXT, created_at TEXT, tel TEXT);',
      incompativel: 'CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT);',
      'sem-users': 'CREATE TABLE clientes (id INTEGER PRIMARY KEY);',
      'tabela-alheia': `${OLD_SCHEMA} CREATE TABLE clientes (id INTEGER PRIMARY KEY);`,
      'outro-id': `${OLD_SCHEMA} PRAGMA application_id = 42;`,
    };
    for (const [name, sql] of Object.entries(foreign)) {
      const file = path.join(dir, `${name}.db`);
      create(file, sql);
      const before = readFileSync(file);
      assert.throws(() => openDatabase(file), /outro projeto/, name);
      assert.deepEqual(readFileSync(file), before, name);
    }
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
      cwd: root, encoding: 'utf8', timeout: 10_000,
      env: { ...process.env, HOST: '127.0.0.1', PORT: '43198', DB_PATH: path.join(dir, 'incompativel.db') },
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^Não foi possível iniciar.*outro projeto/m);
    assert.doesNotMatch(result.stderr, /\n\s+at /);
  });
});

test('banco criado antes da identificação continua abrindo com os mesmos dados', async () => {
  await withDir((dir) => {
    const file = path.join(dir, 'flix.db');
    let db = openDatabase(file);
    db.exec("PRAGMA application_id = 0; UPDATE users SET name = 'Nome mantido' WHERE id = 1");
    db.close();
    for (let i = 0; i < 2; i += 1) {
      db = openDatabase(file);
      assert.equal(db.prepare('SELECT name FROM users WHERE id = 1').get().name, 'Nome mantido');
      assert.notEqual(db.prepare('PRAGMA application_id').get().application_id, 0);
      assertSeeded(db);
      db.close();
    }
  });
});
