// Screens: dashboard, inventory, items, supplies, labels, scanning, settings.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const money = v => (v < -.004 ? '−' : '') + '$' + Math.abs(v).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const money0 = v => (v < -.5 ? '−' : '') + '$' + Math.abs(Math.round(v)).toLocaleString('en-US');
const pad2 = x => String(x).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
const parseD = s => { if (!s) return null; const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const ddiff = (a, b) => Math.round((b - a) / 864e5);
const MONS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const short = s => { const d = typeof s === 'string' ? parseD(s) : s; return d ? MONS[d.getMonth()] + ' ' + d.getDate() + (d.getFullYear() !== today().getFullYear() ? ', ' + d.getFullYear() : '') : ''; };
const many = (k, w, p) => k.toLocaleString('en-US') + ' ' + (k === 1 ? w : p || w + 's');
const opts = (list, sel, first) => (first != null ? '<option value="">' + esc(first) + '</option>' : '') + list.map(x => '<option' + (x === sel ? ' selected' : '') + '>' + esc(x) + '</option>').join('');
const ls = (k, v) => { try { if (v === undefined) return localStorage.getItem('dt_' + k); localStorage.setItem('dt_' + k, v); } catch (e) { return null; } };
const SUPCATS = ['Shipping supplies', 'Packaging', 'Sleeves and cases', 'Labels and printing', 'Tools and equipment', 'Subscriptions and fees', 'Grading fees', 'Other'];
const CHANS = ['In store', 'Website', 'TikTok Shop', 'eBay', 'Temu', 'Whatnot', 'Other'];
const DEF = {cash: 65, trade: 75, LP: 85, MP: 70, HP: 50, DMG: 30, card: 2.7, stale: 60, ebay: 13.25, tiktok: 8, temu: 0, whatnot: 11, draft: true};
const S = () => ({...DEF, ...(D.settings.main || {})});

/* ---------- state ---------- */
let V = D, R = {stock: new Map(), sales: new Map()}, demo = false, empty = true, showSample = ls('sample') === '1';
let period = ls('period') || 'month', filter = 'stock', q = '', limit = 25, plimit = 25, slimit = 25, pfilter = 'all', schan = '', fGame = '', fType = '', fSort = '';
const PAGE = 25, vals = c => Object.values(V[c]), stockOf = id => R.stock.get(id) || {on: 0, order: 0, avg: null, value: 0, layers: [], sold: 0};
const costOf = p => { const a = stockOf(p.id).avg; return a != null ? a : p.cost != null ? n(p.cost) : null; };
const SAMPLE_MSG = 'That’s sample data. Add your own to get started.';

/* ---------- messages ---------- */
let tt = null, undoFn = null, noticeFn = null;
function toast(msg, undo, label) { $('#toastMsg').textContent = msg; undoFn = undo || null; $('#toastBtn').hidden = !undo; $('#toastBtn').textContent = label || 'Undo'; $('#toast').classList.add('on'); const top = $$('dialog[open]').pop(); (top || document.body).append($('#toast')); clearTimeout(tt); tt = setTimeout(() => $('#toast').classList.remove('on'), undo ? 8000 : 4500); }
$('#toastBtn').onclick = () => { undoFn?.(); undoFn = null; $('#toast').classList.remove('on'); };
document.addEventListener('close', () => { if ($('#toast').parentElement !== document.body) document.body.append($('#toast')); }, true);
function showNotice(msg, btn, fn) { $('#noticeMsg').textContent = msg; $('#noticeBtn').textContent = btn; noticeFn = fn; $('#notice').hidden = false; }
$('#noticeBtn').onclick = () => noticeFn?.();
const ask = (title, msg, yes) => new Promise(res => { $('#askTitle').textContent = title; $('#askMsg').textContent = msg; $('#askYes').textContent = yes || 'Continue'; let v = false; $('#askYes').onclick = () => { v = true; $('#askDlg').close(); }; $('#askNo').onclick = () => $('#askDlg').close(); $('#askDlg').onclose = () => res(v); $('#askDlg').showModal(); });
document.addEventListener('click', e => { if (e.target.closest('[data-close]')) e.target.closest('dialog').close(); });
// Enter in a one-line box shouldn't submit a long form by accident, and scanners press Enter for you.
$$('#invForm,#ctForm,#itemForm').forEach(f => f.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input')) e.preventDefault(); }));

/* ---------- periods ---------- */
const startOf = (d, p) => { d = new Date(d); d.setHours(0, 0, 0, 0); if (p === 'week') d.setDate(d.getDate() - d.getDay()); else if (p === 'month') d.setDate(1); else if (p === 'quarter') { d.setDate(1); d.setMonth(d.getMonth() - d.getMonth() % 3); } else if (p === 'year') d.setMonth(0, 1); return d; };
const addP = (d, p, k) => { d = new Date(d); if (p === 'day') d.setDate(d.getDate() + k); else if (p === 'week') d.setDate(d.getDate() + 7 * k); else if (p === 'month') d.setMonth(d.getMonth() + k); else if (p === 'quarter') d.setMonth(d.getMonth() + 3 * k); else d.setFullYear(d.getFullYear() + k); return d; };
const NAMES = {day: ['today', 'yesterday'], week: ['this week', 'last week'], month: ['this month', 'last month'], quarter: ['this quarter', 'last quarter'], year: ['this year', 'last year']};
const within = (a, b) => s => { const d = parseD(s); return d && d >= a && d < b; };
const gotDate = p => p.recvDate || p.date;
const ordersIn = s => s.orders || 1; // older sales are kept as one total per day and channel
function metrics(a, b) {
  const inR = within(a, b), sold = vals('sales').filter(s => inR(s.date)), c = sold.map(s => R.sales.get(s.id)).filter(Boolean);
  const rev = sum(c, x => x.received), cogs = sum(c, x => x.cogs), sup = sum(vals('supplies').filter(s => inR(s.date)), s => s.amount), dq = sum(c, x => x.dq);
  return {rev, cogs, sup, net: rev - cogs - sup, units: sum(c, x => x.units), orders: sum(sold, ordersIn), nocost: sum(sold, s => { const x = R.sales.get(s.id); return x?.unknown ? Math.min(ordersIn(s), sum((s.lines || []).filter((l, i) => x.lines[i].nc), l => l.qty)) : 0; }), murky: sum(c, x => sum(x.lines.filter(l => l.nc), l => l.received)) > .1 * rev, // too much sold without a cost to call the rest profit
   
    bought: sum(vals('purchases').filter(p => p.status !== 'cancelled' && inR(p.date)), p => landed(p).total), avg: dq ? sum(c, x => x.days) / dq : null, margin: rev > 0 ? (rev - cogs - sup) / rev : null};
}

/* ---------- dashboard ---------- */
function chg(cur, prev, low) { if (prev == null || cur == null) return ''; if (!prev) return cur ? '<i class="up">new vs ' + NAMES[period][1] + '</i>' : ''; const pct = (cur - prev) / Math.abs(prev) * 100, good = low ? pct < 0 : pct > 0; return '<i class="' + (Math.abs(pct) < .5 ? '' : good ? 'up' : 'down') + '">' + (pct >= 0 ? '▲ ' : '▼ ') + Math.abs(pct).toFixed(0) + '% vs ' + NAMES[period][1] + '</i>'; }
function renderHero() {
  $$('#periods button').forEach(b => b.setAttribute('aria-pressed', b.dataset.p === period));
  const s = startOf(today(), period), e = addP(s, period, 1), m = metrics(s, e), pm = metrics(addP(s, period, -1), s), owed = Core.creditOwed(V);
  $('#headline').textContent = m.murky ? money0(m.rev) + ' received ' + NAMES[period][0] : money0(m.net) + (m.net < 0 ? ' ' : ' net profit ') + NAMES[period][0];
  $('#sub').textContent = !m.orders ? 'No sales ' + NAMES[period][0] + ' yet.' : m.murky ? 'From ' + many(m.orders, 'sale') + '. Too many of the items sold have no cost yet to show your profit.' : 'You received ' + money(m.rev) + ' from ' + many(m.orders, 'sale') + '. Profit is that minus what the cards and product cost you and ' + money(m.sup) + ' of supplies and fees.';
  $('#kpis').innerHTML = [['Money received', money0(m.rev), chg(m.rev, pm.rev)], ['Units sold', m.units.toLocaleString('en-US'), chg(m.units, pm.units)], ['Profit margin', m.margin == null || m.murky ? '—' : (m.margin * 100).toFixed(0) + '%', ''], ['Avg days to sell', m.avg == null ? '—' : Math.round(m.avg), chg(m.avg, pm.avg, true)], ['Spent on inventory', money0(m.bought), ''], ['Store credit owed', owed < 0 ? '—' : money0(owed), owed < 0 ? '<i class="mute">More used than given here</i>' : '']]
    .map(x => '<div class="kpi"><span class="mute">' + x[0] + '</span><b class="num">' + x[1] + '</b>' + x[2] + '</div>').join('');
  $('#chartcap').textContent = NAMES[period][0]; drawPnl(m); renderMarkets(within(s, e)); renderSellers(s, e); renderCoupons(s, e); renderAcrylics();
}
function drawPnl(m) {
  const steps = [['Money received', m.rev, 'rev', many(m.orders, 'sale')], ['Cost of what sold', -m.cogs, 'out', 'Includes shipping and import taxes'], ['Supplies and fees', -m.sup, 'out', 'Mailers, sleeves, subscriptions']];
  if (!m.orders && !m.sup) { $('#pnl').innerHTML = '<p class="mute pnlempty">No sales or costs ' + NAMES[period][0] + ' yet.</p>'; return; }
  let run = 0; const bars = steps.map(([l, v, c, note]) => { const from = run; run += v; return {l, v, c, note, a: Math.min(from, run), b: Math.max(from, run)}; });
  bars.push({l: m.murky ? 'Left before missing costs' : m.net < 0 ? 'Loss' : 'Profit', v: m.net, c: m.net < 0 ? 'loss' : 'win', note: m.murky ? 'Not profit yet' : m.rev > 0 ? Math.round(m.net / m.rev * 100) + '% margin' : '', a: Math.min(0, m.net), b: Math.max(0, m.net), total: true});
  const lo = Math.min(0, ...bars.map(x => x.a)), hi = Math.max(1, ...bars.map(x => x.b)), pc = v => (v - lo) / (hi - lo) * 100;
  $('#pnl').innerHTML = (m.nocost ? '<button type="button" class="pnlwarn" data-goto="nocost">' + many(m.nocost, 'sale has', 'sales have') + ' an item with no cost, so profit may be too high. <u>Add costs</u></button>' : '')
    + bars.map(x => '<div class="pnrow' + (x.total ? ' tot' : '') + '"><span class="pl">' + esc(x.l) + (x.note ? '<small>' + esc(x.note) + '</small>' : '') + '</span><div class="ptrack"><i class="' + x.c + '" style="left:' + pc(x.a) + '%;width:' + Math.max(.6, pc(x.b) - pc(x.a)) + '%"></i></div><b class="num ' + x.c + '">' + money(x.v) + '</b></div>').join('');
}
const murky = m => (m.nc || 0) > .1 * m.rev;
const mcard = m => { const w = murky(m), g = !w && m.rev > .004 ? m.p / m.rev * 100 : null; return '<div class="mkt"><span class="mn">' + esc(m.name) + '</span><b class="num ' + (m.p < 0 && !w ? 'neg' : '') + '">' + money0(w ? m.rev : m.p) + '</b><span class="ml">' + (w ? 'received, needs costs' : 'profit') + (g == null ? '' : ' · ' + Math.round(g) + '% margin') + '</span><div class="bar"><i style="width:' + Math.min(100, Math.max(0, g || 0)) + '%"></i></div><dl><dt>Units</dt><dd class="num">' + m.k + '</dd><dt>Received</dt><dd class="num">' + money0(m.rev) + '</dd></dl></div>'; };
function renderMarkets(inR) {
  const by = new Map(), gm = new Map(), pay = {cash: 0, card: 0, credit: 0, trade: 0}, add = (map, k, c, l) => { const x = map.get(k) || {name: k, k: 0, rev: 0, p: 0}; x.k += n(l.qty); x.rev += c.received; x.p += c.profit; if (n(l.qty) > 0 && (!V.products[l.pid] || costOf(V.products[l.pid]) == null)) x.nc = (x.nc || 0) + c.received; map.set(k, x); };
  for (const s of vals('sales')) { if (!inR(s.date)) continue; const r = R.sales.get(s.id); if (!r) continue;
    for (const k in pay) pay[k] += n(s.pay?.[k]);
    (s.lines || []).forEach((l, i) => { add(by, s.channel || 'Other', r.lines[i], l); add(gm, V.products[l.pid]?.game || 'Everything else', r.lines[i], l); }); }
  const top = m => [...m.values()].sort((a, b) => [...m.values()].some(murky) ? b.rev - a.rev : b.p - a.p), ps = [['cash', pay.cash], ['card', pay.card], ['store credit', pay.credit], ['trade', pay.trade]].filter(x => x[1] > .004).map(x => money0(x[1]) + ' ' + x[0]);
  $('#mktcap').textContent = by.size ? ([...by.values()].some(murky) ? 'Profit shows once most of what sold has a cost.' : 'Profit here is before supplies.') + (ps.length ? ' Paid with: ' + ps.join(', ') + '.' : '') : 'No sales ' + NAMES[period][0] + ' yet.'; $('#mkts').innerHTML = top(by).map(mcard).join('');
  $('#gamecap').textContent = gm.size ? ([...gm.values()].some(murky) ? 'By game, most money received first.' : 'Profit by game, best first.') : 'No sales ' + NAMES[period][0] + ' yet.'; $('#gamelist').innerHTML = top(gm).map(mcard).join('');
}
// Best and slowest sellers for the chosen period. Slowest: still on the shelf, listed before the period began, fewest sold, most money sitting there.
let topBy = ls('topby') || 'units', lowN = 5;
function renderSellers(s, e) {
  const box = $('#sellers'); box.hidden = !vals('sales').length; if (box.hidden) return;
  const inR = within(s, e), m = new Map(), hist = V.settings.history?.from;
  for (const x of vals('sales')) { if (!inR(x.date)) continue; const r = R.sales.get(x.id); (x.lines || []).forEach((l, i) => { if (!V.products[l.pid]) return; const y = m.get(l.pid) || {k: 0, rev: 0, p: 0}; y.k += n(l.qty); y.rev += r.lines[i].received; y.p += r.lines[i].profit; m.set(l.pid, y); }); }
  const back = ymd(new Date(Math.min(Math.max(s, addP(today(), 'day', -90)), addP(today(), 'day', -30)))); // 90 days on the shelf is long enough to judge
  const row = (p, k, big, small) => '<li><b class="rk num">' + (k + 1) + '</b><button type="button" class="slk" data-edit="' + esc(p.id) + '">' + esc(p.title) + '<small>' + small + '</small></button><b class="num">' + big + '</b></li>';
  const top = [...m].filter(x => x[1].k > 0).sort((a, b) => topBy === 'units' ? b[1].k - a[1].k || b[1].rev - a[1].rev : b[1].rev - a[1].rev).slice(0, 5);
  $('#topList').innerHTML = top.map(([id, y], k) => row(V.products[id], k, topBy === 'units' ? y.k.toLocaleString('en-US') + ' sold' : money0(y.rev), (topBy === 'units' ? money0(y.rev) + ' received' : y.k.toLocaleString('en-US') + ' sold') + (costOf(V.products[id]) == null ? ', needs a cost' : ', ' + money0(y.p) + ' profit') + ' · ' + stockOf(id).on.toLocaleString('en-US') + ' left')).join('') || '<li class="mute">No sales ' + NAMES[period][0] + ' yet.</li>';
  const low = vals('products').filter(p => isSealed(p) && stockOf(p.id).on > 0 && n(p.price) > 0 && (p.listed || String(p.createdAt).slice(0, 10)) < back).sort((a, b) => (m.get(a.id)?.k || 0) - (m.get(b.id)?.k || 0) || shelfValue(b) - shelfValue(a)), lown = low.length; low.length = Math.min(lown, lowN); $('#lowMore').hidden = lown <= 5; $('#lowMore').textContent = lowN > 5 ? 'Show 5' : 'Show ' + Math.min(25, lown);
  $('#lowList').innerHTML = low.map((p, k) => row(p, k, money0(shelfValue(p)), (m.get(p.id)?.k || 0) + ' sold · ' + stockOf(p.id).on.toLocaleString('en-US') + ' in stock' + (stockOf(p.id).last ? ' · last sold ' + esc(short(stockOf(p.id).last)) : hist ? ' · none sold since ' + esc(short(hist)) : ''))).join('') || '<li class="mute">Nothing listed long enough to judge yet.</li>';
  $$('#topBy button').forEach(b => b.setAttribute('aria-pressed', b.dataset.t === topBy)); $('#sellcap').textContent = hist && ymd(s) < hist ? V.settings.history.tiktok ? 'Before ' + short(hist) + ', only TikTok sales are in the app.' : 'Sales before ' + short(hist) + ' aren\u2019t in the app.' : '';
}
$('#lowMore').onclick = () => { lowN = lowN > 5 ? 5 : 25; renderHero(); };
$('#topBy').onclick = e => { const t = e.target.closest('button')?.dataset.t; if (t) { topBy = t; ls('topby', t); renderHero(); } };
const ageOf = p => { const o = stockOf(p.id).oldest; return o ? Math.max(0, ddiff(parseD(o), today())) : 0; };
function renderHealth() {
  const st = vals('products').filter(p => stockOf(p.id).on > 0), T = S().stale, units = sum(st, p => stockOf(p.id).on), cap = sum(st, p => stockOf(p.id).value), gap = st.filter(p => costOf(p) == null).length, val = sum(st, p => stockOf(p.id).on * n(p.price));
  const stale = st.filter(p => ageOf(p) >= T).sort((a, b) => shelfValue(b) - shelfValue(a));
  $('#stats').innerHTML = [['Units in stock', units.toLocaleString('en-US'), ''], ['Money tied up' + (gap ? ', ' + many(gap, 'item') + ' not counted' : ''), money0(cap), ''], ['Value at your prices', money0(val), ''], ['Stale items', stale.length, 'hot']].map(x => '<div class="stat ' + (x[2] && x[1] ? x[2] : '') + '"><b class="num">' + x[1] + '</b><span>' + x[0] + '</span></div>').join('');
  const g = [[0, 30, '0–30 days', ''], [31, 60, '31–60 days', ''], [61, 90, '61–90 days', 'a'], [91, 180, '91–180 days', 'r'], [181, 1e9, '180+ days', 'r']].map(x => ({l: x[2], c: x[3], a: x[0], b: x[1], k: 0, v: 0}));
  for (const p of st) { const x = stockOf(p.id); for (const y of x.layers) { const a = Math.max(0, ddiff(parseD(y.date), today())), z = g.find(z => a >= z.a && a <= z.b); if (z) { z.k += y.q; z.v += y.q * (x.avg || 0); } } }
  const mx = Math.max(1, ...g.map(x => x.k)); $('#aging').innerHTML = g.map(x => '<div class="row"><span>' + x.l + '</span><div class="bar"><i class="' + x.c + '" style="width:' + x.k / mx * 100 + '%"></i></div><span class="v num"><b>' + x.k + '</b> · ' + money0(x.v) + '</span></div>').join('');
  $('#staleh').textContent = stale.length ? many(stale.length, 'item') + ' waiting ' + T + '+ days' : 'No stale items';
  $('#stalep').textContent = stale.length ? money0(sum(stale, shelfValue)) + ' at your prices is sitting in these. Consider a price drop, a bundle or a live stream.' : 'Nothing has waited longer than ' + T + ' days.';
  $('#stale').innerHTML = stale.slice(0, 6).map(p => '<li><span class="t">' + esc(p.title) + '<br><small class="mute">' + stockOf(p.id).on + ' in stock · ' + money0(shelfValue(p)) + ' at your price</small></span><span class="d num">' + ageOf(p) + 'd</span><button class="btn sm" type="button" data-edit="' + esc(p.id) + '">Open</button></li>').join('') + (stale.length > 6 ? '<li style="grid-template-columns:1fr"><button class="btn sm ghost" type="button" data-goto="stale">See all ' + stale.length + '</button></li>' : '');
}
function renderSupplies() {
  const s = startOf(today(), period), inR = within(s, addP(s, period, 1)), all = vals('supplies'), inP = all.filter(x => inR(x.date)), ys = startOf(today(), 'year');
  $('#supcap').textContent = 'Spent on supplies and fees ' + NAMES[period][0]; $('#suptotal').textContent = money(sum(inP, x => x.amount)); $('#supyear').textContent = period === 'year' ? '' : money(sum(all.filter(x => parseD(x.date) >= ys), x => x.amount)) + ' so far this year';
  const by = [...new Set(inP.map(x => x.category || 'Other'))].map(c => ({c, v: sum(inP.filter(x => (x.category || 'Other') === c), x => x.amount)})).sort((a, b) => b.v - a.v), mx = Math.max(1, ...by.map(x => x.v));
  $('#supcats').innerHTML = by.map(x => '<div class="row" style="grid-template-columns:minmax(0,10em) minmax(0,1fr) 5.5em"><span>' + esc(x.c) + '</span><div class="bar"><i style="width:' + x.v / mx * 100 + '%"></i></div><span class="v num">' + money0(x.v) + '</span></div>').join('') || '<p class="mute">Nothing logged ' + NAMES[period][0] + '.</p>';
  $('#suplist').innerHTML = all.sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 8).map(x => '<li><span class="dt mute num">' + esc(short(x.date)) + '</span><span><b style="font-weight:600">' + esc(x.desc) + '</b><br><small class="mute">' + esc(x.category || 'Other') + '</small></span><span class="num" style="font-weight:700">' + money(n(x.amount)) + '</span><button class="btn sm ghost" type="button" data-supedit="' + esc(x.id) + '">Edit</button></li>').join('') || '<li style="grid-template-columns:1fr"><div class="empty">Log mailers, sleeves and fees here so profit is real profit.</div></li>';
}

/* ---------- inventory ---------- */
const binOf = v => String(v || '').trim().toUpperCase();
const isSingle = p => p.type === 'Single' || p.type === 'Slab';
const subOf = p => [p.game, p.type, p.lang, p.num, p.type === 'Slab' ? [p.grader, p.grade].filter(Boolean).join(' ') : p.cond].filter(Boolean).join(' · ');
const pillsOf = p => p.type === 'Slab' && p.grade ? ' <span class="pill g slab">' + esc([p.grader, p.grade].filter(Boolean).join(' ')) + '</span>' : p.type === 'Single' && p.cond ? ' <span class="pill g">' + esc(p.cond) + '</span>' : '';
const isLow = p => p.low != null && stockOf(p.id).on <= n(p.low);
const shopOff = p => p.shop && p.shop.qty != null && p.shop.synced && stockOf(p.id).on !== p.shop.qty;
const FILTERS = [['stock', 'In stock', p => stockOf(p.id).on > 0], ['order', 'On order', p => stockOf(p.id).order > 0], ['low', 'Running low', isLow], ['stale', 'Stale', p => stockOf(p.id).on > 0 && ageOf(p) >= S().stale], ['noloc', 'No location', p => stockOf(p.id).on > 0 && !binOf(p.bin)], ['nocost', 'Needs cost', p => lacksCost(p)], ['short', 'Below zero', p => stockOf(p.id).on < 0], ['shop', 'Doesn’t match Shopify', shopOff], ['all', 'All', () => true]];
const search = (list, text) => { const w = text.toLowerCase().normalize('NFKC').split(/\s+/).filter(Boolean); return w.length ? list.filter(p => { const h = [p.title, p.sku, p.barcode, p.bin, p.game, p.type, p.lang, p.num, p.cond, p.grader, p.grade, p.cert, p.notes].join(' ').toLowerCase(); return w.every(x => h.includes(x)); }) : list; };
function currentList() {
  let list = search(vals('products').filter((FILTERS.find(f => f[0] === filter) || FILTERS[0])[2]), q); if (fGame) list = list.filter(p => p.game === fGame); if (fType) list = list.filter(p => p.type === fType);
  if (fSort) { const d = fSort === 'old' ? 1 : -1; return list.sort((a, b) => !a.listed - !b.listed || d * String(a.listed || '').localeCompare(b.listed || '') || String(a.title).localeCompare(b.title)); }
  return list.sort((a, b) => filter === 'nocost' ? byWeight(a, b) : filter === 'stale' ? shelfValue(b) - shelfValue(a) : String(b.createdAt || '').localeCompare(a.createdAt || '') || String(a.title).localeCompare(b.title));
}
function renderTable() {
  const ps = vals('products'); $('#filters').innerHTML = FILTERS.map(([k, l, f]) => { const c = ps.filter(f).length; return ['low', 'nocost', 'short', 'shop', 'order'].includes(k) && !c && filter !== k ? '' : '<button type="button" data-f="' + k + '" aria-pressed="' + (filter === k) + '">' + l + (k !== 'all' && c ? ' (' + c.toLocaleString('en-US') + ')' : '') + '</button>'; }).join('');
  $('#fGame').innerHTML = opts([...new Set(ps.map(p => p.game).filter(Boolean))].sort(), fGame, 'All games'); $('#fType').innerHTML = opts(Parse.TYPES.filter(t => ps.some(p => p.type === t)), fType, 'All types');
  const list = currentList(); $('#count').textContent = many(list.length, 'item') + (q.trim() ? ' matching “' + q.trim() + '”' : '') + ', ' + money0(sum(list, p => stockOf(p.id).value)) + ' at cost'; $('#printList').hidden = !list.length; $('#costsHere').hidden = filter !== 'nocost' || !list.length;
  if (!list.length) { $('#tbody').innerHTML = '<tr><td colspan="8"><div class="empty">' + (q.trim() ? 'No items match that search.' : filter === 'stock' ? 'Nothing in stock yet. Drop a supplier invoice on Incoming, or use “+ Add”.' : 'Nothing here.') + '</div></td></tr>'; $('#more').innerHTML = ''; return; }
  $('#tbody').innerHTML = list.slice(0, limit).map(p => { const x = stockOf(p.id), c = costOf(p), a = ageOf(p), T = S().stale, pr = n(p.price), mg = pr && c != null ? (pr - c) / pr * 100 : null;
    return '<tr><td><button class="sku" type="button" data-label="' + esc(p.id) + '" title="Barcode label">' + esc(p.sku) + '</button>' + (p.bin ? '<br><span class="bin">' + esc(p.bin) + '</span>' : filter === 'noloc' && !demo ? '<input class="setloc" data-setloc="' + esc(p.id) + '" list="bins" maxlength="14" placeholder="Location" aria-label="Location for ' + esc(p.title) + '" enterkeyhint="next">' : '') + '</td>'
      + '<td class="ttl">' + (p.photos?.length ? '<img class="tthumb" data-thumb="' + esc(p.photos[0]) + '" data-view="' + esc(p.id) + '" alt="">' : p.img ? '<img class="tthumb" src="' + esc(p.img) + '" alt="" loading="lazy">' : '') + esc(p.title) + pillsOf(p) + (isLow(p) ? ' <span class="pill g x">Low</span>' : '') + '<small>' + esc(subOf(p)) + '</small></td>'
      + '<td class="r num"><b class="' + (x.on < 0 ? 'neg' : '') + '">' + x.on + '</b>' + (x.order ? '<small class="mute">+' + x.order + ' coming</small>' : '') + (shopOff(p) ? '<small class="owe">Shopify has ' + p.shop.qty + '</small>' : '') + '</td>'
      + '<td class="r num" data-l="Cost">' + (c == null ? '<span class="pill warn">Needs cost</span>' : money(c) + (p.costEst ? '<small class="mute">Estimated</small>' : '')) + '</td><td class="r num" data-l="Price">' + (pr ? money(pr) : '<span class="mute">—</span>') + '</td><td class="r num">' + (mg == null ? '' : '<span class="' + (mg >= 0 ? 'pos' : 'neg') + '">' + Math.round(mg) + '%</span>') + '</td>'
      + '<td>' + (x.on > 0 ? '<span class="pill ' + (a >= T ? 'x' : a >= T * .66 ? 'o' : '') + '">' + many(a, 'day') + '</span>' : '') + (p.listed ? '<small class="mute listed">Listed ' + esc(short(p.listed)) + '</small>' : '') + (x.last ? '<small class="mute listed">Last sold ' + esc(short(x.last)) + '</small>' : '') + '</td><td><div class="racts">' + (x.on > 0 ? '<button class="btn sm" type="button" data-sell="' + esc(p.id) + '">Sell</button>' : '') + '<button class="btn sm ghost" type="button" data-edit="' + esc(p.id) + '">Edit</button></div></td></tr>'; }).join('');
  fillThumbs($('#tbody')); $('#more').innerHTML = list.length > limit ? '<button class="btn" type="button" data-more="inv">Show ' + Math.min(PAGE, list.length - limit) + ' more</button>' : '';
}
async function setLoc(el, next) { const p = D.products[el.dataset.setloc], v = binOf(el.value); if (!p || !v) return; const k = $$('.setloc').indexOf(el); const undo = await commit([['products', p.id, {...p, bin: v}]]); if (next) $$('.setloc')[k]?.focus(); toast(p.title + ' is in ' + v, undo); }
document.addEventListener('change', e => { if (e.target.matches('.setloc')) setLoc(e.target, true); });

/* ---------- photo strips (shared by items and invoices) ---------- */
const CAM = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const coarse = matchMedia('(pointer: coarse)').matches;
let pickFor = null; const pickPhotos = (cam, fn) => { pickFor = fn; (cam ? $('#pickCam') : $('#pickImg')).click(); };
['#pickCam', '#pickImg'].forEach(s => $(s).onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) pickFor?.(f); });
async function savePhotos(files) { const ids = []; let bad = 0; for (const f of files) { try { ids.push(await storePhoto(f)); } catch (e) { bad++; } } if (bad) toast(many(bad, 'photo') + ' couldn’t be read. Try JPG or PNG.'); return ids; }
function strip(el, get, set, files) {
  const draw = () => { el.innerHTML = get().map((id, k) => '<div class="ph"><img data-thumb="' + esc(id) + '" data-k="' + k + '" alt="Photo ' + (k + 1) + '"><button type="button" class="phdel" data-d="' + esc(id) + '" aria-label="Remove photo">×</button></div>').join('') + (files ? files().map((f, k) => '<button type="button" class="btn sm" data-file="' + k + '">Open ' + esc(f.name) + '</button>').join('') : '') + (coarse ? '<button type="button" class="phadd" data-add="cam">' + CAM + 'Camera</button>' : '') + '<button type="button" class="phadd" data-add="lib">' + (coarse ? '' : CAM) + (coarse ? 'Library' : 'Add photos') + '</button>'; fillThumbs(el); };
  const add = async f => { const ids = await savePhotos(f); set([...get(), ...ids]); draw(); };
  el.onclick = async e => { const b = e.target.closest('button,img'); if (!b) return; if (b.dataset.add) pickPhotos(b.dataset.add === 'cam', add); else if (b.dataset.d) { set(get().filter(x => x !== b.dataset.d)); draw(); } else if (b.dataset.k) viewPhotos(get(), +b.dataset.k);
    else if (b.dataset.file) { const f = files()[+b.dataset.file], w = window.open('', '_blank'), x = await getMedia('file:' + f.id); if (!x) { w?.close(); toast('That file isn’t on this device yet'); return; } const safe = /^(application\/pdf|image\/(png|jpe?g|webp|gif))$/.test(x.type), u = URL.createObjectURL(x); if (safe && w) w.location = u; else { w?.close(); const a = document.createElement('a'); a.href = u; a.download = f.name; a.click(); } } };
  const dlg = el.closest('dialog'); dlg.ondragover = e => { if ([...e.dataTransfer.types].includes('Files')) e.preventDefault(); }; dlg.ondrop = e => { const f = [...e.dataTransfer.files].filter(x => /^image\//.test(x.type)); if (e.defaultPrevented) return; e.preventDefault(); if (f.length) add(f); }; dlg.onpaste = e => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } };
  draw(); return draw;
}
let pvList = [], pvAt = 0, pvUrl = null;
async function showPv() { const b = await getMedia('photo:' + pvList[pvAt]); if (pvUrl) URL.revokeObjectURL(pvUrl); pvUrl = b ? URL.createObjectURL(b) : null; $('#pv').src = pvUrl || await thumbUrl(pvList[pvAt]); $('#pvCount').textContent = pvList.length > 1 ? 'Photo ' + (pvAt + 1) + ' of ' + pvList.length : ''; $('#pvPrev').hidden = $('#pvNext').hidden = pvList.length < 2; }
function viewPhotos(list, at) { if (!list?.length) return; pvList = list; pvAt = at || 0; showPv(); $('#photoDlg').showModal(); }
$('#pvPrev').onclick = () => { pvAt = (pvAt - 1 + pvList.length) % pvList.length; showPv(); }; $('#pvNext').onclick = () => { pvAt = (pvAt + 1) % pvList.length; showPv(); };

/* ---------- item form ---------- */
// Short random SKUs, so two people adding items at once can't both get the same number. No 0/O or 1/I to misread.
const newSku = () => { const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', used = new Set(Object.values(D.products).map(p => p.sku)); let s; do { s = 'DT-' + Array.from(crypto.getRandomValues(new Uint8Array(5)), b => A[b % A.length]).join(''); } while (used.has(s)); return s; };
const newProduct = o => ({id: uid(), sku: newSku(), createdAt: nowISO(), ...o});
let editing = null, dlgPhotos = [], touchedCat = false;
$('#f_game').innerHTML = opts([...Parse.GAMES, 'Other'], '', 'Not set'); $('#f_type').innerHTML = opts(Parse.TYPES, '', 'Not set'); $('#f_lang').innerHTML = opts(Parse.LANGS, '', 'Not set'); $('#f_cond').innerHTML = opts(Parse.CONDS, '', 'Not set');
const showTypeFields = () => { const t = $('#f_type').value; $('#w_num').hidden = !(t === 'Single' || t === 'Slab'); $('#w_cond').hidden = t !== 'Single'; ['#w_grader', '#w_grade', '#w_cert'].forEach(s => $(s).hidden = t !== 'Slab'); };
const FF = {title: 'title', game: 'game', type: 'type', lang: 'lang', num: 'num', cond: 'cond', grader: 'grader', grade: 'grade', cert: 'cert', bin: 'bin', sku: 'sku', barcode: 'barcode', notes: 'notes', price: 'price', cost: 'cost', low: 'low'};
function openItem(p) {
  editing = p || null; touchedCat = !!p; $('#itemTitle').textContent = p ? 'Edit item' : 'Item on the shelf'; for (const k in FF) $('#f_' + k).value = p?.[FF[k]] ?? ''; if (!p) $('#f_sku').value = newSku();
  $('#w_open').hidden = !!p; $('#f_open').value = p ? '' : 1; $('#delItem').hidden = $('#labelFromItem').hidden = !p; $('#f_stock').hidden = !p; dlgPhotos = [...(p?.photos || [])]; strip($('#f_photos'), () => dlgPhotos, v => dlgPhotos = v); showTypeFields();
  const x = p && stockOf(p.id), known = p && x.avg != null && hist(p.id).some(h => h.q > 0 && h.cost); $('#f_costL').textContent = known ? 'Cost if unknown' : 'Cost each';
  if (p) { $('#f_stockMsg').innerHTML = '<b>' + x.on + ' in stock</b>' + (x.order ? ', ' + x.order + ' on the way' : '') + (x.avg != null ? '. They cost ' + money(x.avg) + ' each on average, ' + money(x.value) + ' in all.' : '. No cost recorded yet.') + (shopOff(p) ? ' Shopify says ' + p.shop.qty + '.' : p.shop ? ' Linked to Shopify.' : '') + (p.listed ? ' Added to Shopify ' + esc(short(p.listed)) + '.' : '');
    $('#f_hist').innerHTML = hist(p.id).slice(0, 12).map(h => '<li><span>' + esc(short(h.date)) + ' · ' + esc(h.t) + '</span><b class="num ' + (h.q < 0 ? '' : 'pos') + '">' + (h.q > 0 ? '+' : h.q < 0 ? '−' : '') + Math.abs(h.q) + (h.m != null ? ' · ' + money(h.m) + ' each' : '') + '</b></li>').join('') || '<li class="mute">Nothing yet</li>'; }
  $('#itemDlg').showModal(); if (!p) setTimeout(() => $('#f_title').focus(), 30);
}
function hist(id) {
  const out = []; for (const p of vals('purchases')) { const L = landed(p); (p.lines || []).forEach((l, i) => { if (l.pid !== id) return; const g = Core.gotUnits(p, l); if (g) out.push({date: gotDate(p), t: 'Bought from ' + (p.supplier || 'a customer'), q: g, m: L.lines[i].each, cost: true}); }); }
  for (const s of vals('sales')) for (const l of s.lines || []) if (l.pid === id && n(l.qty)) out.push({date: s.date, t: 'Sold, ' + (s.channel || 'other'), q: -n(l.qty), m: n(l.price)});
  for (const a of vals('adjusts')) { if (a.kind === 'break') { if (a.from === id) out.push({date: a.date, t: 'Opened into ' + (V.products[a.to]?.title || 'something else'), q: -n(a.qty)}); if (a.to === id) out.push({date: a.date, t: 'From opening ' + (V.products[a.from]?.title || 'something'), q: n(a.toQty), cost: true}); } else if (a.pid === id) out.push({date: a.date, t: a.why || (a.kind === 'opening' ? 'Starting count' : 'Count corrected'), q: n(a.qty), cost: a.cost != null && !a.shopify}); }
  return out.sort((a, b) => String(b.date).localeCompare(a.date));
}
$('#f_type').onchange = () => { touchedCat = true; showTypeFields(); }; $('#f_game').onchange = $('#f_lang').onchange = () => touchedCat = true;
$('#f_title').oninput = () => { if (touchedCat) return; const c = Parse.categorize($('#f_title').value); for (const k of ['game', 'type', 'lang', 'num', 'cond', 'grader', 'grade', 'cert']) $('#f_' + k).value = c[k] || ''; showTypeFields(); };
$('#itemForm').onsubmit = async e => {
  e.preventDefault(); const prev = editing; if (prev?.sample) { $('#itemDlg').close(); toast(SAMPLE_MSG); return; }
  const o = {...(prev || newProduct({}))}, num = new Set(['price', 'cost', 'low']); for (const k in FF) { const v = $('#f_' + k).value.trim(); o[FF[k]] = v === '' ? null : num.has(k) ? n(v) : v; }
  if (n(o.cost) !== n(prev?.cost)) o.costEst = null; o.sku = o.sku.toUpperCase(); o.bin = binOf(o.bin); o.photos = dlgPhotos; const clash = Object.values(D.products).find(p => p.id !== o.id && p.sku === o.sku); if (clash) { toast('“' + clash.title + '” already uses SKU ' + o.sku); return; }
  if (/[^\x20-\x7e]/.test(o.sku)) { toast('A SKU can only use plain letters, numbers and dashes'); return; }
  // Shopify holds the price of anything linked to it, so a new one is sent there rather than kept here.
  if (prev?.shop && n(o.price) > 0 && n(o.price) !== n(prev.price)) { o.want = {price: r2(n(o.price)), from: n(prev.price), at: nowISO()}; o.price = prev.price; o.wantOff = null; }
  const ops = [['products', o.id, o]], q0 = prev ? 0 : Math.round(n($('#f_open').value)); if (q0 > 0) ops.push(['adjusts', uid(), {kind: 'opening', pid: o.id, qty: q0, cost: o.cost, date: ymd(today()), createdAt: nowISO()}]);
  $('#itemDlg').close(); const undo = await commit(ops); toast(prev ? 'Saved' : 'Added ' + o.sku, undo);
};
$('#delItem').onclick = async () => { const p = editing; if (p.sample) { $('#itemDlg').close(); toast(SAMPLE_MSG); return; } if (hist(p.id).some(h => !/^Starting count/.test(h.t))) { toast('This item has purchases or sales, so deleting it would break your history. Set its count to 0 instead.'); return; }
  $('#itemDlg').close(); const undo = await commit([['products', p.id, null], ...Object.values(D.adjusts).filter(a => a.pid === p.id).map(a => ['adjusts', a.id, null])]); toast('Deleted ' + p.title, undo); };
$('#labelFromItem').onclick = () => { $('#itemDlg').close(); openLabel(editing); };
$('#cntBtn').onclick = () => { $('#cntNow').textContent = 'The app thinks there are ' + stockOf(editing.id).on + '.'; $('#c_qty').value = stockOf(editing.id).on; $('#cntDlg').showModal(); $('#c_qty').select(); };
$('#cntForm').onsubmit = async e => { e.preventDefault(); const p = editing, dq = Math.round(n($('#c_qty').value)) - stockOf(p.id).on; $('#cntDlg').close(); $('#itemDlg').close(); if (p.sample) { toast(SAMPLE_MSG); return; } if (!dq) { toast('No change'); return; }
  const undo = await commit([['adjusts', uid(), {kind: 'count', pid: p.id, qty: dq, why: $('#c_why').value, date: ymd(today()), createdAt: nowISO()}]]); toast('Count set to ' + stockOf(p.id).on, undo); };

/* ---------- a search box that finds stock ---------- */
function finder(input, res, pick, o = {}) {
  let hits = []; const draw = () => { const t = input.value.trim(); hits = t ? search(Object.values(V.products), t).filter(o.filter || (() => true)).sort((a, b) => (stockOf(b.id).on > 0) - (stockOf(a.id).on > 0)).slice(0, 7) : [];
    res.innerHTML = hits.map((p, i) => '<button type="button" data-i="' + i + '"><span>' + esc(p.title) + pillsOf(p) + '<small>' + esc(p.sku) + ' · ' + stockOf(p.id).on + ' in stock' + (p.price ? ' · ' + money(n(p.price)) : '') + '</small></span></button>').join(''); };
  const choose = p => { res.innerHTML = ''; pick(p); };
  input.oninput = () => { o.typed?.(); draw(); }; input.onfocus = draw;
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); const c = byCode(input.value); if (c) choose(c); else if (hits.length === 1) choose(hits[0]); } };
  res.onclick = e => { const b = e.target.closest('[data-i]'); if (b) choose(hits[+b.dataset.i]); };
}
const byCode = raw => { const v = String(raw).trim().toUpperCase(); return v ? Object.values(V.products).find(p => String(p.sku).toUpperCase() === v || p.barcode && String(p.barcode) === v) : null; };

/* ---------- open a case into boxes ---------- */
let brkTo = null; const brkOut = () => $('#b_out').textContent = (Math.round(n($('#b_qty').value)) * Math.round(n($('#b_per').value)) || 0) + ' units';
$('#b_qty').oninput = $('#b_per').oninput = brkOut;
$('#brkBtn').onclick = () => { const p = editing; brkTo = null; $('#brkFrom').textContent = p.title + ' (' + stockOf(p.id).on + ' in stock)'; $('#b_qty').value = 1; $('#b_per').value = p.per || ''; const last = vals('adjusts').filter(a => a.kind === 'break' && a.from === p.id).pop(); const to = last && V.products[last.to]; if (to) { brkTo = to; $('#b_per').value = n(last.toQty) / n(last.qty); }
  $('#b_find').value = to?.title || p.title.replace(/\s*\bcase\b/i, '').replace(/(booster )?box/i, m => p.type === 'Booster box' ? 'Booster Pack' : m); brkOut(); finder($('#b_find'), $('#b_res'), x => { brkTo = x; $('#b_find').value = x.title; }, {filter: x => x.id !== p.id, typed: () => brkTo = null}); $('#brkDlg').showModal(); };
$('#brkForm').onsubmit = async e => { e.preventDefault(); const p = editing, k = Math.round(n($('#b_qty').value)), per = Math.round(n($('#b_per').value)), name = $('#b_find').value.trim(); if (p.sample) { toast(SAMPLE_MSG); return; }
  if (k > stockOf(p.id).on) { toast('There ' + (stockOf(p.id).on === 1 ? 'is' : 'are') + ' only ' + stockOf(p.id).on + ' in stock'); return; } const ops = []; let to = brkTo || Object.values(D.products).find(x => x.id !== p.id && x.title.toLowerCase() === name.toLowerCase()); if (!to) { to = newProduct({title: name, ...Parse.categorize(name, {lang: p.lang})}); if (!to.game) to.game = p.game; delete to.note; ops.push(['products', to.id, to]); }
  if (to.id === p.id) { toast('Pick a different item for what it becomes'); return; }
  ops.push(['adjusts', uid(), {kind: 'break', from: p.id, to: to.id, qty: k, toQty: k * per, date: ymd(today()), createdAt: nowISO()}]); $('#brkDlg').close(); $('#itemDlg').close(); const undo = await commit(ops); toast('Opened ' + k + ' into ' + k * per + ' × ' + to.title, undo); };

/* ---------- supplies ---------- */
let supEditing = null; $('#s_cat').innerHTML = opts(SUPCATS);
function openSupply(s) { supEditing = s || null; $('#supTitle').textContent = s ? 'Edit supply cost' : 'Supply cost'; $('#s_desc').value = s?.desc || ''; $('#s_cat').value = s?.category || SUPCATS[0]; $('#s_date').value = s?.date || ymd(today()); $('#s_amt').value = s?.amount ?? ''; $('#delSup').hidden = !s; $('#supDlg').showModal(); }
$('#supForm').onsubmit = async e => { e.preventDefault(); $('#supDlg').close(); if (supEditing?.sample) { toast(SAMPLE_MSG); return; } const undo = await commit([['supplies', supEditing?.id || uid(), {createdAt: nowISO(), ...supEditing, desc: $('#s_desc').value.trim(), category: $('#s_cat').value, date: $('#s_date').value, amount: r2(n($('#s_amt').value))}]]); toast('Saved', undo); };
$('#delSup').onclick = async () => { $('#supDlg').close(); if (supEditing.sample) { toast(SAMPLE_MSG); return; } toast('Deleted ' + supEditing.desc, await commit([['supplies', supEditing.id, null]])); };

/* ---------- labels ---------- */
let lblItem = null;
function labelMarkup(p) {
  const W = 450, H = 250, bin = binOf(p.bin).slice(0, 8), t = String(p.title || ''), max = bin ? 26 - bin.length : 34, title = t.length > max ? t.slice(0, max - 1) + '…' : t, sub = [p.lang, p.num, p.type === 'Slab' ? [p.grader, p.grade].filter(Boolean).join(' ') : p.cond, p.price ? '$' + n(p.price).toFixed(2) : ''].filter(Boolean).join(' · ');
  let bars; try { bars = barcodeBars(p.sku, 10, 70, W - 20, 120); } catch (e) { bars = ''; } const bw = 26 + bin.length * 22, x = bin ? 16 : W / 2, an = bin ? 'start' : 'middle', F = 'font-family="Figtree, Arial, sans-serif"';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '"><rect width="' + W + '" height="' + H + '" fill="#fff"/>' + (bin ? '<rect x="' + (W - 12 - bw) + '" y="8" width="' + bw + '" height="54" rx="8" fill="#000"/><text x="' + (W - 12 - bw / 2) + '" y="48" text-anchor="middle" ' + F + ' font-size="38" font-weight="800" fill="#fff">' + esc(bin) + '</text>' : '')
    + '<text x="' + x + '" y="34" text-anchor="' + an + '" ' + F + ' font-size="24" font-weight="700" fill="#000">' + esc(title) + '</text><text x="' + x + '" y="58" text-anchor="' + an + '" ' + F + ' font-size="17" fill="#333">' + esc(sub) + '</text>' + bars + '<text x="' + W / 2 + '" y="226" text-anchor="middle" ' + F + ' font-size="26" font-weight="700" letter-spacing="2" fill="#000">' + esc(p.sku) + '</text></svg>';
}
function openLabel(p) { if (!p) return; lblItem = p; $('#lblPrev').innerHTML = labelMarkup(p); $('#lblQty').value = 1; $('#lblDlg').showModal(); }
function printLabels(list) { if (!list.length) return; $('#print').innerHTML = list.map(p => '<div class="plabel">' + labelMarkup(p) + '</div>').join(''); setTimeout(() => window.print(), 50); }
$('#lblPrint').onclick = () => { const k = Math.min(500, Math.max(1, Math.round(n($('#lblQty').value)))); $('#lblDlg').close(); printLabels(Array(k).fill(lblItem)); };
$('#printList').onclick = async () => { const l = currentList(); if (l.length > 20 && !(await ask('Print ' + l.length + ' labels?', 'One label for each item in the list you’re viewing.', 'Print ' + l.length))) return; printLabels(l); };

/* ---------- camera scanner ---------- */
let camStream = null, camT = null, camDet = null, camLast = '', camDone = null, torch = false; const camCanvas = document.createElement('canvas');
const FORMATS = ['code_128', 'ean_13', 'upc_a', 'ean_8', 'pdf417', 'qr_code'];
async function detector() { if (camDet || !('BarcodeDetector' in window)) return camDet; try { const f = await BarcodeDetector.getSupportedFormats(), use = FORMATS.filter(x => f.includes(x)); if (use.length) camDet = new BarcodeDetector({formats: use}); } catch (e) {} return camDet; }
// done(text) returns true once it has what it wants; until then the camera keeps looking.
async function openCam(msg, done) {
  if (!navigator.mediaDevices?.getUserMedia) { toast('This browser can’t use the camera here.'); return; } camDone = done; $('#camMsg').textContent = 'Starting the camera…'; $('.camview').classList.remove('hit'); $('#camTorch').hidden = true; torch = false; $('#camDlg').showModal();
  try { camStream = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1080}}}); } catch (e) { $('#camMsg').textContent = e.name === 'NotAllowedError' ? 'Camera access is blocked. Allow it for this app in your browser settings, then try again.' : 'Couldn’t start the camera. Is another app using it?'; return; }
  if (!$('#camDlg').open) { stopCam(); return; } const v = $('#camVid'); v.srcObject = camStream; await v.play().catch(() => {}); if (camStream?.getVideoTracks()[0].getCapabilities?.().torch) $('#camTorch').hidden = false; await detector(); $('#camMsg').textContent = msg; camLast = ''; camLoop();
}
async function camLoop() {
  if (!camStream) return; const v = $('#camVid');
  if (v.readyState >= 2 && v.videoWidth) { let ts = []; try { if (camDet) ts = (await camDet.detect(v)).map(x => x.rawValue); else { camCanvas.width = v.videoWidth; camCanvas.height = v.videoHeight; const g = camCanvas.getContext('2d', {willReadFrequently: true}); g.drawImage(v, 0, 0); const t = readCode128(g.getImageData(0, 0, camCanvas.width, camCanvas.height)); if (t && t === camLast) ts = [t]; camLast = t || ''; } } catch (e) {}
    if (!camStream) return; for (const t of ts) if (camDone(t)) { $('.camview').classList.add('hit'); navigator.vibrate?.(60); setTimeout(() => $('#camDlg').close(), 180); return; } }
  camT = setTimeout(camLoop, 90);
}
function stopCam() { clearTimeout(camT); camStream?.getTracks().forEach(t => t.stop()); camStream = null; $('#camVid').srcObject = null; } $('#camDlg').onclose = stopCam;
$('#camTorch').onclick = () => { torch = !torch; camStream?.getVideoTracks()[0]?.applyConstraints({advanced: [{torch}]}).catch(() => {}); $('#camTorch').textContent = torch ? 'Light off' : 'Light on'; };
function goCode(t) { const p = byCode(t); if (p) { $('#scan').value = q = ''; openItem(p); return true; } return false; }
$('#camBtn').onclick = () => openCam('Hold the barcode inside the box, about a hand’s width away.', t => { setTimeout(() => { if (!goCode(t)) { const tr = Parse.trackingFromBarcode(t); if (tr) openShip(tr); else { $('#scan').value = q = t; filter = 'all'; go('inventory'); renderTable(); toast('No item has the barcode ' + t); } } }, 220); return true; });
$('#scan').oninput = e => { q = e.target.value; limit = PAGE; if (q.trim()) { filter = 'all'; go('inventory'); } renderTable(); };
$('#scan').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); goCode(e.target.value); } };
document.addEventListener('keydown', e => { if (e.key === '/' && !e.target.closest('input,textarea,select') && !$('dialog[open]')) { e.preventDefault(); $('#scan').focus(); } });

/* ---------- settings, backup, export ---------- */
const SETS = ['cash', 'trade', 'LP', 'MP', 'HP', 'DMG', 'card', 'stale', 'ebay', 'tiktok', 'temu', 'whatnot'];
$('#settingsBtn').onclick = () => { const s = S(); SETS.forEach(k => $('#t_' + k).value = s[k]); $('#t_draft').checked = s.draft; $('#t_theme').value = ls('theme') || 'light'; $('#setDlg').showModal(); };
$('#setForm').onsubmit = async e => { e.preventDefault(); const s = {...(D.settings.main || {})}; SETS.forEach(k => s[k] = $('#t_' + k).value === '' ? DEF[k] : n($('#t_' + k).value)); s.stale = Math.max(1, s.stale); s.draft = $('#t_draft').checked; const t = $('#t_theme').value; ls('theme', t); if (t === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t; $('#setDlg').close(); await commit([['settings', 'main', s]]); toast('Settings saved'); };
function download(name, blob) { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 3000); }
const toData = b => new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => res(null); r.readAsDataURL(b); });
$('#backupBtn').onclick = async () => { if (empty) { toast('Nothing to back up yet.'); return; } toast('Packing the backup…'); const media = {}, keys = new Set(); for (const c of ['products', 'purchases']) for (const x of Object.values(D[c])) { (x.photos || []).forEach(i => keys.add('photo:' + i)); (x.files || []).forEach(f => keys.add('file:' + f.id)); } let miss = 0; for (const k of keys) { const b = await getMedia(k); if (b) media[k] = await toData(b); else miss++; }
  download('distortion-tcg-backup-' + ymd(today()) + '.json', new Blob([JSON.stringify({app: 'distortion-tcg', version: 1, savedAt: nowISO(), data: D, media})], {type: 'application/json'})); ls('backup', ymd(today())); renderSync(); toast('Backup downloaded' + (miss ? '. ' + many(miss, 'photo') + ' couldn’t be included.' : '')); };
$('#restoreBtn').onclick = () => $('#restoreInput').click();
$('#restoreInput').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; let b; try { b = JSON.parse(await f.text()); if (b.app !== 'distortion-tcg' || !b.data?.products) throw 0; } catch (x) { toast('That isn’t a Distortion TCG backup file.'); return; }
  if (!(await ask('Restore this backup?', 'Items, purchases and sales in the backup from ' + short(String(b.savedAt).slice(0, 10)) + ' will replace the ones here' + (sb ? ', for everyone on the team' : '') + '. Anything added since then is removed.', 'Restore'))) return;
  for (const [k, u] of Object.entries(b.media || {})) { try { if (!/^data:/.test(u)) continue; const bl = await (await fetch(u)).blob(); if (k.startsWith('photo:')) await storePhoto(bl, k.slice(6)); else { await kvSet(k, bl); mediaOut[k] = 1; } } catch (x) {} }
  const ops = []; for (const c of COLS) { for (const id in D[c]) if (!b.data[c]?.[id]) ops.push([c, id, null]); for (const id in b.data[c] || {}) ops.push([c, id, b.data[c][id]]); } toast('Backup restored', await commit(ops)); };
$('#exportBtn').onclick = async () => { if (empty && !demo) { toast('Nothing to export yet.'); return; } await script('vendor/xlsx.min.js'); const wb = XLSX.utils.book_new(), add = (n, rows) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{Empty: ''}]), n), name = id => V.products[id]?.title || '';
  add('Inventory', vals('products').map(p => { const x = stockOf(p.id); return {SKU: p.sku, Item: p.title, Game: p.game, Type: p.type, Language: p.lang, Number: p.num, Condition: p.cond, Grader: p.grader, Grade: p.grade, Cert: p.cert, Location: p.bin, 'Added to Shopify': p.listed, 'In stock': x.on, 'On order': x.order, 'Cost each': costOf(p) == null ? '' : r2(costOf(p)), 'Total cost': r2(x.value || 0), Price: p.price, Notes: p.notes}; }));
  add('Purchases', vals('purchases').flatMap(p => { const L = landed(p); return (p.lines || []).map((l, i) => ({Date: p.date, From: p.supplier || 'Customer', Invoice: p.invoiceNo, Status: p.status, Item: name(l.pid) || l.desc, Units: L.lines[i].units, Currency: p.currency || 'USD', 'Invoice price': l.unit, 'Exchange rate': p.fx, 'Goods USD': L.lines[i].goods, 'Shipping and import taxes USD': L.lines[i].extra, 'Total USD': L.lines[i].total, 'Cost each USD': r2(L.lines[i].each), Tracking: (p.tracking || []).map(t => t.no).join(', ')})); }));
  add('Sales', vals('sales').flatMap(s => { const r = R.sales.get(s.id); return (s.lines || []).map((l, i) => ({Date: s.date, Channel: s.channel, Order: s.ext, Item: name(l.pid) || l.desc, Qty: l.qty, Price: l.price, Received: r2(r.lines[i].received), Cost: r.lines[i].cost, Profit: r2(r.lines[i].profit), Cash: i ? '' : s.pay?.cash, Card: i ? '' : s.pay?.card, 'Store credit': i ? '' : s.pay?.credit, Trade: i ? '' : s.pay?.trade})); }));
  add('Supplies', vals('supplies').map(s => ({Date: s.date, What: s.desc, Category: s.category, Amount: s.amount}))); XLSX.writeFile(wb, 'distortion-tcg-' + ymd(today()) + '.xlsx'); toast('Exported to Excel'); };
const loaded = {}; const script = src => loaded[src] = loaded[src] || new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => { delete loaded[src]; rej(new Error('Couldn’t load ' + src)); }; document.head.append(s); });

/* ---------- pages, menus and clicks ---------- */
const PAGES = ['dash', 'inventory', 'incoming', 'sales'];
function route() { const v = PAGES.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'dash'; document.body.dataset.view = v; $$('.views a').forEach(a => a.toggleAttribute('aria-current', a.dataset.v === v)); scrollTo(0, 0); requestAnimationFrame(() => scrollTo(0, 0)); }
const go = v => { if (document.body.dataset.view !== v) { location.hash = v === 'dash' ? '' : v; route(); } };
addEventListener('hashchange', route); $('.views a[data-v=dash]').onclick = e => { e.preventDefault(); go('dash'); };
const addMenu = $('#addMenu'), setAdd = o => { addMenu.hidden = !o; $('#addBtn').setAttribute('aria-expanded', o); if (o) addMenu.querySelector('button').focus(); };
$('#addBtn').onclick = e => { e.stopPropagation(); setAdd(addMenu.hidden); }; document.addEventListener('click', e => { if (!e.target.closest('#addBtn')) setAdd(false); });
addMenu.onkeydown = e => { const b = [...addMenu.querySelectorAll('button')], k = b.indexOf(document.activeElement); if (e.key === 'Escape') { setAdd(false); $('#addBtn').focus(); } else if (/^Arrow(Up|Down)$/.test(e.key)) { e.preventDefault(); b[(k + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length].focus(); } };
const DO = {product: () => openItem(), supply: () => openSupply(), buy: () => openCounter('buy'), trade: () => openCounter('trade'), sell: () => openCounter('sell'), invoice: () => openInvoice(), label: () => openShip(), import: () => openImport(), costs: () => openCosts(), prices: () => openPrices(), pickinv: () => $('#pickInv').click(), snapinv: () => pickPhotos(true, f => readInvoice(f[0]))};
document.addEventListener('click', e => {
  const b = e.target.closest('button,img[data-view]'); if (!b) return; const d = b.dataset;
  if (d.do) DO[d.do]?.(); else if (d.edit) openItem(V.products[d.edit]); else if (d.sell) openCounter('sell', V.products[d.sell]); else if (d.label) openLabel(V.products[d.label]); else if (d.view) viewPhotos(V.products[d.view].photos, 0);
  else if (d.supedit) openSupply(V.supplies[d.supedit]); else if (d.goto === 'nocost') { if (vals('products').some(lacksCost)) openCosts(); else go('sales'); } else if (d.goto) { filter = d.goto; q = $('#scan').value = ''; limit = PAGE; go('inventory'); renderTable(); }
  else if (d.f) { filter = d.f; limit = PAGE; renderTable(); } else if (d.p) { period = d.p; ls('period', period); renderHero(); renderSupplies(); }
  else if (d.pf) { pfilter = d.pf; renderIncoming(); } else if (d.more) { if (d.more === 'inv') limit += PAGE, renderTable(); else if (d.more === 'po') plimit += PAGE, renderIncoming(); else slimit += PAGE, renderSales(); }
  else if (d.po) openInvoice(V.purchases[d.po]); else if (d.rec) openReceive(V.purchases[d.rec]); else if (d.sale) openSale(V.sales[d.sale]);
});
$('#fGame').onchange = e => { fGame = e.target.value; limit = PAGE; renderTable(); }; $('#fType').onchange = e => { fType = e.target.value; limit = PAGE; renderTable(); }; $('#fSort').onchange = e => { fSort = e.target.value; limit = PAGE; renderTable(); };
$('#demoBtn').onclick = () => { showSample = !showSample; ls('sample', showSample ? '1' : '0'); apply(); };
const DASH = [['kpis', 'Sales numbers', true], ['pnl', 'Profit and loss', true], ['costs', 'Items that need a cost', true], ['prices', 'Price check', true], ['markets', 'Where you sell', true], ['coupons', 'TikTok coupons', true], ['games', 'What sells', true], ['sellers', 'Best and slowest sellers', true], ['acrylics', 'Acrylics', true], ['stats', 'Inventory totals', true], ['aging', 'How long stock has been waiting', true], ['stale', 'Stale items', true], ['supplies', 'Supplies and fees', true]];
const prefs = () => { try { return JSON.parse(ls('dash')) || {}; } catch (e) { return {}; } }, applyDash = () => { const p = prefs(); DASH.forEach(([k, , on]) => document.body.classList.toggle('no-' + k, !(p[k] ?? on))); }; applyDash();
$('#dashBtn').onclick = () => { const p = prefs(); $('#dashOpts').innerHTML = DASH.map(([k, l, on]) => '<label class="toggle"><input type="checkbox" data-k="' + k + '"' + (p[k] ?? on ? ' checked' : '') + '> ' + l + '</label>').join(''); $('#dashDlg').showModal(); }; $('#dashOpts').onchange = e => { ls('dash', JSON.stringify({...prefs(), [e.target.dataset.k]: e.target.checked})); applyDash(); };

/* ---------- status ---------- */
function renderSync() {
  const w = Object.keys(outbox).length + Object.keys(mediaOut).length, el = $('#syncState'); el.className = 'syncdot' + (!cloudOn() ? '' : syncState === 'bad' ? ' bad' : syncState === 'off' || w ? ' off' : '');
  el.textContent = demo ? 'Showing sample data' : !cloudOn() ? 'Saved on this device' : syncState === 'bad' ? 'Couldn’t sync. Tap to retry' : syncState === 'off' ? 'Offline. ' + many(w, 'change') + ' waiting' : w ? 'Saving…' : 'Saved and shared'; el.title = syncErr;
  $('#cloudMsg').textContent = !cloudOn() ? 'Not set up yet, so everything is saved only on this device. Follow SETUP.md, step 2, to share it with the team.' : syncState === 'bad' ? 'Signed in as ' + (me?.email || '') + ', but syncing failed: ' + syncErr : 'Signed in as ' + (me?.email || '') + '. Changes show up for everyone within seconds.'; $('#signOut').hidden = !me;
  $('#shopMsg').textContent = !cloudOn() ? 'Turns on after team sharing is set up (SETUP.md, step 3).' : !shopInfo?.last_ok && !shopInfo?.last_error ? 'Not connected yet (SETUP.md, step 3).' : shopInfo.last_error ? 'The last sync had a problem: ' + shopInfo.last_error : 'Last synced ' + new Date(shopInfo.last_ok).toLocaleString([], {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'}) + '. ' + many(shopInfo.linked || 0, 'item') + ' linked.'; $('#shopSync').hidden = !me;
  const b = ls('backup'); $('#backupMsg').textContent = b ? 'Last backup from this device: ' + short(b) + '.' : 'Download a copy of everything, or restore one you saved.';
}
$('#syncState').onclick = () => syncSoon(0); $('#signOut').onclick = () => sb.auth.signOut();
$('#shopSync').onclick = async () => { $('#shopSync').disabled = true; toast('Syncing with Shopify…'); const {data, error} = await sb.functions.invoke('shopify-sync', {body: {}}); $('#shopSync').disabled = false; let m = data?.error; if (error) { try { m = (await error.context.json()).error; } catch (e) { m = error.message; } } toast(m ? 'Shopify sync failed: ' + m : data.message || 'Synced with Shopify'); syncSoon(0); };

function apply() {
  empty = !['products', 'purchases', 'sales', 'supplies'].some(c => Object.keys(D[c]).length); demo = empty && showSample; V = demo ? sample() : D; R = compute(V);
  $('#demo').hidden = !empty; $('#demoMsg').textContent = demo ? 'You’re looking at sample data. It isn’t saved and disappears when you add something.' : 'Nothing logged yet. Drop in a supplier invoice to get started, or look around with sample data first.'; $('#demoBtn').textContent = demo ? 'Hide sample data' : 'Show sample data';
  renderHero(); renderHealth(); renderSupplies(); renderTable(); refreshCosts(); refreshPrices(); renderIncoming(); renderSales(); renderSync();
  const list = (id, a) => $(id).innerHTML = [...new Set(a.filter(Boolean))].sort((x, y) => x.localeCompare(y, undefined, {numeric: true})).map(x => '<option value="' + esc(x) + '">').join('');
  list('#bins', Object.values(D.products).map(p => p.bin)); list('#sups', Object.values(D.purchases).filter(p => p.kind !== 'counter').map(p => p.supplier)); list('#custs', [...Object.values(D.purchases), ...Object.values(D.sales)].map(x => x.customer));
}
