// Daily report for the kassa: what was sold and how it was paid, for one calendar day.
import { MENU } from './menu.js';

const DAY = 24 * 60 * 60 * 1000;

// Calendar days follow the cafe's clock (Uzbekistan is UTC+5 all year), not the server's.
export const dayKey = (ms, offsetMin) => new Date(ms + offsetMin * 60000).toISOString().slice(0, 10);
export const dayStart = (ms, offsetMin) => dayRange(dayKey(ms, offsetMin), offsetMin).from;
export function dayRange(key, offsetMin) {
  const [y, m, d] = key.split('-').map(Number);
  const from = Date.UTC(y, m - 1, d) - offsetMin * 60000;
  return { from, to: from + DAY };
}
export const validDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const clock = (ms, offsetMin) => new Date(ms + offsetMin * 60000).toISOString().slice(11, 16);

// "Чай" exists in two groups, so a section is named with its group when needed.
const SECTION = new Map();
{
  const seen = new Map();
  for (const g of MENU) for (const c of g.cats) seen.set(c.title, (seen.get(c.title) || 0) + 1);
  for (const g of MENU) for (const c of g.cats) for (const it of c.items) {
    SECTION.set(it.id, seen.get(c.title) > 1 ? `${c.title} (${g.group})` : c.title);
  }
}

export const METHOD_NAME = { payme: 'Payme', click: 'Click', cash: 'Касса', demo: 'Демо' };
const STATUS_NAME = { new: 'Новый', cooking: 'Готовится', ready: 'Готов', done: 'Выдан', cancelled: 'Отменён' };
const PAYMENT_NAME = { paid: 'Оплачен', pending: 'Не оплачен', cancelled: 'Оплата отменена' };

const add = (map, key, init) => { if (!map.has(key)) map.set(key, init()); return map.get(key); };
const pair = () => ({ count: 0, sum: 0 });

export function buildReport(orders, { date, offsetMin }) {
  // money that stayed with the cafe: paid for real and not cancelled afterwards
  const sold = orders.filter((o) => o.payment === 'paid' && o.method !== 'demo' && o.status !== 'cancelled');
  const revenue = sold.reduce((s, o) => s + o.total, 0);
  const byMethod = { payme: pair(), click: pair(), cash: pair() };
  const items = new Map(), sections = new Map(), hours = new Map(), tables = new Map();
  for (const o of sold) {
    const m = byMethod[o.method] || (byMethod[o.method] = pair());
    m.count++; m.sum += o.total;
    const h = add(hours, Number(clock(o.created_at, offsetMin).slice(0, 2)), pair); h.count++; h.sum += o.total;
    const t = add(tables, o.table_no, pair); t.count++; t.sum += o.total;
    for (const l of o.items) {
      const it = add(items, `${l.id}|${l.size || ''}`, () => ({ name: l.name, size: l.size, section: SECTION.get(l.id) || l.cat || '', qty: 0, sum: 0 }));
      it.qty += l.qty; it.sum += l.qty * l.price;
      const s = add(sections, it.section, () => ({ name: it.section, qty: 0, sum: 0 }));
      s.qty += l.qty; s.sum += l.qty * l.price;
    }
  }
  const total = (list) => list.reduce((a, o) => ({ count: a.count + 1, sum: a.sum + o.total }), pair());
  const byDesc = (a, b) => b.sum - a.sum || b.qty - a.qty;
  return {
    date,
    revenue,
    paidCount: sold.length,
    avgCheck: sold.length ? Math.round(revenue / sold.length) : 0,
    itemsCount: [...items.values()].reduce((s, i) => s + i.qty, 0),
    byMethod,
    // things the cashier should look at, not counted in the revenue
    attention: {
      cancelledAfterPay: total(orders.filter((o) => o.payment === 'paid' && o.method !== 'demo' && o.status === 'cancelled')),
      refunded: total(orders.filter((o) => o.payment === 'cancelled')),
      unpaid: total(orders.filter((o) => o.payment === 'pending')),
      demo: total(orders.filter((o) => o.payment === 'paid' && o.method === 'demo')),
    },
    items: [...items.values()].sort((a, b) => b.qty - a.qty || b.sum - a.sum),
    sections: [...sections.values()].sort(byDesc),
    hours: [...hours.entries()].sort((a, b) => a[0] - b[0]).map(([hour, v]) => ({ hour, ...v })),
    tables: [...tables.entries()].sort((a, b) => a[0] - b[0]).map(([table, v]) => ({ table, ...v })),
    orders: orders.slice().sort((a, b) => a.created_at - b.created_at).map((o) => ({
      num: o.num, time: clock(o.created_at, offsetMin), table: o.table_no, total: o.total,
      items: o.items.map((l) => `${l.qty}× ${l.name}${l.size ? ' ' + l.size : ''}`).join(', '),
      payment: o.payment, method: o.method, status: o.status, comment: o.comment || '',
      counted: o.payment === 'paid' && o.method !== 'demo' && o.status !== 'cancelled',
    })),
  };
}

// Excel opens this directly: UTF-8 with BOM, ";" between columns.
export function reportCsv(r) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // a customer comment must never run as a formula
    return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [
    [`QARASHAY — отчёт за ${r.date}`],
    ['Выручка', r.revenue], ['Оплаченных заказов', r.paidCount], ['Средний чек', r.avgCheck],
    ['Payme', r.byMethod.payme.sum], ['Click', r.byMethod.click.sum], ['Касса', r.byMethod.cash.sum],
    [],
    ['№', 'Время', 'Стол', 'Состав', 'Сумма', 'Оплата', 'Способ', 'Статус', 'В выручке', 'Комментарий'],
    ...r.orders.map((o) => [o.num, o.time, o.table, o.items, o.total, PAYMENT_NAME[o.payment] || o.payment,
      METHOD_NAME[o.method] || o.method, STATUS_NAME[o.status] || o.status, o.counted ? 'да' : 'нет', o.comment]),
    [],
    ['Позиция', 'Раздел', 'Кол-во', 'Сумма'],
    ...r.items.map((i) => [`${i.name}${i.size ? ' ' + i.size : ''}`, i.section, i.qty, i.sum]),
  ];
  return '﻿' + rows.map((row) => row.map(cell).join(';')).join('\r\n') + '\r\n';
}
