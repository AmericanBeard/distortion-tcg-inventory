// Acrylic cases get their own part of the dashboard: what's moving and what isn't, judged on the last 90 days.
const isAcrylic = p => p.type === 'Supplies' && /acrylic/i.test(p.title || '');
// Product we buy in quantity: not one-off cards, not accessories.
const isSealed = p => !['Single', 'Slab', 'Supplies', 'Other'].includes(p.type) && !/\bsingle\b|sticker/i.test(p.type ? '' : p.title || '');
const PACE = {out: ['Sold out', 'x'], moving: ['Moving', 's'], slow: ['Slow', 'o'], none: ['Not moving', 'x'], fresh: ['New', 'way']};
// Months the shelf would last at the pace of the last 90 days. Over 6 is slow.
function paceOf(on, sold90, listedDays) { if (on <= 0) return {k: sold90 > 0 ? 'out' : 'gone', months: 0}; if (sold90 <= 0) return {k: listedDays != null && listedDays < 30 ? 'fresh' : 'none', months: null}; const months = on / (sold90 / 3); return {k: months > 6 ? 'slow' : 'moving', months}; }
const lastsText = x => x.months == null ? 'No sales to go by' : x.k === 'out' ? '—' : x.months < 1 ? 'Under a month' : x.months > 24 ? 'Over 2 years' : 'About ' + many(Math.round(x.months), 'month');
let acFilter = 'all';
function renderAcrylics() {
  const box = $('#acrylics'), ps = vals('products').filter(isAcrylic); box.hidden = !ps.length; if (!ps.length) return;
  const T = today(), d30 = ymd(addP(T, 'day', -29)), d90 = ymd(addP(T, 'day', -89)), m = new Map(ps.map(p => [p.id, {p, a: 0, b: 0, rev: 0}]));
  for (const s of vals('sales')) { if (s.date < d90) continue; const r = R.sales.get(s.id); (s.lines || []).forEach((l, i) => { const y = m.get(l.pid); if (!y) return; y.b += n(l.qty); y.rev += r.lines[i].received; if (s.date >= d30) y.a += n(l.qty); }); }
  const all = [...m.values()].map(y => ({...y, on: stockOf(y.p.id).on, x: paceOf(stockOf(y.p.id).on, y.b, y.p.listed ? ddiff(parseD(y.p.listed), T) : null)})), list = all.filter(y => y.x.k !== 'gone'), cnt = k => list.filter(y => y.x.k === k).length, gone = all.length - list.length;
  $('#acstats').innerHTML = [['On the shelf', sum(list, y => Math.max(0, y.on)).toLocaleString('en-US')], ['Value at your prices', money0(sum(list, y => Math.max(0, y.on) * n(y.p.price)))], ['Sold in 90 days', sum(list, y => y.b).toLocaleString('en-US')], ['Received in 90 days', money0(sum(list, y => y.rev))]].map(x => '<div class="stat"><b class="num">' + x[1] + '</b><span>' + x[0] + '</span></div>').join('');
  const tabs = ['moving', 'slow', 'none', 'fresh', 'out'].filter(cnt); if (!tabs.includes(acFilter)) acFilter = 'all';
  $('#acfilter').innerHTML = [['all', 'All', list.length], ...tabs.map(k => [k, PACE[k][0], cnt(k)])].map(x => '<button type="button" data-ac="' + x[0] + '" aria-pressed="' + (acFilter === x[0]) + '">' + x[1] + ' ' + x[2] + '</button>').join('');
  $('#acbody').innerHTML = list.filter(y => acFilter === 'all' || y.x.k === acFilter).sort((a, b) => b.b - a.b || b.on - a.on).map(y => '<tr><td class="ttl"><button type="button" class="slk" data-edit="' + esc(y.p.id) + '">' + esc(y.p.title) + '</button></td><td><span class="pill ' + PACE[y.x.k][1] + '">' + PACE[y.x.k][0] + '</span></td><td class="r num" data-l="Sold in 30 days">' + y.a + '</td><td class="r num" data-l="Sold in 90 days">' + y.b + '</td><td class="r num" data-l="In stock">' + y.on.toLocaleString('en-US') + '</td><td class="r" data-l="Stock lasts">' + lastsText(y.x) + '</td></tr>').join('');
  $('#acnote').textContent = 'Slow means the shelf would last more than 6 months at the last 90 days’ pace.' + (gone ? ' ' + many(gone, 'acrylic is', 'acrylics are') + ' out of stock with no sales in 90 days, so ' + (gone === 1 ? 'it isn’t' : 'they aren’t') + ' listed.' : '');
}
if (typeof document !== 'undefined') $('#acfilter').onclick = e => { const k = e.target.closest('button')?.dataset.ac; if (k) { acFilter = k; renderAcrylics(); } };
if (typeof module !== 'undefined') module.exports = {isAcrylic, isSealed, paceOf};
