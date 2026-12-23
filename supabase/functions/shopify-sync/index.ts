// @ts-nocheck
// Built by supabase/build.js from core.js, parse.js, market.js and supabase/sync.src.js. Edit those, not this.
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

// Reads invoices (spreadsheet, PDF, photo or pasted text) and works out what each line is. Runs entirely in the browser.
const Parse = (() => {
const nk = s => String(s ?? '').normalize('NFKC').replace(/[\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const norm = s => nk(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/* ---------- what is this item? ---------- */
const GAMES = [
  ['Pokémon', /pok[eé]mon|ポケモン|ポケカ|\b(charizard|pikachu|eevee|umbreon|mewtwo)\b|宝可梦|\bsv\d{1,2}[a-z]?\b/i],
  ['One Piece', /one ?piece|ワンピース|\b(op|eb|prb)-?\d{2}\b/i],
  ['Magic: The Gathering', /\bmagic\b|\bmtg\b|マジック/i],
  ['Union Arena', /union ?arena|ユニオンアリーナ|ユニアリ/i],
  ['Weiss Schwarz', /wei[sß]+ ?schwarz|ヴァイス/i],
  ['Riftbound', /riftbound|league of legends/i], ['Lorcana', /lorcana|ロルカナ/i],
  ['Gundam', /gundam|ガンダム|\bgd\d{2}\b/i], ['Hololive', /hololive|ホロライブ/i],
  ['My Little Pony', /my little pony|\bmlp\b/i], ['Oshi Push', /oshi ?push/i],
  ['Shadowverse', /shadowverse|シャドウバース/i], ['Palworld', /palworld|パルワールド/i], ['Grand Archive', /grand archive/i],
  ['Yu-Gi-Oh!', /yu-?gi-?oh|遊戯王/i], ['Dragon Ball', /dragon ?ball|ドラゴンボール/i], ['Digimon', /digimon|デジモン/i]];
const TYPES = ['Single', 'Slab', 'Booster box', 'Booster pack', 'Case', 'Elite Trainer Box', 'Tin', 'Starter deck', 'Collection box', 'Bundle', 'Supplies', 'Other'];
const LANGS = ['English', 'Japanese', 'Chinese', 'Korean', 'Other'];
const CONDS = ['NM', 'LP', 'MP', 'HP', 'DMG'];
// Words that only turn up on Pokémon items, for titles that leave the game out.
const POKE = /\bpok[eé] ?(pack|ball|center)|\betb\b|elite trainer|scarlet (&|and) violet|sword (&|and) shield|twilight masquerade|surging sparks|phantasmal flames|journey together|destined rivals|prismatic evolution|mega evolution|perfect order|chaos rising|ascended heroes|pitch black|black bolt|white flare|shrouded fable|stellar crown|temporal forces|paradox rift|paldea|obsidian flames|crown zenith|silver tempest|lost origin|black star promo|lumiose city|archazia|30th (anniversary|celebration)|celebrations: classic|\bmega \w+ (ex|x|y)\b/i;
function categorize(text, hint = {}) {
  const t = nk(text), o = {};
  for (const [g, re] of GAMES) if (re.test(t)) { o.game = g; break; } if (!o.game && POKE.test(t)) o.game = 'Pokémon';
  const acc = /acrylic|sleeve|deck ?box|playmat|binder|toploader|top loader|display case|protector|スリーブ|プレイマット|デッキケース/i.test(t.replace(/\([^)]*\)/g, ' ').replace(/\bsleeved\b|binder collection/gi, ' '));
  const card = /\b(near mint|(lightly|moderately|heavily) played)\b/i.test(t) && !/\b(box|packs?|tin|deck|bundle|case)\b/i.test(t); // "… - Near Mint / Holofoil" is always one card
  const gr = t.match(/\b(PSA|BGS|CGC|SGC|TAG|ACE)\s*-?\s*(10|[1-9](?:\.5)?)\b/i);
  if (acc) o.type = 'Supplies';
  else if (gr) { o.type = 'Slab'; o.grader = gr[1].toUpperCase(); o.grade = gr[2]; const c = t.match(/(?:cert|#)\s*\.?:?\s*(\d{7,10})\b/i); if (c) o.cert = c[1]; }
  else if (card) { o.type = 'Single'; const c = t.match(/#\s*([A-Z]{0,5}\d{1,3}[a-z]?(?:\/[A-Z]{0,5}\d{1,3})?)\b/i); if (c) o.num = c[1].toUpperCase(); }
  else if (/\b(case|carton|ctn)s?\b|カートン/i.test(t)) o.type = 'Case';
  else if (/elite trainer|\betb\b/i.test(t)) o.type = 'Elite Trainer Box';
  else if (/\btins?\b/i.test(t)) o.type = 'Tin';
  else if (/starter|\bstart deck|advance deck|champion deck|deck set|structure deck|trial deck|theme deck|commander deck|スタートデッキ|スターター|構築デッキ/i.test(t)) o.type = 'Starter deck';
  else if (/bundle/i.test(t)) o.type = 'Bundle';
  else if (/\bupc\b|binder collection/i.test(t) || /collection|premium|gift|スペシャルセット|プレミアム/i.test(t) && /\b(box|set|collection|bundle)\b|ボックス|セット/i.test(t) && !/booster/i.test(t)) o.type = 'Collection box';
  else if (/\bbox(es)?\b|\bbx\b|\bbb\b|ボックス|display/i.test(t)) o.type = 'Booster box';
  else if (/\bpacks?\b|\bpk\b|パック/i.test(t)) o.type = 'Booster pack';
  const num = t.match(/\b([A-Z]{0,3}\d{1,3}\s*\/\s*[A-Z]{0,3}-?[A-Z]*\d{1,3})\b/i) || t.match(/\b((?:OP|EB|ST|PRB|GD|UE|BT)\d{2}-\d{3})\b/i);
  if (num && !acc && !o.num) { o.num = num[1].replace(/\s/g, '').toUpperCase(); if (!o.type) o.type = 'Single'; }
  if (/japanese|japan|\bjpn?\b|日本|[ぁ-んァ-ヶ]/i.test(t)) o.lang = 'Japanese';
  else if (/chinese|\bchn\b|简体|繁體|中文/i.test(t)) o.lang = 'Chinese';
  else if (/korean|\bkor\b|[가-힣]/i.test(t)) o.lang = 'Korean';
  else if (/english|\beng?\b/i.test(t)) o.lang = 'English';
  else if (hint.lang) o.lang = hint.lang;
  if (o.type === 'Single') {
    const c = t.match(/\b(NM|LP|MP|HP|DMG)\b/i) || (/near mint/i.test(t) && ['', 'NM']) || (/lightly played/i.test(t) && ['', 'LP']) || (/moderately played/i.test(t) && ['', 'MP']) || (/heavily played/i.test(t) && ['', 'HP']) || (/damaged/i.test(t) && ['', 'DMG']);
    if (c) o.cond = c[1].toUpperCase();
  }
  if (/no shrink|without shrink|シュリンク(なし|無)/i.test(t)) o.note = 'No shrink';
  else if (/tear|blemish|dented|damaged/i.test(t) && o.type !== 'Single') o.note = 'Damaged seal';
  return o;
}

/* ---------- numbers, dates, tracking ---------- */
const money = s => { let t = nk(s).replace(/[−–]/g, '-'); if (!/\d/.test(t)) return null;
  const core = t.replace(/(JPY|USD|EUR|CNY|RMB|US|yen)/gi, '').replace(/[¥$€£円元,\s\\]/g, '');
  if (!/^\(?-?\d*\.?\d+\)?-?$/.test(core)) return null;
  const v = parseFloat(core.replace(/[()-]/g, '')); return /^\(|-/.test(core) ? -v : v; };
const count = s => { const m = nk(s).replace(/,/g, '').match(/^(\d+(?:\.\d+)?)\s*(pcs?|pieces?|box(es)?|bx|packs?|pks?|cases?|ctns?|cartons?|sets?|ea|個|箱|枚|点|パック|ボックス|カートン|セット)?\.?$/i); return m ? parseFloat(m[1]) : null; };
const pad = x => String(x).padStart(2, '0');
const MON = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function date(s) {
  const t = nk(s); let m = t.match(/(20\d{2})\s*[-\/.年]\s*(\d{1,2})\s*[-\/.月]\s*(\d{1,2})/); if (m) return ok(m[1], m[2], m[3]);
  m = t.match(/\b([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})/i); if (m && MON.includes(m[1].slice(0, 3).toLowerCase())) return ok(m[3], MON.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, m[2]);
  m = t.match(/\b(\d{1,2})[\s-]([a-z]{3,9})\.?[\s,-]+(20\d{2})/i); if (m && MON.includes(m[2].slice(0, 3).toLowerCase())) return ok(m[3], MON.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, m[1]);
  m = t.match(/\b(\d{1,2})[\/-](\d{1,2})[\/-](20\d{2}|\d{2})\b/); if (m) { const y = m[3].length === 2 ? '20' + m[3] : m[3]; return +m[1] > 12 ? ok(y, m[2], m[1]) : ok(y, m[1], m[2]); }
  return '';
  function ok(y, mo, d) { return +mo >= 1 && +mo <= 12 && +d >= 1 && +d <= 31 ? y + '-' + pad(+mo) + '-' + pad(+d) : ''; }
}
// The last digit of a 12-digit FedEx number checks the other eleven, so misread digits are caught.
function fedexOK(s) { if (!/^\d{12}$/.test(s) || /^0+$/.test(s)) return false; const w = [3, 1, 7]; let t = 0; for (let i = 0; i < 11; i++) t += +s[i] * w[i % 3]; return t % 11 % 10 === +s[11]; }
// What a shipping barcode says: FedEx labels hold 34 digits ending in the tracking number, or a 2D block with it inside.
function trackingFromBarcode(raw) {
  const t = String(raw || ''), d = t.replace(/\D/g, '');
  if (/^1Z[0-9A-Z]{16}$/i.test(t.trim())) return {carrier: 'UPS', no: t.trim().toUpperCase()};
  if (/^\d{32,34}$/.test(t.trim()) && fedexOK(d.slice(-12))) return {carrier: 'FedEx', no: d.slice(-12)};
  if (/^\d{12}$/.test(t.trim())) return fedexOK(d) ? {carrier: 'FedEx', no: d} : null;
  if (/^420\d{5,9}9\d{21}$/.test(d)) return {carrier: 'USPS', no: d.slice(-22)};
  if (/^9\d{21}$/.test(d)) return {carrier: 'USPS', no: d};
  if (/FDE|FEDEX/i.test(t) || t.startsWith('[)>')) { for (const m of t.matchAll(/(?<!\d)(\d{12})(?=\d{4}(?!\d)|(?!\d))/g)) if (fedexOK(m[1])) return {carrier: 'FedEx', no: m[1]}; }
  return null;
}
function findTracking(text) {
  const t = nk(text), out = [], add = (carrier, no) => { if (!out.some(x => x.no === no)) out.push({carrier, no}); };
  for (const m of t.matchAll(/\b1Z[0-9A-Z]{16}\b/gi)) add('UPS', m[0].toUpperCase());
  for (const m of t.matchAll(/(?<![\d-])(\d{4})[ -]?(\d{4})[ -]?(\d{4})(?![\d-])/g)) { const s = m[1] + m[2] + m[3]; if (fedexOK(s)) add('FedEx', s); }
  for (const m of t.matchAll(/(?<!\d)9[2-5]\d{2}(?: ?\d{4}){4} ?\d{2}(?!\d)/g)) add('USPS', m[0].replace(/ /g, ''));
  for (const m of t.matchAll(/\b[A-Z]{2}\d{9}JP\b/g)) add('Japan Post', m[0]);
  return out;
}

/* ---------- finding the table ---------- */
// Everything is read as rows of cells: {t: text, x: left edge, w: width}. Spreadsheets use the column number for x.
const H = {
  desc: ['description', 'item description', 'product description', 'descriptionofgoods', 'item name', 'product name', 'product', 'item', 'items', 'title', 'name', 'goods', 'details', '品名', '商品名', '商品', '品目', '内容', '摘要', '件名'],
  qty: ['qty', 'quantity', 'quantities', 'qty ordered', 'order qty', 'pcs', 'units', 'count', 'ordered', 'shipped', '数量', '個数', '点数'],
  unit: ['unit price', 'price', 'unit cost', 'cost', 'rate', 'price each', 'each', 'price jpy', 'price yen', 'price usd', 'unit price jpy', 'unit price usd', 'unit price yen', '単価', '価格'],
  amount: ['amount', 'total', 'line total', 'total price', 'ext price', 'extended', 'extended price', 'subtotal', 'total amount', 'amount jpy', 'amount usd', 'amount yen', 'total jpy', 'total usd', 'total yen', '金額', '合計', '小計'],
  code: ['sku', 'code', 'item code', 'product code', 'item no', 'item number', 'item #', 'part number', 'jan', 'jan code', 'barcode', 'upc', '品番', '商品コード', 'janコード'],
  idx: ['no', 'no.', '#', 'line', 'ln', 'row', '番号', '項番', '行']};
const HN = Object.fromEntries(Object.entries(H).map(([k, v]) => [k, new Set(v.map(norm))]));
const headKey = t => { const a = norm(t), b = norm(nk(t).replace(/\(.*?\)/g, '')); if (!a) return null; for (const k in HN) if (HN[k].has(a) || HN[k].has(b)) return k; return null; };
function headerOf(row) {
  const cols = {}; for (const c of row) { const k = headKey(c.t); if (k && !cols[k]) cols[k] = c; }
  // "Item" can mean a line number. A real description column wins if both are there.
  return cols.desc && (cols.qty || cols.amount || cols.unit) || cols.qty && (cols.unit || cols.amount) && cols.code ? cols : null;
}
const gap = (a, b) => Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w));
const TOT = [['total', /^(grand ?total|total( due| amount)?|amount due|balance due|invoice total|total \((jpy|usd|yen)\)|合計(金額)?|総合計|総額|ご?請求(金)?額)$/i],
  ['sub', /^(sub ?-?total|merchandise total|goods total|小計|商品合計)$/i],
  ['shipping', /^(?!.*(track|number|\bno\b|address|date|method|terms|\bto\b))(shipping|freight|postage|delivery|courier|ems|fedex|dhl|送料|運賃|国際送料|配送料)\b.*|^(送料|運賃|国際送料|配送料).*/i],
  ['tax', /^((sales )?tax|vat|duty|duties|customs|消費税|税|関税).*/i], ['discount', /^(discount|coupon|less|値引き?|割引).*/i],
  ['other', /^(handling|bank fee|wire fee|paypal fee|payment fee|service fee|insurance|commission|手数料|保険).*/i]];
const totKey = t => { const s = nk(t).replace(/[:：]\s*$/, '').replace(/[:：].*$/, '').trim(); for (const [k, re] of TOT) if (re.test(s)) return k; return null; };

function extract(rows, opt = {}) {
  rows = rows.map(r => r.filter(c => nk(c.t)).map(c => ({...c, t: nk(c.t)}))).filter(r => r.length);
  const text = rows.map(r => r.map(c => c.t).join('  ')).join('\n');
  const o = {lines: [], totals: {}, warnings: [], header: false, text};
  let cols = null, last = null, done = false;
  for (const r of rows) {
    const h = headerOf(r); if (h) { cols = h; o.header = true; last = null; done = false; continue; }
    // Totals: a known label with a number to its right (or "Shipping: 12,000" in one cell).
    const li = r.findIndex(c => totKey(c.t));
    if (li >= 0) {
      const k = totKey(r[li].t), nums = r.slice(li + 1).map(c => money(c.t)).filter(x => x != null), inl = r[li].t.match(/[:：]\s*(.+)$/), v = nums.length ? nums[nums.length - 1] : inl ? money(inl[1]) : null;
      const before = r.slice(0, li).some(c => c.t.length > 6 && money(c.t) == null);
      if (v != null && !before) { if (k === 'total' || k === 'sub') { o.totals[k] = v; if (k === 'sub' || k === 'total') done = true; } else o.totals[k] = (o.totals[k] || 0) + Math.abs(v); last = null; continue; }
    }
    if (!cols || done) continue;
    const got = {}; for (const c of r) { let best = null, bd = 1e9; for (const k in cols) { const g = gap(c, cols[k]), mid = Math.abs(c.x + c.w / 2 - cols[k].x - cols[k].w / 2), s = g * 1000 + mid; if (s < bd) { bd = s; best = k; } }
      // Long text belongs to the description even when it runs under the next heading.
      if (best !== 'desc' && best !== 'code' && best !== 'idx' && cols.desc && money(c.t) == null && count(c.t) == null) best = 'desc';
      got[best] = got[best] ? got[best] + ' ' + c.t : c.t; }
    const l = {desc: got.desc || '', code: got.code || '', qty: got.qty ? count(got.qty) ?? money(got.qty) : null, unit: got.unit ? money(got.unit) : null, amount: got.amount ? money(got.amount) : null};
    if (!l.desc && l.code) l.desc = l.code;
    if (l.qty == null && l.unit == null && l.amount == null) { if (last && l.desc && r.length <= 2 && l.desc.length < 90 && !opt.grid) last.desc += ' ' + l.desc; continue; } // a long name that wrapped
    if (!l.desc) continue;
    if (fill(l)) { o.lines.push(l); last = l; }
  }
  if (!o.lines.length) for (const r of rows) { const l = loose(r); if (l && fill(l)) o.lines.push(l); }
  // Row numbers with no heading above them: "1 Booster box", "2 Booster box"…
  if (o.lines.length > 1 && o.lines.every((l, i) => new RegExp('^' + (i + 1) + '[.)]?\\s').test(l.desc))) o.lines.forEach(l => l.desc = l.desc.replace(/^\d+[.)]?\s+/, ''));
  // Header fields
  const co = rows.slice(0, 14).flat().map(c => c.t.replace(/^(from|seller|supplier|shipper|exporter|vendor|発行元)\s*[:：]?\s*/i, '')).find(t => t.length < 60 && !/distortion|bill to|ship to|sold to/i.test(t) && /(\b(co|ltd|inc|llc|corp|k\.k)\b\.?|company|trading|株式会社|有限会社|合同会社)/i.test(t)); if (co) o.supplier = co;
  const T = nk(text.replace(/\n/g, ' ⏎ '));
  const im = T.match(/(?:invoice|inv|請求書?番号|伝票番号|注文番号|order)\s*(?:no|number|num|id|#|番号)?\s*[.:：#]*\s*((?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{2,24})/i); if (im) o.invoiceNo = im[1];
  const dl = rows.find(r => r.some(c => /date|日付|発行日|請求日/i.test(c.t)) && date(r.map(c => c.t).join(' '))); o.date = dl ? date(dl.map(c => c.t).join(' ')) : date(T);
const cur = /\b(CNY|RMB)\b|元/.test(T) ? 'CNY' : /[¥円]|JPY|\byen\b/i.test(T) ? 'JPY' : /€|\bEUR\b/.test(T) ? 'EUR' : /\$|\bUSD\b/.test(T) ? 'USD' : null;
  // No currency anywhere: an invoice written in Japanese is in yen. Otherwise say so, because a wrong guess is a 150x mistake.
  o.currency = cur || (/[ぁ-んァ-ヶ]|請求|数量|単価|金額/.test(T) ? 'JPY' : 'USD'); o.currencyFound = !!cur;
  o.tracking = findTracking(text);
  o.sum = Math.round(o.lines.reduce((t, l) => t + l.amount, 0) * 100) / 100;
  // Does what was read add up to what the invoice says?
  const want = o.totals.sub ?? (o.totals.total != null ? o.totals.total - (o.totals.shipping || 0) - (o.totals.tax || 0) - (o.totals.other || 0) + (o.totals.discount || 0) : null);
  o.stated = want; o.matches = want == null ? null : Math.abs(want - o.sum) <= Math.max(1, Math.abs(want) * .001);
  return o;
}
function fill(l) {
  if (l.qty == null && l.unit && l.amount) l.qty = Math.round(l.amount / l.unit * 100) / 100;
  if (l.qty == null) l.qty = 1;
  if (l.unit == null && l.amount != null && l.qty) l.unit = Math.round(l.amount / l.qty * 10000) / 10000;
  if (l.amount == null && l.unit != null) l.amount = Math.round(l.unit * l.qty * 100) / 100;
  if (!(l.qty > 0)) return false;
  if (l.unit == null) { l.unit = 0; l.amount = 0; l.check = 'No price found'; }
  else if (Math.abs(l.qty * l.unit - l.amount) > Math.max(1, Math.abs(l.amount) * .01)) l.check = l.qty + ' × ' + l.unit + ' isn’t ' + l.amount;
  return true;
}
// A line with no table around it, as typed in an email or chat: "10x OP-09 box @ 9,800", "SV8a box x 5 = 45,000".
function loose(r) {
  const s = r.map(c => c.t).join(' ').replace(/^[\s•*・\-]+/, ''); if (s.length < 5 || totKey(s)) return null;
  const M = '[¥$€]?\\s*([\\d,]+(?:\\.\\d+)?)\\s*(?:円|yen|jpy|usd)?'; let m;
  if (m = s.match(new RegExp('^(\\d+)\\s*(?:x|×|pcs|boxes|個|箱)\\s+(.+?)\\s*(@|at|=|:|-|–|,|\\s)\\s*' + M + '\\s*(each|ea|/box|/pc)?\\.?$', 'i'))) return price({desc: m[2], qty: +m[1]}, m[3], m[4], m[5]);
  if (m = s.match(new RegExp('^(.+?)\\s*(?:x|×|\\*)\\s*(\\d+)\\s*(?:pcs|boxes|box|個|箱)?\\s*(@|at|=|:|-|–|,|\\s)\\s*' + M + '\\s*(each|ea|/box|/pc)?\\.?$', 'i'))) return price({desc: m[1], qty: +m[2]}, m[3], m[4], m[5]);
  // Name, then two or three numbers where quantity × price = total.
  const tk = s.split(/\s+/), nums = []; while (tk.length > 1 && (money(tk[tk.length - 1]) != null || count(tk[tk.length - 1]) != null) && nums.length < 3) nums.unshift(money(tk[tk.length - 1]) ?? count(tk[tk.length - 1])), tk.pop();
  const desc = tk.join(' '); if (!/\p{L}{2}/u.test(desc)) return null;
  if (nums.length === 3 && Math.abs(nums[0] * nums[1] - nums[2]) <= Math.max(1, nums[2] * .01)) return {desc, code: '', qty: nums[0], unit: nums[1], amount: nums[2]};
  if (nums.length >= 2) { const [q, u] = nums.slice(-2); if (q > 0 && q < 2000 && Number.isInteger(q)) return {desc, code: '', qty: q, unit: u, amount: null}; }
  return null;
  function price(l, sep, v, each) { v = parseFloat(v.replace(/,/g, '')); return sep === '=' && !each ? {...l, code: '', unit: null, amount: v} : {...l, code: '', unit: v, amount: null}; }
}

/* ---------- turning files into rows ---------- */
const gridRows = g => g.map(r => r.map((t, x) => ({t: t instanceof Date ? t.toISOString().slice(0, 10) : String(t ?? ''), x, w: .9})));
const textRows = s => String(s).split(/\r?\n/).map(l => { const parts = /\t/.test(l) ? l.split('\t') : l.split(/ {2,}|\s*\|\s*/); return parts.map((t, x) => ({t, x, w: .9})); });
// Words with positions (from a PDF or a photo) grouped into lines, then into cells wherever there is a wide gap.
function layoutRows(words) {
  const ws = words.filter(w => nk(w.t)).sort((a, b) => a.y - b.y || a.x - b.x), rows = [];
  for (const w of ws) { const r = rows.find(r => Math.abs(r.y - w.y) < Math.max(r.h, w.h) * .55 && r.p === w.p); if (r) { r.ws.push(w); r.y = (r.y * (r.ws.length - 1) + w.y) / r.ws.length; } else rows.push({y: w.y, h: w.h, p: w.p, ws: [w]}); }
  rows.sort((a, b) => (a.p || 0) - (b.p || 0) || a.y - b.y);
  return rows.map(r => { const out = []; for (const w of r.ws.sort((a, b) => a.x - b.x)) { const l = out[out.length - 1], g = l ? w.x - l.x - l.w : 99;
    if (l && g < r.h * .8) { l.t += (g > r.h * .12 ? ' ' : '') + w.t; l.w = w.x + w.w - l.x; } else out.push({t: w.t, x: w.x, w: w.w}); } return out; });
}

/* ---------- is it something we already stock? ---------- */
const STOP = new Set('the a of and tcg card game trading cards new sealed factory with for in ver version'.split(' '));
const tokens = s => new Set(nk(s).toLowerCase().replace(/\b([a-z]{2,3})-(\d{2})\b/g, '$1$2').split(/[^\p{L}\p{N}]+/u).filter(w => w && !STOP.has(w)).map(w => w.replace(/^(box|pack|tin|deck|sleeve)(es|s)$/, '$1')));
function bestMatch(line, products) {
  const key = norm(line.desc), code = norm(line.code), a = tokens(line.desc), ca = categorize(line.desc); let best = null, bs = 0;
  for (const p of products) {
    if (key && (p.aliases || []).includes(key)) return {p, score: 1};
    if (code && [p.sku, p.barcode].some(x => x && norm(x) === code)) return {p, score: 1};
    if (norm(p.title) === key) return {p, score: 1};
    if (ca.type && p.type && ca.type !== p.type || ca.lang && p.lang && ca.lang !== p.lang || ca.game && p.game && ca.game !== p.game || ca.grade && p.grade && String(ca.grade) !== String(p.grade)) continue;
    const b = tokens(p.title); let hit = 0; for (const w of a) if (b.has(w)) hit++;
    // Set codes and card numbers have to agree: OP08 and OP09 are different products however alike the names.
    const da = [...a].filter(w => /\d/.test(w)), db = [...b].filter(w => /\d/.test(w)); if ((da.length || db.length) && !da.some(w => b.has(w))) continue;
    const s = 2 * hit / (a.size + b.size || 1); if (s > bs) { bs = s; best = p; }
  }
  return bs >= .6 ? {p: best, score: bs} : null;
}

/* ---------- sales reports from eBay, TikTok Shop, Temu, or any spreadsheet ---------- */
const SC = {
  order: ['order number', 'order id', 'order no', 'order sn', 'parent order id', 'sales record number', 'legacy order id', 'order/adjustment id'], line: ['sku id', 'item id', 'item number', 'sub order id', 'order item id', 'transaction id'],
  date: ['transaction creation date', 'sale date', 'order date', 'paid date', 'paid time', 'order created time', 'created time', 'order creation date', 'purchase date', 'purchase date(america/los_angeles)', 'order settled time', 'date'],
  type: ['type', 'transaction type'], title: ['item title', 'product name', 'title', 'item name', 'goods name', 'product'], sku: ['custom label', 'custom label (sku)', 'seller sku', 'contribution sku', 'sku code', 'merchant sku', 'sku', 'variation sku'],
  qty: ['quantity', 'qty', 'quantity purchased', 'quantity sold', 'sku quantity'], price: ['item subtotal', 'sku subtotal after discount', 'item subtotal after discounts', 'activity goods base price', 'base price total', 'sold for', 'item price', 'sale price', 'sku unit original price', 'price', 'total'],
  ship: ['shipping and handling', 'shipping and handling charged'], net: ['net amount', 'total settlement amount', 'settlement amount', 'net', 'payout', 'estimated payout'], status: ['order status', 'status', 'order item status']};
const SN = Object.fromEntries(Object.entries(SC).map(([k, v]) => [k, v.map(norm)]));
function readSales(grid, channel, est) {
  const hi = grid.findIndex(r => { const h = r.map(norm); return h.some(x => SN.order.includes(x)) && h.some(x => [...SN.sku, ...SN.net, ...SN.price, ...SN.title].includes(x)); });
  if (hi < 0) throw new Error('Couldn’t find an order number column in that file. Use the order or transaction report.');
  const head = grid[hi].map(norm), col = {}; for (const k in SN) for (const a of SN[k]) { const i = head.indexOf(a); if (i >= 0) { col[k] = i; break; } }
  const get = (r, k) => col[k] == null ? '' : nk(r[col[k]] instanceof Date ? r[col[k]].toISOString().slice(0, 10) : r[col[k]]), val = s => /^-+$/.test(s) ? 0 : money(s) || 0;
  const orders = new Map(), extra = {}; let skipped = 0;
  for (const r of grid.slice(hi + 1)) {
    const id = get(r, 'order').replace(/^[-—]+$/, ''); if (!id || !/\d/.test(id)) continue;
    const type = norm(get(r, 'type')), st = get(r, 'status');
    if (/payout|hold|transfer|charge$|deposit/.test(type)) continue;
    if (/cancel|unpaid/i.test(st)) { skipped++; continue; }
    if (type && !['order', 'sale'].includes(type)) { extra[id] = (extra[id] || 0) + val(get(r, 'net')); continue; }
    const title = get(r, 'title'), qty = val(get(r, 'qty')) || 1, price = val(get(r, 'price')) + val(get(r, 'ship'));
    if (!title && !get(r, 'sku')) continue;
    if (!orders.has(id)) orders.set(id, {order: id, date: date(get(r, 'date')) || saleDate(get(r, 'date')), lines: [], net: null});
    const o = orders.get(id); o.lines.push({title, sku: get(r, 'sku').replace(/^-+$/, ''), qty, total: price});
    if (col.net != null && get(r, 'net')) o.net = (o.net || 0) + val(get(r, 'net'));
  }
  return {skipped, orders: [...orders.values()].map(o => { const gross = o.lines.reduce((t, l) => t + l.total, 0);
    const base = o.net != null ? o.net : gross * (1 - (est || 0) / 100);
    return {...o, channel, gross, estimated: o.net == null, payout: Math.round((base + (extra[o.order] || 0)) * 100) / 100}; })};
}
const saleDate = s => { const m = nk(s).match(/^([A-Za-z]{3})-(\d{1,2})-(\d{2,4})/); return m ? date(m[1] + ' ' + m[2] + ', ' + (m[3].length === 2 ? '20' + m[3] : m[3])) : ''; };

return {nk, norm, GAMES: GAMES.map(g => g[0]), TYPES, LANGS, CONDS, categorize, money, count, date, fedexOK, trackingFromBarcode, findTracking, extract, gridRows, textRows, layoutRows, bestMatch, readSales};
})();
if (typeof module !== 'undefined') module.exports = Parse;

// Market prices: which TCGplayer listing an item is, and whether our price is out of line with it.
// The matching runs on the server once a day (see supabase/sync.src.js). The screen only reads the results.
const Market = (() => {
const {n, r2} = typeof Core !== 'undefined' ? Core : require('./core.js');
const fold = s => String(s ?? '').replace(/δ/g, ' delta ').replace(/☆/g, ' star ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '');
const words = s => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
const CATS = {'Pokémon': 3, 'One Piece': 68, 'Magic: The Gathering': 1, 'Union Arena': 81, 'Weiss Schwarz': 20, Riftbound: 89, Lorcana: 71, Gundam: 86, Hololive: 87, Shadowverse: 73, Palworld: 91, 'Grand Archive': 74, 'Yu-Gi-Oh!': 2, Digimon: 63, 'Dragon Ball': 80};
const LINKCATS = [['pokemon-japan', 85], ['pokemon', 3], ['one-piece-card-game', 68], ['magic', 1], ['union-arena', 81], ['weiss-schwarz', 20], ['riftbound', 89], ['lorcana', 71], ['disney-lorcana', 71], ['gundam-card-game', 86], ['hololive', 87], ['shadowverse', 73], ['palworld', 91], ['grand-archive', 74], ['yugioh', 2], ['digimon', 63], ['dragon-ball-super-fusion-world', 80]];

// Our own bundles have no market price. Slabs and supplies need a different source.
const custom = p => /\bpack bundle\b|\bmini pack\b|\bmystery\b/i.test(p.title) && !/booster bundle/i.test(p.title);
function why(p) {
  if (p.mktOff) return 'off'; if (p.type === 'Supplies' || p.type === 'Other') return 'supplies'; if (custom(p)) return 'bundle'; if (p.type === 'Slab') return 'slab';
  if (p.mkt?.i || p.mkt?.url) return ''; if (!CATS[p.game]) return 'game'; if (p.lang === 'Japanese' && p.game !== 'Pokémon' || p.lang === 'Chinese' || p.lang === 'Korean') return 'lang'; return '';
}
const catOf = p => p.game === 'Pokémon' && p.lang === 'Japanese' ? 85 : CATS[p.game];
const fromLink = url => { const m = String(url || '').match(/tcgplayer\.com\/product\/(\d+)(?:\/([a-z0-9-]+))?/i); if (!m) return null; const slug = (m[2] || '').toLowerCase(), c = LINKCATS.find(x => slug.startsWith(x[0])); return {i: +m[1], text: slug.replace(/-/g, ' '), c: c?.[1]}; };

/* ---------- reading titles ---------- */
const NOISE = new Set('pokemon tcg english japanese japanse card cards game the of on his in a an and one piece weiss schwarz edition 1x random union arena ue shadowverse evolve evolved magic gathering mtg riftbound digimon hololive ocg palworld universes beyond 1st release date trading vol with high class expansion'.split(' '));
const SAME = {display: ['box'], etb: ['elite', 'trainer'], upc: ['ultra', 'premium'], spc: [], jynx: ['jinx'], girl: ['girls'], bands: ['band'], bandai: [], celebration: ['anniversary'], celebrations: ['anniversary'], evolved: ['evolve'], advanced: ['advance'], loosing: ['losing'], airbendeer: ['airbender'], fists: ['fist'], carrying: ['carrying']};
const stem = w => w.length > 3 && !/ss$/.test(w) ? w.replace(/s$/, '') : w, STEMS = new Set([...NOISE].map(stem));
// Set codes like OP-11 or UE06ST are compared on their own, so their digits aren't mistaken for a volume number.
const tok = s => new Set(words(String(s ?? '').replace(/\b[A-Z]{2,5}-?\d{2}[A-Z]{0,2}\b/g, ' ')).flatMap(w => SAME[w] || [w]).map(stem).filter(w => !STEMS.has(w)));
// What kind of product it is. A box never matches a pack, and a pack never matches a case.
function form(s) {
  const t = ' ' + words(s).join(' ') + ' ', has = r => r.test(t);
  if (has(/ case /)) return 'case'; if (has(/ (elite trainer|etb) /)) return has(/ pokemon center /) ? 'pcetb' : 'etb'; if (has(/ display /) && has(/ (tin|bundle|deck|blister) /)) return 'display';
  if (has(/ booster bundle /) || has(/ bundle /)) return 'bundle'; if (has(/ (2|3) pack blister /) || has(/ blister /)) return 'blister'; if (has(/ (tin|tins) /)) return 'tin';
  if (has(/ (theme|starter|trial|champion|advance|advanced|commander|structure|special) deck /) || has(/ deck set /)) return 'deck';
  if (has(/ (booster|premium|jumpstart|collectors?|play|draft|set) (booster )?(box|display) /) || has(/ booster box| booster display /)) return has(/ collectors? /) ? 'cbox' : has(/ jumpstart /) ? 'jbox' : 'box';
  if (has(/ pack /) && !has(/ collection /)) return has(/ sleeved /) ? 'sleeved' : has(/ collectors? /) ? 'cpack' : 'pack'; return 'other';
}
const pno = s => { s = fold(s).split('/')[0].replace(/[^a-z0-9]/g, ''); const m = s.match(/^([a-z]*)0*(\d+)([a-z]*)$/); return m ? m[1] + m[2] + m[3] : s; };
const outOf = s => { const m = String(s || '').split('/')[1]; return m ? m.replace(/\D/g, '').replace(/^0+/, '') : ''; };
const SETS = [[/^151$/, 'scarlet violet 151'], [/^scarlet & violet$/i, 'scarlet violet base set'], [/^sword & shield$/i, 'sword shield base set'], [/^sun & moon$/i, 'sm base set'], [/^expedition base set$/i, 'expedition'], [/scarlet & violet black star promos/i, 'sv scarlet violet promo cards'], [/swsh black star promos/i, 'swsh sword shield promo cards'], [/^sm black star promos/i, 'sm promos'], [/^xy black star promos/i, 'xy promos'], [/mega evolution black star promos/i, 'me mega evolution promo'], [/^hgss black star promos/i, 'hgss promos'], [/^bw black star promos/i, 'black and white promos']];
function single(title) {
  const m = String(title).match(/^(.*?)\s*#\s*(\S+)\s*-\s*(.*)$/); if (!m) return null; let [, name, no, rest] = m;
  const cond = rest.search(/\s-\s(near mint|lightly|light played|moderately|heavily|damaged)/i), fin = cond < 0 ? '' : rest.slice(cond), stamp = (rest.match(/\[([^\]]+)\]/) || [])[1] || (/stamp|master ball|poke ?ball|peelable|cosmos|exclusive/i.test(fin) ? fin.split('/').slice(1).join(' ') : '');
  let set = (cond < 0 ? rest : rest.slice(0, cond)).replace(/\[[^\]]*\]/g, '').trim(); for (const [re, to] of SETS) if (re.test(set)) { set = to; break; }
  return {name, no, set, stamp: stamp.trim(), finish: /reverse holo/i.test(fin) && !stamp ? 'Reverse Holofoil' : /holofoil/i.test(fin) ? 'Holofoil' : /normal/i.test(fin) ? 'Normal' : '', vague: /unspecified/i.test(fin)};
}
// Set names carry a code in front ("SWSH07: Evolving Skies"). The code helps when the title has it too, and is ignored when it doesn't.
const groupCache = new WeakMap(), setWords = s => new Set(words(s).filter(w => !/^(the|and|of|sv\d*|swsh\d*|sm\d+|me\d*|xy|black|star|cards?)$/.test(w)));
function prep(groups) {
  if (groupCache.has(groups)) return groupCache.get(groups); const df = {}, rows = groups.map(g => { const m = g.name.match(/^([A-Za-z0-9-]{1,9}):\s*(.+)$/), name = m ? m[2] : g.name, t = tok(name); t.forEach(w => df[w] = (df[w] || 0) + 1); return {g, t, s: setWords(g.name), code: fold(m?.[1] || g.abbreviation).replace(/[^a-z0-9]/g, '')}; });
  const out = {rows, idf: w => Math.log(1 + groups.length / (df[w] || .5))}; groupCache.set(groups, out); return out;
}
// The sets an item could belong to, likeliest first.
function groupsFor(p, groups) {
  const link = p.mkt?.url && fromLink(p.mkt.url), text = link?.text || p.title, sg = !link && p.type === 'Single' && single(p.title), {rows, idf} = prep(groups), misc = rows.find(r => /^miscellaneous cards|^one piece promotion cards/i.test(r.g.name))?.g;
  if (sg) { const A = setWords(sg.set), best = rows.map(r => { let k = 0; A.forEach(w => { if (r.s.has(w)) k++; }); return [k / (A.size + r.s.size - k || 1), r.g]; }).filter(x => x[0] >= .4).sort((a, b) => b[0] - a[0]).slice(0, 1).map(x => x[1]); return misc && (sg.stamp || sg.vague) && !best.includes(misc) ? [...best, misc] : best; }
  const T = tok(text), codes = new Set(words(text)), joined = fold(text).replace(/[^a-z0-9 ]/g, '');
  const best = rows.map(r => { let hit = 0, all = 0; r.t.forEach(w => { const v = idf(w); all += v; if (T.has(w)) hit += v; }); const code = r.code.length > 2 && (codes.has(r.code) || joined.split(' ').includes(r.code)); return [all && hit / all >= .45 || code ? hit * (all ? hit / all : 0) + (code ? 6 : 0) : 0, r.g]; }).filter(x => x[0] > 1.5).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
  return misc && !best.includes(misc) ? [...best, misc] : best;
}

/* ---------- picking the listing ---------- */
const special = name => { const m = [...String(name).matchAll(/\(([^)]*)\)/g)].map(x => x[1]).filter(x => !/^(secret|secret rare|full art|alternate.*|alt art|holo|shiny|\d+|delta species|gold|rainbow.*|\d+ (full art|secret|secret rare))$/i.test(x)); return m.join(' '); };
const priceOf = (pr, finish) => { const has = k => pr?.[k] && (pr[k].marketPrice != null || pr[k].lowPrice != null); if (finish && has(finish)) return finish; if (finish === 'Reverse Holofoil') return ''; return ['Normal', 'Holofoil', 'Unlimited Holofoil', 'Unlimited', 'Foil', '1st Edition Holofoil', '1st Edition', 'Reverse Holofoil'].find(has) || ''; };
const row = (x, s) => ({c: x.c, g: x.g.groupId, i: x.p.productId, s, nm: x.p.name, gn: x.g.name, m: x.pr?.[s]?.marketPrice ?? null, l: x.pr?.[s]?.lowPrice ?? null});
// pool: [{c, g, products, prices: {productId: {finish: row}}}]. Gives the listing, how sure we are, and any other versions worth offering.
function choose(p, pool) {
  const all = pool.flatMap(b => b.products.map(x => ({c: b.c, g: b.g, p: x, pr: b.prices[x.productId], no: x.extendedData?.find(e => e.name === 'Number')?.value})));
  const id = p.mkt?.i || fromLink(p.mkt?.url)?.i, sg = p.type === 'Single' && single(p.title);
  if (id) { const x = all.find(y => y.p.productId === id); return x ? {...row(x, priceOf(x.pr, p.mkt.s || sg?.finish)), q: 1} : null; }
  if (sg) {
    const N = words(sg.name), k = pno(sg.no), tot = outOf(sg.no), home = pool[0]?.g, c = all.filter(x => x.no && pno(x.no) === k && N.every(w => words(x.p.name).includes(w)) && (x.g === home || !tot || !outOf(x.no) || outOf(x.no) === tot)); if (!c.length) return null;
    const want = words(sg.stamp.replace(/stamp(ed)?|reverse|holofoil/gi, ' ')).filter(w => w !== 'expansion'), exp = /expansion/i.test(sg.stamp);
    const fit = x => { const sp = special(x.p.name), S = words(sp); if (!sg.stamp) return (sp ? 0 : 1) + (x.g === home ? .5 : 0); if (!sp) return 0; return (exp ? /stamp/i.test(sp) ? 1 : 0 : want.length ? want.filter(w => S.includes(w)).length / want.length : 0) + (x.g === home ? .1 : 0); };
    c.sort((a, b) => fit(b) - fit(a)); const top = c[0], s = priceOf(top.pr, sg.finish), sure = fit(top) >= .9 && !(c[1] && fit(c[1]) > fit(top) - .05) && !!s && !(sg.vague && c.length > 1);
    return {...row(top, s), q: sure ? 1 : 0, a: c.filter(x => x !== top).slice(0, 4).map(x => row(x, priceOf(x.pr))).filter(x => x.m != null)};
  }
  const T = tok(p.title), f = form(p.title), numbers = [...T].filter(w => /^\d+$/.test(w) && w.length < 3);
  const c = all.filter(x => !x.no && !/^code card/i.test(x.p.name)).map(x => { const N = tok(x.p.name), G = tok(x.g.name), F = form(x.p.name); let hit = 0, extra = 0; T.forEach(w => { if (N.has(w)) hit++; else if (G.has(w)) hit += .9; }); N.forEach(w => { if (!T.has(w)) extra++; });
    let v = hit / Math.max(1, T.size) - .4 * extra / Math.max(1, N.size); if (F !== f) v -= f === 'other' || F === 'other' ? .12 : .6; if (/\bcase\b/i.test(x.p.name) && f !== 'case') v -= 1; if (numbers.some(w => !N.has(w) && !G.has(w))) v -= .3; if (!priceOf(x.pr)) v -= .08; return {...x, v}; }).filter(x => x.v >= .45).sort((a, b) => b.v - a.v);
  if (!c.length) return null; const top = c[0], s = priceOf(top.pr); return {...row(top, s), q: top.v >= .74 && !(c[1] && c[1].v > top.v - .04) && s ? 1 : 0, a: c.slice(1, 4).filter(x => x.v > top.v - .3).map(x => row(x, priceOf(x.pr))).filter(x => x.m != null)};
}

/* ---------- is our price right? ---------- */
const DEF = {mHigh: 20, mLow: 10, mGap: 3, mAim: 100};
// Cards end in whole dollars, small ones in quarters, sealed in .99, the way the store already prices.
const tidy = (v, p) => p.type === 'Single' ? v >= 5 ? Math.round(v) : Math.max(.25, Math.round(v * 4) / 4) : v >= 5 ? Math.max(1, Math.round(v)) - .01 : Math.max(.25, r2(v));
const agrees = (p, e) => e && (!p.mkt?.i || p.mkt.i === e.i) && !(p.mkt?.url && fromLink(p.mkt.url)?.i !== e.i);
// state: wait (approved, not sent yet), low, high, ok, kept, check (is it the same item?), none (no listing or no recent sales), skip.
function review(p, links, set = {}) {
  const s = {...DEF, ...set}, no = why(p); if (no) return {state: 'skip', why: no}; if (p.want) return {state: 'wait', e: links?.[p.id]};
  let e = links?.[p.id]; if (p.mkt?.i && !agrees(p, e)) e = p.mkt.m != null ? p.mkt : null; if (p.mkt?.url && !agrees(p, e)) return {state: 'none', why: e?.bad === p.mkt.url ? 'bad' : 'link'}; if (!e || !e.i) return {state: 'none', why: e ? 'nomatch' : 'soon'}; if (e.m == null) return {state: 'none', why: 'nosales', e};
  const wear = p.type === 'Single' && p.cond && p.cond !== 'NM' ? n(set[p.cond] ?? {LP: 85, MP: 70, HP: 50, DMG: 30}[p.cond]) / 100 : 1, ref = r2(e.m * wear), price = n(p.price), gap = r2(price - ref), pct = ref ? gap / ref * 100 : 0, to = r2(tidy(ref * s.mAim / 100, p)), out = {e, ref, wear, gap, pct, to}, far = Math.abs(gap) >= s.mGap;
  if (!price) return {...out, state: 'low'}; const off = far && Math.abs(to - price) > .004 && (pct > s.mHigh ? 'high' : pct < -s.mLow ? 'low' : ''); if (!off) return {...out, state: 'ok'};
  if (!p.mkt?.i && !p.mkt?.url && (!e.q || price > ref * 2.5 || price < ref * .4)) return {...out, state: 'check', off};
  if (p.mktKeep && Math.abs(e.m - p.mktKeep) <= p.mktKeep * .15) return {...out, state: 'kept', off}; return {...out, state: off};
}
return {why, catOf, fromLink, form, single, groupsFor, choose, review, tidy, DEF, custom};
})();
if (typeof module !== 'undefined') module.exports = Market;

// Two-way Shopify sync.
//   Shopify -> here: products, prices, website, register and connected-marketplace orders, refunds.
//   Here -> Shopify: prices someone approved, stock that arrived, trades and sales made outside Shopify, corrections, costs, and new items as drafts.
// Shopify stock is only ever nudged up or down by what changed here. It is never overwritten.
const API = '2026-10', TAG = 'dt-inventory';
const Q = {
shop: `query DtShop { shop { name currencyCode ianaTimezone } currentAppInstallation { accessScopes { handle } } locations(first: 20) { nodes { id name isActive } } }`,
location: `query DtLocation { location { id name } }`,
variants: `query DtVariants($after: String, $loc: ID!) { productVariants(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id createdAt title sku barcode price product { id title productType vendor tags status featuredMedia { preview { image { url(transform: {maxWidth: 160}) } } } } inventoryItem { id tracked unitCost { amount } inventoryLevel(locationId: $loc) { quantities(names: ["available"]) { name quantity } } } } } }`,
orders: `query DtOrders($after: String, $q: String!) { orders(first: 25, after: $after, query: $q, sortKey: UPDATED_AT) { pageInfo { hasNextPage endCursor } nodes { id name createdAt updatedAt processedAt test sourceName sourceIdentifier displayFinancialStatus app { name } netPaymentSet { shopMoney { amount } } currentTotalPriceSet { shopMoney { amount } } currentTotalTaxSet { shopMoney { amount } } lineItems(first: 100) { nodes { id name sku currentQuantity isGiftCard variant { id } discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } } } } refunds(first: 20) { refundLineItems(first: 50) { nodes { quantity restocked lineItem { id } } } } transactions(first: 20) { kind status gateway amountSet { shopMoney { amount } } fees { amount { amount } } } } } }`,
adjust: `mutation DtAdjust($input: InventoryAdjustQuantitiesInput!, $key: String!) { inventoryAdjustQuantities(input: $input) @idempotent(key: $key) { userErrors { field message } } }`,
cost: `mutation DtCost($id: ID!, $input: InventoryItemInput!) { inventoryItemUpdate(id: $id, input: $input) { userErrors { field message } } }`,
price: `mutation DtPrice($product: ID!, $variants: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $product, variants: $variants) { userErrors { field message } } }`,
create: `mutation DtCreate($input: ProductSetInput!) { productSet(input: $input, synchronous: true) { product { id variants(first: 1) { nodes { id inventoryItem { id } } } } userErrors { field message } } }`,
activate: `mutation DtActivate($item: ID!, $loc: ID!, $key: String!) { inventoryActivate(inventoryItemId: $item, locationId: $loc) @idempotent(key: $key) { userErrors { field message } } }`};
const num = gid => String(gid).split('/').pop(), amt = m => Core.n(m?.shopMoney?.amount);
const channelOf = o => { const s = [o.sourceName, o.app?.name].join(' ').toLowerCase(); return /\bpos\b|point of sale/.test(s) ? 'In store' : /tiktok/.test(s) ? 'TikTok Shop' : /ebay/.test(s) ? 'eBay' : /temu/.test(s) ? 'Temu' : /whatnot/.test(s) ? 'Whatnot' : /web|online store|shop/.test(s) ? 'Website' : o.app?.name || 'Website'; };
const payKind = g => /cash/i.test(g) ? 'cash' : /gift|store_?credit/i.test(g) ? 'credit' : 'card';
const plain = o => { const x = {}; for (const k in o) if (o[k] !== undefined && o[k] !== null && o[k] !== '') x[k] = o[k]; return x; };
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);

function saleFrom(o, byVariant) {
  const kept = {}; for (const r of o.refunds || []) for (const l of r.refundLineItems.nodes) if (!l.restocked) kept[l.lineItem.id] = (kept[l.lineItem.id] || 0) + l.quantity;
  // Units that really left: what's still on the order, plus anything refunded that never came back to the shelf.
  const lines = o.lineItems.nodes.filter(l => !l.isGiftCard).map(l => ({pid: byVariant.get(l.variant?.id) || undefined, desc: l.name, sku: l.sku || undefined, qty: l.currentQuantity + (kept[l.id] || 0), price: Core.r2(amt(l.discountedUnitPriceAfterAllDiscountsSet))}));
  const pay = {}, inStore = channelOf(o) === 'In store'; let fees = 0; for (const t of o.transactions || []) { if (t.status !== 'SUCCESS' || !['SALE', 'CAPTURE'].includes(t.kind)) continue; const k = inStore || payKind(t.gateway) === 'credit' ? payKind(t.gateway) : 'online'; pay[k] = Core.r2((pay[k] || 0) + amt(t.amountSet)); fees += Core.sum(t.fees || [], f => f.amount.amount); }
  const waiting = ['PENDING', 'AUTHORIZED'].includes(o.displayFinancialStatus), gross = waiting ? amt(o.currentTotalPriceSet) : amt(o.netPaymentSet);
  return plain({id: 'sh-' + num(o.id), shopify: true, date: localDay(o.processedAt || o.createdAt), channel: channelOf(o), name: o.name, ext: 'shopify:' + num(o.id), srcId: o.sourceIdentifier, lines: lines.map(plain), pay, payout: Core.r2(gross - amt(o.currentTotalTaxSet) - fees), fees: Core.r2(fees), createdAt: o.createdAt});
}
const localDay = iso => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(iso));

// Looks at the store and reports what a sync would find. Changes nothing, here or in Shopify.
async function checkShop(gql, now = () => new Date()) {
  const {shop, currentAppInstallation, locations} = await gql(Q.shop, {}), loc = (await gql(Q.location, {})).location, r = {check: true, shop: shop.name, currency: shop.currencyCode, timezone: shop.ianaTimezone, scopes: currentAppInstallation.accessScopes.map(s => s.handle), location: loc.name, locations: locations.nodes.filter(l => l.isActive).map(l => l.name), variants: 0, status: {}, units: 0, inStock: 0, negative: 0, untracked: 0, notAtLocation: 0, noSku: 0, repeatedSku: 0, noCost: 0, types: {}, orders: 0, channels: {}};
  const skus = new Map(); let after = null;
  do { const pg = (await gql(Q.variants, {after, loc: loc.id})).productVariants; for (const v of pg.nodes) { const q = v.inventoryItem.inventoryLevel?.quantities?.[0]?.quantity ?? null, st = v.product.status, ty = Parse.categorize(v.product.title).type || 'Other'; r.variants++; r.status[st] = (r.status[st] || 0) + 1; r.types[ty] = (r.types[ty] || 0) + 1; if (!v.inventoryItem.tracked) r.untracked++; else if (q == null) r.notAtLocation++; else if (q < 0) r.negative++; else if (q) { r.inStock++; r.units += q; } if (!v.inventoryItem.unitCost) r.noCost++; if (v.sku) skus.set(v.sku.toUpperCase(), (skus.get(v.sku.toUpperCase()) || 0) + 1); else r.noSku++; } after = pg.pageInfo.hasNextPage ? pg.pageInfo.endCursor : null; } while (after);
  r.repeatedSku = [...skus.values()].filter(x => x > 1).length;
  const o = (await gql(Q.orders, {after: null, q: "created_at:>='" + new Date(+now() - 14 * 864e5).toISOString() + "'"})).orders; r.orders = o.nodes.length; r.moreOrders = o.pageInfo.hasNextPage; for (const x of o.nodes) { const k = channelOf(x) + ' (' + (x.sourceName || '?') + ')'; r.channels[k] = (r.channels[k] || 0) + 1; }
  return r;
}

// Sales from before syncing began, a few pages at a time. Marked `past`: they count as sales, but the starting stock already left them out.
async function pastSales(gql, db, after = null, pages = 8, now = () => new Date()) {
  const state = await db.state(); if (!state.started_at) throw new Error('Sync with Shopify first'); const start = new Date(state.started_at), from = new Date(+now() - 60 * 864e5);
  const byVar = new Map((await db.links()).map(l => [l.variant_id, l.product_id])), recs = []; let more = true, seen = 0;
  while (more && pages--) { const pg = (await gql(Q.orders, {after, q: "created_at:>='" + from.toISOString() + "' AND created_at:<'" + start.toISOString() + "'"})).orders;
    for (const o of pg.nodes) { seen++; if (o.test || new Date(o.createdAt) >= start) continue; const s = {...saleFrom(o, byVar), past: true, updatedAt: now().toISOString()}; if ((s.lines || []).some(l => l.qty > 0)) recs.push({col: 'sales', id: s.id, doc: s}); }
    more = pg.pageInfo.hasNextPage; after = pg.pageInfo.endCursor; }
  if (recs.length) await db.putAll(recs); if (!more) await db.putAll([{col: 'settings', id: 'history', doc: {id: 'history', from: localDay(from), updatedAt: now().toISOString()}}]);
  return {saved: recs.length, seen, after: more ? after : null, done: !more};
}

async function runSync(gql, db, now = () => new Date()) {
  const oops = u => { if (u?.length) throw new Error(u.map(x => x.message).join('; ')); }, state = await db.state(), first = !state.started_at, began = now().toISOString();
  const loc = (await gql(Q.location, {})).location.id, D = await db.load(), links = new Map((await db.links()).map(l => [l.product_id, l])), byVar = new Map([...links.values()].map(l => [l.variant_id, l.product_id])), log = {items: 0, orders: 0, stock: 0, drafts: 0, costs: 0, prices: 0, followed: 0, problems: []};
  // Saves are collected and sent in batches: items before their links, so an interrupted first run simply picks up again.
  const recs = new Map(), newLinks = new Map(), flush = async () => { if (recs.size) { await db.putAll([...recs.values()]); recs.clear(); } if (newLinks.size) { await db.linkAll([...newLinks.values()]); newLinks.clear(); } };
  const put = async (c, id, doc) => { doc = plain({...doc, id}); if (canon(D[c][id]) === canon(doc)) return false; doc.updatedAt = now().toISOString(); D[c][id] = doc; recs.set(c + '/' + id, {col: c, id, doc}); return true; };
  const link = async l => { links.set(l.product_id, l); byVar.set(l.variant_id, l.product_id); await db.linkAll([l]); };

  // 1. The catalog.
  const seen = new Set(), onShopify = new Map(), count = Core.compute(D).stock, net0 = Core.localNet(D); let after = null, firstQty;
  const bySku = new Map(), byBar = new Map(); for (const p of Object.values(D.products)) { if (links.has(p.id)) continue; if (p.sku) bySku.set(String(p.sku).toUpperCase(), p); if (p.barcode) byBar.set(String(p.barcode), p); }
  do { const pg = (await gql(Q.variants, {after, loc})).productVariants;
    for (const v of pg.nodes) {
      seen.add(v.id); const q = v.inventoryItem.inventoryLevel?.quantities?.[0]?.quantity ?? null, tracked = v.inventoryItem.tracked, cost = v.inventoryItem.unitCost ? Core.n(v.inventoryItem.unitCost.amount) : null; let pid = byVar.get(v.id), ours = false;
      if (!pid) {
        const m = v.sku && bySku.get(v.sku.toUpperCase()) || v.barcode && byBar.get(v.barcode); pid = m ? m.id : 'sv-' + num(v.id); ours = (v.product.tags || []).includes(TAG) && !!m;
        if (m) { bySku.delete(String(m.sku).toUpperCase()); byBar.delete(String(m.barcode)); }
        else { const t = v.product.title + (v.title && v.title !== 'Default Title' ? ' - ' + v.title : ''), {note, ...c} = Parse.categorize([t, v.product.productType, (v.product.tags || []).join(' ')].join(' ')), ct = Parse.categorize(t); await put('products', pid, {...c, ...ct, note: undefined, notes: note, title: t, sku: v.sku || 'SH-' + num(v.id), barcode: v.barcode, cost, createdAt: began}); log.items++; }
        // The first time an item is linked, Shopify's count is taken as the truth. Drafts made by this app start from ours.
        if (!ours && tracked && q != null) { const diff = q - (count.get(pid)?.on || 0); if (diff) await put('adjusts', 'shop-open-' + num(v.id), {kind: 'opening', shopify: true, pid, qty: diff, cost: cost ?? undefined, date: localDay(began), why: 'Starting count from Shopify', createdAt: began}); }
        const l = {product_id: pid, variant_id: v.id, inventory_item_id: v.inventoryItem.id, pushed: ours ? 0 : net0[pid] || 0, seq: 0, pending: null, cost, gone: false}; links.set(pid, l); byVar.set(v.id, pid); newLinks.set(pid, l);
      }
      onShopify.set(pid, {q, tracked, v});
    } after = pg.pageInfo.hasNextPage ? pg.pageInfo.endCursor : null; } while (after);
  await flush();
  for (const l of links.values()) if (!seen.has(l.variant_id) !== !!l.gone) await link({...l, gone: !seen.has(l.variant_id)});

  // 2. Orders, from the moment syncing was first switched on. Earlier ones are already in Shopify's starting count.
  const start = first ? began : new Date(state.started_at).toISOString(), from = new Date(new Date(state.orders_at || start) - 120000).toISOString(); after = null; let top = state.orders_at || start;
  do { const pg = (await gql(Q.orders, {after, q: "updated_at:>='" + from + "' AND created_at:>='" + start + "'"})).orders;
    for (const o of pg.nodes) { if (o.updatedAt > top) top = o.updatedAt; if (o.test || new Date(o.createdAt) < new Date(start)) continue; const s = saleFrom(o, byVar);
      // Same order already typed in from a marketplace report? Shopify's copy replaces it.
      if (s.srcId) for (const x of Object.values(D.sales)) if (!x.shopify && x.ext && x.name === s.srcId) { delete D.sales[x.id]; await db.remove('sales', x.id); }
      const old = D.sales[s.id]; if (old?.updatedAt) s.updatedAt = old.updatedAt; if (await put('sales', s.id, s)) log.orders++; }
    after = pg.pageInfo.hasNextPage ? pg.pageInfo.endCursor : null; } while (after);
  await flush(); await db.setState({started_at: start, orders_at: top});

  // Costs are kept here and copied to Shopify: what was paid on average, or the cost typed on the item. Estimates stay here.
  const exact = p => { const c = p.costEst ? null : stock.get(p.id)?.avg ?? p.cost; return c == null || c === '' ? null : Core.r2(c); };
  // 3. New items, as drafts so nothing goes on the website until someone approves it.
  const net = Core.localNet(D), stock = Core.compute(D).stock;
  if (D.settings.main?.draft !== false) for (const p of Object.values(D.products)) {
    if (log.drafts >= 25) break; if (links.has(p.id) || p.noShop || !((net[p.id] || 0) > 0)) continue;
    try { const avg = exact(p), r = (await gql(Q.create, {input: {title: p.title + (p.type === 'Single' && p.cond ? ' [' + p.cond + ']' : ''), status: 'DRAFT', productType: p.type || undefined, vendor: p.game || undefined, tags: [TAG, p.game, p.lang, p.type].filter(Boolean), productOptions: [{name: 'Title', values: [{name: 'Default Title'}]}], variants: [{optionValues: [{optionName: 'Title', name: 'Default Title'}], price: Core.n(p.price).toFixed(2), sku: p.sku, inventoryItem: plain({tracked: true, cost: avg != null ? avg.toFixed(2) : null})}]}})).productSet; oops(r.userErrors);
      const v = r.product.variants.nodes[0]; await link({product_id: p.id, variant_id: v.id, inventory_item_id: v.inventoryItem.id, pushed: 0, seq: 0, pending: null, cost: avg != null ? Core.r2(avg) : null, gone: false}); onShopify.set(p.id, {q: null, tracked: true, v: null}); log.drafts++; }
    catch (e) { log.problems.push(p.title + ': ' + e.message); }
  }

  // 4. Stock changes made here. The target is written down before the call and each step has its own key, so a crash
  //    halfway is finished on the next run and never applied twice.
  const changed = new Map();
  for (let l of [...links.values()]) {
    const s = onShopify.get(l.product_id); if (l.gone || !s) continue; const p = D.products[l.product_id]; if (!p) continue; let q = s.q, settled = null;
    try {
      for (const want of [l.pending, net[l.product_id] || 0]) { if (want == null || want === l.pushed || !s.tracked) { if (want != null && want === l.pushed && l.pending != null) await link(l = {...l, pending: null}); continue; }
        await link(l = {...l, pending: want}); const key = 'dt-' + l.product_id + '-' + l.seq; if (q == null) { oops((await gql(Q.activate, {item: l.inventory_item_id, loc, key: key + '-on'})).inventoryActivate.userErrors); q = 0; }
        oops((await gql(Q.adjust, {key, input: {reason: 'correction', name: 'available', changes: [{inventoryItemId: l.inventory_item_id, locationId: loc, delta: want - l.pushed, changeFromQuantity: null}]}})).inventoryAdjustQuantities.userErrors); q += want - l.pushed; await link(l = {...l, pushed: want, pending: null, seq: l.seq + 1}); log.stock++; }
      const c = exact(p); if (c != null && (l.cost == null || Math.abs(c - Core.n(l.cost)) > .004) && log.costs < 60) { oops((await gql(Q.cost, {id: l.inventory_item_id, input: {cost: c.toFixed(2)}})).inventoryItemUpdate.userErrors); await link(l = {...l, cost: c}); log.costs++; }
      // An approved price goes out only if Shopify still has the price it was approved against. If someone changed it there first, theirs stands.
      if (p.want && s.v) { const cur = Core.n(s.v.price), to = Core.r2(Core.n(p.want.price)); if (!(to > 0) || Math.abs(cur - to) < .005) settled = {}; else if (p.want.from != null && Math.abs(cur - Core.n(p.want.from)) > .004) settled = {wantOff: {price: to, at: localDay(now().toISOString())}};
        else if (log.prices < 60) { oops((await gql(Q.price, {product: s.v.product.id, variants: [{id: l.variant_id, price: to.toFixed(2)}]})).productVariantsBulkUpdate.userErrors); s.v.price = to; log.prices++; settled = {}; } }
    } catch (e) { log.problems.push(p.title + ': ' + e.message); }
    // Shopify's count is the truth. If it still differs once everything from here has been sent, someone changed it there, so follow it.
    // Wait for the same difference twice in a row: a sale that lands in the middle of a sync evens itself out on the next one.
    let off = s.tracked && q != null && l.pending == null && l.pushed === (net[l.product_id] || 0) ? q - (stock.get(p.id)?.on || 0) : 0;
    if (off && p.shop?.off === off) { const at = now().toISOString(); await put('adjusts', 'shop-set-' + num(l.variant_id) + '-' + Date.parse(at), {kind: 'count', shopify: true, pid: p.id, qty: off, date: localDay(at), why: 'Changed in Shopify', createdAt: at}); log.followed++; off = 0; }
    // Prices belong to Shopify once an item is linked.
    const upd = {shop: plain({variant: num(l.variant_id), qty: s.tracked ? q : null, synced: true, off: off || undefined})}; if (s.v) { upd.price = Core.n(s.v.price) || p.price; upd.img = s.v.product.featuredMedia?.preview?.image?.url || p.img; if (!p.barcode && s.v.barcode) upd.barcode = s.v.barcode; if (s.v.createdAt) upd.listed = localDay(s.v.createdAt); if (settled) Object.assign(upd, {want: null}, settled); }
    if (canon(plain({...p, ...upd})) !== canon(p)) changed.set(p.id, upd);
  }
  // Read the items again and change only what Shopify owns, so a cost or location typed during this sync isn't lost.
  if (changed.size) { const fresh = (await db.load()).products; for (const [id, upd] of changed) if (fresh[id]) { const w = fresh[id].want; if ('want' in upd && w && canon(w) !== canon(D.products[id].want)) upd.want = {...w, from: upd.price}; await put('products', id, {...fresh[id], ...upd}); } }
  await flush(); log.linked = [...links.values()].filter(l => !l.gone).length; return log;
}
// Market prices, from TCGCSV's daily copy of TCGplayer. They ask that each file is fetched at most once a day, with a pause
// between files, so a day's round is done in slices and remembers where it got to. `get(path)` gives JSON, text, or null if missing.
const hash = s => { let h = 5381; for (const c of String(s)) h = (h * 33 ^ c.codePointAt(0)) >>> 0; return h.toString(36); };
async function runMarket(get, db, now = () => new Date(), budget = 70) {
  const D = await db.load(['products', 'settings']), T = now(), iso = T.toISOString(), day = localDay(iso), links = {...(D.settings.market?.links || {})}, before = canon(links), save = (id, doc) => db.putAll([{col: 'settings', id, doc: {...doc, id, updatedAt: now().toISOString()}}]);
  let job = {...(D.settings.marketJob || {})}; if (job.busy && T - new Date(job.busy) < 180000) return {busy: true};
  for (const id in links) if (!D.products[id]) delete links[id];
  const live = Object.values(D.products).filter(p => !Market.why(p) && (!p.shop || p.shop.qty > 0)), linkId = p => p.mkt?.i || Market.fromLink(p.mkt?.url)?.i, key = e => e.c + '/' + e.g;
  // A version someone picked by hand already says where its price is.
  for (const p of live) if (p.mkt?.i && links[p.id]?.i !== p.mkt.i) { const {c, g, i, s, nm, gn, m, l} = p.mkt; links[p.id] = plain({c, g, i, s, nm, gn, m, l, q: 1, t: hash(p.title)}); }
  const now1 = live.filter(p => p.mkt?.url && linkId(p) && links[p.id]?.i !== linkId(p) && links[p.id]?.bad !== p.mkt.url).map(p => p.id);
  let more = job.match?.length || job.groups?.length;
  if (!more && (!job.at || T - new Date(job.at) > 20 * 36e5) && (!job.checked || T - new Date(job.checked) > 50 * 6e4)) {
    const feed = String(await get('last-updated.txt') || '').trim(); job.checked = iso;
    if (feed && feed !== job.feed) { const need = live.filter(p => { const e = links[p.id]; return !e || e.t !== hash(p.title) && !linkId(p) || e.no && T - new Date(e.d) > 6 * 864e5; });
      job = {feed, at: iso, checked: iso, done: {}, match: need.sort((a, b) => Market.catOf(a) - Market.catOf(b) || (Market.single(a.title)?.set || '').localeCompare(Market.single(b.title)?.set || '')).map(p => p.id), groups: [...new Set(live.filter(p => links[p.id]?.i).map(p => key(links[p.id])))]}; more = true; }
  }
  if (!more && !now1.length) { if (canon(links) !== before) await save('market', {...D.settings.market, links}); if (job.checked === iso) await save('marketJob', job); return {idle: true, linked: Object.values(links).filter(e => e.i).length}; }
  await save('marketJob', {...job, busy: iso}); job.done ||= {}; job.match ||= []; job.groups ||= [];
  let used = 0, err = ''; const pull = async path => { used++; return get('tcgplayer/' + path); }, G = {}, B = {};
  const priced = (c, g, rows) => { const by = {}; for (const r of rows || []) (by[r.productId] ||= {})[r.subTypeName] = r; job.done[c + '/' + g] = 1;
    for (const e of Object.values(links)) { for (const x of [e, ...(e.a || [])]) { if (x.c !== c || x.g !== g) continue; const r = by[x.i]?.[x.s]; x.m = r?.marketPrice ?? null; x.l = r?.lowPrice ?? null; } if (e.c === c && e.g === g && e.m != null) mark(e); } return by; };
  const mark = e => { const h = (e.h || []).filter(x => x[0] !== day); h.push([day, e.m]); e.h = h.slice(-8); };
  const box = async (c, g) => B[c + '/' + g.groupId] ||= {c, g, products: (await pull(c + '/' + g.groupId + '/products'))?.results || [], prices: priced(c, g.groupId, (await pull(c + '/' + g.groupId + '/prices'))?.results)};
  try {
    for (const id of [...now1, ...job.match]) { if (used >= budget) break; const p = D.products[id];
      if (p && !Market.why(p)) { const via = p.mkt?.url && Market.fromLink(p.mkt.url), c = via?.c || Market.catOf(p), gs = c ? Market.groupsFor(p, G[c] ||= (await pull(c + '/groups'))?.results || []) : [], pool = []; for (const g of gs) pool.push(await box(c, g));
        const e = Market.choose(p, pool), old = links[id]; links[id] = e ? {...plain(e), q: e.q, t: hash(p.title), h: old?.i === e.i && old.h || []} : via ? {no: 1, bad: p.mkt.url, d: iso, t: hash(p.title)} : {no: 1, d: iso, t: hash(p.title)}; if (e?.m != null) mark(links[id]); }
      job.match = job.match.filter(x => x !== id); }
    if (!job.match.length) for (const k of [...job.groups]) { if (used >= budget) break; if (!job.done[k]) { const [c, g] = k.split('/').map(Number); priced(c, g, (await pull(k + '/prices'))?.results); } job.groups = job.groups.filter(x => x !== k); }
  } catch (e) { err = String(e.message || e).slice(0, 200); }
  const left = job.match.length + job.groups.length; if (!left) { job.done = {}; if (!err) job.finished = iso; } await save('market', {links, feed: job.feed, day: left ? D.settings.market?.day : day}); await save('marketJob', plain({...job, busy: null, err}));
  return {fetched: used, left, linked: Object.values(links).filter(e => e.i).length, unmatched: Object.values(links).filter(e => e.no).length, ...(err ? {error: err} : {})};
}
// Older sales back to a chosen day, kept as one total per day and sales channel so a whole year stays light on a phone.
// Works backwards in whole days. Every day is written complete, so running it again never counts anything twice.
const addDays = (d, k) => new Date(Date.parse(d + 'T00:00:00Z') + k * 864e5).toISOString().slice(0, 10);
async function olderSales(gql, db, {since, to = null, dry = false, first = null}, now = () => new Date(), budget = 60000) {
  if (!/^\d{4}-\d\d-\d\d$/.test(since)) throw new Error('Pick a start date');
  const t0 = Date.now(), state = await db.state(); if (!state.started_at) throw new Error('Sync with Shopify first'); const start = new Date(state.started_at);
  const scopes = (await gql(Q.shop, {})).currentAppInstallation.accessScopes.map(s => s.handle); if (!dry && !scopes.includes('read_all_orders')) return {needs: 'read_all_orders'};
  const D = await db.load(['sales', 'settings']), byVar = new Map((await db.links()).map(l => [l.variant_id, l.product_id])), r = {seen: 0, orders: 0, already: 0, received: 0, days: 0, saved: 0};
  let end = to || addDays(D.settings.history?.from || localDay(now()), 1); // the day after the last one to do
  while (end > since && Date.now() - t0 < budget) {
    const from = [addDays(end, -4), since].sort().pop(), got = new Map(), day = new Map(); let after = null;
    do { const pg = (await gql(Q.orders, {after, q: "processed_at:>='" + from + "T07:00:00Z' AND processed_at:<'" + end + "T08:00:00Z'"})).orders; for (const o of pg.nodes) got.set(o.id, o); after = pg.pageInfo.hasNextPage ? pg.pageInfo.endCursor : null; } while (after);
    for (const o of got.values()) { if (o.test || new Date(o.createdAt) >= start) continue; const s = saleFrom(o, byVar); if (s.date < from || s.date >= end) continue; r.seen++; if (!(s.lines || []).some(l => l.qty > 0)) continue;
      if (D.sales[s.id]) { r.already++; if (!dry) continue; } r.orders++; r.received = Core.r2(r.received + s.payout);
      if (!first || s.date < first) first = s.date;
      const id = 'shd-' + s.date + '-' + s.channel.toLowerCase().replace(/[^a-z0-9]+/g, '-'), x = day.get(id) || {id, shopify: true, past: true, date: s.date, channel: s.channel, orders: 0, payout: 0, fees: 0, pay: {}, items: new Map(), createdAt: s.createdAt};
      x.orders++; x.payout = Core.r2(x.payout + s.payout); x.fees = Core.r2(x.fees + Core.n(s.fees)); for (const k in s.pay || {}) x.pay[k] = Core.r2((x.pay[k] || 0) + s.pay[k]);
      for (const l of s.lines) { if (!(l.qty > 0)) continue; const k = l.pid || l.desc, y = x.items.get(k) || {pid: l.pid, desc: l.desc, qty: 0, sum: 0}; y.qty += l.qty; y.sum += l.qty * Core.n(l.price); x.items.set(k, y); }
      day.set(id, x); }
    const recs = [...day.values()].map(({items, ...x}) => ({col: 'sales', id: x.id, doc: {...x, name: x.orders === 1 ? '1 order' : x.orders + ' orders', lines: [...items.values()].map(y => plain({pid: y.pid, desc: y.desc, qty: y.qty, price: Core.r2(y.sum / y.qty)})), updatedAt: now().toISOString()}}));
    // A day that was done before may have a channel that's now empty. Clear it so nothing is left over.
    if (!dry) { for (const x of Object.values(D.sales)) if (x.id.startsWith('shd-') && x.date >= from && x.date < end && !day.has(x.id)) await db.remove('sales', x.id); if (recs.length) await db.putAll(recs); }
    r.saved += recs.length; r.days += Math.round((Date.parse(end) - Date.parse(from)) / 864e5); end = from;
  }
  const done = end <= since; if (done && !dry && first && first < (D.settings.history?.from || '9')) await db.putAll([{col: 'settings', id: 'history', doc: {id: 'history', from: first, updatedAt: now().toISOString()}}]);
  return {...r, to: done ? null : end, first, done, scopes: scopes.includes('read_all_orders')};
}

if (typeof module !== 'undefined') module.exports = {runSync, runMarket, olderSales, pastSales, checkShop, Q, saleFrom, channelOf};

if (typeof Deno !== 'undefined') {
  const env = k => Deno.env.get(k) || '', CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS'}, say = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {...CORS, 'Content-Type': 'application/json'}});
  const secret = () => { try { return JSON.parse(env('SUPABASE_SECRET_KEYS')).default; } catch { return env('SUPABASE_SERVICE_ROLE_KEY'); } }, sleep = ms => new Promise(r => setTimeout(r, ms));
  async function shopify() {
    const shop = env('SHOPIFY_SHOP').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^([^.]+)$/, '$1.myshopify.com'); if (!/^[a-z0-9-]+\.myshopify\.com$/i.test(shop)) throw new Error('SHOPIFY_SHOP should look like your-store.myshopify.com');
    const t = await fetch('https://' + shop + '/admin/oauth/access_token', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({grant_type: 'client_credentials', client_id: env('SHOPIFY_CLIENT_ID'), client_secret: env('SHOPIFY_CLIENT_SECRET')})}); if (!t.ok) throw new Error('Shopify refused the sign-in (' + t.status + '). Check the client ID and secret, and that the app is installed on the store.'); const {access_token} = await t.json();
    return async (query, variables) => { for (let i = 0; ; i++) { const r = await fetch('https://' + shop + '/admin/api/' + API + '/graphql.json', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': access_token}, body: JSON.stringify({query, variables})}), j = await r.json().catch(() => ({})); const slow = r.status === 429 || j.errors?.[0]?.extensions?.code === 'THROTTLED'; if (slow && i < 6) { await sleep(1500 * (i + 1)); continue; } if (!r.ok || j.errors) throw new Error('Shopify: ' + (j.errors?.[0]?.message || j.errors || r.status)); return j.data; } };
  }
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response('ok', {headers: CORS}); if (req.method !== 'POST') return say({error: 'POST only', version: 11}, 405);
    const {createClient} = await import('npm:@supabase/supabase-js@2'), sb = createClient(env('SUPABASE_URL'), secret(), {auth: {persistSession: false}}), ck = req.headers.get('x-cron-key');
    if (!(ck && (await sb.rpc('cron_ok', {k: ck})).data === true)) { const {data} = await sb.auth.getUser((req.headers.get('authorization') || '').replace(/^Bearer /i, '')), em = data?.user?.email?.toLowerCase(); const m = em && await sb.from('members').select('email').eq('email', em).maybeSingle(); if (!m?.data) return say({error: 'Sign in first'}, 401); }
    const body = await req.json().catch(() => ({})) || {}; if (body.check) { try { return say(await checkShop(await shopify())); } catch (e) { return say({error: String(e.message || e)}, 500); } }
    const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; }, t = new Date();
    const all = async (tb, sel, order, cols) => { const out = []; for (let i = 0; ; i += 1000) { let q = sb.from(tb).select(sel).range(i, i + 999); for (const o of order) q = q.order(o); if (tb === 'records') q = q.eq('deleted', false); if (cols) q = q.in('col', cols); const d = ok(await q); out.push(...d); if (d.length < 1000) return out; } };
    const db = {state: async () => ok(await sb.from('shopify_state').select('*').eq('id', 1).single()), setState: async s => ok(await sb.from('shopify_state').update(s).eq('id', 1)), links: () => all('shopify_links', '*', ['product_id']), linkAll: async a => { for (let i = 0; i < a.length; i += 200) ok(await sb.from('shopify_links').upsert(a.slice(i, i + 200))); }, putAll: async a => { for (let i = 0; i < a.length; i += 200) ok(await sb.from('records').upsert(a.slice(i, i + 200).map(r => ({...r, deleted: false})))); }, remove: async (col, id) => ok(await sb.from('records').upsert({col, id, doc: {}, deleted: true})),
      load: async cols => { const D = {products: {}, purchases: {}, sales: {}, adjusts: {}, supplies: {}, settings: {}}; for (const r of await all('records', 'col,id,doc', ['col', 'id'], cols)) D[r.col][r.id] = r.doc; return D; }};
    if (body.market) { const tcg = async path => { await sleep(100); const r = await fetch('https://tcgcsv.com/' + path, {headers: {'User-Agent': 'InventoryPricer/1.0'}}); if (r.status === 404) return null; if (!r.ok) throw new Error('Market prices: ' + r.status); return path.endsWith('.txt') ? r.text() : r.json(); }; try { return say(await runMarket(tcg, db)); } catch (e) { return say({error: String(e.message || e)}, 500); } }
    const got = ok(await sb.from('shopify_state').update({lock_until: new Date(+t + 300000).toISOString()}).eq('id', 1).or('lock_until.is.null,lock_until.lt.' + t.toISOString()).select()); if (!got.length) return say({message: 'A sync is already running'});
    if (body.older) { try { return say(await olderSales(await shopify(), db, body.older)); } catch (e) { return say({error: String(e.message || e)}, 500); } finally { await sb.from('shopify_state').update({lock_until: null}).eq('id', 1); } }
    if (body.past) { try { return say(await pastSales(await shopify(), db, body.after || null)); } catch (e) { return say({error: String(e.message || e)}, 500); } finally { await sb.from('shopify_state').update({lock_until: null}).eq('id', 1); } }
    try { const g = await runSync(await shopify(), db), bad = g.problems.length ? g.problems.length + ' item(s) had a problem. First: ' + g.problems[0] : null; if (ck) { const next = fetch(env('SUPABASE_URL') + '/functions/v1/shopify-sync', {method: 'POST', headers: {'Content-Type': 'application/json', 'x-cron-key': ck}, body: '{"market":true}'}).catch(() => {}); globalThis.EdgeRuntime?.waitUntil?.(next); } // market prices get their own run, so neither holds up the other
      ok(await sb.from('shopify_status').update({last_ok: new Date().toISOString(), last_error: bad, linked: g.linked}).eq('id', 1)); return say({...g, message: 'Synced: ' + g.orders + ' orders, ' + g.stock + ' stock changes sent, ' + g.followed + ' counts updated from Shopify, ' + g.items + ' new items from Shopify, ' + g.drafts + ' drafts added, ' + g.prices + ' prices changed'}); }
    catch (e) { await sb.from('shopify_status').update({last_error: String(e.message || e).slice(0, 400)}).eq('id', 1); return say({error: String(e.message || e)}, 500); } finally { await sb.from('shopify_state').update({lock_until: null}).eq('id', 1); }
  });
}
