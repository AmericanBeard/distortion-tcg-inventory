// Two-way Shopify sync.
//   Shopify -> here: products, prices, website, register and connected-marketplace orders, refunds.
//   Here -> Shopify: stock that arrived, trades and sales made outside Shopify, corrections, costs, and new items as drafts.
// Shopify stock is only ever nudged up or down by what changed here. It is never overwritten.
const API = '2026-10', TAG = 'dt-inventory';
const Q = {
shop: `query DtShop { shop { name currencyCode ianaTimezone } currentAppInstallation { accessScopes { handle } } locations(first: 20) { nodes { id name isActive } } }`,
location: `query DtLocation { location { id name } }`,
variants: `query DtVariants($after: String, $loc: ID!) { productVariants(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { id createdAt title sku barcode price product { title productType vendor tags status featuredMedia { preview { image { url(transform: {maxWidth: 160}) } } } } inventoryItem { id tracked unitCost { amount } inventoryLevel(locationId: $loc) { quantities(names: ["available"]) { name quantity } } } } } }`,
orders: `query DtOrders($after: String, $q: String!) { orders(first: 25, after: $after, query: $q, sortKey: UPDATED_AT) { pageInfo { hasNextPage endCursor } nodes { id name createdAt updatedAt processedAt test sourceName sourceIdentifier displayFinancialStatus app { name } netPaymentSet { shopMoney { amount } } currentTotalPriceSet { shopMoney { amount } } currentTotalTaxSet { shopMoney { amount } } lineItems(first: 100) { nodes { id name sku currentQuantity isGiftCard variant { id } discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount } } } } refunds(first: 20) { refundLineItems(first: 50) { nodes { quantity restocked lineItem { id } } } } transactions(first: 20) { kind status gateway amountSet { shopMoney { amount } } fees { amount { amount } } } } } }`,
adjust: `mutation DtAdjust($input: InventoryAdjustQuantitiesInput!, $key: String!) { inventoryAdjustQuantities(input: $input) @idempotent(key: $key) { userErrors { field message } } }`,
cost: `mutation DtCost($id: ID!, $input: InventoryItemInput!) { inventoryItemUpdate(id: $id, input: $input) { userErrors { field message } } }`,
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
  const loc = (await gql(Q.location, {})).location.id, D = await db.load(), links = new Map((await db.links()).map(l => [l.product_id, l])), byVar = new Map([...links.values()].map(l => [l.variant_id, l.product_id])), log = {items: 0, orders: 0, stock: 0, drafts: 0, costs: 0, problems: []};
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
    const s = onShopify.get(l.product_id); if (l.gone || !s) continue; const p = D.products[l.product_id]; if (!p) continue; let q = s.q;
    try {
      for (const want of [l.pending, net[l.product_id] || 0]) { if (want == null || want === l.pushed || !s.tracked) { if (want != null && want === l.pushed && l.pending != null) await link(l = {...l, pending: null}); continue; }
        await link(l = {...l, pending: want}); const key = 'dt-' + l.product_id + '-' + l.seq; if (q == null) { oops((await gql(Q.activate, {item: l.inventory_item_id, loc, key: key + '-on'})).inventoryActivate.userErrors); q = 0; }
        oops((await gql(Q.adjust, {key, input: {reason: 'correction', name: 'available', changes: [{inventoryItemId: l.inventory_item_id, locationId: loc, delta: want - l.pushed, changeFromQuantity: null}]}})).inventoryAdjustQuantities.userErrors); q += want - l.pushed; await link(l = {...l, pushed: want, pending: null, seq: l.seq + 1}); log.stock++; }
      const c = exact(p); if (c != null && (l.cost == null || Math.abs(c - Core.n(l.cost)) > .004) && log.costs < 60) { oops((await gql(Q.cost, {id: l.inventory_item_id, input: {cost: c.toFixed(2)}})).inventoryItemUpdate.userErrors); await link(l = {...l, cost: c}); log.costs++; }
    } catch (e) { log.problems.push(p.title + ': ' + e.message); }
    // Prices belong to Shopify once an item is linked.
    const upd = {shop: plain({variant: num(l.variant_id), qty: s.tracked ? q : null, synced: true})}; if (s.v) { upd.price = Core.n(s.v.price) || p.price; upd.img = s.v.product.featuredMedia?.preview?.image?.url || p.img; if (!p.barcode && s.v.barcode) upd.barcode = s.v.barcode; if (s.v.createdAt) upd.listed = localDay(s.v.createdAt); }
    if (canon(plain({...p, ...upd})) !== canon(p)) changed.set(p.id, upd);
  }
  // Read the items again and change only what Shopify owns, so a cost or location typed during this sync isn't lost.
  if (changed.size) { const fresh = (await db.load()).products; for (const [id, upd] of changed) if (fresh[id]) await put('products', id, {...fresh[id], ...upd}); }
  await flush(); log.linked = [...links.values()].filter(l => !l.gone).length; return log;
}
if (typeof module !== 'undefined') module.exports = {runSync, pastSales, checkShop, Q, saleFrom, channelOf};

if (typeof Deno !== 'undefined') {
  const env = k => Deno.env.get(k) || '', CORS = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS'}, say = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {...CORS, 'Content-Type': 'application/json'}});
  const secret = () => { try { return JSON.parse(env('SUPABASE_SECRET_KEYS')).default; } catch { return env('SUPABASE_SERVICE_ROLE_KEY'); } }, sleep = ms => new Promise(r => setTimeout(r, ms));
  async function shopify() {
    const shop = env('SHOPIFY_SHOP').replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/^([^.]+)$/, '$1.myshopify.com'); if (!/^[a-z0-9-]+\.myshopify\.com$/i.test(shop)) throw new Error('SHOPIFY_SHOP should look like your-store.myshopify.com');
    const t = await fetch('https://' + shop + '/admin/oauth/access_token', {method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: new URLSearchParams({grant_type: 'client_credentials', client_id: env('SHOPIFY_CLIENT_ID'), client_secret: env('SHOPIFY_CLIENT_SECRET')})}); if (!t.ok) throw new Error('Shopify refused the sign-in (' + t.status + '). Check the client ID and secret, and that the app is installed on the store.'); const {access_token} = await t.json();
    return async (query, variables) => { for (let i = 0; ; i++) { const r = await fetch('https://' + shop + '/admin/api/' + API + '/graphql.json', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Shopify-Access-Token': access_token}, body: JSON.stringify({query, variables})}), j = await r.json().catch(() => ({})); const slow = r.status === 429 || j.errors?.[0]?.extensions?.code === 'THROTTLED'; if (slow && i < 6) { await sleep(1500 * (i + 1)); continue; } if (!r.ok || j.errors) throw new Error('Shopify: ' + (j.errors?.[0]?.message || j.errors || r.status)); return j.data; } };
  }
  Deno.serve(async req => {
    if (req.method === 'OPTIONS') return new Response('ok', {headers: CORS}); if (req.method !== 'POST') return say({error: 'POST only', version: 8}, 405);
    const {createClient} = await import('npm:@supabase/supabase-js@2'), sb = createClient(env('SUPABASE_URL'), secret(), {auth: {persistSession: false}}), ck = req.headers.get('x-cron-key');
    if (!(ck && (await sb.rpc('cron_ok', {k: ck})).data === true)) { const {data} = await sb.auth.getUser((req.headers.get('authorization') || '').replace(/^Bearer /i, '')), em = data?.user?.email?.toLowerCase(); const m = em && await sb.from('members').select('email').eq('email', em).maybeSingle(); if (!m?.data) return say({error: 'Sign in first'}, 401); }
    const body = await req.json().catch(() => ({})) || {}; if (body.check) { try { return say(await checkShop(await shopify())); } catch (e) { return say({error: String(e.message || e)}, 500); } }
    const ok = r => { if (r.error) throw new Error(r.error.message); return r.data; }, t = new Date();
    const got = ok(await sb.from('shopify_state').update({lock_until: new Date(+t + 300000).toISOString()}).eq('id', 1).or('lock_until.is.null,lock_until.lt.' + t.toISOString()).select()); if (!got.length) return say({message: 'A sync is already running'});
    const all = async (tb, sel, order) => { const out = []; for (let i = 0; ; i += 1000) { let q = sb.from(tb).select(sel).range(i, i + 999); for (const o of order) q = q.order(o); if (tb === 'records') q = q.eq('deleted', false); const d = ok(await q); out.push(...d); if (d.length < 1000) return out; } };
    const db = {state: async () => got[0], setState: async s => ok(await sb.from('shopify_state').update(s).eq('id', 1)), links: () => all('shopify_links', '*', ['product_id']), linkAll: async a => { for (let i = 0; i < a.length; i += 200) ok(await sb.from('shopify_links').upsert(a.slice(i, i + 200))); }, putAll: async a => { for (let i = 0; i < a.length; i += 200) ok(await sb.from('records').upsert(a.slice(i, i + 200).map(r => ({...r, deleted: false})))); }, remove: async (col, id) => ok(await sb.from('records').upsert({col, id, doc: {}, deleted: true})),
      load: async () => { const D = {products: {}, purchases: {}, sales: {}, adjusts: {}, supplies: {}, settings: {}}; for (const r of await all('records', 'col,id,doc', ['col', 'id'])) D[r.col][r.id] = r.doc; return D; }};
    if (body.past) { try { return say(await pastSales(await shopify(), db, body.after || null)); } catch (e) { return say({error: String(e.message || e)}, 500); } finally { await sb.from('shopify_state').update({lock_until: null}).eq('id', 1); } }
    try { const g = await runSync(await shopify(), db), bad = g.problems.length ? g.problems.length + ' item(s) had a problem. First: ' + g.problems[0] : null; ok(await sb.from('shopify_status').update({last_ok: new Date().toISOString(), last_error: bad, linked: g.linked}).eq('id', 1)); return say({...g, message: 'Synced: ' + g.orders + ' orders, ' + g.stock + ' stock changes, ' + g.items + ' new items from Shopify, ' + g.drafts + ' drafts added'}); }
    catch (e) { await sb.from('shopify_status').update({last_error: String(e.message || e).slice(0, 400)}).eq('id', 1); return say({error: String(e.message || e)}, 500); } finally { await sb.from('shopify_state').update({lock_until: null}).eq('id', 1); }
  });
}
