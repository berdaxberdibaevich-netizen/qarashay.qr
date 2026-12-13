// Payme Merchant API (JSON-RPC). Payme calls POST /api/payme with Basic auth "Paycom:<key>".
// Docs: https://developer.help.paycom.uz  — amounts are in tiyin (sum × 100).
import { timingSafeEqual } from 'node:crypto';

const TIMEOUT = 12 * 60 * 60 * 1000; // a created transaction expires after 12 hours

const msg = (ru, uz = ru, en = ru) => ({ ru, uz, en });
const E = {
  auth: [-32504, msg('Недостаточно привилегий', "Ruxsat yo'q", 'Insufficient privileges')],
  method: [-32601, msg('Метод не найден', 'Metod topilmadi', 'Method not found')],
  rpc: [-32600, msg('Неверный запрос', "Noto'g'ri so'rov", 'Invalid request')],
  amount: [-31001, msg('Неверная сумма', "Noto'g'ri summa", 'Invalid amount')],
  noTx: [-31003, msg('Транзакция не найдена', 'Tranzaksiya topilmadi', 'Transaction not found')],
  cantPerform: [-31008, msg('Невозможно выполнить операцию', "Amalni bajarib bo'lmaydi", 'Unable to perform operation')],
  noOrder: [-31050, msg('Заказ не найден', 'Buyurtma topilmadi', 'Order not found')],
  paid: [-31051, msg('Заказ уже оплачен или отменён', "Buyurtma allaqachon to'langan yoki bekor qilingan", 'Order already paid or cancelled')],
  busy: [-31052, msg('Заказ ожидает оплаты другой транзакцией', 'Buyurtma boshqa tranzaksiya bilan kutilmoqda', 'Order is being paid by another transaction')],
};

class RpcError extends Error {
  constructor([code, message], data) { super(message.en); this.code = code; this.msgs = message; this.data = data; }
}

export function paymeHandler({ db, orders, key }) {
  const expected = Buffer.from('Basic ' + Buffer.from(`Paycom:${key}`).toString('base64'));
  const authorized = (h) => {
    const got = Buffer.from(String(h || ''));
    return key && got.length === expected.length && timingSafeEqual(got, expected);
  };
  const tx = (id) => db.prepare('SELECT * FROM payme_tx WHERE id = ?').get(String(id));
  const view = (t) => ({
    create_time: t.create_time, perform_time: t.perform_time, cancel_time: t.cancel_time,
    transaction: t.id, state: t.state, reason: t.reason ?? null,
  });

  function checkOrder(params) {
    const id = params?.account?.order_id;
    const order = id && orders.get(id);
    if (!order) throw new RpcError(E.noOrder, 'order_id');
    if (order.payment !== 'pending' || order.status === 'cancelled') throw new RpcError(E.paid, 'order_id');
    if (!Number.isInteger(params.amount) || params.amount !== order.total * 100) throw new RpcError(E.amount);
    return order;
  }

  function cancel(t, reason, state) {
    const now = Date.now();
    db.prepare('UPDATE payme_tx SET state = ?, cancel_time = ?, reason = ? WHERE id = ?').run(state, now, reason, t.id);
    return tx(t.id);
  }

  const methods = {
    CheckPerformTransaction(p) {
      checkOrder(p);
      return { allow: true };
    },
    CreateTransaction(p) {
      const existing = tx(p.id);
      if (existing) {
        if (existing.state !== 1) throw new RpcError(E.cantPerform);
        if (Date.now() - existing.create_time > TIMEOUT) { cancel(existing, 4, -1); throw new RpcError(E.cantPerform); }
        return { create_time: existing.create_time, transaction: existing.id, state: existing.state };
      }
      const order = checkOrder(p);
      const other = db.prepare('SELECT * FROM payme_tx WHERE order_id = ? AND state = 1').get(order.id);
      if (other) throw new RpcError(E.busy, 'order_id');
      const now = Date.now();
      db.prepare('INSERT INTO payme_tx (id, order_id, amount, state, payme_time, create_time) VALUES (?, ?, ?, 1, ?, ?)')
        .run(String(p.id), order.id, p.amount, Number(p.time) || now, now);
      return { create_time: now, transaction: String(p.id), state: 1 };
    },
    PerformTransaction(p) {
      const t = tx(p.id);
      if (!t) throw new RpcError(E.noTx);
      if (t.state === 2) return { transaction: t.id, perform_time: t.perform_time, state: 2 };
      if (t.state !== 1) throw new RpcError(E.cantPerform);
      if (Date.now() - t.create_time > TIMEOUT) { cancel(t, 4, -1); throw new RpcError(E.cantPerform); }
      const order = orders.get(t.order_id);
      if (!order || order.payment !== 'pending' || order.status === 'cancelled') throw new RpcError(E.cantPerform);
      const now = Date.now();
      db.prepare('UPDATE payme_tx SET state = 2, perform_time = ? WHERE id = ?').run(now, t.id);
      orders.markPaid(t.order_id, 'payme');
      return { transaction: t.id, perform_time: now, state: 2 };
    },
    CancelTransaction(p) {
      const t = tx(p.id);
      if (!t) throw new RpcError(E.noTx);
      let out = t;
      if (t.state === 1) out = cancel(t, p.reason ?? null, -1);
      else if (t.state === 2) { out = cancel(t, p.reason ?? null, -2); orders.markPaymentCancelled(t.order_id); }
      return { transaction: out.id, cancel_time: out.cancel_time, state: out.state };
    },
    CheckTransaction(p) {
      const t = tx(p.id);
      if (!t) throw new RpcError(E.noTx);
      return view(t);
    },
    GetStatement(p) {
      const rows = db.prepare('SELECT * FROM payme_tx WHERE payme_time BETWEEN ? AND ? ORDER BY payme_time')
        .all(Number(p.from) || 0, Number(p.to) || 0);
      return {
        transactions: rows.map((t) => ({
          id: t.id, time: t.payme_time, amount: t.amount, account: { order_id: t.order_id }, ...view(t),
        })),
      };
    },
  };

  return (req, res) => {
    const body = req.body || {};
    const reply = (payload) => res.json({ jsonrpc: '2.0', id: body.id ?? null, ...payload });
    const fail = (e) => reply({ error: { code: e.code, message: e.msgs, data: e.data } });
    try {
      if (!authorized(req.headers.authorization)) throw new RpcError(E.auth);
      if (typeof body.method !== 'string') throw new RpcError(E.rpc);
      const fn = methods[body.method];
      if (!fn) throw new RpcError(E.method, body.method);
      reply({ result: fn(body.params || {}) });
    } catch (e) {
      if (e instanceof RpcError) return fail(e);
      console.error('payme error', e);
      fail(new RpcError(E.cantPerform));
    }
  };
}
