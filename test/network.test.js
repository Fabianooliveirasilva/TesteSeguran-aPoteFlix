import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { startServer } from '../src/app.js';
import { DEMO_FREE_EMAIL, DEMO_PASSWORD, openDatabase } from '../src/db.js';
import { checkBind, isAllowedHost, isLoopback } from '../src/network.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Endereço reservado para documentação: nenhuma máquina o tem, então a porta nunca abre.
const UNASSIGNED = '192.0.2.1';

function runServer(args, extraEnv) {
  const dir = mkdtempSync(path.join(tmpdir(), 'flix-test-'));
  try {
    const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', ...args], {
      cwd: root,
      encoding: 'utf8',
      timeout: 10_000,
      env: { ...process.env, PORT: '43199', DB_PATH: path.join(dir, 'flix.db'), ...extraEnv },
    });
    return { status: result.status, output: result.stdout + result.stderr };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('só endereços de loopback dispensam confirmação', () => {
  for (const host of ['127.0.0.1', '127.0.0.2', 'localhost', '::1']) {
    assert.equal(isLoopback(host), true, host);
    assert.doesNotThrow(() => checkBind(host, [], null));
    assert.doesNotThrow(() => checkBind(host, [], 'match-replace'));
  }
  for (const host of ['0.0.0.0', '::', '0', '192.168.0.10', 'meu-pc', '127.evil.example']) {
    assert.equal(isLoopback(host), false, host);
    assert.throws(() => checkBind(host, [], null), /--allow-lan/);
    assert.doesNotThrow(() => checkBind(host, ['--allow-lan'], null));
    assert.throws(() => checkBind(host, ['--allow-lan'], 'match-replace'), /falha ligada/);
  }
});

test('HOST externo sem confirmação não sobe o servidor', () => {
  const result = runServer(['server.js'], { HOST: UNASSIGNED });
  assert.equal(result.status, 1);
  assert.match(result.output, /--allow-lan/);
  assert.doesNotMatch(result.output, /EADDRNOTAVAIL/);
});

test('exercício nunca é exposto na rede', () => {
  for (const args of [
    ['scripts/start-lab.js', 'match-replace', '--allow-lan'],
    ['server.js', '--lab=match-replace', '--allow-lan'],
  ]) {
    const result = runServer(args, { HOST: UNASSIGNED });
    assert.equal(result.status, 1);
    assert.match(result.output, /falha ligada/);
    assert.doesNotMatch(result.output, /EADDRNOTAVAIL/);
  }
});

test('com confirmação, o servidor avisa o risco e tenta abrir a porta', () => {
  const result = runServer(['server.js', '--allow-lan'], { HOST: UNASSIGNED });
  assert.match(result.output, /ATENÇÃO.*rede/);
  assert.match(result.output, /EADDRNOTAVAIL/);
});

test('só IP, localhost e o HOST configurado são aceitos no cabeçalho Host', () => {
  for (const host of ['127.0.0.1:3000', 'localhost:3000', 'LOCALHOST', '[::1]:3000', '192.168.0.10:3000', 'meu-pc:3000']) {
    assert.equal(isAllowedHost(host, 'meu-pc'), true, host);
  }
  for (const host of [
    undefined, '', 'evil.example', 'evil.example:3000', 'localhost.evil.example', '127.0.0.1.evil.example',
    'evil.example@127.0.0.1', '127.0.0.1/evil', '127.0.0.1:x', '[evil]', 'outro-pc',
  ]) {
    assert.equal(isAllowedHost(host, 'meu-pc'), false, String(host));
  }
  assert.equal(isAllowedHost('meu-pc', '127.0.0.1'), false);
});

test('Host desconhecido é recusado em página, arquivo e API, sem criar sessão', async () => {
  const db = openDatabase(':memory:');
  const { server } = startServer({ db, port: 0 });
  await once(server, 'listening');
  const { port } = server.address();
  const send = async (method, route, host) => {
    const request = http.request({
      host: '127.0.0.1', port, method, path: route, agent: false,
      headers: { Host: host, 'Content-Type': 'application/json' },
    });
    request.end(method === 'POST' ? JSON.stringify({ email: DEMO_FREE_EMAIL, password: DEMO_PASSWORD }) : undefined);
    const [response] = await once(request, 'response');
    response.resume();
    await once(response, 'end');
    return response;
  };
  try {
    for (const [method, route] of [['GET', '/'], ['GET', '/js/app.js'], ['GET', '/api/auth/me'], ['POST', '/api/auth/login']]) {
      const response = await send(method, route, `evil.example:${port}`);
      assert.equal(response.statusCode, 403, route);
      assert.equal(response.headers['set-cookie'], undefined);
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions').get().total, 0);
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      assert.equal((await send('GET', '/', host)).statusCode, 200);
      assert.equal((await send('POST', '/api/auth/login', host)).statusCode, 200);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
});
