import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { config, createApp } from '../server.js';

const cfg = config({
  DB_FILE: ':memory:', TABLES: '5', KASSA_PIN: '4321', PUBLIC_URL: 'https://example.test',
  PAYME_MERCHANT_ID: 'm123', PAYME_KEY: 'paymekey', PAYME_TEST: '1',
  CLICK_SERVICE_ID: '111', CLICK_MERCHANT_ID: '222', CLICK_SECRET_KEY: 'clicksecret',
});
let server, base;
before(async () => {
  const { app } = createApp(cfg);
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const post = (path, body, headers = {}, at = base) => fetch(at + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

async function newOrder(method = 'payme', items = [{ id: 'latte', size: 'L', qty: 2 }, { id: 'fries', qty: 1 }]) {
  const r = await post('/api/orders', { table: 3, method, items, comment: 'без сахара' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
}

const payme = (method, params, key = 'paymekey') => post('/api/payme', { id: 1, method, params },
  { Authorization: 'Basic ' + Buffer.from(`Paycom:${key}`).toString('base64') }).then((r) => r.body);

test('health check answers', async () => {
  assert.deepEqual(await fetch(`${base}/healthz`).then((r) => r.json()), { ok: true });
});

test('order is priced by the server, not the browser', async () => {
  const { order, payUrl } = await newOrder();
  assert.equal(order.total, 25000 * 2 + 18000);
  assert.equal(order.items[0].price, 25000);
  const decoded = Buffer.from(payUrl.split('/').pop(), 'base64').toString();
  assert.match(payUrl, /^https:\/\/checkout\.test\.paycom\.uz\//);
  assert.match(decoded, new RegExp(`ac.order_id=${order.id};a=${order.total * 100};`));
  assert.match(decoded, /c=https:\/\/example\.test\/order\//);
});

test('bad carts are refused', async () => {
  assert.equal((await post('/api/orders', { table: 9, method: 'payme', items: [{ id: 'latte', size: 'M', qty: 1 }] })).status, 400);
  assert.equal((await post('/api/orders', { table: 1, method: 'payme', items: [{ id: 'latte', qty: 1 }] })).status, 400);
  assert.equal((await post('/api/orders', { table: 1, method: 'payme', items: [{ id: 'fries', size: 'L', qty: 1 }] })).status, 400);
  assert.equal((await post('/api/orders', { table: 1, method: 'payme', items: [{ id: 'nope', qty: 1 }] })).status, 400);
  assert.equal((await post('/api/orders', { table: 1, method: 'cash', items: [{ id: 'fries', qty: 1 }] })).status, 400);
  assert.equal((await post('/api/orders', { table: 1, method: 'payme', items: [{ id: 'fries', qty: 0 }] })).status, 400);
});

test('payme: wrong key is refused', async () => {
  const r = await payme('CheckPerformTransaction', {}, 'wrong');
  assert.equal(r.error.code, -32504);
});

test('payme: full payment flow marks the order paid', async () => {
  const { order } = await newOrder();
  const amount = order.total * 100;
  assert.equal((await payme('CheckPerformTransaction', { amount: amount + 100, account: { order_id: order.id } })).error.code, -31001);
  assert.equal((await payme('CheckPerformTransaction', { amount, account: { order_id: 'missing' } })).error.code, -31050);
  assert.deepEqual((await payme('CheckPerformTransaction', { amount, account: { order_id: order.id } })).result, { allow: true });
  const c = await payme('CreateTransaction', { id: 'tx1', time: Date.now(), amount, account: { order_id: order.id } });
  assert.equal(c.result.state, 1);
  const again = await payme('CreateTransaction', { id: 'tx1', time: Date.now(), amount, account: { order_id: order.id } });
  assert.equal(again.result.create_time, c.result.create_time);
  const busy = await payme('CreateTransaction', { id: 'tx2', time: Date.now(), amount, account: { order_id: order.id } });
  assert.equal(busy.error.code, -31052);
  const p = await payme('PerformTransaction', { id: 'tx1' });
  assert.equal(p.result.state, 2);
  assert.equal((await payme('PerformTransaction', { id: 'tx1' })).result.perform_time, p.result.perform_time);
  const st = await fetch(`${base}/api/orders/${order.id}`).then((r) => r.json());
  assert.equal(st.order.payment, 'paid');
  assert.equal(st.order.method, 'payme');
  assert.equal((await payme('CheckTransaction', { id: 'tx1' })).result.state, 2);
  assert.equal((await payme('CheckPerformTransaction', { amount, account: { order_id: order.id } })).error.code, -31051);
  const stmt = await payme('GetStatement', { from: Date.now() - 60000, to: Date.now() + 60000 });
  assert.ok(stmt.result.transactions.some((t) => t.id === 'tx1' && t.account.order_id === order.id));
  // refund after payment
  const cancel = await payme('CancelTransaction', { id: 'tx1', reason: 5 });
  assert.equal(cancel.result.state, -2);
  const st2 = await fetch(`${base}/api/orders/${order.id}`).then((r) => r.json());
  assert.equal(st2.order.payment, 'cancelled');
});

test('payme: cancelling a created transaction frees the order', async () => {
  const { order } = await newOrder();
  const amount = order.total * 100;
  await payme('CreateTransaction', { id: 'tx3', time: Date.now(), amount, account: { order_id: order.id } });
  assert.equal((await payme('CancelTransaction', { id: 'tx3', reason: 3 })).result.state, -1);
  assert.equal((await payme('PerformTransaction', { id: 'tx3' })).error.code, -31008);
  assert.equal((await payme('CheckTransaction', { id: 'nope' })).error.code, -31003);
  const c = await payme('CreateTransaction', { id: 'tx4', time: Date.now(), amount, account: { order_id: order.id } });
  assert.equal(c.result.state, 1);
});

const md5 = (s) => createHash('md5').update(s).digest('hex');
const form = (path, data) => fetch(base + path, {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data),
}).then((r) => r.json());
function clickReq(order, { action, prepareId, amount, trans = '9001', error = '0', secret = 'clicksecret' }) {
  const p = { click_trans_id: trans, service_id: '111', click_paydoc_id: '77', merchant_trans_id: order.id,
    amount: amount ?? `${order.total}.00`, action: String(action), error, error_note: 'Success', sign_time: '2026-12-13 12:00:00' };
  if (prepareId !== undefined) p.merchant_prepare_id = String(prepareId);
  p.sign_string = md5(p.click_trans_id + p.service_id + secret + p.merchant_trans_id +
    (prepareId !== undefined ? p.merchant_prepare_id : '') + p.amount + p.action + p.sign_time);
  return p;
}

test('click: prepare + complete marks the order paid', async () => {
  const { order, payUrl } = await newOrder('click');
  const u = new URL(payUrl);
  assert.equal(u.searchParams.get('transaction_param'), order.id);
  assert.equal(u.searchParams.get('amount'), String(order.total));
  assert.equal((await form('/api/click/prepare', clickReq(order, { action: 0, secret: 'bad' }))).error, -1);
  assert.equal((await form('/api/click/prepare', clickReq(order, { action: 0, amount: '1.00' }))).error, -2);
  const prep = await form('/api/click/prepare', clickReq(order, { action: 0 }));
  assert.equal(prep.error, 0);
  assert.ok(prep.merchant_prepare_id);
  assert.equal((await form('/api/click/complete', clickReq(order, { action: 1, prepareId: 999999 }))).error, -6);
  const done = await form('/api/click/complete', clickReq(order, { action: 1, prepareId: prep.merchant_prepare_id }));
  assert.equal(done.error, 0);
  assert.equal(done.merchant_confirm_id, prep.merchant_prepare_id);
  assert.equal((await form('/api/click/complete', clickReq(order, { action: 1, prepareId: prep.merchant_prepare_id }))).error, -4);
  const st = await fetch(`${base}/api/orders/${order.id}`).then((r) => r.json());
  assert.equal(st.order.payment, 'paid');
  assert.equal(st.order.method, 'click');
});

test('click: failed payment from click cancels the transaction', async () => {
  const { order } = await newOrder('click');
  const prep = await form('/api/click/prepare', clickReq(order, { action: 0, trans: '9002' }));
  const r = await form('/api/click/complete', clickReq(order, { action: 1, trans: '9002', prepareId: prep.merchant_prepare_id, error: '-5017' }));
  assert.equal(r.error, -9);
  const st = await fetch(`${base}/api/orders/${order.id}`).then((r) => r.json());
  assert.equal(st.order.payment, 'pending');
});

test('kassa needs the PIN and sees orders', async () => {
  assert.equal((await fetch(`${base}/api/kassa/orders`)).status, 401);
  assert.equal((await post('/api/kassa/login', { pin: '0000' })).status, 401);
  const login = await fetch(`${base}/api/kassa/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '4321' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const list = await fetch(`${base}/api/kassa/orders`, { headers: { cookie } }).then((r) => r.json());
  assert.ok(list.orders.length >= 1);
  const id = list.orders[0].id;
  const r = await fetch(`${base}/api/kassa/orders/${id}/status`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'cooking' }) }).then((x) => x.json());
  assert.equal(r.order.status, 'cooking');
});

test('kassa login is limited after 10 tries', async () => {
  // 2 tries were used above; 8 more wrong ones reach the limit, the next is refused even with the right PIN
  for (let i = 0; i < 8; i++) await post('/api/kassa/login', { pin: '0000' });
  assert.equal((await post('/api/kassa/login', { pin: '4321' })).status, 429);
});

test('kassa stays logged in after the server restarts', async () => {
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/qarashay-`);
  const env = { DB_FILE: `${dir}/q.db`, KASSA_PIN: '5555', PUBLIC_URL: 'https://example.test' };
  const listen = (app) => new Promise((r) => { const x = app.listen(0, () => r(x)); });
  try {
    const s1 = await listen(createApp(config(env)).app);
    const login = await fetch(`http://127.0.0.1:${s1.address().port}/api/kassa/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '5555' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    s1.close();
    const s2 = await listen(createApp(config(env)).app);
    assert.equal((await fetch(`http://127.0.0.1:${s2.address().port}/api/kassa/orders`, { headers: { cookie } })).status, 200);
    s2.close();
    const s3 = await listen(createApp(config({ ...env, KASSA_PIN: '6666' })).app);
    assert.equal((await fetch(`http://127.0.0.1:${s3.address().port}/api/kassa/orders`, { headers: { cookie } })).status, 401, 'a new PIN logs everyone out');
    s3.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('without keys and without DEMO_PAYMENTS=1 nobody can pay or fake a payment', async () => {
  const { app } = createApp(config({ DB_FILE: ':memory:', KASSA_PIN: '1', PUBLIC_URL: 'https://example.test' }));
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const at = `http://127.0.0.1:${s.address().port}`;
  try {
    const menu = await fetch(`${at}/api/menu`).then((r) => r.json());
    assert.deepEqual(menu.methods, { payme: 'off', click: 'off' });
    const r = await post('/api/orders', { table: 1, method: 'payme', items: [{ id: 'fries', qty: 1 }] }, {}, at);
    assert.equal(r.status, 400);
  } finally { s.close(); }
});

test('demo payments are marked demo, never as Payme or Click', async () => {
  const { app, orders } = createApp(config({ DB_FILE: ':memory:', KASSA_PIN: '1', DEMO_PAYMENTS: '1', PUBLIC_URL: 'https://example.test' }));
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const at = `http://127.0.0.1:${s.address().port}`;
  try {
    const r = await post('/api/orders', { table: 2, method: 'click', items: [{ id: 'fries', qty: 1 }] }, {}, at);
    assert.equal(r.body.payUrl, `/pay/demo/${r.body.order.id}?method=click`);
    await fetch(`${at}/pay/demo/${r.body.order.id}`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'method=click&action=pay' });
    const o = orders.get(r.body.order.id);
    assert.equal(o.payment, 'paid');
    assert.equal(o.method, 'demo');
  } finally { s.close(); }
});
