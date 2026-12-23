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
