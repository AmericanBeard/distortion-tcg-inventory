// Supplier invoices, shipping labels, and checking boxes in. Files are read in the browser and never sent to a reading service.
const FXN = {USD: 'dollar', JPY: 'yen', CNY: 'yuan', EUR: 'euro'}, CSYM = {USD: '$', JPY: '¥', CNY: '¥', EUR: '€'};
const cmoney = (v, c) => (CSYM[c] || '') + n(v).toLocaleString('en-US', {maximumFractionDigits: c === 'JPY' ? 0 : 2, minimumFractionDigits: c === 'JPY' ? 0 : 2});
let iv = null, readRun = 0;

/* ---------- reading files ---------- */
const busy = (msg, pct) => { $('#invBusyMsg').textContent = msg; $('#invBar').style.width = Math.max(4, Math.min(100, pct)) + '%'; };
const invStep = s => { $('#invStart').hidden = s !== 'start'; $('#invBusy').hidden = s !== 'busy'; $('#invEdit').hidden = s !== 'edit'; };
async function toGrid(file) {
  await script('vendor/xlsx.min.js'); const buf = await file.arrayBuffer(); let wb;
  if (/\.(csv|txt)$/i.test(file.name)) { let t; try { t = new TextDecoder('utf-8', {fatal: true}).decode(buf); } catch (e) { t = new TextDecoder('shift_jis').decode(buf); } wb = XLSX.read(t.replace(/^\ufeff/, ''), {type: 'string', raw: true}); } else wb = XLSX.read(buf, {cellDates: true});
  return wb.SheetNames.map(s => XLSX.utils.sheet_to_json(wb.Sheets[s], {header: 1, defval: '', raw: true, blankrows: false}));
}
async function forOcr(src, min = 2000) { // bigger and grey reads better
  const b = src instanceof HTMLCanvasElement ? src : await createImageBitmap(src, {imageOrientation: 'from-image'}), k = Math.min(3, Math.max(min / Math.max(b.width, b.height), Math.min(1, 3000 / Math.max(b.width, b.height)))), c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; const g = c.getContext('2d'); g.filter = 'grayscale(1) contrast(1.25)'; g.drawImage(b, 0, 0, c.width, c.height); return c;
}
async function ocr(canvases, langs, tell) {
  await script('vendor/tesseract.min.js'); let page = 0;
  const w = await Tesseract.createWorker(langs, 1, {workerPath: new URL('vendor/tesseract-worker.min.js', location).href, corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1', logger: m => tell(m.status === 'recognizing text' ? 'Reading page ' + (page + 1) + ' of ' + canvases.length + '…' : 'Getting the reader ready. The first time takes a minute…', m.status === 'recognizing text' ? (page + m.progress) / canvases.length * 100 : m.progress * 20)});
  const words = []; let text = ''; try { for (const c of canvases) { const {data} = await w.recognize(c); text += data.text + '\n'; for (const x of data.words || []) if (x.confidence > 20) words.push({t: x.text, x: x.bbox.x0, y: x.bbox.y0, w: x.bbox.x1 - x.bbox.x0, h: x.bbox.y1 - x.bbox.y0, p: page}); page++; } } finally { await w.terminate(); }
  return {words, text};
}
async function readPdf(file, tell) {
  const L = await import('./vendor/pdf.min.mjs'); L.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', location).href;
  const doc = await L.getDocument({data: await file.arrayBuffer(), isEvalSupported: false, cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/cmaps/', cMapPacked: true}).promise, words = [], pages = Math.min(doc.numPages, 30); let chars = 0;
  for (let i = 1; i <= pages; i++) { tell('Reading page ' + i + ' of ' + pages + '…', i / pages * 60); const pg = await doc.getPage(i), vp = pg.getViewport({scale: 1}), tc = await pg.getTextContent();
    for (const it of tc.items) { if (!it.str?.trim()) continue; const h = it.height || Math.abs(it.transform[3]) || 10, y = vp.height - it.transform[5] - h, cw = it.width / it.str.length; chars += it.str.trim().length;
      for (const m of it.str.matchAll(/\S+(?:\s{1,2}\S+)*/g)) words.push({t: m[0], x: it.transform[4] + m.index * cw, y, w: m[0].length * cw, h, p: i}); } }
  if (chars > pages * 25) return {rows: Parse.layoutRows(words)};
  const cs = []; for (let i = 1; i <= Math.min(pages, 8); i++) { const pg = await doc.getPage(i), vp = pg.getViewport({scale: 2.4}), c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; await pg.render({canvasContext: c.getContext('2d'), viewport: vp}).promise; cs.push(await forOcr(c)); }
  return {rows: Parse.layoutRows((await ocr(cs, 'eng+jpn', tell)).words), photo: true};
}
async function readInvoice(file) {
  if (!file) return; const run = ++readRun; if (!$('#invDlg').open) $('#invDlg').showModal(); $('#invTitle').textContent = 'Supplier invoice'; invStep('busy'); busy('Reading ' + file.name + '…', 5); const tell = (m, p) => { if (run === readRun) busy(m, p); };
  try {
    let out, photo = false; const img = /^image\//.test(file.type) || /\.(jpe?g|png|webp|heic)$/i.test(file.name);
    if (/\.(xlsx|xls|csv)$/i.test(file.name)) out = (await toGrid(file)).map(g => Parse.extract(Parse.gridRows(g), {grid: true})).sort((a, b) => b.lines.length - a.lines.length)[0];
    else if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') { const r = await readPdf(file, tell); photo = r.photo; out = Parse.extract(r.rows); }
    else if (img) { photo = true; out = Parse.extract(Parse.layoutRows((await ocr([await forOcr(file)], 'eng+jpn', tell)).words)); }
    else out = Parse.extract(Parse.textRows(await file.text()));
    if (run !== readRun || !$('#invDlg').open) return; const ids = img ? await savePhotos([file]) : [], f = img ? [] : [await storeFile(file)]; startEdit(out, {photos: ids, files: f, photo, name: file.name});
  } catch (e) { if (run !== readRun) return; console.error(e); invStep('start'); toast(navigator.onLine ? 'Couldn’t read that file: ' + (e.message || 'it may be damaged or locked') : 'Reading photos needs the internet the first time. Try again when you’re online.'); }
}
$('#pickInv').onchange = e => { const f = e.target.files[0]; e.target.value = ''; readInvoice(f); };
for (const el of [$('#invDrop'), $('#invDrop2')]) { el.ondragover = e => { e.preventDefault(); el.classList.add('over'); }; el.ondragleave = () => el.classList.remove('over'); el.ondrop = e => { e.preventDefault(); e.stopPropagation(); el.classList.remove('over'); readInvoice(e.dataTransfer.files[0]); }; }
$('#v_read').onclick = () => { const t = $('#v_paste').value; if (!t.trim()) { $('#v_paste').focus(); return; } startEdit(Parse.extract(Parse.textRows(t)), {}); }; $('#v_blank').onclick = () => startEdit({lines: [], totals: {}, tracking: [], currency: 'USD', date: ''}, {hand: true});
$('#invDlg').addEventListener('close', () => { readRun++; });

/* ---------- the review screen ---------- */
const openPos = () => Object.values(V.purchases).filter(p => p.kind !== 'counter' && !['received', 'cancelled'].includes(p.status));
const catOf = p => ({game: p?.game || '', type: p?.type || '', lang: p?.lang || ''});
function newLine(l = {}, hint) { const m = l.desc && Parse.bestMatch(l, Object.values(D.products)), c = Parse.categorize(l.desc || '', hint); return {id: uid(), desc: l.desc || '', code: l.code || '', raw: l.desc || '', qty: l.qty ?? 1, unit: l.unit ?? 0, per: '', pid: m?.p.id || null, sure: m?.score === 1, cat: c, check: l.check}; }
function startEdit(o, x) {
  const track = o.tracking?.[0], prior = track && openPos().find(p => !p.lines?.length && p.tracking?.some(t => t.no === track.no)), jp = o.currency === 'JPY';
  iv = {doc: {...(prior || {}), currency: o.currency || 'USD', shipping: o.totals.shipping, other: o.totals.other, discount: o.totals.discount, supplier: prior?.supplier || o.supplier, invoiceNo: o.invoiceNo, date: o.date || ymd(today()), tracking: track ? [track] : prior?.tracking || []}, lines: o.lines.map(l => newLine(l, jp ? {lang: 'Japanese'} : {})), photos: [...(prior?.photos || []), ...(x.photos || [])], files: [...(prior?.files || []), ...(x.files || [])], o, photo: x.photo, hand: x.hand, isNew: !prior};
  if (o.totals.tax && o.currency === 'USD') iv.doc.other = n(iv.doc.other) + o.totals.tax; if (!iv.lines.length) iv.lines.push(newLine()); showEdit();
}
function openInvoice(p) {
  if (!p) { iv = null; $('#invTitle').textContent = 'Supplier invoice'; $('#v_paste').value = ''; invStep('start'); $('#invDlg').showModal(); return; }
  iv = {doc: {...p}, lines: (p.lines || []).map(l => ({raw: l.desc, code: '', sure: true, cat: catOf(V.products[l.pid]), per: '', ...l})), photos: [...(p.photos || [])], files: p.files || [], fxTouched: true}; if (!iv.lines.length) iv.lines.push(newLine()); showEdit(); if (!$('#invDlg').open) $('#invDlg').showModal();
}
const F2 = {sup: 'supplier', no: 'invoiceNo', date: 'date', cur: 'currency', fx: 'fx', ship: 'shipping', oth: 'other', dis: 'discount', duty: 'duty', split: 'split'}, NUM2 = new Set(['fx', 'ship', 'oth', 'dis', 'duty']);
function showEdit() {
  const d = iv.doc, done = d.status === 'received'; $('#invTitle').textContent = d.id && !iv.isNew ? (d.kind === 'counter' ? 'Bought from a customer' : 'Invoice ' + (d.invoiceNo || '')) : 'Check the invoice'; for (const k in F2) $('#v_' + k).value = d[F2[k]] ?? (k === 'cur' ? 'USD' : k === 'split' ? 'value' : ''); $('#v_track').value = (d.tracking || []).map(t => t.no).join(', ');
  $('#delInv').hidden = !d.id || iv.isNew; $('#v_way').hidden = done; $('#v_here').textContent = done ? 'Save' : 'It’s here, add to stock'; invStep('edit'); strip($('#v_photos'), () => iv.photos, v => iv.photos = v, () => iv.files); drawLines(); curChanged(!iv.fxTouched);
}
function curChanged(look) {
  const c = $('#v_cur').value, w = c === 'USD' ? 'dollars' : FXN[c] + (c === 'EUR' ? 's' : ''); $('#v_fxW').hidden = c === 'USD'; $('#v_fxL').textContent = 'US dollars per ' + FXN[c]; $('#v_shipL').textContent = 'Shipping (' + w + ')'; $('#v_othL').textContent = 'Other fees (' + w + ')'; $('#v_disL').textContent = 'Discount (' + w + ')'; $('#v_fxNote').hidden = c === 'USD'; if (c !== 'USD' && look) getFx(); drawSums();
}
async function getFx() {
  const c = $('#v_cur').value, d = $('#v_date').value, me2 = iv; if (c === 'USD') return; $('#v_fxNote').textContent = 'Looking up the exchange rate…';
  try { const day = d && d < ymd(today()) ? d : 'latest', r = await (await fetch('https://api.frankfurter.dev/v1/' + day + '?base=' + c + '&symbols=USD')).json(); if (iv !== me2 || iv.fxTouched || $('#v_cur').value !== c) return; $('#v_fx').value = r.rates.USD; $('#v_fxNote').textContent = 'European Central Bank rate for ' + short(r.date) + '. If your bank or card charged a different rate, type that instead.'; }
  catch (e) { $('#v_fxNote').textContent = 'Couldn’t look up the rate. Type the one your bank or card used.'; } drawSums();
}
$('#v_fx').oninput = () => { iv.fxTouched = true; drawSums(); }; $('#v_cur').onchange = () => { iv.fxTouched = false; $('#v_fx').value = ''; curChanged(true); drawSums(); }; $('#v_date').onchange = () => { if (!iv.fxTouched) getFx(); }; ['ship', 'oth', 'dis', 'duty', 'split'].forEach(k => $('#v_' + k).addEventListener('input', () => drawSums()));
function readDoc() { const d = {...iv.doc}; for (const k in F2) { const v = $('#v_' + k).value.trim(); d[F2[k]] = v === '' ? null : NUM2.has(k) ? n(v) : v; } if (d.currency === 'USD') d.fx = null; d.lines = iv.lines.map(l => ({...l, qty: n(l.qty), unit: n(l.unit), per: n(l.per) > 1 ? n(l.per) : null})); return d; }
function drawLines() {
  $('#v_lines').innerHTML = iv.lines.map((l, i) => { const p = V.products[l.pid]; return '<div class="ivrow' + (l.check ? ' bad' : '') + '" data-i="' + i + '"><div class="ivtop"><input data-k="desc" value="' + esc(p ? p.title : l.desc) + '" placeholder="Item name" aria-label="Item name" autocomplete="off"><button type="button" class="lrdel" data-x aria-label="Remove line">×</button></div><div class="ires" data-res></div>'
    + '<div class="ivcat">' + (p ? '<span class="pill g ok">' + (l.sure ? 'Already stocked' : 'Looks like this one') + ' · ' + esc(p.sku) + '</span><button type="button" class="linkbtn" data-new>Not this, make a new item</button>' + (l.raw && l.raw !== p.title ? '<small>Invoice says: ' + esc(l.raw) + '</small>' : '')
      : '<span class="pill g neww">New item</span><select data-c="game" aria-label="Game">' + opts([...Parse.GAMES, 'Other'], l.cat.game, 'Game') + '</select><select data-c="type" aria-label="Type">' + opts(Parse.TYPES, l.cat.type, 'Type') + '</select><select data-c="lang" aria-label="Language">' + opts(Parse.LANGS, l.cat.lang, 'Language') + '</select>' + (l.cat.note ? '<span class="pill g">' + esc(l.cat.note) + '</span>' : '')) + '</div>'
    + '<div class="ivnums"><label>Quantity<input data-k="qty" type="number" min="0" step="any" inputmode="decimal" value="' + esc(l.qty) + '"></label><label>Price each<input data-k="unit" type="number" min="0" step="any" inputmode="decimal" value="' + esc(l.unit) + '"></label><label title="Buying cases but selling boxes? Put how many boxes are in each case.">Units in each<input data-k="per" type="number" min="1" step="1" inputmode="numeric" value="' + esc(l.per || '') + '" placeholder="1"></label><div class="ivout"><span>Line cost</span><b class="num" data-t></b></div><div class="ivout"><span>Real cost per unit</span><b class="num" data-e></b></div></div>'
    + (l.check ? '<small class="owe">Check this line: ' + esc(l.check) + '</small>' : '') + '</div>'; }).join('');
  $$('#v_lines .ivrow').forEach((el, i) => finder(el.querySelector('[data-k=desc]'), el.querySelector('[data-res]'), p => { const l = iv.lines[i]; l.pid = p.id; l.sure = true; drawLines(); }, {typed: () => { const l = iv.lines[i], v = el.querySelector('[data-k=desc]').value; if (!l.pid) { l.desc = v; if (!l.catTouched) { l.cat = Parse.categorize(v, $('#v_cur').value === 'JPY' ? {lang: 'Japanese'} : {}); for (const k of ['game', 'type', 'lang']) el.querySelector('[data-c=' + k + ']').value = l.cat[k] || ''; } } }})); drawSums();
}
$('#v_lines').addEventListener('input', e => { const r = e.target.closest('.ivrow'), l = r && iv.lines[+r.dataset.i]; if (!l) return; const k = e.target.dataset.k; if (k && k !== 'desc') { l[k] = e.target.value; if (l.check) { l.check = null; r.classList.remove('bad'); r.querySelector('small.owe')?.remove(); } drawSums(); } else if (e.target.dataset.c) { l.cat[e.target.dataset.c] = e.target.value; l.catTouched = true; } });
$('#v_lines').addEventListener('click', e => { const r = e.target.closest('.ivrow'); if (!r) return; const i = +r.dataset.i, l = iv.lines[i]; if (e.target.closest('[data-x]')) { iv.lines.splice(i, 1); drawLines(); } else if (e.target.closest('[data-new]')) { l.pid = null; l.desc = l.raw || l.desc; l.cat = Parse.categorize(l.desc); drawLines(); } });
$('#v_add').onclick = () => { iv.lines.push(newLine()); drawLines(); $$('#v_lines [data-k=desc]').pop().focus(); };
function drawSums() {
  if (!iv) return; const d = readDoc(), L = landed(d), cur = d.currency || 'USD', noFx = cur !== 'USD' && !n(d.fx), goods = sum(d.lines, l => l.qty * l.unit);
  $$('#v_lines .ivrow').forEach((el, i) => { el.querySelector('[data-t]').textContent = cur === 'USD' ? money(L.lines[i].goods) : cmoney(d.lines[i].qty * d.lines[i].unit, cur); el.querySelector('[data-e]').textContent = noFx ? '—' : money(L.lines[i].each); });
  $('#v_sum').innerHTML = [['Total cost', noFx ? '—' : money(L.total)], ['Goods', (cur !== 'USD' ? cmoney(goods, cur) + ' = ' : '') + (noFx ? '—' : money(L.goods))], ['Shipping, fees and import taxes', noFx ? '—' : money(L.extras)], ['Units', sum(L.lines, l => l.units).toLocaleString('en-US')]].map((x, i) => '<div><b class="num"' + (i === 1 && cur !== 'USD' ? ' style="font-size:16px;line-height:36px"' : '') + '>' + x[1] + '</b><span>' + x[0] + '</span></div>').join('');
  const o = iv.o, msg = []; if (o && !iv.hand) { const bad = iv.lines.filter(l => l.check).length, want = o.stated, ok = want != null && Math.abs(want - goods) <= Math.max(1, want * .001);
    if (!o.lines.length) msg.push(['', 'Couldn’t find a list of items in that. Add them below, or try a clearer photo or the original file.']);
    else { if (ok) msg.push(['ok', 'Read ' + many(o.lines.length, 'line') + ', and they add up to the invoice’s own total of ' + cmoney(want, cur) + '.']); else if (want != null) msg.push(['', 'These lines add up to ' + cmoney(goods, cur) + ', but the invoice says ' + cmoney(want, cur) + '. A line may be missing or misread.']); else msg.push(['info', 'Read ' + many(o.lines.length, 'line') + '. The invoice shows no total to check against, so compare the numbers yourself.']);
      if (!o.currencyFound) msg.push(['', 'The invoice doesn’t say which currency it’s in. Make sure ' + (cur === 'USD' ? 'US dollars' : FXN[cur]) + ' is right.']);
      if (bad) msg.push(['', many(bad, 'line') + ' to double-check, outlined below.']); if (iv.photo) msg.push(['info', 'This was read from a picture, so give the names and numbers a quick look.']); if (o.totals.tax && cur !== 'USD') msg.push(['info', 'The invoice lists ' + cmoney(o.totals.tax, cur) + ' of tax that isn’t included here. Add it to Other fees if you paid it.']); } }
  const dup = d.invoiceNo && Object.values(D.purchases).find(p => p.id !== d.id && p.invoiceNo === d.invoiceNo && (!d.supplier || !p.supplier || p.supplier === d.supplier)); if (dup) msg.push(['', 'Invoice ' + d.invoiceNo + ' was already added on ' + short(String(dup.createdAt).slice(0, 10)) + '. Saving this would count it twice.']);
  $('#v_check').innerHTML = msg.map(m => '<div class="note ' + m[0] + '" style="margin-bottom:8px">' + esc(m[1]) + '</div>').join('');
}
$('#v_no').oninput = $('#v_sup').oninput = drawSums;
$('#invForm').onsubmit = async e => {
  e.preventDefault(); if (!iv) return; const here = e.submitter?.value === 'here', d = readDoc(); if (demo && V.purchases[d.id]) { $('#invDlg').close(); toast(SAMPLE_MSG); return; }
  d.lines = d.lines.filter(l => l.pid || l.desc.trim()); if (!d.lines.length) { toast('Add at least one item'); return; } if (d.currency !== 'USD' && !n(d.fx)) { toast('Fill in the exchange rate so the cost is in dollars'); $('#v_fx').focus(); return; }
  const ops = [], fresh = new Map(), done = d.status === 'received';
  d.lines = d.lines.map((l, i) => { let p = l.pid && D.products[l.pid]; const key = Parse.norm(l.raw);
    if (!p) { const t = l.desc.trim(), k = Parse.norm(t); p = fresh.get(k) || Object.values(D.products).find(x => Parse.norm(x.title) === k); if (!p) { const {note, ...c} = l.cat; p = newProduct({title: t, ...c, barcode: /^\d{12,13}$/.test(l.code) ? l.code : null, notes: note}); fresh.set(k, p); } }
    // Remember what this supplier calls it, so next time it matches by itself.
    if (key && key !== Parse.norm(p.title) && !(p.aliases || []).includes(key)) { p = {...p, aliases: [...(p.aliases || []), key].slice(-12)}; if (fresh.has(Parse.norm(p.title))) fresh.set(Parse.norm(p.title), p); }
    ops.push(['products', p.id, p]); const o = {id: l.id, pid: p.id, desc: l.raw || p.title, qty: l.qty, unit: l.unit}; if (l.per) o.per = l.per; if (l.recv != null) { o.recv = l.recv; o.recvDate = l.recvDate; } if (here && !done || done) { delete o.recv; if (l.recvDate) o.recvDate = l.recvDate; } return o; });
  const nos = $('#v_track').value.split(/[,;]+/).map(s => s.trim()).filter(Boolean); d.tracking = nos.map(no => { const s = no.replace(/\s/g, ''); return (iv.doc.tracking || []).find(t => t.no === s) || Parse.findTracking(no)[0] || {carrier: 'FedEx', no: s}; });
  d.id = d.id || uid(); d.kind = d.kind || 'supplier'; d.createdAt = d.createdAt || nowISO(); d.photos = iv.photos; d.files = iv.files; if (here && !done) { d.status = 'received'; d.recvDate = ymd(today()); } else if (!done) d.status = d.tracking.length ? 'shipped' : 'ordered';
  if (d.kind === 'counter') { const k = d.pay?.credit ? 'credit' : 'cash'; d.pay = {...d.pay, [k]: r2(Math.max(0, landed(d).total - n(d.pay?.trade)))}; }
  ops.push(['purchases', d.id, d]); $('#invDlg').close(); const L = landed(d), undo = await commit(ops); toast((done ? 'Saved' : here ? 'Added ' + many(sum(L.lines, l => l.units), 'unit') + ' to stock' : 'Saved. It’s on the way') + ' · ' + money(L.total), undo); if (!done) go(here ? 'inventory' : 'incoming');
};
$('#delInv').onclick = async () => { const p = iv.doc; if (demo) { $('#invDlg').close(); toast(SAMPLE_MSG); return; } if (!(await ask('Delete this purchase?', 'Its ' + many((p.lines || []).length, 'line') + ' will be taken back out of stock and out of your costs. The items stay in your list.', 'Delete'))) return; $('#invDlg').close(); toast('Purchase deleted', await commit([['purchases', p.id, null]])); };

/* ---------- incoming page ---------- */
const trackUrl = t => ({FedEx: 'https://www.fedex.com/fedextrack/?trknbr=', UPS: 'https://www.ups.com/track?tracknum=', USPS: 'https://tools.usps.com/go/TrackConfirmAction?tLabels=', DHL: 'https://www.dhl.com/us-en/home/tracking.html?tracking-id=', 'Japan Post': 'https://trackings.post.japanpost.jp/services/srv/search/direct?locale=en&reqCodeNo1='})[t.carrier];
const partly = p => p.status !== 'received' && (p.lines || []).some(l => n(l.recv) > 0);
const statusPill = p => '<span class="pill ' + (p.status === 'received' ? 's">Here' : partly(p) ? 'o">Partly here' : p.status === 'shipped' ? 'way">Shipped' : '">Ordered') + '</span>';
function renderIncoming() {
  const open = openPos().sort((a, b) => String(a.date).localeCompare(b.date)); $('#incN').textContent = open.length || ''; $('#wayh').textContent = open.length ? 'On the way: ' + money(sum(open, p => landed(p).total)) : 'Nothing on the way';
  $('#way').innerHTML = open.map(p => { const L = landed(p); return '<div class="card"><div class="dh"><h3>' + esc(p.supplier || 'Unknown sender') + '</h3>' + statusPill(p) + '</div>' + (p.tracking || []).map(t => { const u = trackUrl(t); return '<p>' + esc(t.carrier) + ' ' + (u ? '<a class="track" target="_blank" rel="noopener" href="' + esc(u + encodeURIComponent(t.no)) + '">' + esc(t.no) + '</a>' : '<b>' + esc(t.no) + '</b>') + '</p>'; }).join('')
    + '<dl class="kv"><dt>Invoice</dt><dd>' + esc(p.invoiceNo || '—') + '</dd><dt>Date</dt><dd>' + esc(short(p.date)) + '</dd><dt>Units</dt><dd class="num">' + sum(L.lines, l => l.units) + '</dd><dt>Total cost</dt><dd class="num">' + money(L.total) + '</dd></dl>' + (p.lines?.length ? '<p class="mute">' + esc(p.lines.slice(0, 3).map(l => sum([l], x => x.qty * (x.per || 1)) + ' × ' + (V.products[l.pid]?.title || l.desc)).join(', ')) + (p.lines.length > 3 ? ' and ' + (p.lines.length - 3) + ' more' : '') + '</p>' : '<p class="mute">No invoice yet. Drop it above and it joins up by tracking number.</p>')
    + '<div class="acts">' + (p.lines?.length ? '<button class="btn sm pri" type="button" data-rec="' + esc(p.id) + '">Check in</button>' : '') + '<button class="btn sm" type="button" data-po="' + esc(p.id) + '">Open</button></div></div>'; }).join('');
  $$('#pfilters button').forEach(b => b.setAttribute('aria-pressed', b.dataset.pf === pfilter)); const all = vals('purchases').filter(p => pfilter === 'all' || (pfilter === 'counter') === (p.kind === 'counter')).sort((a, b) => String(b.date).localeCompare(a.date) || String(b.createdAt).localeCompare(a.createdAt));
  $('#pbody').innerHTML = all.slice(0, plimit).map(p => { const L = landed(p); return '<tr><td>' + esc(short(p.date)) + '</td><td class="ttl">' + esc(p.supplier || 'Unknown sender') + (p.customer && p.customer !== p.supplier ? ', ' + esc(p.customer) : '') + '<small>' + esc(p.kind === 'counter' ? [['cash', 'cash'], ['credit', 'store credit'], ['trade', 'trade']].filter(x => n(p.pay?.[x[0]])).map(x => money(n(p.pay[x[0]])) + ' ' + x[1]).join(', ') : p.invoiceNo ? 'Invoice ' + p.invoiceNo : '') + '</small></td><td class="r num" data-l="Units">' + sum(L.lines, l => l.units) + '</td><td class="r num" data-l="Goods">' + money(L.goods) + '</td><td class="r num" data-l="Shipping and import taxes">' + (L.extras ? money(L.extras) : '<span class="mute">—</span>') + '</td><td class="r num" data-l="Total"><b>' + money(L.total) + '</b></td><td>' + statusPill(p) + '</td><td><div class="racts"><button class="btn sm ghost" type="button" data-po="' + esc(p.id) + '">Open</button></div></td></tr>'; }).join('') || '<tr><td colspan="8"><div class="empty">Invoices and customer buys will be listed here.</div></td></tr>';
  $('#pmore').innerHTML = all.length > plimit ? '<button class="btn" type="button" data-more="po">Show more</button>' : '';
}

/* ---------- check in ---------- */
let rec = null;
function openReceive(p) {
  rec = p; const L = landed(p); $('#recTitle').textContent = 'Check in ' + (p.supplier || 'delivery'); $('#recLabels').checked = false;
  $('#recList').innerHTML = p.lines.map((l, i) => { const left = L.lines[i].units - Core.gotUnits(p, l), pr = V.products[l.pid] || {}; return '<div class="ivrow" data-i="' + i + '"><b>' + esc(pr.title || l.desc) + '</b><div class="g4"><label>Arrived' + ' (of ' + left + ')<input type="number" min="0" step="1" inputmode="numeric" data-g value="' + left + '"></label><label>Cost each<input value="' + money(L.lines[i].each) + '" readonly tabindex="-1"></label><label>Sell for<input type="number" min="0" step="0.01" inputmode="decimal" data-p value="' + esc(pr.price ?? '') + '" placeholder="0.00"></label><label>Location<input data-b list="bins" maxlength="14" value="' + esc(pr.bin || '') + '"></label></div></div>'; }).join(''); $('#recDlg').showModal();
}
$('#recForm').onsubmit = async e => {
  e.preventDefault(); $('#recDlg').close(); if (demo) { toast(SAMPLE_MSG); return; } const p = D.purchases[rec.id], L = landed(p), d = ymd(today()), pops = new Map(), labels = []; let units = 0, short1 = 0;
  const lines = p.lines.map((l, i) => { const r = $('#recList [data-i="' + i + '"]'), g = Math.max(0, Math.round(n(r.querySelector('[data-g]').value))), pr = pops.get(l.pid) || D.products[l.pid], price = r.querySelector('[data-p]').value, bin = binOf(r.querySelector('[data-b]').value), had = Core.gotUnits(p, l); units += g; short1 += Math.max(0, L.lines[i].units - had - g);
    if (pr) { const q2 = {...pr, price: price === '' ? pr.price : n(price), bin: bin || pr.bin}; pops.set(l.pid, q2); for (let k = 0; k < g && labels.length < 500; k++) labels.push(q2); } return {...l, recv: had + g, ...(g ? {recvDate: d} : {})}; });
  const undo = await commit([...[...pops].map(([id, x]) => ['products', id, x]), ['purchases', p.id, {...p, lines, status: short1 ? p.status : 'received', recvDate: d}]]); toast(many(units, 'unit') + ' added to stock' + (short1 ? '. ' + many(short1, 'unit') + ' still to come' : ''), undo); if ($('#recLabels').checked) printLabels(labels);
};

/* ---------- shipping labels ---------- */
let shPhoto = null, shRun = 0;
function openShip(tr) { shPhoto = null; $('#shImg').hidden = true; $('#shMsg').textContent = 'Get the whole label in the photo, flat and in good light.'; $('#sh_no').value = ''; $('#sh_car').value = 'FedEx'; shipOpts(); if (tr) gotTrack(tr); $('#shipDlg').showModal(); }
function shipOpts(sel) { $('#sh_po').innerHTML = openPos().map(p => '<option value="' + esc(p.id) + '">' + esc((p.supplier || 'Unknown sender') + (p.invoiceNo ? ' · ' + p.invoiceNo : '') + ' · ' + short(p.date) + (p.lines?.length ? ' · ' + money(landed(p).total) : '')) + '</option>').join('') + '<option value="new">New delivery, invoice to come</option>'; if (sel) $('#sh_po').value = sel; }
function gotTrack(t) { $('#sh_no').value = t.no; $('#sh_car').value = t.carrier; const p = Object.values(V.purchases).find(p => p.tracking?.some(x => x.no === t.no)); if (p && openPos().includes(p)) { shipOpts(p.id); $('#shMsg').textContent = 'Found it: this is the ' + (p.supplier || 'delivery') + ' order.'; } else $('#shMsg').textContent = p ? 'This tracking number belongs to an order that’s already checked in.' : 'Read ' + t.carrier + ' ' + t.no + '. Pick which order it belongs to.'; }
$('#sh_no').onchange = () => { const t = Parse.findTracking($('#sh_no').value)[0]; if (t) gotTrack(t); };
$('#shScan').onclick = () => openCam('Point at the long barcode on the label.', t => { const x = Parse.trackingFromBarcode(t); if (x) gotTrack(x); return !!x; });
$('#shSnap').onclick = () => pickPhotos(coarse, async f => {
  const run = ++shRun; $('#shMsg').textContent = 'Reading the label…'; $('#shImg').src = URL.createObjectURL(f[0]); $('#shImg').hidden = false; [shPhoto] = await savePhotos([f[0]]);
  try { const t = await readLabel(f[0]); if (run !== shRun || !$('#shipDlg').open) return; if (t) gotTrack(t); else $('#shMsg').textContent = 'Couldn’t read a tracking number in that photo. Type it in, or try again closer up.'; } catch (e) { console.error(e); if (run === shRun) $('#shMsg').textContent = 'Couldn’t read that photo. Type the tracking number in.'; }
});
async function readLabel(file) {
  const b = await createImageBitmap(file, {imageOrientation: 'from-image'}), det = await detector(), all = []; if (det) try { for (const x of await det.detect(b)) all.push(x.rawValue); } catch (e) {}
  // No built-in reader, or it saw nothing: try strips of the photo at two sizes with our own.
  if (!all.some(Parse.trackingFromBarcode)) for (const k of [1, .5]) { const c = document.createElement('canvas'); c.width = b.width * k; c.height = b.height * k; const g = c.getContext('2d', {willReadFrequently: true}); g.drawImage(b, 0, 0, c.width, c.height); const H = Math.round(c.height / 3); for (let y = 0; y + H <= c.height; y += Math.round(H / 2)) { const t = readCode128(g.getImageData(0, y, c.width, H)); if (t) all.push(t); } const W = Math.round(c.width / 3); for (let x = 0; x + W <= c.width; x += Math.round(W / 2)) { const t = readCode128(g.getImageData(x, 0, W, c.height)); if (t) all.push(t); } }
  for (const t of all) { const x = Parse.trackingFromBarcode(t); if (x) return x; }
  $('#shMsg').textContent = 'No barcode found, reading the text instead…'; const r = await ocr([await forOcr(file)], 'eng', m => $('#shMsg').textContent = m); return Parse.findTracking(r.text)[0] || null;
}
$('#shipForm').onsubmit = async e => {
  e.preventDefault(); const here = e.submitter?.value === 'here', no = $('#sh_no').value.replace(/\s/g, ''), id = $('#sh_po').value; $('#shipDlg').close(); if (demo && id !== 'new') { toast(SAMPLE_MSG); return; }
  const p = id === 'new' ? {id: uid(), kind: 'supplier', date: ymd(today()), createdAt: nowISO(), lines: []} : {...D.purchases[id]}; p.tracking = [...(p.tracking || []).filter(t => t.no !== no), {carrier: $('#sh_car').value, no}]; if (p.status !== 'received') p.status = 'shipped'; if (shPhoto) p.photos = [...(p.photos || []), shPhoto];
  const undo = await commit([['purchases', p.id, p]]); go('incoming'); if (here && p.lines.length) openReceive(D.purchases[p.id]); else toast(here ? 'Saved. Add the invoice to check it in.' : 'Tracking saved', undo);
};
