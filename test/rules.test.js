import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { createApp } from '../src/app.js';
import { DEMO_FREE_EMAIL, DEMO_PASSWORD, WELCOME_COUPON, openDatabase } from '../src/db.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (days) => new Date(Date.now() + days * DAY_MS).toISOString();

// A porta abre só em 127.0.0.1; `host` simula o endereço configurado.
async function withServer(host, fn) {
  const db = openDatabase(':memory:');
  const server = createApp(db, { host }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (route, cookie, body) => fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) },
    body: body && JSON.stringify(body),
  });
  try {
    const response = await post('/api/auth/login', null, { email: DEMO_FREE_EMAIL, password: DEMO_PASSWORD });
    await fn({ db, post, cookie: response.headers.getSetCookie()[0].split(';')[0] });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  }
}

test('restaurar dados só funciona com o servidor em localhost', async () => {
  for (const host of ['0.0.0.0', '::', '192.168.0.10']) {
    await withServer(host, async ({ db, post, cookie }) => {
      db.exec("UPDATE users SET name = 'Mantido' WHERE id = 2");
      const response = await post('/api/lab/reset', cookie);
      assert.equal(response.status, 403, host);
      assert.match((await response.json()).error, /rede/);
      assert.equal(db.prepare('SELECT name FROM users WHERE id = 2').get().name, 'Mantido');
      assert.equal(db.prepare('SELECT COUNT(*) AS total FROM sessions').get().total, 1);
    });
  }
  for (const host of ['127.0.0.1', 'localhost', '::1', undefined]) {
    await withServer(host, async ({ post, cookie }) => {
      assert.equal((await post('/api/lab/reset', cookie)).status, 200, String(host));
    });
  }
});

test('cupom dá Solo a plano vencido e mantém o plano ativo', async () => {
  const cases = [
    ['ostentacao', inDays(-1), 'solo', 30],
    ['familia', null, 'solo', 30],
    ['free', null, 'solo', 30],
    ['ostentacao', inDays(10), 'ostentacao', 40],
  ];
  for (const [plan, until, expected, days] of cases) {
    await withServer('127.0.0.1', async ({ db, post, cookie }) => {
      db.prepare('UPDATE users SET plan = ?, premium_until = ? WHERE id = 1').run(plan, until);
      const { user } = await (await post('/api/coupons/redeem', cookie, { code: WELCOME_COUPON })).json();
      assert.equal(user.plan, expected, `${plan} até ${until}`);
      assert.equal(Math.round((new Date(user.premiumUntil) - Date.now()) / DAY_MS), days);
    });
  }
});

// Executa o app.js real com um DOM mínimo. `current` é o que o servidor responde a cada consulta.
async function openInterface(current, answer) {
  const listeners = {};
  const calls = [];
  const questions = [];
  const app = { innerHTML: '' };
  const order = { id: 7, plan: 'solo', planName: 'Pote Solo', priceLabel: 'R$ 18,90', status: 'pendente' };
  const plans = [
    { id: 'free', name: 'Free', paid: false, benefits: [] },
    { id: 'solo', name: 'Pote Solo', paid: true, benefits: [] },
  ];
  const routes = {
    'GET /api/auth/me': () => ({ user: current() }),
    'GET /api/catalog': () => ({ movies: [] }),
    'GET /api/coupons': () => ({ coupons: [], redemptions: [] }),
    'GET /api/subscription': () => ({ user: current(), plans, orders: [] }),
    'POST /api/subscription/orders': () => ({ order, user: current() }),
    'POST /api/subscription/orders/7/pay': () => ({ order, user: current() }),
    'POST /api/subscription/free': () => ({ user: current() }),
  };
  class Form { constructor(name) { this.dataset = { form: name }; } }
  const context = vm.createContext({
    document: {
      querySelector: () => app,
      addEventListener: (type, handler) => { listeners[type] = handler; },
    },
    window: { confirm: (text) => { questions.push(text); return answer; } },
    HTMLFormElement: Form,
    FormData: class { get() { return 'x'; } },
    Intl,
    fetch: async (route, options = {}) => {
      const key = `${options.method ?? 'GET'} ${route}`;
      calls.push(key);
      return { ok: true, status: 200, json: async () => routes[key]() };
    },
  });
  vm.runInContext(readFileSync(new URL('../public/js/app.js', import.meta.url), 'utf8'), context);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  await settle();
  return {
    questions,
    html: () => app.innerHTML,
    sent: (route) => calls.includes(`POST ${route}`),
    click: async (dataset) => {
      listeners.click({ target: { closest: () => ({ dataset }) } });
      await settle();
    },
    submit: async (name) => {
      listeners.submit({ target: new Form(name), preventDefault() {} });
      await settle();
    },
  };
}

const account = (plan, planName, days) => ({
  name: 'Maria', email: DEMO_FREE_EMAIL, plan, planName, isPremium: days > 0,
  premiumUntil: days ? inDays(days) : null, accessStatus: days > 0 ? 'ativo' : 'free',
});
const PAY = '/api/subscription/orders/7/pay';

test('trocar de plano informa os dias perdidos e só paga com confirmação', async () => {
  for (const answer of [false, true]) {
    const page = await openInterface(() => account('familia', 'Pote Família', 12), answer);
    await page.click({ action: 'checkout', plan: 'solo' });
    assert.match(page.html(), /descarta 12 dias de Pote Família/);
    await page.submit('checkout');
    assert.equal(page.questions.length, 1);
    assert.match(page.questions[0], /12 dias de Pote Família.*perdido/s);
    assert.equal(page.sent(PAY), answer);
  }
});

test('a confirmação usa o plano atual do servidor, mesmo que tenha mudado em outra aba', async () => {
  let user = account('free', 'Free', 0);
  const page = await openInterface(() => user, false);
  await page.click({ action: 'checkout', plan: 'solo' });
  assert.doesNotMatch(page.html(), /descarta/);
  user = account('familia', 'Pote Família', 1);
  await page.submit('checkout');
  assert.match(page.questions[0], /1 dia de Pote Família/);
  assert.equal(page.sent(PAY), false);
});

test('sem dias a perder, o pagamento não pede confirmação', async () => {
  for (const user of [account('free', 'Free', 0), account('solo', 'Pote Solo', 12), account('familia', 'Pote Família', -3)]) {
    const page = await openInterface(() => user, false);
    await page.click({ action: 'checkout', plan: 'solo' });
    await page.submit('checkout');
    assert.deepEqual(page.questions, []);
    assert.equal(page.sent(PAY), true);
  }
});

test('voltar ao Free também pede confirmação quando há dias ativos', async () => {
  for (const answer of [false, true]) {
    const page = await openInterface(() => account('familia', 'Pote Família', 12), answer);
    await page.click({ action: 'downgrade' });
    assert.match(page.questions[0], /12 dias de Pote Família/);
    assert.equal(page.sent('/api/subscription/free'), answer);
  }
});
