// Click SHOP-API: Click calls POST /api/click/prepare (action 0), then /api/click/complete (action 1).
// Requests are form-encoded and signed with md5 using the service's secret key.
import { createHash, timingSafeEqual } from 'node:crypto';

const ERR = {
  ok: [0, 'Success'],
  sign: [-1, 'SIGN CHECK FAILED!'],
  amount: [-2, 'Incorrect parameter amount'],
  action: [-3, 'Action not found'],
  paid: [-4, 'Already paid'],
  noOrder: [-5, 'Order does not exist'],
  noTx: [-6, 'Transaction does not exist'],
  request: [-8, 'Error in request from click'],
  cancelled: [-9, 'Transaction cancelled'],
};

const md5 = (s) => createHash('md5').update(s).digest('hex');
const same = (a, b) => {
  const x = Buffer.from(String(a || '').toLowerCase()), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function clickHandlers({ db, orders, serviceId, secret }) {
  const answer = (res, p, [error, error_note], extra = {}) =>
    res.json({ click_trans_id: p.click_trans_id, merchant_trans_id: p.merchant_trans_id, ...extra, error, error_note });

  const signed = (p, withPrepare) => {
    const parts = [p.click_trans_id, p.service_id, secret, p.merchant_trans_id,
      ...(withPrepare ? [p.merchant_prepare_id] : []), p.amount, p.action, p.sign_time];
    return secret && parts.every((v) => v !== undefined) && same(p.sign_string, md5(parts.join('')));
  };

  const amountOk = (p, order) => Math.abs(Number(p.amount) - order.total) < 0.01;

  function prepare(req, res) {
    const p = req.body || {};
    if (!signed(p, false)) return answer(res, p, ERR.sign);
    if (String(p.service_id) !== String(serviceId)) return answer(res, p, ERR.request);
    if (String(p.action) !== '0') return answer(res, p, ERR.action);
    const order = orders.get(p.merchant_trans_id);
    if (!order) return answer(res, p, ERR.noOrder);
    if (order.payment === 'paid') return answer(res, p, ERR.paid);
    if (order.status === 'cancelled' || order.payment === 'cancelled') return answer(res, p, ERR.cancelled);
    if (!amountOk(p, order)) return answer(res, p, ERR.amount);
    let t = db.prepare('SELECT * FROM click_tx WHERE click_trans_id = ?').get(String(p.click_trans_id));
    if (!t) {
      db.prepare("INSERT INTO click_tx (click_trans_id, order_id, amount, state, created_at) VALUES (?, ?, ?, 'prepared', ?)")
        .run(String(p.click_trans_id), order.id, order.total, Date.now());
      t = db.prepare('SELECT * FROM click_tx WHERE click_trans_id = ?').get(String(p.click_trans_id));
    }
    answer(res, p, ERR.ok, { merchant_prepare_id: t.id });
  }

  function complete(req, res) {
    const p = req.body || {};
    if (!signed(p, true)) return answer(res, p, ERR.sign);
    if (String(p.service_id) !== String(serviceId)) return answer(res, p, ERR.request);
    if (String(p.action) !== '1') return answer(res, p, ERR.action);
    const t = db.prepare('SELECT * FROM click_tx WHERE id = ?').get(Number(p.merchant_prepare_id));
    if (!t || t.click_trans_id !== String(p.click_trans_id)) return answer(res, p, ERR.noTx);
    const order = orders.get(t.order_id);
    if (!order || order.id !== String(p.merchant_trans_id)) return answer(res, p, ERR.noOrder);
    if (t.state === 'completed') return answer(res, p, ERR.paid);
    if (t.state === 'cancelled') return answer(res, p, ERR.cancelled);
    if (!amountOk(p, order)) return answer(res, p, ERR.amount);
    if (Number(p.error) < 0) {
      db.prepare("UPDATE click_tx SET state = 'cancelled' WHERE id = ?").run(t.id);
      return answer(res, p, ERR.cancelled);
    }
    if (order.payment === 'paid') return answer(res, p, ERR.paid);
    if (order.status === 'cancelled') return answer(res, p, ERR.cancelled);
    db.prepare("UPDATE click_tx SET state = 'completed' WHERE id = ?").run(t.id);
    orders.markPaid(order.id, 'click');
    answer(res, p, ERR.ok, { merchant_confirm_id: t.id });
  }

  return { prepare, complete };
}
