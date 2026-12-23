// The Shopify sync against a pretend store. Run with: node --test
const test = require('node:test'), A = require('node:assert'); global.Core = require('../core.js'); global.Parse = require('../parse.js'); global.Market = require('../market.js'); const {runSync, runMarket, olderSales, pastSales, checkShop} = require('../supabase/sync.src.js');
const M = a => ({shopMoney: {amount: String(a)}});
function world() {
  const shop = {v: {}, orders: [], keys: new Set(), calls: [], saves: 0, failNext: null}, st = {id: 1}, L = {}, R = {products: {}, purchases: {}, sales: {}, adjusts: {}, supplies: {}, settings: {}}; let k = 100, t = 0;
  const addV = (id, title, sku, price, q, x = {}) => shop.v[id] = {id: 'gid://shopify/ProductVariant/' + id, title: 'Default Title', sku, barcode: null, price: String(price), product: {id: 'gid://shopify/Product/' + id, title, productType: '', vendor: '', tags: x.tags || []}, item: 'gid://shopify/InventoryItem/' + id, q, cost: x.cost, createdAt: x.created};
  const gql = async (q, v) => { const op = q.match(/(?:query|mutation) (\w+)/)[1]; shop.calls.push(op); shop.during?.(op);
    if (op === 'DtShop') return {shop: {name: 'Shop', currencyCode: 'USD', ianaTimezone: 'America/Los_Angeles'}, currentAppInstallation: {accessScopes: [{handle: 'read_orders'}, ...(shop.all ? [{handle: 'read_all_orders'}] : [])]}, locations: {nodes: [{id: 'L1', name: 'Store', isActive: true}]}};
    if (op === 'DtLocation') return {location: {id: 'L1'}};
    if (op === 'DtVariants') return {productVariants: {pageInfo: {}, nodes: Object.values(shop.v).map(x => ({...x, inventoryItem: {id: x.item, tracked: true, unitCost: x.cost ? {amount: String(x.cost)} : null, inventoryLevel: x.q == null ? null : {quantities: [{name: 'available', quantity: x.q}]}}}))}};
    if (op === 'DtOrders') return {orders: {pageInfo: {}, nodes: shop.orders}};
    if (op === 'DtAdjust') { const c = v.input.changes[0], x = Object.values(shop.v).find(y => y.item === c.inventoryItemId); if (!shop.keys.has(v.key)) { shop.keys.add(v.key); x.q += c.delta; } if (shop.failNext) { shop.failNext = null; throw new Error('connection lost'); } return {inventoryAdjustQuantities: {userErrors: []}}; }
    if (op === 'DtActivate') { Object.values(shop.v).find(y => y.item === v.item).q = 0; return {inventoryActivate: {userErrors: []}}; }
    if (op === 'DtCost') { Object.values(shop.v).find(y => y.item === v.id).cost = v.input.cost; return {inventoryItemUpdate: {userErrors: []}}; }
    if (op === 'DtPrice') { const x = v.variants[0]; A.equal(shop.v[x.id.split('/').pop()].product.id, v.product); shop.v[x.id.split('/').pop()].price = x.price; return {productVariantsBulkUpdate: {userErrors: []}}; }
    if (op === 'DtCreate') { const id = ++k, i = v.input, x = addV(id, i.title, i.variants[0].sku, i.variants[0].price, null, {tags: i.tags}); x.status = i.status; return {productSet: {product: {id: 'p', variants: {nodes: [{id: x.id, inventoryItem: {id: x.item}}]}}, userErrors: []}}; } };
  const cp = x => JSON.parse(JSON.stringify(x)), db = {state: async () => ({...st}), setState: async s => Object.assign(st, s), links: async () => cp(Object.values(L)), linkAll: async a => { shop.saves++; if (shop.linkFail) { shop.linkFail = 0; throw new Error('timed out'); } for (const l of a) L[l.product_id] = cp(l); }, load: async () => cp(R), putAll: async a => { shop.saves++; for (const r of a) R[r.col][r.id] = cp(r.doc); }, remove: async (c, id) => { delete R[c][id]; }};
  const now = () => new Date(Date.UTC(2026, 11, 1, 20, t++)); return {shop, R, L, addV, on: id => Core.compute(R).stock.get(id)?.on, run: () => runSync(gql, db, now), check: () => checkShop(gql, now), past: () => pastSales(gql, db, null, 8, now), older: (o, b) => olderSales(gql, db, o, now, b), market: (get, at, budget) => runMarket(get, db, () => new Date(at), budget)};
}
const order = (id, vid, qty, price, o = {}) => ({id: 'gid://shopify/Order/' + id, name: '#' + id, createdAt: '2026-12-02T03:00:00Z', updatedAt: '2026-12-02T03:00:00Z', processedAt: '2026-12-02T03:00:00Z', sourceName: 'web', displayFinancialStatus: 'PAID', netPaymentSet: M(qty * price * 1.08), currentTotalPriceSet: M(qty * price * 1.08), currentTotalTaxSet: M(qty * price * .08), lineItems: {nodes: [{id: 'li' + id, name: 'x', currentQuantity: qty, variant: {id: 'gid://shopify/ProductVariant/' + vid}, discountedUnitPriceAfterAllDiscountsSet: M(price)}]}, refunds: [], transactions: [{kind: 'SALE', status: 'SUCCESS', gateway: 'shopify_payments', amountSet: M(qty * price * 1.08), fees: [{amount: {amount: '3'}}]}], ...o});

test('first run copies the store; orders and local changes each move stock once', async () => {
  const w = world(); w.addV(1, 'Japanese Pokemon TCG 151 Booster Box', 'A1', 150, 10, {cost: 90}); await w.run();
  A.equal(w.on('sv-1'), 10); A.equal(w.R.products['sv-1'].type, 'Booster box'); A.equal(w.shop.calls.includes('DtAdjust'), false);
  w.shop.v[1].q = 8; w.shop.orders = [order(5, 1, 2, 100)]; await w.run(); await w.run(); // sold on the website
  A.equal(w.on('sv-1'), 8); A.equal(w.shop.v[1].q, 8); const s = w.R.sales['sh-5']; A.equal(s.payout, 197); A.equal(s.date, '2026-12-01'); A.equal(s.channel, 'Website');
  w.R.purchases.p = {id: 'p', status: 'received', date: '2026-12-03', lines: [{pid: 'sv-1', qty: 12, unit: 100}]}; await w.run(); await w.run(); // a shipment arrived
  A.equal(w.shop.v[1].q, 20); A.equal(w.on('sv-1'), 20); A.equal(Number(w.shop.v[1].cost), 96); A.equal(w.R.products['sv-1'].shop.qty, 20);
  w.R.sales.e = {id: 'e', date: '2026-12-03', channel: 'eBay', lines: [{pid: 'sv-1', qty: 3, price: 150}]}; await w.run(); A.equal(w.shop.v[1].q, 17);
  delete w.R.sales.e; await w.run(); A.equal(w.shop.v[1].q, 20); w.R.sales.e = {id: 'e', date: '2026-12-03', lines: [{pid: 'sv-1', qty: 3, price: 150}]}; await w.run(); A.equal(w.shop.v[1].q, 17); // undone and redone
});
test('a dropped connection never applies stock twice, even if more changed meanwhile', async () => {
  const w = world(); w.addV(1, 'Box', 'A1', 10, 5); await w.run(); w.R.adjusts.a = {id: 'a', kind: 'count', pid: 'sv-1', qty: 2, date: '2026-12-02'}; w.shop.failNext = true; const g = await w.run(); A.equal(g.problems.length, 1); A.equal(w.shop.v[1].q, 7);
  w.R.adjusts.b = {id: 'b', kind: 'count', pid: 'sv-1', qty: 1, date: '2026-12-02'}; await w.run(); A.equal(w.shop.v[1].q, 8); A.equal(w.on('sv-1'), 8);
});
test('new items become drafts with their stock, once', async () => {
  const w = world(); await w.run(); w.R.products.n = {id: 'n', sku: 'DT-9', title: 'Mew ex 205/165', type: 'Single', cond: 'NM', price: 50}; w.R.purchases.p = {id: 'p', status: 'received', date: '2026-12-02', lines: [{pid: 'n', qty: 2, unit: 30}]};
  await w.run(); await w.run(); const v = Object.values(w.shop.v); A.equal(v.length, 1); A.equal(v[0].status, 'DRAFT'); A.equal(v[0].q, 2); A.equal(w.on('n'), 2);
});
test('an item already here with the same SKU links up, and Shopify’s count wins', async () => {
  const w = world(); w.R.products.m = {id: 'm', sku: 'A1', title: 'Box'}; w.R.adjusts.o = {id: 'o', kind: 'opening', pid: 'm', qty: 4, date: '2026-11-01'}; w.addV(1, 'Box', 'a1', 10, 6); await w.run(); A.equal(w.on('m'), 6); A.equal(w.shop.v[1].q, 6); A.equal(Object.keys(w.R.products).length, 1);
});
test('refunds: restocked goes back on the shelf, not restocked stays gone', async () => {
  const w = world(); w.addV(1, 'Box', 'A1', 100, 10); await w.run(); const li = {currentQuantity: 0}; w.shop.v[1].q = 9;
  const back = restocked => { const o = order(7, 1, 0, 100, {netPaymentSet: M(0), currentTotalTaxSet: M(0), refunds: [{refundLineItems: {nodes: [{quantity: 1, restocked, lineItem: {id: 'li7'}}]}}]}); return [o]; };
  w.shop.orders = back(false); await w.run(); A.equal(w.on('sv-1'), 9); w.shop.v[1].q = 10; w.shop.orders = back(true); await w.run(); A.equal(w.on('sv-1'), 10); A.equal(w.shop.v[1].q, 10);
});
test('register sales keep how they were paid', async () => { const w = world(); w.addV(1, 'Box', 'A1', 100, 10); await w.run(); w.shop.orders = [order(8, 1, 1, 100, {sourceName: 'pos', transactions: [{kind: 'SALE', status: 'SUCCESS', gateway: 'cash', amountSet: M(108), fees: []}]})]; await w.run(); const s = w.R.sales['sh-8']; A.equal(s.channel, 'In store'); A.deepEqual(s.pay, {cash: 108}); A.equal(s.payout, 100); });
test('the store check only looks', async () => {
  const w = world(); w.addV(1, 'Booster Box', 'A1', 10, 5); w.addV(2, 'Card', 'a1', 3, -2); w.addV(3, 'Case', '', 3, null); w.shop.orders = [order(5, 1, 2, 100)]; const before = JSON.stringify([w.R, w.L, w.shop.v]), r = await w.check();
  A.deepEqual([r.variants, r.units, r.inStock, r.negative, r.notAtLocation, r.noSku, r.repeatedSku, r.orders], [3, 5, 1, 1, 1, 1, 1, 1]); A.equal(JSON.stringify([w.R, w.L, w.shop.v]), before); A.equal(w.shop.calls.every(c => ['DtShop', 'DtLocation', 'DtVariants', 'DtOrders'].includes(c)), true);
});
test('a big store imports in a few saves, survives an interruption, and sends nothing to Shopify', async () => {
  const w = world(); for (let i = 1; i <= 1059; i++) w.addV(i, 'Card ' + i, i % 2 ? 'S' + i : '', 5, i % 50 ? i % 9 : -1); w.shop.linkFail = 1; await A.rejects(w.run()); A.equal(w.shop.saves, 2);
  w.shop.saves = 0; const g = await w.run(); A.equal(g.linked, 1059); A.ok(w.shop.saves < 6); A.equal(Object.keys(w.R.products).length, 1059); for (let i = 1; i <= 1059; i++) A.equal(w.on('sv-' + i) || 0, w.shop.v[i].q);
  w.shop.saves = 0; await w.run(); A.equal(w.shop.saves, 0); A.equal(w.shop.calls.some(c => ['DtAdjust', 'DtActivate', 'DtCost', 'DtCreate'].includes(c)), false);
});
test('typed costs reach Shopify once, estimates stay here, and a copied cost can be corrected', async () => {
  const w = world(); w.addV(1, 'Typed', 'A1', 50, 5); w.addV(2, 'Guess', 'A2', 50, 5); w.addV(3, 'Copied', 'A3', 50, 5, {cost: 20}); w.addV(4, 'Sold out', 'A4', 50, 0); w.addV(5, 'Untouched', 'A5', 50, 5, {cost: 11}); w.addV(6, 'No cost', 'A6', 50, 5); await w.run(); const c = i => w.shop.v[i].cost, P = w.R.products;
  A.equal(w.shop.calls.includes('DtCost'), false);
  P['sv-1'].cost = 12.5; Object.assign(P['sv-2'], {cost: 30, costEst: true}); P['sv-3'].cost = 22; P['sv-4'].cost = 7; const g = await w.run(); A.equal(g.costs, 3); A.deepEqual([1, 2, 3, 4, 5, 6].map(c), ['12.50', undefined, '22.00', '7.00', 11, undefined]);
  A.equal(Core.compute(w.R).stock.get('sv-3').avg, 22); A.equal((await w.run()).costs, 0); delete P['sv-2'].costEst; await w.run(); A.equal(c(2), '30.00'); A.deepEqual([1, 2, 3, 4].map(i => w.shop.v[i].q), [5, 5, 5, 0]);
  P.n = {id: 'n', sku: 'N', title: 'New guess', price: 9, cost: 4, costEst: true}; w.R.adjusts.n = {id: 'n', kind: 'opening', pid: 'n', qty: 1, date: '2026-12-02'}; await w.run(); await w.run(); A.equal(Object.values(w.shop.v).find(v => v.sku === 'N').cost, undefined);
});
test('many typed costs go over several syncs', async () => { const w = world(); for (let i = 1; i <= 70; i++) w.addV(i, 'C' + i, 'S' + i, 5, 1); await w.run(); for (let i = 1; i <= 70; i++) w.R.products['sv-' + i].cost = 2; A.equal((await w.run()).costs, 60); A.equal((await w.run()).costs, 10); A.equal((await w.run()).costs, 0); });
test('Shopify dates come in: cards wait since they were listed, sealed product since the import', async () => {
  const w = world(); w.addV(1, 'Charizard ex 199/165 - Near Mint', 'A1', 300, 1, {created: '2026-05-08T03:00:00Z'}); w.addV(2, 'Japanese Pokemon 151 Booster Box', 'A2', 150, 5, {created: '2026-05-08T03:00:00Z'}); await w.run(); const st = Core.compute(w.R).stock;
  A.equal(w.R.products['sv-1'].listed, '2026-05-07'); A.equal(st.get('sv-1').oldest, '2026-05-07'); A.equal(st.get('sv-2').oldest, '2026-12-01'); A.deepEqual([w.on('sv-1'), w.on('sv-2')], [1, 5]); w.shop.saves = 0; await w.run(); A.equal(w.shop.saves, 0);
});
test('a cost typed while a sync is running is kept', async () => {
  const w = world(); w.addV(1, 'Box', 'A1', 50, 5); await w.run(); w.shop.v[1].price = '60'; w.shop.during = op => { if (op === 'DtOrders') w.R.products['sv-1'] = {...w.R.products['sv-1'], cost: 33, bin: 'A7'}; }; await w.run(); w.shop.during = null; const p = w.R.products['sv-1']; A.deepEqual([p.price, p.cost, p.bin], [60, 33, 'A7']); await w.run(); A.equal(w.shop.v[1].cost, '33.00');
});
test('past sales count as sales but never touch stock', async () => {
  const w = world(); w.addV(1, 'Japanese Pokemon 151 Booster Box', 'A1', 150, 10, {created: '2026-05-08T03:00:00Z', cost: 100}); w.addV(2, 'Quiet Booster Box', 'A2', 90, 4, {created: '2026-05-08T03:00:00Z'}); await w.run();
  w.shop.orders = [order(5, 1, 2, 150, {createdAt: '2026-11-20T03:00:00Z', processedAt: '2026-11-20T03:00:00Z'})]; const g = await w.past(); A.deepEqual([g.saved, g.done], [1, true]); await w.past();
  const c = Core.compute(w.R), s = c.sales.get('sh-5'); A.deepEqual([w.on('sv-1'), w.on('sv-2')], [10, 4]); A.equal(s.units, 2); A.equal(s.cogs, 200); A.equal(c.stock.get('sv-1').sold, 2);
  A.equal(c.stock.get('sv-1').oldest, '2026-11-19'); A.equal(c.stock.get('sv-2').oldest, w.R.settings.history.from); // since it last sold; since records begin
  const calls = w.shop.calls.length; await w.run(); A.equal(w.shop.calls.slice(calls).some(x => /Adjust|Cost|Create|Activate/.test(x)), false); A.equal(w.on('sv-1'), 10); A.equal(w.shop.v[1].q, 10);
});
test('an approved price reaches Shopify once, and never overwrites a newer one', async () => {
  const w = world(); w.addV(1, 'Japanese Pokemon 151 Booster Box', 'A1', 150, 3); w.addV(2, 'Other Box', 'A2', 90, 3); await w.run(); const P = w.R.products, count = () => w.shop.calls.filter(x => x === 'DtPrice').length;
  P['sv-1'].want = {price: 129.99, from: 150}; P['sv-2'].want = {price: 80, from: 90}; w.shop.v[2].price = '95.00'; const g = await w.run(); await w.run();
  A.equal(w.shop.v[1].price, '129.99'); A.equal(P['sv-1'].price, 129.99); A.equal(P['sv-1'].want, undefined); A.equal(count(), 1); A.equal(g.prices, 1);
  A.equal(w.shop.v[2].price, '95.00'); A.equal(P['sv-2'].price, 95); A.equal(P['sv-2'].want, undefined); A.equal(P['sv-2'].wantOff.price, 80);
  // Approved again with a different number while the first was being sent: the second still goes out next time.
  P['sv-1'].want = {price: 120, from: 129.99}; w.shop.during = op => { if (op === 'DtPrice') { P['sv-1'].want = {price: 110, from: 129.99}; w.shop.during = null; } }; await w.run(); A.equal(w.shop.v[1].price, '120.00'); await w.run(); A.equal(w.shop.v[1].price, '110.00'); A.equal(P['sv-1'].want, undefined);
});
test('market prices: matched once, refreshed daily, never fetched twice in a day', async () => {
  const w = world(); w.addV(1, 'Pikachu #173/165 - 151 - Near Mint / Holofoil', 'S1', 83, 1); w.addV(2, 'English Pokemon TCG Lost Origin Booster Bundle', 'S2', 199.99, 2); w.addV(3, 'Japanese Poke Pack Bundle (14 Packs)', 'S3', 60, 9); await w.run();
  for (const p of Object.values(w.R.products)) p.game = 'Pokémon'; let feed = 'day1', price = 52, hits = [];
  const num = v => [{name: 'Number', value: v}], get = async f => { hits.push(f); if (f === 'last-updated.txt') return feed; const r = {'tcgplayer/3/groups': [{groupId: 10, name: 'SV: Scarlet & Violet 151'}, {groupId: 11, name: 'SWSH11: Lost Origin'}], 'tcgplayer/3/10/products': [{productId: 1, name: 'Pikachu - 173/165', extendedData: num('173/165')}, {productId: 2, name: 'Pikachu - 25/165', extendedData: num('025/165')}], 'tcgplayer/3/11/products': [{productId: 3, name: 'Lost Origin Booster Bundle', extendedData: []}, {productId: 4, name: 'Lost Origin Booster Box', extendedData: []}], 'tcgplayer/3/10/prices': [{productId: 1, subTypeName: 'Holofoil', marketPrice: price, lowPrice: 42}], 'tcgplayer/3/11/prices': [{productId: 3, subTypeName: 'Normal', marketPrice: 194, lowPrice: 191}]}[f]; return r ? {results: r} : null; };
  let g = await w.market(get, '2026-12-23T21:00:00Z', 2); A.ok(g.left > 0); g = await w.market(get, '2026-12-23T21:10:00Z'); A.equal(g.left, 0); A.equal(g.linked, 2); A.equal(w.R.settings.market.links['sv-3'], undefined);
  const see = id => Market.review(w.R.products[id], w.R.settings.market.links); A.deepEqual([see('sv-1').state, see('sv-1').to, see('sv-2').state, see('sv-3').why], ['high', 52, 'ok', 'bundle']);
  hits = []; await w.market(get, '2026-12-23T23:00:00Z'); A.deepEqual(hits, []); feed = 'day2'; price = 110; await w.market(get, '2026-12-24T21:00:00Z'); A.deepEqual(hits, ['last-updated.txt', 'tcgplayer/3/10/prices', 'tcgplayer/3/11/prices']);
  A.equal(see('sv-1').state, 'low'); A.equal(see('sv-1').to, 110); A.deepEqual(w.R.settings.market.links['sv-1'].h.map(x => x[1]), [52, 110]);
  hits = []; w.R.products['sv-2'].mkt = {url: 'https://www.tcgplayer.com/product/4/pokemon-swsh11-lost-origin-lost-origin-booster-box'}; await w.market(get, '2026-12-24T22:00:00Z'); A.equal(w.R.settings.market.links['sv-2'].i, 4); // a pasted link is looked up right away
  w.R.settings.marketJob = {}; feed = 'day3'; const g2 = await w.market(async f => { if (f !== 'last-updated.txt') throw new Error('503'); return feed; }, '2026-12-25T21:00:00Z'); A.equal(g2.error, '503'); A.equal(w.R.settings.market.links['sv-1'].m, 110); A.ok(w.R.settings.marketJob.groups.length); // an outage keeps yesterday's prices and tries again
});
test('older sales come in as daily totals, once, and never touch stock', async () => {
  const w = world(), at = (id, v, q, p, d, x) => order(id, v, q, p, {createdAt: d, processedAt: d, ...x}); w.addV(1, 'Japanese Pokemon 151 Booster Box', 'A1', 150, 10, {cost: 100, created: '2026-01-08T03:00:00Z'}); await w.run();
  w.shop.orders = [at(5, 1, 2, 150, '2026-11-20T20:00:00Z')]; await w.past(); // already here, one by one
  w.shop.orders.push(at(6, 1, 1, 150, '2026-03-05T20:00:00Z'), at(7, 1, 3, 110, '2026-03-05T21:00:00Z'), at(8, 1, 1, 90, '2026-03-05T22:00:00Z', {sourceName: 'tiktok'}), at(9, 1, 1, 90, '2026-03-06T07:30:00Z'), at(10, 1, 1, 90, '2025-12-31T20:00:00Z'), at(11, 1, 1, 90, '2026-03-05T22:00:00Z', {test: true}), at(12, 1, 4, 1, '2026-12-02T20:00:00Z'));
  A.deepEqual(await w.older({since: '2026-01-01'}), {needs: 'read_all_orders'}); w.shop.all = true;
  const dry = await w.older({since: '2026-01-01', dry: true}); A.equal(Object.keys(w.R.sales).length, 1); A.equal(dry.orders, 4);
  let g = await w.older({since: '2026-01-01'}); A.equal(g.done, true); A.equal(g.first, '2026-03-05'); A.equal(w.R.settings.history.from, '2026-03-05'); const once = JSON.stringify(Object.values(w.R.sales).map(({updatedAt, ...s}) => s));
  for (let to = '2026-12-02', i = 0; to; i++) { A.ok(i < 200); g = await w.older({since: '2026-01-01', to}, 0.5); if (g.to === to) continue; to = g.to; } A.equal(JSON.stringify(Object.values(w.R.sales).map(({updatedAt, ...s}) => s)), once); // in pieces, over the top
  const d = w.R.sales['shd-2026-03-05-website'], c = Core.compute(w.R); A.deepEqual([d.orders, d.lines.length, d.lines[0].qty, d.lines[0].price], [3, 1, 5, 114]); A.equal(Object.keys(w.R.sales).length, 3);
  A.equal(c.stock.get('sv-1').sold, 8); A.equal(w.on('sv-1'), 10); const calls = w.shop.calls.length; w.shop.orders = []; await w.run(); A.equal(w.shop.v[1].q, 10); A.equal(w.shop.calls.slice(calls).some(x => /Adjust|Cost|Create|Activate|Price/.test(x)), false);
});
test('a count changed in Shopify is followed here, and never sent back', async () => {
  const w = world(); w.addV(1, 'Box', 'A1', 50, 8, {cost: 34}); w.addV(2, 'Other', 'A2', 50, 5); await w.run(); const adj = () => w.shop.calls.filter(x => x === 'DtAdjust').length;
  w.shop.v[1].q = 38; await w.run(); A.equal(w.on('sv-1'), 8); const g = await w.run(); A.equal(g.followed, 1); A.equal(w.on('sv-1'), 38); A.equal(w.shop.v[1].q, 38); A.equal(adj(), 0);
  A.equal(Core.compute(w.R).stock.get('sv-1').avg, 34); A.equal(w.R.products['sv-1'].shop.off, undefined); w.shop.saves = 0; A.equal((await w.run()).followed, 0); A.equal(w.shop.saves, 0);
  w.shop.v[1].q = 30; await w.run(); await w.run(); A.equal(w.on('sv-1'), 30); // and down again
  w.shop.v[1].q = 35; w.R.adjusts.a = {id: 'a', kind: 'count', pid: 'sv-1', qty: -2, date: '2026-12-02'}; await w.run(); await w.run(); await w.run(); A.equal(w.shop.v[1].q, 33); A.equal(w.on('sv-1'), 33); A.equal(adj(), 1); A.equal(w.on('sv-2'), 5); // both sides at once
});
test('a sale in the middle of a sync, or a failed send, is not mistaken for a changed count', async () => {
  const w = world(); w.addV(1, 'Box', 'A1', 50, 8); await w.run(); let once = true;
  w.shop.during = op => { if (op === 'DtOrders' && once) { once = false; w.shop.v[1].q = 7; w.shop.orders = [order(5, 1, 1, 50)]; } }; await w.run(); w.shop.during = null; A.equal(w.on('sv-1'), 7); await w.run(); await w.run(); A.equal(w.on('sv-1'), 7);
  A.equal(Object.keys(w.R.adjusts).some(k => k.startsWith('shop-set')), false);
  w.R.adjusts.a = {id: 'a', kind: 'count', pid: 'sv-1', qty: 3, date: '2026-12-02'}; w.shop.failNext = true; await w.run(); await w.run(); await w.run(); A.equal(w.shop.v[1].q, 10); A.equal(w.on('sv-1'), 10); A.equal(Object.keys(w.R.adjusts).some(k => k.startsWith('shop-set')), false);
});
