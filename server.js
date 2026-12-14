import express from 'express';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { MENU } from './menu.js';
import { openDb, Orders } from './db.js';
import { paymeHandler } from './payments/payme.js';
import { buildReport, reportCsv, dayKey, dayRange, dayStart, validDay } from './report.js';
import { clickHandlers } from './payments/click.js';

const PUBLIC = fileURLToPath(new URL('./public/', import.meta.url));

export function lanUrl(port) {
  for (const list of Object.values(networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) return `http://${a.address}:${port}`;
  }
  return `http://localhost:${port}`;
}

export function config(env = process.env) {
  const port = Number(env.PORT) || 3000;
  // The site's public address: set by hand, or given by the host (Render, Railway), or the Wi-Fi address for testing.
  const hosted = env.RENDER_EXTERNAL_URL || (env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '');
  return {
    port,
    tables: Number(env.TABLES) || 5,
    dbFile: env.DB_FILE || 'data/qarashay.db',
    publicUrl: (env.PUBLIC_URL || hosted || lanUrl(port)).replace(/\/$/, ''),
    kassaPin: env.KASSA_PIN || '',
    payme: { merchantId: env.PAYME_MERCHANT_ID || '', key: env.PAYME_KEY || '', test: env.PAYME_TEST === '1' },
    click: { serviceId: env.CLICK_SERVICE_ID || '', merchantId: env.CLICK_MERCHANT_ID || '', secret: env.CLICK_SECRET_KEY || '' },
    demo: env.DEMO_PAYMENTS === '1',
    behindProxy: !!(env.RENDER || env.RAILWAY_ENVIRONMENT || env.TRUST_PROXY === '1'),
    // the cafe's clock for days and reports, in minutes from UTC (Uzbekistan: +5 h)
    utcOffset: /^-?\d+$/.test(env.UTC_OFFSET_MINUTES ?? '') ? Number(env.UTC_OFFSET_MINUTES) : 300,
  };
}

// Counts requests per visitor; refuses the rest of a burst with 429.
function limit(max, windowMs, message) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now();
    let h = hits.get(req.ip);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(req.ip, h); }
    if (++h.n > max) return res.status(429).json({ error: message });
    next();
  };
}

export function createApp(cfg) {
  const db = openDb(cfg.dbFile);
  const orders = new Orders(db, { tables: cfg.tables, utcOffset: cfg.utcOffset });
  const app = express();
  app.disable('x-powered-by');
  if (cfg.behindProxy) app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    next();
  });
  app.use(express.json({ limit: '50kb' }));
  app.use(express.urlencoded({ extended: false, limit: '20kb' }));

  const paymeReady = !!(cfg.payme.merchantId && cfg.payme.key);
  const clickReady = !!(cfg.click.serviceId && cfg.click.merchantId && cfg.click.secret);
  const methods = {
    payme: paymeReady ? 'live' : cfg.demo ? 'demo' : 'off',
    click: clickReady ? 'live' : cfg.demo ? 'demo' : 'off',
  };

  function payUrl(order, method) {
    const back = `${cfg.publicUrl}/order/${order.id}`;
    if (method === 'payme' && paymeReady) {
      const host = cfg.payme.test ? 'https://checkout.test.paycom.uz' : 'https://checkout.paycom.uz';
      const params = `m=${cfg.payme.merchantId};ac.order_id=${order.id};a=${order.total * 100};l=ru;c=${back}`;
      return `${host}/${Buffer.from(params).toString('base64')}`;
    }
    if (method === 'click' && clickReady) {
      const u = new URL('https://my.click.uz/services/pay');
      u.searchParams.set('service_id', cfg.click.serviceId);
      u.searchParams.set('merchant_id', cfg.click.merchantId);
      u.searchParams.set('amount', String(order.total));
      u.searchParams.set('transaction_param', order.id);
      u.searchParams.set('return_url', back);
      return u.toString();
    }
    if (methods[method] === 'demo') return `/pay/demo/${order.id}?method=${method}`;
    return null;
  }

  const publicOrder = (o) => o && {
    id: o.id, num: o.num, table: o.table_no, items: o.items, total: o.total, comment: o.comment,
    method: o.method, payment: o.payment, status: o.status, created_at: o.created_at,
  };

  app.get('/healthz', (req, res) => res.json({ ok: true }));

  // ---------- customer API ----------
  app.get('/api/menu', (req, res) => res.json({ menu: MENU, tables: cfg.tables, methods }));

  app.post('/api/orders', limit(60, 10 * 60 * 1000, 'Слишком много заказов подряд, подождите немного'), (req, res) => {
    const method = req.body?.method;
    if (methods[method] === 'off' || !methods[method]) return res.status(400).json({ error: 'Этот способ оплаты недоступен' });
    try {
      const order = orders.create(req.body || {});
      res.json({ order: publicOrder(order), payUrl: payUrl(order, method) });
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  app.get('/api/orders/:id', (req, res) => {
    const o = orders.get(req.params.id);
    if (!o) return res.status(404).json({ error: 'Заказ не найден' });
    res.json({ order: publicOrder(o), methods });
  });

  app.post('/api/orders/:id/pay', (req, res) => {
    const method = req.body?.method;
    const o = orders.get(req.params.id);
    if (!o) return res.status(404).json({ error: 'Заказ не найден' });
    if (o.payment !== 'pending' || o.status === 'cancelled') return res.status(409).json({ error: 'Заказ уже оплачен или отменён' });
    if (!methods[method] || methods[method] === 'off') return res.status(400).json({ error: 'Этот способ оплаты недоступен' });
    res.json({ payUrl: payUrl(orders.setMethod(o.id, method), method) });
  });

  // ---------- demo payment (only with DEMO_PAYMENTS=1 while a provider has no keys) ----------
  app.get('/pay/demo/:id', (req, res) => {
    const method = req.query.method === 'click' ? 'click' : 'payme';
    const o = orders.get(req.params.id);
    if (methods[method] !== 'demo' || !o) return res.status(404).send('Not found');
    res.type('html').send(demoPage(o, method));
  });
  app.post('/pay/demo/:id', (req, res) => {
    const method = req.body?.method === 'click' ? 'click' : 'payme';
    const o = orders.get(req.params.id);
    if (methods[method] !== 'demo' || !o) return res.status(404).send('Not found');
    // marked "demo" so the kassa never mistakes it for real money
    if (req.body?.action === 'pay') orders.markPaid(o.id, 'demo');
    res.redirect(303, `/order/${o.id}`);
  });

  // ---------- payment provider callbacks ----------
  app.post('/api/payme', paymeHandler({ db, orders, key: cfg.payme.key }));
  const click = clickHandlers({ db, orders, serviceId: cfg.click.serviceId, secret: cfg.click.secret });
  app.post('/api/click/prepare', click.prepare);
  app.post('/api/click/complete', click.complete);

  // ---------- kassa (cashier) ----------
  // signing key kept in the database, so the kassa stays logged in across restarts and deploys
  db.exec('CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  db.prepare('INSERT OR IGNORE INTO settings (k, v) VALUES (?, ?)').run('kassa_secret', randomBytes(32).toString('hex'));
  const secret = Buffer.from(db.prepare('SELECT v FROM settings WHERE k = ?').get('kassa_secret').v, 'hex');
  const token = () => createHmac('sha256', secret).update(`kassa:${cfg.kassaPin}`).digest('hex');
  const cookie = (req) => (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith('kassa='))?.slice(6) || '';
  const authed = (req) => {
    const a = Buffer.from(cookie(req)), b = Buffer.from(token());
    return cfg.kassaPin && a.length === b.length && timingSafeEqual(a, b);
  };
  const guard = (req, res, next) => (authed(req) ? next() : res.status(401).json({ error: 'Нужен PIN' }));

  app.post('/api/kassa/login', limit(10, 15 * 60 * 1000, 'Слишком много попыток, подождите 15 минут'), (req, res) => {
    const pin = String(req.body?.pin || '');
    const a = Buffer.from(pin), b = Buffer.from(cfg.kassaPin);
    if (!cfg.kassaPin || a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({ error: 'Неверный PIN' });
    const secure = req.secure ? '; Secure' : '';
    res.setHeader('Set-Cookie', `kassa=${token()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 30}${secure}`);
    res.json({ ok: true });
  });

  app.get('/api/kassa/orders', guard, (req, res) => res.json({ orders: orders.since(dayStart(Date.now(), cfg.utcOffset)).map(publicOrder), methods }));

  // ---------- daily report ----------
  const report = (req) => {
    const date = validDay(req.query.date) ? req.query.date : dayKey(Date.now(), cfg.utcOffset);
    const { from, to } = dayRange(date, cfg.utcOffset);
    return buildReport(orders.between(from, to), { date, offsetMin: cfg.utcOffset });
  };
  app.get('/api/kassa/report', guard, (req, res) => res.json({ ...report(req), today: dayKey(Date.now(), cfg.utcOffset) }));
  app.get('/api/kassa/report.csv', guard, (req, res) => {
    const r = report(req);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="qarashay-otchet-${r.date}.csv"`);
    res.send(reportCsv(r));
  });

  app.post('/api/kassa/orders/:id/status', guard, (req, res) => {
    try {
      const o = orders.setStatus(req.params.id, req.body?.status);
      if (!o) return res.status(404).json({ error: 'Заказ не найден' });
      res.json({ order: publicOrder(o) });
    } catch { res.status(400).json({ error: 'Неверный статус' }); }
  });

  app.post('/api/kassa/orders/:id/paid', guard, (req, res) => {
    const o = orders.markPaid(req.params.id, 'cash');
    if (!o) return res.status(404).json({ error: 'Заказ не найден' });
    res.json({ order: publicOrder(o) });
  });

  app.get('/api/kassa/stream', guard, (req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.write('retry: 3000\n\n');
    const send = (o, kind) => res.write(`event: order\ndata: ${JSON.stringify({ order: publicOrder(o), kind: kind || 'update' })}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    orders.on('change', send);
    req.on('close', () => { clearInterval(ping); orders.off('change', send); });
  });

  // ---------- QR codes for the tables ----------
  app.get('/qr', async (req, res) => {
    const cards = [];
    for (let t = 1; t <= cfg.tables; t++) {
      const url = `${cfg.publicUrl}/?t=${t}`;
      const svg = await QRCode.toString(url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#870405', light: '#0000' } });
      cards.push({ t, url, svg });
    }
    res.type('html').send(qrPage(cards));
  });

  // ---------- pages ----------
  app.get('/order/:id', (req, res) => res.sendFile(PUBLIC + 'order.html'));
  app.get('/kassa', (req, res) => res.sendFile(PUBLIC + 'kassa.html'));
  app.get('/kassa/report', (req, res) => res.sendFile(PUBLIC + 'report.html'));
  app.use(express.static(PUBLIC, {
    maxAge: '1d', index: 'index.html',
    // pages and code must update right away after a menu change; fonts and photos may be cached
    setHeaders: (res, file) => { if (/\.(html|js|css)$/.test(file)) res.setHeader('Cache-Control', 'no-cache'); },
  }));

  return { app, orders, db, methods };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

function demoPage(o, method) {
  const name = method === 'click' ? 'Click' : 'Payme';
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Демо-оплата · ${name}</title><link rel="stylesheet" href="/style.css"></head>
<body class="center"><main class="card demo">
<p class="demo-flag">ДЕМО-РЕЖИМ · деньги не списываются</p>
<h1>${name}</h1><p>Заказ №${o.num} · Стол ${o.table_no}</p><p class="big">${money(o.total)} сум</p>
<p class="muted">Ключи ${name} ещё не подключены. Эта страница заменяет настоящую оплату, чтобы проверить работу сайта.</p>
<form method="post"><input type="hidden" name="method" value="${method}">
<button class="btn" name="action" value="pay">Оплатить (демо)</button>
<button class="btn ghost" name="action" value="back">Назад</button></form>
</main></body></html>`;
}

function qrPage(cards) {
  return `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>QR-коды столов · QARASHAY</title>
<link rel="stylesheet" href="/style.css"><style>
body{background:#fff}.qrs{display:grid;grid-template-columns:repeat(2,90mm);gap:8mm;justify-content:center;padding:10mm}
.qr{width:90mm;height:128mm;box-sizing:border-box;border:1px dashed #bbb;background:#FEF7F2;padding:9mm 9mm 7mm;display:flex;flex-direction:column;align-items:center;text-align:center;break-inside:avoid}
.qr .logo{font-size:30px}.qr .tno{font:900 24px Montserrat;color:#111;margin:4mm 0 5mm}.qr svg{width:58mm;height:58mm}
.qr .hint{font:600 15px/1.35 Montserrat;color:#870405;margin-top:6mm}.qr .url{font:10px Montserrat;color:#777;margin-top:auto;word-break:break-all}
.bar{display:flex;gap:12px;justify-content:center;padding:16px}@media print{.bar{display:none}.qrs{padding:0}}
</style></head><body>
<div class="bar"><button class="btn" onclick="print()">Печать / сохранить в PDF</button></div>
<div class="qrs">${cards.map((c) => `<section class="qr"><div class="logo">QARASHAY</div><div class="tno">Стол ${c.t}</div>${c.svg}
<div class="hint">Наведите камеру —<br>закажите и оплатите картой</div><div class="url">${esc(c.url)}</div></section>`).join('')}</div>
</body></html>`;
}
