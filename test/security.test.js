import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/app.js';
import { DEMO_FREE_EMAIL, DEMO_PASSWORD, DEMO_PREMIUM_EMAIL, openDatabase } from '../src/db.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_ARGS = ['--disable-warning=ExperimentalWarning'];

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function login(base, email) {
  const response = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: DEMO_PASSWORD }),
  });
  assert.equal(response.status, 200);
  return response.headers.getSetCookie()[0].split(';')[0];
}

// Sobe um processo real, com o ambiente informado, e devolve a saída e o resultado de cada falha.
async function probeProcess(args, extraEnv) {
  const dir = mkdtempSync(path.join(tmpdir(), 'flix-test-'));
  const port = await freePort();
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith('LAB_')) delete env[key];
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, args, {
    cwd: root,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, HOST: '127.0.0.1', PORT: String(port), DB_PATH: path.join(dir, 'flix.db'), ...extraEnv },
  });
  const closed = once(child, 'close');
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${port}`;
  try {
    const deadline = Date.now() + 10_000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`O servidor encerrou: ${output}`);
      try {
        await fetch(base);
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }
    const headers = { 'Content-Type': 'application/json', Cookie: await login(base, DEMO_FREE_EMAIL) };
    const playback = await fetch(`${base}/api/catalog/7/playback`, { method: 'POST', headers });
    const patch = await fetch(`${base}/api/profile`, {
      method: 'PATCH', headers, body: JSON.stringify({ plan: 'solo' }),
    });
    return { output, playback: playback.status, patch: patch.status };
  } finally {
    try {
      process.kill(-child.pid, 'SIGKILL');
    } catch {
      /* o grupo já encerrou */
    }
    await closed;
    rmSync(dir, { recursive: true, force: true });
  }
}

test('npm start ignora LAB_* herdadas e informa o modo seguro', async () => {
  const result = await probeProcess([...NODE_ARGS, 'server.js'], {
    LAB_MASS_ASSIGNMENT: 'true',
    LAB_MATCH_REPLACE: 'true',
  });
  assert.equal(result.patch, 400);
  assert.equal(result.playback, 403);
  assert.match(result.output, /Modo seguro/);
  assert.match(result.output, /ignoradas.*LAB_MASS_ASSIGNMENT.*LAB_MATCH_REPLACE/);
});

test('start-lab liga só o exercício pedido e informa qual é', async () => {
  const result = await probeProcess(['scripts/start-lab.js', 'match-replace'], {
    LAB_MASS_ASSIGNMENT: 'true',
  });
  assert.equal(result.playback, 200);
  assert.equal(result.patch, 400);
  assert.match(result.output, /Falha ligada.*match-replace/);
  assert.doesNotMatch(result.output, /Modo seguro/);
});

for (const args of [['scripts/start-lab.js', 'constructor'], ['server.js', '--lab=inexistente']]) {
  test(`exercício desconhecido não sobe o servidor: ${args.join(' ')}`, async () => {
    await assert.rejects(probeProcess([...NODE_ARGS, ...args], {}), /Informe mass-assignment/);
  });
}

test('requisição de outra origem não altera dados', async () => {
  const db = openDatabase(':memory:');
  const { server } = startServer({ db, port: 0 });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const cookie = await login(base, DEMO_PREMIUM_EMAIL);
    const post = (route, headers) => fetch(`${base}${route}`, { method: 'POST', headers: { Cookie: cookie, ...headers } });
    const foreign = [
      { Origin: 'http://127.0.0.1:1' },
      { Origin: `http://localhost:${server.address().port}` },
      { Origin: 'https://evil.example' },
      { Origin: 'null' },
      { 'Sec-Fetch-Site': 'same-site' },
      { 'Sec-Fetch-Site': 'cross-site' },
    ];
    for (const headers of foreign) {
      for (const route of ['/api/lab/reset', '/api/subscription/free', '/api/auth/logout']) {
        const response = await post(route, headers);
        assert.equal(response.status, 403, `${route} ${JSON.stringify(headers)}`);
      }
    }
    const me = await fetch(`${base}/api/auth/me`, { headers: { Cookie: cookie, Origin: 'https://evil.example' } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.plan, 'familia');

    // A própria interface e clientes sem navegador continuam funcionando.
    assert.equal((await post('/api/subscription/free', { Origin: base, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
    assert.equal((await post('/api/lab/reset', {})).status, 200);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});

test('a versão mínima do Node é a mesma no pacote, no lockfile e no README', () => {
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  const { node } = JSON.parse(read('package.json')).engines;
  // DatabaseSync.enableDefensive chegou no 24.12.0 e no 25.1.0.
  assert.equal(node, '^24.12.0 || >=25.1.0');
  assert.equal(JSON.parse(read('package-lock.json')).packages[''].engines.node, node);
  assert.match(read('README.md'), /Node\.js 24\.12/);
  assert.doesNotMatch(read('README.md'), /22\.5/);
});
