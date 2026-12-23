// Add costs: which items still need a cost, biggest first, with quick ways to fill them in.
const COST_GOAL = .9; // once this much of the stock's value has a cost, profit and money tied up can be trusted
const lacksCost = p => costOf(p) == null && (stockOf(p.id).on > 0 || stockOf(p.id).sold > 0);
const shelfValue = p => Math.max(0, stockOf(p.id).on) * n(p.price);
const costWeight = p => shelfValue(p) + stockOf(p.id).sold * n(p.price); // sales without a cost already make profit look too high, so they count too
const byWeight = (a, b) => costWeight(b) - costWeight(a) || stockOf(b.id).on - stockOf(a.id).on || String(a.title).localeCompare(b.title);
function costState() {
  const ps = vals('products'), need = ps.filter(lacksCost).sort(byWeight), total = sum(ps, shelfValue), gap = sum(need, shelfValue); let left = gap, first = 0;
  while (first < need.length && left > total * (1 - COST_GOAL) + .004) left -= shelfValue(need[first++]);
  return {need, total, gap, first, pct: total ? Math.min(gap > .004 ? 99 : 100, Math.floor((total - gap) / total * 100)) : 100, est: ps.filter(p => p.costEst && stockOf(p.id).on > 0).length};
}
const costBar = s => '<div class="bar"><i style="width:' + s.pct + '%"></i><u style="left:' + COST_GOAL * 100 + '%"></u></div>';
function renderCostCard() {
  const s = costState(), el = $('#costCard'); el.hidden = !s.need.length; if (!s.need.length) return;
  el.innerHTML = '<div class="cctop"><div><h3>' + (s.first ? many(s.first, 'item needs a cost first', 'items need a cost first') : 'Most of your stock has a cost') + '</h3><p class="mute">'
    + (s.first ? 'Until then, profit looks too high and money tied up looks too low.' + (s.need.length > s.first ? ' Another ' + (s.need.length - s.first).toLocaleString('en-US') + ' small ones can wait.' : '') : many(s.need.length, 'small item is', 'small items are') + ' still missing one.')
    + '</p></div><button class="btn' + (s.first ? ' pri' : '') + '" type="button" data-do="costs">Add costs</button></div>' + costBar(s) + '<small class="mute">' + s.pct + '% of your stock’s value has a cost</small>';
}

let costIds = [], costSel = new Set(), costBad = new Map(), costLimit = 50;
const costOpen = () => $('#costDlg').open, costP = id => V.products[id];
const readCost = v => { const t = String(v).replace(/[$,\s]/g, ''); return t === '' ? null : /^\d*\.?\d+$|^\d+\.$/.test(t) ? r2(+t) : NaN; };
const costShow = p => p.cost != null && p.cost !== '' ? n(p.cost).toFixed(2) : '';
function openCosts() { $('#co_q').value = ''; $('#co_show').value = 'need'; $('#co_type').value = ''; costList(); $('#costDlg').showModal(); setTimeout(() => $('#costRows .cin')?.focus(), 30); }
// The list is worked out when it opens, so rows stay put while you type down it.
function costList() {
  const est = $('#co_show').value === 'est', base = vals('products').filter(est ? p => p.costEst : lacksCost), t = $('#co_type').value;
  $('#co_type').innerHTML = opts(Parse.TYPES.filter(x => base.some(p => p.type === x)), t, 'All types');
  costIds = search(base, $('#co_q').value).filter(p => !$('#co_type').value || p.type === $('#co_type').value).sort(byWeight).map(p => p.id);
  costSel.clear(); costBad.clear(); costLimit = 50; drawCosts();
}
function costNote(p) {
  if (costBad.has(p.id)) return '<span class="neg">Type a number, like 12.50</span>';
  const c = costOf(p), pr = n(p.price); if (c == null) return '';
  return '<span class="pos">Saved ✓</span>' + (p.costEst ? ' <span class="pill g">Estimated</span>' : '') + (pr && c > pr ? ' <span class="neg">Higher than the price</span>' : pr ? ' <span class="mute">' + Math.round((pr - c) / pr * 100) + '% margin</span>' : '');
}
function drawCosts() {
  const ps = costIds.map(costP).filter(Boolean);
  $('#costRows').innerHTML = ps.slice(0, costLimit).map(p => { const x = stockOf(p.id), v = shelfValue(p);
    return '<div class="crow" data-cid="' + esc(p.id) + '"><input type="checkbox" class="csel" aria-label="Select ' + esc(p.title) + '"' + (costSel.has(p.id) ? ' checked' : '') + '>'
      + '<div class="ttl">' + (p.photos?.length ? '<img class="tthumb" data-thumb="' + esc(p.photos[0]) + '" alt="">' : p.img ? '<img class="tthumb" src="' + esc(p.img) + '" alt="" loading="lazy">' : '') + esc(p.title) + '<small>' + esc(subOf(p)) + '</small></div>'
      + '<div class="cval num"><b>' + money0(v) + '</b><small class="mute">' + x.on.toLocaleString('en-US') + ' in stock' + (n(p.price) ? ' at ' + money(n(p.price)) : ', no price') + (x.sold ? ', ' + x.sold.toLocaleString('en-US') + ' sold' : '') + '</small></div>'
      + '<div class="ccost"><span class="cdol"><input class="cin num" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" placeholder="0.00" aria-label="Cost each for ' + esc(p.title) + '" value="' + esc(costShow(p)) + '"></span><small class="cnote" aria-live="polite">' + costNote(p) + '</small></div></div>'; }).join('')
    || '<div class="empty">' + ($('#co_q').value.trim() || $('#co_type').value ? 'No items match.' : $('#co_show').value === 'est' ? 'No estimated costs.' : 'Every item has a cost.') + '</div>';
  fillThumbs($('#costRows')); $('#costMore').innerHTML = ps.length > costLimit ? '<button class="btn" type="button" id="coMore">Show ' + Math.min(50, ps.length - costLimit) + ' more</button>' : ''; costHead();
}
function costHead() {
  const s = costState(), k = costSel.size, all = costIds.length;
  $('#costSum').innerHTML = (s.need.length ? '<b>' + many(s.need.length, 'item needs', 'items need') + ' a cost.</b> ' + (s.first ? 'The first ' + (s.first === 1 ? 'one gets' : s.first.toLocaleString('en-US') + ' get') + ' you to ' + COST_GOAL * 100 + '% of your stock’s value.' : 'You’re past ' + COST_GOAL * 100 + '% of your stock’s value, so the rest can wait.') : '<b>Every item has a cost.</b>') + costBar(s) + '<small class="mute">' + s.pct + '% done by value' + (s.est ? ', ' + many(s.est, 'cost') + ' estimated' : '') + '</small>';
  $('#coAll').checked = all > 0 && k === all; $('#coAll').indeterminate = k > 0 && k < all; $('#coAll').disabled = !all; $('#coAllL').textContent = k ? k.toLocaleString('en-US') + ' selected' : 'Select all ' + all.toLocaleString('en-US'); $('#coBulk').hidden = !k;
}
// Something changed (here or on another device): refresh each row without moving anything or touching the box being typed in.
function refreshCosts() {
  renderCostCard(); if (!costOpen()) return;
  $$('#costRows .crow').forEach(r => { const p = costP(r.dataset.cid); if (!p) { r.remove(); return; } const i = r.querySelector('.cin'); if (i !== document.activeElement && !costBad.has(p.id)) i.value = costShow(p); r.querySelector('.cnote').innerHTML = costNote(p); });
  costIds = costIds.filter(costP); costSel.forEach(id => costP(id) || costSel.delete(id)); costHead();
}
async function saveCost(el) {
  const p = D.products[el.closest('.crow').dataset.cid], v = readCost(el.value); if (demo) { toast(SAMPLE_MSG); return; } if (!p) return;
  if (Number.isNaN(v)) { costBad.set(p.id, 1); refreshCosts(); return; }
  costBad.delete(p.id); if (v === (p.cost == null ? null : n(p.cost))) { refreshCosts(); return; }
  await commit([['products', p.id, {...p, cost: v, costEst: null}]]);
}
$('#costRows').addEventListener('focusout', e => { if (e.target.matches('.cin')) saveCost(e.target); }); // saves on leaving the box, however you leave it
$('#costRows').addEventListener('change', e => { const el = e.target; if (el.matches('.csel')) { const id = el.closest('.crow').dataset.cid; el.checked ? costSel.add(id) : costSel.delete(id); costHead(); } });
$('#costRows').addEventListener('focusin', e => { if (e.target.matches('.cin')) e.target.select(); });
$('#costDlg').addEventListener('keydown', e => {
  if (e.key !== 'Enter') return; if (e.target.matches('#co_amt')) { e.preventDefault(); $('#coApply').click(); return; } if (e.target.matches('#co_q')) { e.preventDefault(); return; }
  if (!e.target.matches('.cin')) return; e.preventDefault(); const a = $$('#costRows .cin'), i = a.indexOf(e.target); if (Number.isNaN(readCost(e.target.value))) { saveCost(e.target); return; }
  const next = a[i + (e.shiftKey ? -1 : 1)]; if (next) next.focus(); else if (!e.shiftKey && $('#coMore')) { const el = e.target; el.blur(); costLimit += 50; drawCosts(); $$('#costRows .cin')[i + 1]?.focus(); } else e.target.blur();
});
$('#costMore').onclick = e => { if (e.target.id === 'coMore') { costLimit += 50; drawCosts(); } };
$('#coAll').onchange = e => { costSel = new Set(e.target.checked ? costIds : []); $$('#costRows .csel').forEach(c => c.checked = e.target.checked); costHead(); };
let coT; $('#co_q').oninput = () => { clearTimeout(coT); coT = setTimeout(costList, 150); }; $('#co_show').onchange = () => { $('#co_type').value = ''; costList(); }; $('#co_type').onchange = costList;
$('#co_how').onchange = () => $('#co_estw').hidden = $('#co_how').value === 'pct';
$('#coApply').onclick = async () => {
  const pct = $('#co_how').value === 'pct', v = readCost($('#co_amt').value); if (v == null || Number.isNaN(v)) { toast('Type a number first'); $('#co_amt').focus(); return; } if (pct && v > 100) { toast('Use a percentage up to 100'); return; } if (demo) { toast(SAMPLE_MSG); return; }
  const ps = [...costSel].map(id => D.products[id]).filter(Boolean), ok = ps.filter(p => !pct || n(p.price) > 0), had = ok.filter(p => p.cost != null && !p.costEst).length, skip = ps.length - ok.length; if (!ok.length) { toast('Those items have no price to work from'); return; }
  if (had && !(await ask('Replace costs you already typed?', many(had, 'selected item already has', 'selected items already have') + ' an exact cost.', 'Replace'))) return;
  const undo = await commit(ok.map(p => ['products', p.id, {...p, cost: pct ? r2(n(p.price) * v / 100) : v, costEst: pct || $('#co_est').checked || null}]));
  costSel.clear(); $$('#costRows .csel').forEach(c => c.checked = false); $('#co_amt').value = ''; costHead(); toast('Cost added to ' + many(ok.length, 'item') + (skip ? '. ' + many(skip, 'item') + ' skipped: no price' : ''), undo);
};
