// Price check: compares our prices with the market and lets someone approve changes. Nothing reaches Shopify without an approval.
const mktDoc = () => V.settings.market || {}, mktOf = p => Market.review(p, mktDoc().links, S());
const PV = {low: ['Too low', 'priced below market'], high: ['Too high', 'priced above market'], check: ['Check the match', 'where the market item may not be the same one'], wait: ['Approved, not sent yet', 'waiting for the next sync'], ok: ['In line with market', 'close to market'], kept: ['Keeping my price', 'where you chose to keep your price'], none: ['No market price', 'without a market price']};
let prMemo = null, prIds = [], prSel = new Set(), prLimit = 50, prPick = new Set(), prDone = new Set();
const prOpen = () => $('#priceDlg').open, tcgUrl = i => 'https://www.tcgplayer.com/product/' + encodeURIComponent(i);
const prWeight = r => Math.abs(n(r.x.gap)) * Math.max(1, stockOf(r.p.id).on);
function priceState() {
  if (prMemo) return prMemo; const by = {low: [], high: [], check: [], wait: [], ok: [], kept: [], none: []}, skip = {};
  for (const p of vals('products')) { if (stockOf(p.id).on <= 0 && !p.want) continue; const x = mktOf(p); if (x.state === 'skip') { skip[x.why] = (skip[x.why] || 0) + 1; if (['game', 'off'].includes(x.why)) by.none.push({p, x}); } else by[x.state].push({p, x}); }
  for (const k in by) by[k].sort((a, b) => prWeight(b) - prWeight(a) || shelfValue(b.p) - shelfValue(a.p)); return prMemo = {by, skip};
}
function renderPriceCard() {
  prMemo = null; const el = $('#priceCard'), has = Object.keys(mktDoc().links || {}).length; el.hidden = !has; if (!has) return; const {by} = priceState(), lo = by.low.length, hi = by.high.length, ck = by.check.length;
  el.innerHTML = '<div class="cctop"><div><h3>' + (lo || hi ? [lo ? many(lo, 'price looks', 'prices look') + ' too low' : '', hi ? (lo ? hi.toLocaleString('en-US') : many(hi, 'price looks', 'prices look')) + ' too high' : ''].filter(Boolean).join(', ') : 'Your prices are in line with the market') + '</h3><p class="mute">Nothing changes in Shopify until you approve it.' + (ck ? ' ' + many(ck, 'item needs', 'items need') + ' a quick match check.' : '') + '</p></div><button class="btn' + (lo || hi ? ' pri' : '') + '" type="button" data-do="prices">Review prices</button></div>' + mktAge();
}
function mktAge() { const d = mktDoc().day; if (!d) return '<small class="mute">Still collecting today’s market prices.</small>'; const old = ddiff(parseD(d), today()); return '<small class="' + (old > 2 ? 'neg' : 'mute') + '">Market prices from ' + esc(short(d)) + (old > 2 ? '. Newer ones haven’t come in, so check before approving.' : '') + '</small>'; }

function openPrices(show) {
  const {by} = priceState(); $('#pr_q').value = ''; $('#pr_type').value = ''; $('#pr_show').value = show || (by.low.length ? 'low' : by.high.length ? 'high' : by.check.length ? 'check' : 'ok');
  const s = {...Market.DEF, ...S()}; $('#pr_hi').value = s.mHigh; $('#pr_lo').value = s.mLow; $('#pr_gap').value = s.mGap; $('#pr_aim').value = s.mAim; priceList(); $('#priceDlg').showModal();
}
function priceList() {
  const show = $('#pr_show').value, {by} = priceState(), t = $('#pr_type').value; $('#pr_show').innerHTML = Object.entries(PV).map(([k, v]) => '<option value="' + k + '"' + (k === show ? ' selected' : '') + '>' + v[0] + ' (' + by[k].length.toLocaleString('en-US') + ')</option>').join('');
  const base = by[show].map(r => r.p); $('#pr_type').innerHTML = opts(Parse.TYPES.filter(x => base.some(p => p.type === x)), t, 'All types');
  const hit = new Set(search(base, $('#pr_q').value).map(p => p.id)); prIds = base.filter(p => hit.has(p.id) && (!$('#pr_type').value || p.type === $('#pr_type').value)).map(p => p.id); prSel.clear(); prPick.clear(); prDone.clear(); prLimit = 50; drawPrices();
}
const canPick = (p, x) => ['low', 'high', 'kept'].includes(x.state) && !p.want;
const under = (p, to) => { const c = costOf(p); return c != null && to < c; };
const NOPRICE = {link: 'Looking up your link. This takes about 10 minutes.', soon: 'We’ll look this up with the next daily update.', nomatch: 'We couldn’t find this one. Paste its TCGplayer link to connect it.', nosales: 'Found, but it has no recent sales.', bad: 'That link didn’t work. Copy the full address from the item’s TCGplayer page.', game: 'Set the game on this item so we know where to look, or paste its TCGplayer link.', off: 'You turned price checks off for this item.'};
function versions(p, x) {
  const e = x.e, list = e?.i ? [e, ...(e.a || [])] : [];
  return '<div class="pvers">' + (list.length ? '<b>Which one is it?</b>' + list.map((v, i) => '<button type="button" class="btn sm" data-ver="' + i + '">' + esc(v.nm) + ' · ' + (v.m == null ? 'no price' : money(v.m)) + '</button>').join('') : '')
    + '<span class="plink"><input class="plk" type="url" autocomplete="off" placeholder="Paste its TCGplayer link" aria-label="TCGplayer link for ' + esc(p.title) + '"><button type="button" class="btn sm" data-link>Use link</button></span><button type="button" class="tlink" data-off>Don’t check this item</button></div>';
}
function priceRow(p) {
  const x = mktOf(p), st = stockOf(p.id), e = x.e, pick = canPick(p, x), up = x.gap < 0, sold = st.last ? ', last sold ' + short(st.last) : '', w = e?.h?.length > 1 ? e.h[0] : null, trend = w && w[1] && Math.abs(e.m - w[1]) / w[1] >= .05 ? '<small class="mute">Market ' + (e.m > w[1] ? 'up' : 'down') + ' ' + Math.round(Math.abs(e.m - w[1]) / w[1] * 100) + '% since ' + esc(short(w[0])) + '</small>' : '';
  const body = p.want ? '<div class="pdo"><span class="pos">Approved at ' + money(n(p.want.price)) + '</span><button type="button" class="btn sm" data-undo>Cancel</button></div>'
    : x.state === 'skip' && x.why === 'off' ? '<div class="pdo"><button type="button" class="btn sm" data-on>Turn price checks on</button></div>'
    : prPick.has(p.id) || ['check', 'none', 'skip'].includes(x.state) ? '' : prDone.has(p.id) && x.state === 'ok' ? '<div class="pdo"><span class="pos">Done ✓</span></div>'
    : '<div class="pdo"><span class="cdol"><input class="pin num" type="text" inputmode="decimal" autocomplete="off" aria-label="New price for ' + esc(p.title) + '" value="' + x.to.toFixed(2) + '"></span><button type="button" class="btn sm pri" data-ok>Approve</button></div>';
  return '<div class="prow" data-pid="' + esc(p.id) + '"><input type="checkbox" class="psel" aria-label="Select ' + esc(p.title) + '"' + (prSel.has(p.id) ? ' checked' : '') + (pick ? '' : ' disabled') + '><div class="ttl">' + (p.photos?.length ? '<img class="tthumb" data-thumb="' + esc(p.photos[0]) + '" alt="">' : p.img ? '<img class="tthumb" src="' + esc(p.img) + '" alt="" loading="lazy">' : '') + esc(p.title) + '<small>' + st.on.toLocaleString('en-US') + ' in stock, ' + ageOf(p) + ' days' + esc(sold) + '</small></div>'
    + '<div class="pnum num"><span>Yours <b>' + (n(p.price) ? money(n(p.price)) : 'none') + '</b></span>' + (e?.m != null ? '<span>Market <a href="' + tcgUrl(e.i) + '" target="_blank" rel="noopener" title="' + esc(e.nm) + '"><b>' + money(e.m) + '</b></a></span>' + (x.wear && x.wear < 1 ? '<small class="mute">About ' + money(x.ref) + ' for ' + esc(p.cond) + '</small>' : '') + (['low', 'high', 'kept', 'check'].includes(x.state) ? '<small class="' + (up ? 'neg' : 'owe') + '">' + (n(p.price) ? Math.abs(Math.round(x.pct)) + '% ' + (up ? 'under' : 'over') : 'No price set') + '</small>' : '') + trend : '') + '</div>'
    + '<div class="pact">' + body + (x.to != null && !p.want && x.state !== 'check' && under(p, x.to) ? '<small class="neg">Below your cost of ' + money(costOf(p)) + '</small>' : '') + (p.wantOff && !p.want ? '<small class="owe">Shopify’s price changed first, so your ' + money(n(p.wantOff.price)) + ' wasn’t sent.</small>' : '')
    + (['none', 'skip'].includes(x.state) && NOPRICE[x.why] ? '<small class="mute">' + (x.why === 'game' && p.game ? 'TCGplayer prices don’t cover ' + esc(p.game) + '.' : NOPRICE[x.why]) + '</small>' : '')
    + (pick && !prPick.has(p.id) ? '<div class="pmore">' + (x.state === 'kept' ? '<button type="button" class="tlink" data-unkeep>Stop keeping my price</button>' : '<button type="button" class="tlink" data-keep>Keep my price</button>') + '<button type="button" class="tlink" data-wrong>Wrong item</button></div>' : '') + '</div>'
    + (x.state === 'check' || prPick.has(p.id) || x.state === 'none' && !['soon', 'link'].includes(x.why) || x.state === 'skip' && x.why === 'game' && !p.game ? versions(p, x) : '') + '</div>';
}
function drawPrices() {
  const ps = prIds.map(id => V.products[id]).filter(Boolean); $('#priceRows').innerHTML = ps.slice(0, prLimit).map(priceRow).join('') || '<div class="empty">' + ($('#pr_q').value.trim() || $('#pr_type').value ? 'No items match.' : 'Nothing here right now.') + '</div>';
  fillThumbs($('#priceRows')); $('#priceMore').innerHTML = ps.length > prLimit ? '<button class="btn" type="button" id="prMore">Show ' + Math.min(50, ps.length - prLimit) + ' more</button>' : ''; priceHead();
}
function priceHead() {
  const {by, skip} = priceState(), show = $('#pr_show').value, k = prSel.size, ok = selectable(); [...$('#pr_show').options].forEach(o => o.textContent = PV[o.value][0] + ' (' + by[o.value].length.toLocaleString('en-US') + ')'); $('#priceSum').innerHTML = '<b>' + many(by[show].length, 'item') + ' ' + PV[show][1] + '.</b> ' + (skip.slab ? many(skip.slab, 'slab isn’t', 'slabs aren’t') + ' covered, because these are prices for ungraded cards. ' : '') + mktAge();
  $('#prBulk').hidden = !['low', 'high', 'kept'].includes(show); $('#prAll').checked = ok.length > 0 && k >= ok.length; $('#prAll').indeterminate = k > 0 && k < ok.length; $('#prAll').disabled = !ok.length; $('#prAllL').textContent = k ? k.toLocaleString('en-US') + ' selected' : 'Select ' + ok.length.toLocaleString('en-US'); $('#prGo').hidden = !k; $('#prGo').textContent = 'Approve ' + k.toLocaleString('en-US');
}
// "Select all" leaves out anything that would sell below cost, and worn cards, whose value is only an estimate.
const selectable = () => prIds.filter(id => { const p = V.products[id], x = p && mktOf(p); return p && canPick(p, x) && (x.state !== 'kept' || $('#pr_show').value === 'kept') && !under(p, x.to) && !(x.wear < 1); });
function refreshPrices() {
  renderPriceCard(); if (!prOpen()) return; const el = document.activeElement, r = el?.closest?.('.prow');
  $$('#priceRows .prow').forEach(x => { if (x === r && el.matches('input[type=text],input[type=url]')) return; const p = V.products[x.dataset.pid]; if (!p) { x.remove(); return; } const was = x.querySelector('.pin')?.value, had = x.dataset.typed; x.outerHTML = priceRow(p); if (had) { const y = $('#priceRows [data-pid="' + CSS.escape(p.id) + '"]'), i = y?.querySelector('.pin'); if (i) { i.value = was; y.dataset.typed = 1; } } });
  fillThumbs($('#priceRows')); prSel.forEach(id => { const p = V.products[id]; if (!p || !canPick(p, mktOf(p))) prSel.delete(id); }); priceHead();
}
// Items not in Shopify yet change right here. Everything else waits for the sync, which checks nobody changed it there first.
const approved = (p, price) => ['products', p.id, {...p, wantOff: null, mktKeep: null, ...(p.shop ? {want: {price: r2(price), from: n(p.price), at: nowISO()}} : {price: r2(price)})}];
const setP = (p, o) => demo ? toast(SAMPLE_MSG) : commit([['products', p.id, {...p, ...o}]]);
$('#priceRows').addEventListener('click', async ev => {
  const b = ev.target.closest('button'), rowEl = b?.closest('.prow'); if (!b || !rowEl) return; const p = D.products[rowEl.dataset.pid]; if (demo) { toast(SAMPLE_MSG); return; } if (!p) return; const x = mktOf(p), d = b.dataset;
  if ('ok' in d) { const v = readCost(rowEl.querySelector('.pin').value); if (!v || Number.isNaN(v)) { toast('Type a price first'); return; } if (under(p, v) && !(await ask('Sell below cost?', money(v) + ' is less than the ' + money(costOf(p)) + ' you paid.', 'Approve'))) return; b.blur(); prSel.delete(p.id); prDone.add(p.id); const undo = await commit([approved(p, v)]); toast(p.shop ? 'Approved. It goes to Shopify within about 10 minutes.' : 'Price changed', undo); }
  else if ('undo' in d) { await setP(p, {want: null}); toast('Cancelled'); }
  else if ('keep' in d) { const u = await setP(p, {mktKeep: x.e.m}); toast('Keeping your price. We’ll tell you if the market moves more than 15%.', u); }
  else if ('unkeep' in d) setP(p, {mktKeep: null}); else if ('on' in d) setP(p, {mktOff: null});
  else if ('off' in d) { const u = await setP(p, {mktOff: true, mktKeep: null}); toast('Price checks are off for this item', u); }
  else if ('wrong' in d) { prPick.add(p.id); refreshPrices(); }
  else if ('ver' in d) { const {c, g, i, s, nm, gn, m, l} = [x.e, ...(x.e.a || [])][+d.ver]; prPick.delete(p.id); b.blur(); const u = await setP(p, {mkt: {c, g, i, s, nm, gn, m, l}, mktKeep: null}); toast('Matched to ' + nm, u); }
  else if ('link' in d) { const url = rowEl.querySelector('.plk').value.trim(); if (!Market.fromLink(url)) { toast('Paste the full link from a TCGplayer product page'); return; } prPick.delete(p.id); b.blur(); const u = await setP(p, {mkt: {url}, mktKeep: null}); toast('Saved. Its price shows up within about 10 minutes.', u); }
});
$('#priceRows').addEventListener('change', e => { if (e.target.matches('.psel')) { const id = e.target.closest('.prow').dataset.pid; e.target.checked ? prSel.add(id) : prSel.delete(id); priceHead(); } });
$('#priceRows').addEventListener('input', e => { if (e.target.matches('.pin')) e.target.closest('.prow').dataset.typed = 1; });
$('#priceRows').addEventListener('keydown', e => { if (e.key !== 'Enter') return; const r = e.target.closest('.prow'); if (e.target.matches('.pin')) { e.preventDefault(); r.querySelector('[data-ok]').click(); } if (e.target.matches('.plk')) { e.preventDefault(); r.querySelector('[data-link]').click(); } });
$('#prAll').onchange = e => { prSel = new Set(e.target.checked ? selectable() : []); $$('#priceRows .prow').forEach(r => { const c = r.querySelector('.psel'); c.checked = prSel.has(r.dataset.pid); }); priceHead(); };
$('#prGo').onclick = async () => {
  if (demo) { toast(SAMPLE_MSG); return; } const typed = new Map($$('#priceRows .prow').map(r => [r.dataset.pid, readCost(r.querySelector('.pin')?.value ?? '')]));
  const rows = [...prSel].map(id => { const p = D.products[id], x = p && mktOf(p); return p && canPick(p, x) ? {p, to: typed.get(id) || x.to} : null; }).filter(Boolean); if (!rows.length) return;
  const up = rows.filter(r => r.to > n(r.p.price)).length, dn = rows.length - up, bad = rows.filter(r => under(r.p, r.to)).length;
  if (!(await ask('Change ' + many(rows.length, 'price') + ' in Shopify?', [up ? up.toLocaleString('en-US') + ' go up' : '', dn ? dn.toLocaleString('en-US') + ' go down' : ''].filter(Boolean).join(' and ') + '. They reach your website and register within about 10 minutes, and any sales channel that takes its prices from Shopify.' + (bad ? ' ' + many(bad, 'is', 'are') + ' below cost.' : ''), 'Approve ' + rows.length.toLocaleString('en-US')))) return;
  prSel.clear(); rows.forEach(r => prDone.add(r.p.id)); const undo = await commit(rows.map(r => approved(r.p, r.to))); toast(many(rows.length, 'price') + ' approved', undo);
};
$('#priceMore').onclick = e => { if (e.target.id === 'prMore') { prLimit += 50; drawPrices(); } };
let prT; $('#pr_q').oninput = () => { clearTimeout(prT); prT = setTimeout(priceList, 150); }; $('#pr_show').onchange = () => { $('#pr_type').value = ''; priceList(); }; $('#pr_type').onchange = priceList;
$('#prRules').addEventListener('change', async () => { if (demo) { toast(SAMPLE_MSG); return; } const v = (id, lo, hi, d) => { const x = parseFloat($(id).value); return isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; }, F = Market.DEF; await commit([['settings', 'main', {...(D.settings.main || {}), mHigh: v('#pr_hi', 1, 500, F.mHigh), mLow: v('#pr_lo', 1, 90, F.mLow), mGap: v('#pr_gap', 0, 1000, F.mGap), mAim: v('#pr_aim', 50, 200, F.mAim)}]]); priceList(); });
