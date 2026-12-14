import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildReport, reportCsv, dayKey, dayRange, dayStart } from '../report.js';
import { config, createApp } from '../server.js';

const TZ = 300; // Uzbekistan, UTC+5
const at = (h, m = 0) => Date.UTC(2026, 11, 13, h - 5, m); // a local Tashkent time on 13 Dec 2026

test('days follow the cafe clock, not UTC', () => {
  assert.equal(dayKey(Date.UTC(2026, 11, 13, 19, 30), TZ), '2026-12-14'); // 00:30 in Tashkent
  assert.equal(dayKey(Date.UTC(2026, 11, 13, 18, 59), TZ), '2026-12-13'); // 23:59 in Tashkent
  assert.deepEqual(dayRange('2026-12-13', TZ), { from: Date.UTC(2026, 11, 12, 19), to: Date.UTC(2026, 11, 13, 19) });
  assert.equal(dayStart(at(15), TZ), Date.UTC(2026, 11, 12, 19));
});

const line = (id, name, price, qty = 1, size = null) => ({ id, name, price, qty, size, cat: '' });
const order = (num, h, items, extra) => ({
  num, table_no: 1, items, total: items.reduce((s, l) => s + l.price * l.qty, 0), comment: '',
  method: 'payme', payment: 'paid', status: 'done', created_at: at(h), ...extra,
});

test('report counts only money that stayed with the cafe', () => {
  const orders = [
    order(1, 9, [line('latte', 'Латте', 25000, 2, 'L'), line('fries', 'Фри', 18000)]),
    order(2, 9, [line('cheeseburger', 'Cheeseburger', 40000)], { method: 'click', table_no: 3 }),
    order(3, 14, [line('bchai-1', 'Виноград-Малина', 35000)], { method: 'cash', table_no: 3 }),
    order(4, 14, [line('fries', 'Фри', 18000)], { method: 'demo' }),
    order(5, 15, [line('fries', 'Фри', 18000)], { payment: 'pending', status: 'new' }),
    order(6, 15, [line('cheeseburger', 'Cheeseburger', 40000)], { status: 'cancelled' }),
    order(7, 16, [line('fries', 'Фри', 18000)], { payment: 'cancelled' }),
  ];
  const r = buildReport(orders, { date: '2026-12-13', offsetMin: TZ });
  assert.equal(r.revenue, 68000 + 40000 + 35000);
  assert.equal(r.paidCount, 3);
  assert.equal(r.avgCheck, Math.round(143000 / 3));
  assert.deepEqual(r.byMethod, { payme: { count: 1, sum: 68000 }, click: { count: 1, sum: 40000 }, cash: { count: 1, sum: 35000 } });
  assert.deepEqual(r.attention.demo, { count: 1, sum: 18000 });
  assert.deepEqual(r.attention.unpaid, { count: 1, sum: 18000 });
  assert.deepEqual(r.attention.cancelledAfterPay, { count: 1, sum: 40000 });
  assert.deepEqual(r.attention.refunded, { count: 1, sum: 18000 });
  assert.equal(r.itemsCount, 5);
  assert.deepEqual(r.items[0], { name: 'Латте', size: 'L', section: 'Кофе', qty: 2, sum: 50000 });
  assert.ok(r.items.some((i) => i.name === 'Виноград-Малина' && i.section === 'Чай (Бабл ти)'), 'two "Чай" sections are told apart');
  assert.deepEqual(r.hours, [{ hour: 9, count: 2, sum: 108000 }, { hour: 14, count: 1, sum: 35000 }]);
  assert.deepEqual(r.tables, [{ table: 1, count: 1, sum: 68000 }, { table: 3, count: 2, sum: 75000 }]);
  assert.equal(r.orders.length, 7);
  assert.deepEqual(r.orders.map((o) => o.counted), [true, true, true, false, false, false, false]);
  assert.equal(r.orders[0].time, '09:00');
});

test('excel file opens in Russian Excel and never runs a formula from a comment', () => {
  const r = buildReport([order(1, 10, [line('fries', 'Фри', 18000)], { comment: '=HYPERLINK("http://x";"y")' })], { date: '2026-12-13', offsetMin: TZ });
  const csv = reportCsv(r);
  assert.ok(csv.startsWith('﻿QARASHAY — отчёт за 2026-12-13\r\n'));
  assert.match(csv, /\r\nВыручка;18000\r\n/);
  assert.match(csv, /\r\n1;10:00;1;1× Фри;18000;Оплачен;Payme;Выдан;да;"'=HYPERLINK\(""http:\/\/x"";""y""\)"\r\n/);
});

test('report pages need the kassa PIN and give the day asked for', async () => {
  const { app, orders } = createApp(config({ DB_FILE: ':memory:', KASSA_PIN: '7777', PUBLIC_URL: 'https://example.test', DEMO_PAYMENTS: '1' }));
  const s = await new Promise((r) => { const x = app.listen(0, () => r(x)); });
  const base = `http://127.0.0.1:${s.address().port}`;
  try {
    assert.equal((await fetch(`${base}/api/kassa/report`)).status, 401);
    assert.equal((await fetch(`${base}/api/kassa/report.csv`)).status, 401);
    assert.equal((await fetch(`${base}/kassa/report`)).status, 200);
    const login = await fetch(`${base}/api/kassa/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '7777' }) });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const o = orders.create({ table: 2, method: 'payme', items: [{ id: 'fries', qty: 2 }] });
    await fetch(`${base}/api/kassa/orders/${o.id}/paid`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body: '{}' });
    const r = await fetch(`${base}/api/kassa/report`, { headers: { cookie } }).then((x) => x.json());
    assert.equal(r.date, r.today);
    assert.equal(r.revenue, 36000);
    assert.deepEqual(r.byMethod.cash, { count: 1, sum: 36000 });
    const old = await fetch(`${base}/api/kassa/report?date=2020-01-01`, { headers: { cookie } }).then((x) => x.json());
    assert.equal(old.date, '2020-01-01');
    assert.equal(old.revenue, 0);
    const bad = await fetch(`${base}/api/kassa/report?date=../../etc`, { headers: { cookie } }).then((x) => x.json());
    assert.equal(bad.date, r.today);
    const csv = await fetch(`${base}/api/kassa/report.csv?date=${r.date}`, { headers: { cookie } });
    assert.match(csv.headers.get('content-type'), /^text\/csv/);
    assert.equal(csv.headers.get('content-disposition'), `attachment; filename="qarashay-otchet-${r.date}.csv"`);
    assert.match(await csv.text(), /2× Фри;36000;Оплачен;Касса/);
  } finally { s.close(); }
});
