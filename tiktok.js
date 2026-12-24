// TikTok coupons: reads TikTok's own order export and keeps one line of totals per day. Never touches sales or stock, and never reads who the customer was.
const TikTok = (() => {
const COLS = {id: 'Order ID', status: 'Order Status', list: 'SKU Subtotal Before Discount', theirs: 'SKU Platform Discount', ours: 'SKU Seller Discount', after: 'SKU Subtotal After Discount', paydisc: 'Payment platform discount', tax: 'Taxes', amount: 'Order Amount', refund: 'Order Refund Amount', at: 'Created Time'};
const KEYS = ['orders', 'used', 'list', 'ours', 'theirs', 'ship', 'refund', 'paid'];
const num = s => { const v = parseFloat(String(s ?? '').replace(/[^\d.-]/g, '')); return isFinite(v) ? v : 0; }, r2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
// One row at a time, so only the columns above are ever kept.
function read(text) {
  const orders = new Map(); let ix = null, row = [], cell = '', q = false;
  const end = () => {
    row.push(cell); cell = ''; const r = row; row = [];
    if (!ix) { const h = r.map(x => x.replace(/^\ufeff/, '').trim().toLowerCase()); ix = {}; for (const k in COLS) if ((ix[k] = h.indexOf(COLS[k].toLowerCase())) < 0) throw new Error('That isn’t TikTok’s order file. In Seller Center, open Orders and export all orders as a CSV.'); return; }
    const g = k => (r[ix[k]] || '').trim(), id = g('id'), d = g('at').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (!/^\d+$/.test(id) || !d || /cancel|unpaid/i.test(g('status'))) return;
    const o = orders.get(id) || {day: d[3] + '-' + d[1].padStart(2, '0') + '-' + d[2].padStart(2, '0'), list: 0, ours: 0, theirs: 0, after: 0, paydisc: 0, tax: 0, amount: 0, refund: 0};
    for (const k of ['list', 'ours', 'theirs', 'after']) o[k] += num(g(k)); for (const k of ['paydisc', 'tax', 'amount', 'refund']) o[k] = Math.max(o[k], num(g(k))); // these repeat on every line of an order
    orders.set(id, o);
  };
  for (let i = 0; i < text.length; i++) { const c = text[i];
    if (q) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else q = false; }
    else if (c === '"') q = true; else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') end(); else if (c !== '\r') cell += c; }
  if (cell || row.length) end();
  const days = {};
  for (const o of orders.values()) {
    const before = o.amount - o.tax, paid = Math.max(0, before - o.refund), x = days[o.day] ||= KEYS.map(() => 0);
    [1, o.ours + o.theirs > .004 ? 1 : 0, o.list, o.ours, o.theirs + o.paydisc, before - o.after + o.paydisc, before - paid, paid].forEach((v, i) => x[i] += v);
  }
  for (const d in days) days[d] = days[d].map(r2); if (!Object.keys(days).length) throw new Error('No orders found in that file.'); return days;
}
// A day the new file only partly covers doesn't replace a fuller one.
const merge = (old, add) => { const out = {...old}; for (const d in add) if (!out[d] || add[d][0] >= out[d][0] * .9) out[d] = add[d]; return out; };
const total = (days, from, to) => { const t = Object.fromEntries(KEYS.map(k => [k, 0])); for (const d in days || {}) if (d >= from && d < to) KEYS.forEach((k, i) => t[k] += days[d][i]); for (const k in t) t[k] = r2(t[k]); return t; };
return {read, merge, total};
})();
if (typeof module !== 'undefined') module.exports = TikTok;
