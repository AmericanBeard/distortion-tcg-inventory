// The TikTok coupons part of the dashboard: list price, coupons and what customers paid, from TikTok's own file.
const ttDays = () => V.settings.tiktok?.days, lastDay = o => Object.keys(o).sort().pop();
function renderCoupons(s, e) {
  const box = $('#coupons'), days = ttDays(); box.hidden = !days; if (!days) return;
  const a = ymd(s), last = lastDay(days), t = TikTok.total(days, a, ymd(e)), name = NAMES[period][0];
  $('#ttcap').textContent = !t.orders ? 'Nothing for ' + name + ' in the TikTok file yet. It runs through ' + short(last) + '.' : 'Customers used a coupon on ' + t.used.toLocaleString('en-US') + ' of ' + many(t.orders, 'TikTok order') + ' ' + name + '. From your TikTok order file, through ' + short(last) + '.';
  const off = v => t.list ? (v / t.list * 100).toFixed(1).replace(/\.0$/, '') + '% of list price' : '';
  let run = 0; const rows = [['List price', t.list, 'rev', 'Before any coupons'], ['Coupons you paid for', -t.ours, 'out', off(t.ours)], ['Coupons TikTok paid for', -t.theirs, 'out', off(t.theirs)], ['Shipping', t.ship, 'rev', 'What customers paid for it'], ['Refunds', -t.refund, 'out', 'Money given back']].filter((x, i) => i < 3 || Math.abs(x[1]) > .004).map(([l, v, c, note]) => { const from = run; run += v; return {l, v, c, note, a: Math.min(from, run), b: Math.max(from, run)}; });
  rows.push({l: 'Customers paid', v: t.paid, c: 'win', note: 'Before sales tax', a: 0, b: t.paid, tot: true}); const hi = Math.max(1, ...rows.map(x => x.b));
  $('#ttrows').innerHTML = t.orders ? rows.map(x => '<div class="pnrow' + (x.tot ? ' tot' : '') + '"><span class="pl">' + x.l + '<small>' + x.note + '</small></span><div class="ptrack"><i class="' + x.c + '" style="left:' + x.a / hi * 100 + '%;width:' + Math.max(.6, (x.b - x.a) / hi * 100) + '%"></i></div><b class="num ' + x.c + '">' + money(x.v) + '</b></div>').join('') : '';
  $('#ttnote').hidden = !t.orders;
}
const dayCoupons = s => { const d = s.channel === 'TikTok Shop' && ttDays()?.[s.date]; if (!d) return ''; const t = TikTok.total({[s.date]: d}, s.date, s.date + '~'); return 'All TikTok orders that day: ' + money(t.list) + ' at list price, ' + money(t.ours) + ' in coupons you paid for, ' + money(t.theirs) + ' in coupons TikTok paid for. Customers paid ' + money(t.paid) + ' with shipping, before sales tax.'; };
async function addTikTok(f) {
  if (!f) return false; if (demo) { toast(SAMPLE_MSG); return false; }
  try { const add = TikTok.read(await f.text()), old = D.settings.tiktok || {}, days = TikTok.merge(old.days || {}, add); await commit([['settings', 'tiktok', {...old, days}]]); toast('TikTok coupons are up to date through ' + short(lastDay(days))); return true; }
  catch (e) { toast(e.message || 'Couldn’t read that file'); return false; }
}
$('#ttPick').onclick = () => $('#pickTt').click(); $('#pickTt').onchange = e => { const f = e.target.files[0]; e.target.value = ''; addTikTok(f); };
