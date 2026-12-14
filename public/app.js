const $ = (s, el = document) => el.querySelector(s);
const money = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

let MENU = [], TABLES = 5, METHODS = {};
const items = new Map();
const cart = new Map(Object.entries(JSON.parse(localStorage.getItem('cart') || '{}')));
let table = null;
let mark = () => {};

// table from the QR code (?t=3), remembered for this visit
const qs = new URLSearchParams(location.search);
if (qs.get('t')) { sessionStorage.setItem('table', qs.get('t')); history.replaceState(null, '', '/' + location.hash); }
table = Number(sessionStorage.getItem('table')) || null;

const keyOf = (id, size) => (size ? `${id}|${size}` : id);
const priceOf = (item, size) => (typeof item.price === 'number' ? item.price : item.price[size]);
const save = () => localStorage.setItem('cart', JSON.stringify(Object.fromEntries(cart)));
const canPay = () => ['payme', 'click'].some((m) => METHODS[m] && METHODS[m] !== 'off');

function lines() {
  const out = [];
  for (const [key, qty] of cart) {
    const [id, size] = key.split('|');
    const item = items.get(id);
    if (!item || qty < 1 || (size && typeof item.price === 'number')) { cart.delete(key); continue; }
    out.push({ key, id, size: size || null, qty, item, sum: priceOf(item, size) * qty });
  }
  return out;
}

const PLUS = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

// printed-menu layout: name, dotted leader, price, round "+" button
function render() {
  const nav = $('#cats'), main = $('#menu');
  nav.innerHTML = ''; main.innerHTML = '';
  for (const g of MENU) {
    main.insertAdjacentHTML('beforeend', `<p class="group">${esc(g.group)}</p>`);
    for (const c of g.cats) {
      nav.insertAdjacentHTML('beforeend', `<a href="#cat-${c.id}" data-cat="${c.id}">${esc(c.title)}${c.sub ? ' · ' + esc(c.sub.split(' ')[0]) : ''}</a>`);
      const rows = c.items.map((it) => {
        items.set(it.id, it);
        const sized = typeof it.price !== 'number';
        const head = sized
          ? `<div class="irow"><h3 class="nm">${esc(it.name)}</h3><span class="dots"></span><b class="pr">${money(it.price.M)} / ${money(it.price.L)}</b></div>
             <div class="sizes">${['M', 'L'].map((s) => `<button class="add sz" type="button" data-id="${it.id}" data-size="${s}" aria-label="Добавить ${esc(it.name)} ${s}">${s} · ${money(it.price[s])}<span class="plus">${PLUS}</span><span class="q" hidden></span></button>`).join('')}</div>`
          : `<div class="irow"><h3 class="nm">${esc(it.name)}</h3><span class="dots"></span><b class="pr">${money(it.price)}</b><button class="add" type="button" data-id="${it.id}" aria-label="Добавить ${esc(it.name)}">${PLUS}<span class="q" hidden></span></button></div>`;
        return `<article class="item">${head}${it.desc ? `<p class="ds">${esc(it.desc)}</p>` : ''}</article>`;
      }).join('');
      main.insertAdjacentHTML('beforeend', `<section class="cat${c.id === 'addons' ? ' box' : ''}" id="cat-${c.id}">
        <div class="cat-head"><h2>${esc(c.title)}</h2>${c.size ? `<span class="size">${esc(c.size)}</span>` : ''}</div>
        ${c.sub ? `<p class="sub">${esc(c.sub)}</p>` : ''}
        ${c.img ? `<div class="banner"><img src="${c.img}" alt="" loading="lazy"></div>` : ''}
        <div class="items">${rows}</div></section>`);
    }
  }
  main.insertAdjacentHTML('beforeend', '<p class="foot"><span class="logo">QARASHAY</span>Заказ со стола · оплата Payme и Click</p>');
  // highlight the category being read
  const sections = [...main.querySelectorAll('.cat')];
  let current = null, queued = false;
  mark = () => {
    queued = false;
    let cur = sections[0];
    for (const s of sections) if (s.getBoundingClientRect().top <= 130) cur = s;
    if (cur === current) return;
    current = cur;
    nav.querySelectorAll('a').forEach((a) => a.classList.toggle('on', a.dataset.cat === cur.id.slice(4)));
    const on = nav.querySelector('a.on');
    if (on) nav.scrollTo({ left: on.offsetLeft - nav.clientWidth / 2 + on.clientWidth / 2, behavior: 'smooth' });
  };
  addEventListener('scroll', () => {
    $('#top').classList.toggle('scrolled', scrollY > 4);
    if (!queued) { queued = true; requestAnimationFrame(mark); }
  }, { passive: true });
  mark();
  refresh();
}

function refresh() {
  document.querySelectorAll('.add').forEach((b) => {
    const q = cart.get(keyOf(b.dataset.id, b.dataset.size)) || 0;
    b.classList.toggle('has', q > 0);
    const badge = b.querySelector('.q'); badge.hidden = !q; badge.textContent = q;
  });
  const ls = lines(), n = ls.reduce((s, l) => s + l.qty, 0), sum = ls.reduce((s, l) => s + l.sum, 0);
  $('#cartBar').hidden = n === 0;
  $('#cartCount').textContent = `Корзина · ${n}`;
  $('#cartSum').textContent = `${money(sum)} сум`;
  $('#tableChip').textContent = table ? `Стол ${table}` : 'Выбрать стол';
  if (!$('#cartSheet').hidden) renderCart();
  save();
}

function renderCart() {
  const ls = lines();
  $('#cartTable').textContent = table ? `Стол ${table}` : 'Стол не выбран';
  $('#cartLines').innerHTML = ls.map((l) => `<div class="line">
      <div><div class="nm">${esc(l.item.name)}${l.size ? ` · ${l.size}` : ''}</div><div class="meta">${money(priceOf(l.item, l.size))} × ${l.qty} = ${money(l.sum)}</div></div>
      <div class="stepper"><button type="button" data-step="-1" data-key="${l.key}" aria-label="Меньше">−</button><span>${l.qty}</span><button type="button" data-step="1" data-key="${l.key}" aria-label="Больше">+</button></div>
    </div>`).join('') || '<p class="muted">Корзина пуста</p>';
  $('#cartTotal').textContent = `${money(ls.reduce((s, l) => s + l.sum, 0))} сум`;
  const m = document.querySelector('input[name=method]:checked')?.value;
  $('#demoNote').hidden = !(m && METHODS[m] === 'demo');
  $('#offNote').hidden = canPay();
  $('#checkout').disabled = ls.length === 0 || !canPay();
}

const open = (id) => { $(id).hidden = false; document.body.style.overflow = 'hidden'; if (id === '#cartSheet') renderCart(); };
const close = (el) => { el.hidden = true; document.body.style.overflow = ''; };

document.addEventListener('click', (e) => {
  const add = e.target.closest('.add');
  if (add) {
    const k = keyOf(add.dataset.id, add.dataset.size);
    cart.set(k, Math.min((cart.get(k) || 0) + 1, 20));
    refresh();
    return;
  }
  const step = e.target.closest('[data-step]');
  if (step) {
    const k = step.dataset.key, q = (cart.get(k) || 0) + Number(step.dataset.step);
    if (q <= 0) cart.delete(k); else cart.set(k, Math.min(q, 20));
    refresh();
    return;
  }
  if (e.target.closest('[data-close]') || e.target.classList.contains('sheet')) close(e.target.closest('.sheet'));
  const t = e.target.closest('[data-table]');
  if (t) {
    table = Number(t.dataset.table); sessionStorage.setItem('table', table);
    close($('#tableSheet')); refresh();
    if (pendingCheckout) { pendingCheckout = false; open('#cartSheet'); }
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelectorAll('.sheet:not([hidden])').forEach(close); });
$('#openCart').onclick = () => open('#cartSheet');
$('#tableChip').onclick = () => open('#tableSheet');
$('#payMethods').addEventListener('change', renderCart);

let pendingCheckout = false;
$('#checkout').onclick = async () => {
  const err = $('#cartErr'); err.textContent = '';
  if (!table) { pendingCheckout = true; close($('#cartSheet')); open('#tableSheet'); return; }
  const method = document.querySelector('input[name=method]:checked')?.value;
  if (!method) { err.textContent = 'Выберите Payme или Click'; return; }
  const btn = $('#checkout'); btn.disabled = true; btn.textContent = 'Оформляем…';
  try {
    const r = await fetch('/api/orders', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ table, method, comment: $('#comment').value, items: lines().map((l) => ({ id: l.id, size: l.size, qty: l.qty })) }),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error || 'Ошибка');
    cart.clear(); save();
    localStorage.setItem('lastOrder', data.order.id);
    location.href = data.payUrl || `/order/${data.order.id}`;
  } catch (e) {
    err.textContent = e.message === 'Failed to fetch' ? 'Нет связи с сервером, попробуйте ещё раз' : e.message;
    btn.disabled = false; btn.textContent = 'Оплатить';
  }
};

const r = await fetch('/api/menu');
({ menu: MENU, tables: TABLES, methods: METHODS } = await r.json());
if (table && (table < 1 || table > TABLES)) table = null;
$('#tableList').innerHTML = Array.from({ length: TABLES }, (_, i) => `<button type="button" data-table="${i + 1}">${i + 1}</button>`).join('');
for (const input of document.querySelectorAll('input[name=method]')) {
  const off = METHODS[input.value] === 'off';
  input.disabled = off; input.parentElement.classList.toggle('off', off);
}
const first = document.querySelector('input[name=method]:not(:disabled)'); if (first) first.checked = true;
render();
const last = localStorage.getItem('lastOrder');
if (last) {
  const o = await fetch(`/api/orders/${last}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!o) localStorage.removeItem('lastOrder');
  else if (o.order.status !== 'done' && o.order.status !== 'cancelled') {
    $('#menu').insertAdjacentHTML('afterbegin', `<p style="margin:16px 0 0"><a class="btn ghost block" href="/order/${last}">Мой заказ №${o.order.num} →</a></p>`);
  }
}
if (location.hash) { document.querySelector(location.hash)?.scrollIntoView(); mark(); }
