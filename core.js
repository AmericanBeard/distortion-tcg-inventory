// Distortion TCG Inventory: stock, cost and profit maths. No screen code in here, so it can be tested on its own.
//
// Nothing stores "how many we have". Stock is always worked out from what came in and what went out, so two people
// selling at the same moment can never overwrite each other's count.
const Core = (() => {
const n = v => { const x = parseFloat(v); return isFinite(x) ? x : 0; };
const r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
const sum = (a, f) => a.reduce((t, x) => t + n(f ? f(x) : x), 0);

// Split a total by weights in whole cents, so the pieces always add up exactly.
function allocate(total, weights) {
  const c = Math.round(n(total) * 100), W = weights.reduce((a, b) => a + b, 0);
  const ws = W ? weights : weights.map(() => 1), T = W || ws.length || 1;
  const raw = ws.map(w => c * w / T), cents = raw.map(Math.floor);
  let left = c - cents.reduce((a, b) => a + b, 0);
  raw.map((x, i) => [x - cents[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { cents[i]++; left--; } });
  return cents.map(x => x / 100);
}

// What an invoice really cost in dollars, per line. Freight, fees and discounts are in the invoice's own currency;
// duty is in dollars, because the carrier bills it here. The extras are shared across lines by value (or by quantity).
function landed(p) {
  const fx = p.currency && p.currency !== 'USD' ? n(p.fx) : 1, lines = p.lines || [];
  const goods = lines.map(l => r2(n(l.qty) * n(l.unit) * fx));
  const goodsT = sum(goods), extras = r2((n(p.shipping) + n(p.other) - n(p.discount)) * fx + n(p.duty));
  const w = p.split === 'qty' ? lines.map(l => n(l.qty) * (n(l.per) || 1)) : goods;
  const share = extras >= 0 ? allocate(extras, w) : allocate(-extras, w).map(x => -x);
  return {goods: r2(goodsT), extras, total: r2(goodsT + extras), lines: lines.map((l, i) => {
    const units = n(l.qty) * (n(l.per) || 1), total = r2(goods[i] + share[i]);
    return {goods: goods[i], extra: share[i], total, units, each: units ? total / units : 0};
  })};
}
// Units of a line that have arrived. A whole purchase marked received counts in full unless a line says otherwise.
const gotUnits = (p, l) => l.recv != null ? n(l.recv) : p.status === 'received' ? n(l.qty) * (n(l.per) || 1) : 0;

const revenueOf = s => sum(s.lines || [], l => n(l.qty) * n(l.price));
// What a sale put in your pocket: the recorded payout, or the price less fees and postage.
const receivedOf = s => s.payout != null && s.payout !== '' ? n(s.payout) : r2(revenueOf(s) - n(s.fee) - n(s.ship));

// Walk through everything that ever happened, oldest first, keeping a running average cost for each item.
function compute(d) {
  const P = d.products || {}, ev = [];
  const val = c => Object.values(d[c] || {});
  for (const p of val('purchases')) {
    const L = landed(p);
    (p.lines || []).forEach((l, i) => { if (!l.pid) return; const q = gotUnits(p, l), all = L.lines[i].units;
      if (q) ev.push({k: 0, date: l.recvDate || p.recvDate || p.date, at: p.createdAt, pid: l.pid, q, unit: L.lines[i].each});
      if (all > q && p.status !== 'received' && p.status !== 'cancelled') ev.push({k: 'order', pid: l.pid, q: all - q}); });
  }
  for (const a of val('adjusts')) {
    if (a.kind === 'break') ev.push({k: 1, date: a.date, at: a.createdAt, a});
    else { const own = a.shopify && a.kind === 'opening' ? P[a.pid]?.cost : null, c = own != null && own !== '' ? own : a.cost; // stock copied from Shopify follows the cost on the item, so a wrong one can be corrected
      // One-of-a-kind cards have waited since they went on Shopify. Sealed product gets restocked, so its listing date says nothing about today's stock.
      const p = P[a.pid], card = p?.type === 'Single' || p?.type === 'Slab', first = a.shopify && a.kind === 'opening', since = first && card && p.listed && p.listed < a.date ? p.listed : a.date;
      ev.push({k: a.kind === 'opening' ? 0 : 1.5, date: since, at: a.createdAt, pid: a.pid, q: n(a.qty), unit: c == null || c === '' ? null : n(c), adj: true, restock: first && !card}); }
  }
  for (const s of val('sales')) ev.push({k: 2, date: s.date, at: s.createdAt, s});
  const st = new Map(), sales = new Map(), firstCost = new Map();
  const get = id => { let x = st.get(id); if (!x) st.set(id, x = {on: 0, order: 0, avg: null, layers: [], sold: 0, last: null}); return x; };
  const byTime = (a, b) => String(a.date || '').localeCompare(String(b.date || '')) || a.k - b.k || String(a.at || '').localeCompare(String(b.at || ''));
  const orders = ev.filter(e => e.k === 'order'), evs = ev.filter(e => e.k !== 'order').sort(byTime);
  orders.forEach(e => get(e.pid).order += e.q);
  for (const e of evs) if (e.unit != null && e.q > 0 && !firstCost.has(e.pid)) firstCost.set(e.pid, e.unit);
  // Sold before any cost was known? Use the cost typed on the item, then the first cost that ever arrives.
  const fallback = id => { const c = P[id]?.cost; return c != null && c !== '' ? n(c) : firstCost.has(id) ? firstCost.get(id) : null; };
  const costNow = id => { const x = get(id); return x.avg != null ? x.avg : fallback(id); };
  const take = (id, q) => { const x = get(id); x.on -= q; const out = []; let left = q;
    while (left > 0 && x.layers.length) { const y = x.layers[0], t = Math.min(left, y.q); out.push({date: y.date, q: t}); y.q -= t; left -= t; if (y.q <= 0) x.layers.shift(); } return out; };
  const give = (id, q, unit, date, restock) => { const x = get(id), have = Math.max(0, x.on), u = unit != null ? unit : costNow(id);
    if (u != null) x.avg = x.avg == null ? u : (have * x.avg + q * u) / (have + q);
    const short = Math.max(0, -x.on); x.on += q; if (q - short > 0) x.layers.push({date, q: q - short, ...(restock ? {restock} : {})}); };
  for (const e of evs) {
    if (e.a) { const c = costNow(e.a.from), q = n(e.a.qty), out = n(e.a.toQty); take(e.a.from, q); if (out) give(e.a.to, out, c == null ? null : c * q / out, e.date); }
    else if (e.s) {
      const s = e.s, ls = s.lines || [], rec = receivedOf(s);
      const w = ls.map(l => n(l.qty) * n(l.price)), W = sum(w), qs = sum(ls, l => l.qty);
      let cogs = 0, unknown = false, days = 0, dq = 0;
      const lines = ls.map((l, i) => { const q = n(l.qty), c = l.pid ? costNow(l.pid) : null; if (c == null && q > 0) unknown = true;
        const cost = r2((c || 0) * q), got = W ? rec * w[i] / W : qs ? rec * q / qs : 0; cogs += cost;
        if (l.pid && q) { const x = get(l.pid); x.sold += q; if (!x.last || s.date > x.last) x.last = s.date; } if (l.pid && q && !s.past) { for (const y of take(l.pid, q)) { const a = new Date(y.date), b = new Date(s.date), k = Math.round((b - a) / 864e5); if (k >= 0) { days += k * y.q; dq += y.q; } } }
        return {cost, received: got, profit: got - cost, nc: c == null && q > 0}; });
      sales.set(s.id, {received: rec, cogs: r2(cogs), profit: r2(rec - cogs), units: qs, unknown, lines, days, dq});
    }
    else if (e.q >= 0) give(e.pid, e.q, e.unit, e.date, e.restock);
    else take(e.pid, -e.q);
  }
  // Starting stock that gets restocked has no arrival date. Use the days since it last sold or was listed, going back no further than the sales we have.
  const from = d.settings?.history?.from;
  if (from) for (const [id, x] of st) for (const y of x.layers) if (y.restock && P[id]?.listed) y.date = [P[id].listed, x.last, from].filter(Boolean).sort().pop();
  for (const [id, x] of st) { if (x.avg == null) x.avg = fallback(id); x.value = Math.max(0, x.on) * (x.avg || 0); x.oldest = x.layers[0]?.date || null; }
  return {stock: st, sales};
}

// Store credit handed out and not used yet: money you still owe customers.
const creditOwed = d => r2(sum(Object.values(d.purchases || {}), p => p.pay?.credit) - sum(Object.values(d.sales || {}), s => s.pay?.credit && !s.shopify ? s.pay.credit : 0));

// Everything this app (not Shopify) did to an item's count. The Shopify sync pushes changes in this number.
function localNet(d) {
  const m = {}, add = (id, q) => { if (id && q) m[id] = (m[id] || 0) + q; };
  for (const p of Object.values(d.purchases || {})) for (const l of p.lines || []) add(l.pid, gotUnits(p, l));
  for (const a of Object.values(d.adjusts || {})) { if (a.shopify) continue; if (a.kind === 'break') { add(a.from, -n(a.qty)); add(a.to, n(a.toQty)); } else add(a.pid, n(a.qty)); }
  for (const s of Object.values(d.sales || {})) if (!s.shopify) for (const l of s.lines || []) add(l.pid, -n(l.qty));
  return m;
}
return {n, r2, sum, allocate, landed, gotUnits, revenueOf, receivedOf, compute, creditOwed, localNet};
})();
if (typeof module !== 'undefined') module.exports = Core;
