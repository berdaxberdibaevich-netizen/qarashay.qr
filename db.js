import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { findItem, unitPrice } from './menu.js';
import { dayStart } from './report.js';

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY, num INTEGER NOT NULL, table_no INTEGER NOT NULL,
      items TEXT NOT NULL, total INTEGER NOT NULL, comment TEXT,
      method TEXT NOT NULL, payment TEXT NOT NULL DEFAULT 'pending',
      status TEXT NOT NULL DEFAULT 'new', created_at INTEGER NOT NULL, paid_at INTEGER);
    CREATE TABLE IF NOT EXISTS payme_tx (
      id TEXT PRIMARY KEY, order_id TEXT NOT NULL, amount INTEGER NOT NULL,
      state INTEGER NOT NULL, payme_time INTEGER NOT NULL, create_time INTEGER NOT NULL,
      perform_time INTEGER NOT NULL DEFAULT 0, cancel_time INTEGER NOT NULL DEFAULT 0, reason INTEGER);
    CREATE TABLE IF NOT EXISTS click_tx (
      id INTEGER PRIMARY KEY AUTOINCREMENT, click_trans_id TEXT NOT NULL UNIQUE,
      order_id TEXT NOT NULL, amount INTEGER NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL);
  `);
  return db;
}

export const PAYMENT = { pending: 'pending', paid: 'paid', cancelled: 'cancelled' };
export const STATUSES = ['new', 'cooking', 'ready', 'done', 'cancelled'];

export class Orders extends EventEmitter {
  constructor(db, { tables, utcOffset = 300 }) {
    super();
    this.setMaxListeners(100); // one listener per open kassa screen
    this.db = db;
    this.tables = tables;
    this.utcOffset = utcOffset;
  }

  row(r) {
    return r && { ...r, items: JSON.parse(r.items) };
  }

  get(id) {
    return this.row(this.db.prepare('SELECT * FROM orders WHERE id = ?').get(String(id)));
  }

  // Validates a cart from the browser and prices it from the menu. Throws a message for the customer.
  create({ table, items, comment, method }) {
    const t = Number(table);
    if (!Number.isInteger(t) || t < 1 || t > this.tables) throw new Error('Неверный номер стола');
    if (!['payme', 'click'].includes(method)) throw new Error('Выберите способ оплаты');
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) throw new Error('Корзина пуста');
    const lines = [];
    for (const it of items) {
      const item = findItem(it?.id);
      const size = it?.size || null;
      const qty = Number(it?.qty);
      if (!item) throw new Error('Позиции нет в меню');
      const price = unitPrice(item, size);
      if (price === null) throw new Error(`Неверный размер для «${item.name}»`);
      if (!Number.isInteger(qty) || qty < 1 || qty > 20) throw new Error('Неверное количество');
      const same = lines.find((l) => l.id === item.id && l.size === size);
      if (same) { same.qty += qty; continue; }
      lines.push({ id: item.id, name: item.name, cat: item.cat, size, qty, price });
    }
    if (lines.some((l) => l.qty > 20)) throw new Error('Неверное количество');
    const total = lines.reduce((s, l) => s + l.price * l.qty, 0);
    const now = Date.now();
    // order numbers start again from 1 every day, by the cafe's clock
    const { n } = this.db.prepare('SELECT COUNT(*) AS n FROM orders WHERE created_at >= ?').get(dayStart(now, this.utcOffset));
    const order = {
      id: randomBytes(9).toString('base64url'), num: n + 1, table_no: t, items: lines, total,
      comment: String(comment || '').trim().slice(0, 200), method, payment: PAYMENT.pending,
      status: 'new', created_at: now, paid_at: null,
    };
    this.db.prepare(`INSERT INTO orders (id, num, table_no, items, total, comment, method, payment, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(order.id, order.num, t, JSON.stringify(lines), total,
      order.comment, method, order.payment, order.status, now);
    this.emit('change', order);
    return order;
  }

  setMethod(id, method) {
    this.db.prepare('UPDATE orders SET method = ? WHERE id = ? AND payment = ?').run(method, id, PAYMENT.pending);
    return this.get(id);
  }

  markPaid(id, method) {
    const r = this.db.prepare(`UPDATE orders SET payment = 'paid', paid_at = ?, method = COALESCE(?, method)
      WHERE id = ? AND payment = 'pending' AND status != 'cancelled'`).run(Date.now(), method || null, id);
    const o = this.get(id);
    if (r.changes) this.emit('change', o, 'paid');
    return o;
  }

  // A refund or a cancelled payment from the provider.
  markPaymentCancelled(id) {
    this.db.prepare(`UPDATE orders SET payment = 'cancelled' WHERE id = ?`).run(id);
    const o = this.get(id);
    this.emit('change', o);
    return o;
  }

  setStatus(id, status) {
    if (!STATUSES.includes(status)) throw new Error('bad status');
    this.db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(status, id);
    const o = this.get(id);
    if (o) this.emit('change', o);
    return o;
  }

  since(ms) {
    return this.db.prepare('SELECT * FROM orders WHERE created_at >= ? ORDER BY created_at DESC').all(ms).map((r) => this.row(r));
  }

  between(from, to) {
    return this.db.prepare('SELECT * FROM orders WHERE created_at >= ? AND created_at < ? ORDER BY created_at').all(from, to).map((r) => this.row(r));
  }
}
