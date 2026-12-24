// Run with: node --test
const test = require('node:test'), A = require('node:assert'), C = require('../core.js'), P = require('../parse.js');
const near = (a, b, m) => A.ok(Math.abs(a - b) < .011, (m || '') + ' ' + a + ' vs ' + b);

test('landed cost: yen invoice with freight and duty adds up to the cent', () => {
  const p = {currency: 'JPY', fx: .0062, shipping: 30000, duty: 85.5, lines: [{pid: 'a', qty: 20, unit: 9800}, {pid: 'b', qty: 3, unit: 60000, per: 12}]};
  const L = C.landed(p); near(L.goods, (196000 + 180000) * .0062); near(L.total, L.goods + 186 + 85.5); near(L.lines.reduce((t, l) => t + l.total, 0), L.total);
  A.equal(L.lines[1].units, 36);
});
test('stock, average cost and profit', () => {
  const d = {products: {a: {}}, purchases: {p1: {id: 'p1', status: 'received', date: '2026-01-01', lines: [{pid: 'a', qty: 10, unit: 10}]}, p2: {id: 'p2', status: 'received', date: '2026-01-05', lines: [{pid: 'a', qty: 10, unit: 20}]}, p3: {id: 'p3', status: 'ordered', date: '2026-01-06', lines: [{pid: 'a', qty: 5, unit: 20, recv: 2}]}},
    sales: {s1: {id: 's1', date: '2026-01-03', lines: [{pid: 'a', qty: 5, price: 30}], fee: 10}, s2: {id: 's2', date: '2026-01-07', lines: [{pid: 'a', qty: 1, price: 30}], payout: 25}}};
  const r = C.compute(d), a = r.stock.get('a'); A.equal(a.on, 10 - 5 + 10 + 2 - 1); A.equal(a.order, 3);
  near(r.sales.get('s1').profit, 150 - 10 - 50); near(r.sales.get('s2').cogs, (5 * 10 + 10 * 20 + 2 * 20) / 17);
  A.deepEqual(C.localNet(d), {a: 16});
});
test('opening a case into boxes carries the cost', () => {
  const d = {products: {}, purchases: {p: {id: 'p', status: 'received', date: '2026-01-01', lines: [{pid: 'case', qty: 2, unit: 1200}]}}, adjusts: {b: {kind: 'break', from: 'case', to: 'box', qty: 1, toQty: 12, date: '2026-01-02'}}, sales: {}};
  const r = C.compute(d); A.equal(r.stock.get('case').on, 1); A.equal(r.stock.get('box').on, 12); near(r.stock.get('box').avg, 100);
});
test('sold before it was received still finds the cost; no cost is flagged', () => {
  const d = {products: {}, purchases: {p: {id: 'p', status: 'received', date: '2026-02-01', lines: [{pid: 'a', qty: 2, unit: 7}]}}, sales: {s: {id: 's', date: '2026-01-01', lines: [{pid: 'a', qty: 1, price: 10}]}, t: {id: 't', date: '2026-01-01', lines: [{pid: 'z', qty: 1, price: 10}]}}};
  const r = C.compute(d); near(r.sales.get('s').cogs, 7); A.equal(r.stock.get('a').on, 1); A.equal(r.sales.get('t').unknown, true);
});
test('categories from titles', () => {
  const c = t => P.categorize(t);
  A.deepEqual([c('Japanese Pokemon TCG 30th Anniversary Booster Box').game, c('Japanese Pokemon TCG 30th Anniversary Booster Box').type, c('Japanese Pokemon TCG 30th Anniversary Booster Box').lang], ['Pokémon', 'Booster box', 'Japanese']);
  A.equal(c('Acrylic English Pokemon Booster Box Case with Magnetic Lid').type, 'Supplies');
  A.equal(c('English Pokemon TCG 30th Anniversary ETB [Tears/Blemishes in Seal]').type, 'Elite Trainer Box');
  A.equal(c('One Piece OP-09 Booster Box Case (12 boxes)').type, 'Case');
  const s = c('PSA 10 Japanese Umbreon ex 217/187 #12345678'); A.deepEqual([s.type, s.grade, s.cert], ['Slab', '10', '12345678']);
  const k = c('Charizard ex 199/165 NM'); A.deepEqual([k.type, k.num, k.cond, k.game], ['Single', '199/165', 'NM', 'Pokémon']);
  A.equal(c('ポケモンカードゲーム テラスタルフェスex BOX').lang, 'Japanese'); A.equal(c('One Piece OP05-119 Luffy').num, 'OP05-119');
  A.equal(c('[No Shrink] Japanese Pokemon TCG Booster Box').note, 'No shrink');
  A.equal(c('One Piece Card Game Gift Collection Heroines Edition GC-2026').game, 'One Piece');
});
test('categories from real store titles', () => {
  const c = t => { const x = P.categorize(t); return [x.game, x.type]; }, K = 'Pokémon';
  for (const [t, g, y] of [['Charizard V #SWSH050/307 - SWSH Black Star Promos - Near Mint', K, 'Single'], ["Rocket's Zapdos #15/25 - Celebrations: Classic Collection - Near Mint / Holofoil", K, 'Single'], ['Psyduck #7 - Mega Evolution Black Star Promos - Near Mint / Holofoil', K, 'Single'], ['English Twilight Masquerade Sleeved Booster Pack', K, 'Booster pack'], ['MTG: Spider-Man Sleeved Play Booster Pack', 'Magic: The Gathering', 'Booster pack'], ['English Pokemon TCG Black Bolt Binder Collection', K, 'Collection box'], ["My Little Pony TCG: Hearth's Warming Eve Trading Cards - 10-Pack Gift Bundle (With Sleeves)", 'My Little Pony', 'Bundle'], ['Riftbound: League of Legends Sleeves - Ahri', 'Riftbound', 'Supplies'], ['English Booster Pack Acrylic Display Case with Magnetic Lid', undefined, 'Supplies'], ['Riftbound Origins Jynx Champion Deck', 'Riftbound', 'Starter deck'], ['Ascended Heroes Tin - Mega Emboar Ex', K, 'Tin'], ['Weiss Schwarz: Sword Art Online Extra Booster Box (Sealed Case)', 'Weiss Schwarz', 'Case'], ['2024 One Piece Eb01 Extra Booster -memorial Collection- Cavendish #012 PSA 10', 'One Piece', 'Slab'], ['English Frieren: Beyond Journeys End Reprint Booster Box', undefined, 'Booster box']]) A.deepEqual(c(t), [g, y], t);
  const l = P.categorize('Shuckle #HGSS15/25 - HGSS Black Star Promos - Lightly Played / Holofoil'); A.deepEqual([l.cond, l.num], ['LP', 'HGSS15/25']);
});
test('spreadsheet invoice', () => {
  const o = P.extract(P.gridRows([['Tokyo Cards Co., Ltd.'], ['Invoice No.', 'TC-20261201'], ['Date', '2026/12/01'], [], ['No', 'Product Name', 'Qty', 'Unit Price (JPY)', 'Amount (JPY)'],
    [1, 'Pokemon SV8a Terastal Festival ex Booster Box', 20, 9800, 196000], [2, 'One Piece OP-09 Booster Box', 24, 5200, 124800], ['', '', '', 'Subtotal', 320800], ['', '', '', 'Shipping', 28000], ['', '', '', 'Total', 348800], ['FedEx Tracking', '7712 3456 7899']]), {grid: true});
  A.equal(o.lines.length, 2); A.equal(o.lines[1].qty, 24); A.equal(o.lines[1].desc, 'One Piece OP-09 Booster Box'); A.equal(o.supplier, 'Tokyo Cards Co., Ltd.'); A.equal(o.lines[1].unit, 5200); A.equal(o.totals.shipping, 28000); A.equal(o.matches, true); A.equal(o.invoiceNo, 'TC-20261201'); A.equal(o.date, '2026-12-01'); A.equal(o.currency, 'JPY');
});
test('Japanese headings', () => {
  const o = P.extract(P.gridRows([['請求書番号', 'A-1009'], ['発行日', '2026年12月3日'], ['品名', '数量', '単価', '金額'], ['ワンピースカード OP-10 BOX', '１２個', '¥5,400', '¥64,800'], ['送料', '', '', '¥9,000'], ['合計', '', '', '¥73,800']]), {grid: true});
  A.equal(o.lines.length, 1); A.equal(o.lines[0].qty, 12); A.equal(o.lines[0].unit, 5400); A.equal(o.totals.shipping, 9000); A.equal(o.matches, true); A.equal(o.date, '2026-12-03'); A.equal(o.invoiceNo, 'A-1009');
});
test('text pasted from a chat', () => {
  const o = P.extract(P.textRows('Hi! here is your order\n10x Pokemon 151 booster box @ 14,500\nOne Piece OP-09 box x 5 = 26,000\nSV8a box x 3 @ 9,800 yen\nShipping: 12,000\nTotal: 212,400 yen\nThanks'));
  A.deepEqual(o.lines.map(l => [l.qty, l.unit]), [[10, 14500], [5, 5200], [3, 9800]]); A.equal(o.totals.shipping, 12000); A.equal(o.matches, true);
});
test('positions: right-aligned numbers and a wrapped name', () => {
  const w = (t, x, y, len) => ({t, x, y, w: len || t.length * 6, h: 10, p: 1});
  const o = P.extract(P.layoutRows([w('Description', 40, 100), w('Qty', 300, 100), w('Unit', 360, 100, 22), w('Price', 385, 100, 28), w('Amount', 460, 100, 40),
    w('Japanese Pokemon Mega Dream', 40, 120), w('10', 306, 120), w('$52.50', 377, 120, 36), w('$525.00', 458, 120, 42), w('Booster Box', 40, 133), w('Lorcana Set 9 Booster Box', 40, 150), w('2', 312, 150), w('$88.00', 377, 150, 36), w('$176.00', 458, 150, 42), w('Total', 400, 180), w('$701.00', 458, 180, 42)]));
  A.equal(o.lines.length, 2); A.equal(o.lines[0].desc, 'Japanese Pokemon Mega Dream Booster Box'); A.equal(o.lines[0].unit, 52.5); A.equal(o.matches, true); A.equal(o.currency, 'USD');
});
test('an invoice that does not add up is flagged', () => { const o = P.extract(P.gridRows([['Item', 'Qty', 'Price', 'Amount'], ['Booster box', 2, 50, 100], ['Subtotal', '', '', 900]]), {grid: true}); A.equal(o.matches, false); });
test('FedEx numbers', () => {
  const mk = s => { let t = 0; for (let i = 0; i < 11; i++) t += +s[i] * [3, 1, 7][i % 3]; return s + t % 11 % 10; };
  const no = mk('77123456789'); A.ok(P.fedexOK(no)); A.ok(!P.fedexOK(no.slice(0, 11) + (+no[11] + 1) % 10));
  A.equal(P.trackingFromBarcode('1001891234560000000000' + no).no, no); A.deepEqual(P.findTracking('FedEx ' + no.replace(/(\d{4})(?=\d)/g, '$1 ')), [{carrier: 'FedEx', no}]);
  A.equal(P.fedexOK('986578788855'), true); // FedEx's own published example number
});
test('matching to stock never crosses set codes or languages', () => {
  const ps = [{id: '1', title: 'Japanese One Piece OP08 Booster Box', type: 'Booster box', lang: 'Japanese', game: 'One Piece'}, {id: '2', title: 'Japanese One Piece OP09 Booster Box', type: 'Booster box', lang: 'Japanese', game: 'One Piece'}, {id: '3', title: 'English One Piece OP09 Booster Box', type: 'Booster box', lang: 'English', game: 'One Piece'}];
  A.equal(P.bestMatch({desc: 'One Piece Japanese OP-09 Booster Boxes'}, ps).p.id, '2'); A.equal(P.bestMatch({desc: 'One Piece Japanese OP-10 Booster Box'}, ps), null);
  ps[0].aliases = [P.norm('ワンピース 二つの伝説 BOX')]; A.equal(P.bestMatch({desc: 'ワンピース 二つの伝説 BOX'}, ps).p.id, '1');
});
test('sales reports: eBay with a label, and TikTok without a payout', () => {
  const e = P.readSales([['Transaction report'], ['Transaction creation date', 'Type', 'Order number', 'Item title', 'Custom label', 'Quantity', 'Item subtotal', 'Net amount'], ['Dec 1, 2026', 'Order', '11-22', 'OP09 box', 'DT-1', '1', '100', '86.5'], ['Dec 1, 2026', 'Shipping label', '11-22', '--', '--', '--', '--', '-6.50']], 'eBay').orders;
  A.equal(e.length, 1); A.equal(e[0].payout, 80); A.equal(e[0].date, '2026-12-01');
  const t = P.readSales([['Order ID', 'Order Status', 'Seller SKU', 'Product Name', 'Quantity', 'SKU Subtotal After Discount', 'Created Time'], ['577', 'Completed', 'DT-2', 'Pack', 2, 30, '12/05/2026 10:00:00 AM'], ['578', 'Canceled', 'DT-2', 'Pack', 1, 15, '12/05/2026']], 'TikTok Shop', 10);
  A.equal(t.orders.length, 1); A.equal(t.skipped, 1); A.equal(t.orders[0].payout, 27); A.equal(t.orders[0].estimated, true);
});
test('currency is never silently guessed', () => {
  const j = P.extract(P.gridRows([['品名', '数量', '単価', '金額'], ['OP-10 BOX', 12, 5300, 63600]]), {grid: true}); A.equal(j.currency, 'JPY'); A.equal(j.currencyFound, false);
  const u = P.extract(P.gridRows([['Item', 'Qty', 'Price'], ['OP-10 box', 12, 53]]), {grid: true}); A.equal(u.currency, 'USD'); A.equal(u.currencyFound, false);
});
test('TikTok order file: coupons by day add up, cancelled orders and repeated lines are handled', () => {
  const T = require('../tiktok.js'), h = 'Order ID,Order Status,Product Name,SKU Subtotal Before Discount,SKU Platform Discount,SKU Seller Discount,SKU Subtotal After Discount,Payment platform discount,Taxes,Order Amount,Order Refund Amount,Created Time\r\n', note = 'Platform unique order ID.,,,,,,,,,,,\r\n';
  const d = T.read('\ufeff' + h + note + '1,Completed,"Box, ""big""\n two",50.00,5.00,3.00,42.00,1.00,4.00,50.00,0,03/02/2026 9:00:00 AM\t\r\n1,Completed,B,10.00,0,0,10.00,1.00,4.00,60.00,0,03/02/2026 9:00:00 AM\r\n2,Canceled,B,99,0,0,99,0,0,99,0,03/02/2026 9:00:00 AM\r\n3,Shipped,B,20,0,0,20,0,2,22,22,03/03/2026 9:00:00 AM');
  A.deepEqual(Object.keys(d), ['2026-03-02', '2026-03-03']); const t = T.total(d, '2026-03-01', '2026-04-01');
  A.equal(t.orders, 2); A.equal(t.used, 1); near(t.list, 80); near(t.ours, 3); near(t.theirs, 6); near(t.paid, 56); near(t.refund, 20); near(t.list - t.ours - t.theirs + t.ship - t.refund, t.paid);
  A.equal(T.total(d, '2026-03-03', '2026-03-04').orders, 1); A.throws(() => T.read('a,b\n1,2'), /order file/);
  A.deepEqual(T.merge({x: [10], y: [5]}, {x: [3], y: [6], z: [1]}), {x: [10], y: [6], z: [1]});
});
test('bottom sellers leave out cards and accessories; acrylics are judged on 90 days', () => {
  const K = require('../acrylics.js'), t = (type, title = 'x') => K.isSealed({type, title});
  A.deepEqual(['Single', 'Slab', 'Supplies', 'Booster box', 'Booster pack', 'Bundle'].map(x => t(x)), [false, false, false, true, true, true]); A.equal(t(undefined, 'Promo Pikachu Single'), false); A.equal(t(undefined, 'Trainers Tool Kit'), true);
  A.equal(K.isAcrylic({type: 'Supplies', title: 'PSA Acrylic Slab Case'}), true); A.equal(K.isAcrylic({type: 'Supplies', title: 'Playmat'}), false);
  A.deepEqual([[60, 60], [200, 60], [20, 0], [0, 9], [0, 0]].map(x => K.paceOf(...x, 200).k), ['moving', 'slow', 'none', 'out', 'gone']); A.equal(K.paceOf(20, 0, 5).k, 'fresh'); near(K.paceOf(60, 60).months, 3);
});
