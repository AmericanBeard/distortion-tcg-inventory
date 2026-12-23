// Saving and sharing. Every change is saved on this device first, then sent to the team's database, so the app keeps
// working when the internet doesn't. Each record syncs on its own; stock is worked out from the records (see core.js).
const {n, r2, sum, landed, revenueOf, receivedOf, compute} = Core;
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
const nowISO = () => new Date().toISOString();
const COLS = ['products', 'purchases', 'sales', 'adjusts', 'supplies', 'settings'];
const blank = () => Object.fromEntries(COLS.map(c => [c, {}]));
let D = blank(), outbox = {}, mediaOut = {}, cursor = '';

let idbConn = null;
const idb = () => idbConn ? Promise.resolve(idbConn) : new Promise((res, rej) => { const r = indexedDB.open('distortion-tcg', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(idbConn = r.result); r.onerror = () => rej(r.error); });
const kvGet = async k => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv').objectStore('kv').get(k); t.onsuccess = () => res(t.result); t.onerror = () => rej(t.error); }); };
const kvSet = async (k, v) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); };
const kvDel = async k => { const d = await idb(); return new Promise(res => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = t.onerror = () => res(); }); };
async function persist() { try { await kvSet('data', {D, outbox, mediaOut, cursor}); } catch (e) { toast('Couldn’t save on this device. Its storage may be full.'); } }

// The one way anything changes. ops: [collection, id, record or null to delete]. Gives back a function that undoes it.
async function commit(ops) {
  const back = [];
  for (const [c, id, doc] of ops) {
    back.push([c, id, D[c][id] || null]);
    if (doc) { const x = {...doc, id, updatedAt: nowISO()}; for (const k in x) if (x[k] === undefined || x[k] === null || x[k] === '') delete x[k]; if (me) x.by = me.email; D[c][id] = x; } else delete D[c][id];
    outbox[c + '/' + id] = (outbox[c + '/' + id] || 0) + 1;
  }
  await persist(); apply(); syncSoon();
  return () => commit(back.reverse());
}

/* ---------- the team's database (Supabase) ---------- */
let sb = null, me = null, syncState = 'local', syncErr = '', syncing = false, again = false, syncT = null, shopInfo = null;
const cloudOn = () => !!(window.CLOUD && CLOUD.url && CLOUD.key);
const syncSoon = (ms = 400) => { if (!sb || !me) return; clearTimeout(syncT); syncT = setTimeout(sync, ms); };
async function sync() {
  if (!sb || !me) return; if (syncing) { again = true; return; } syncing = true; again = false;
  try { await push(); const ch = await pull(); await pushMedia(); syncState = 'ok'; syncErr = ''; if (ch) apply(); }
  catch (e) { syncState = navigator.onLine ? 'bad' : 'off'; syncErr = e.message || String(e); }
  syncing = false; renderSync(); if (again) syncSoon(50);
}
async function push() {
  for (;;) {
    const keys = Object.keys(outbox).slice(0, 200); if (!keys.length) return;
    const marks = keys.map(k => outbox[k]), rows = keys.map(k => { const i = k.indexOf('/'), col = k.slice(0, i), id = k.slice(i + 1), doc = D[col]?.[id]; return {col, id, doc: doc || {}, deleted: !doc}; });
    const {error} = await sb.from('records').upsert(rows, {onConflict: 'col,id'}); if (error) throw error;
    keys.forEach((k, i) => { if (outbox[k] === marks[i]) delete outbox[k]; }); await persist(); // changed again while sending? it stays queued
  }
}
// The database hands fields back in a different order, so compare without caring about order.
const canon = v => JSON.stringify(v, (k, x) => x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a < b ? -1 : 1)) : x);
async function pull() {
  let changed = false, from = 0;
  // Look back two minutes each time, so a slow save from another device is never skipped. Reading a record twice is harmless.
  const since = cursor ? new Date(new Date(cursor) - 120000).toISOString() : '1970-01-01', size = 1000; let top = cursor;
  for (;;) {
    const {data, error} = await sb.from('records').select('col,id,doc,deleted,updated_at').gte('updated_at', since).order('updated_at').order('col').order('id').range(from, from + size - 1);
    if (error) throw error;
    for (const r of data) { if (r.updated_at > top) top = r.updated_at; if (!D[r.col] || outbox[r.col + '/' + r.id]) continue;
      if (r.deleted) { if (D[r.col][r.id]) { delete D[r.col][r.id]; changed = true; } }
      else if (canon(D[r.col][r.id]) !== canon(r.doc)) { D[r.col][r.id] = r.doc; changed = true; } }
    if (data.length < size) break; from += size;
  }
  if (changed || top !== cursor) { cursor = top; await persist(); }
  const s = await sb.from('shopify_status').select('*').maybeSingle(); if (!s.error) { const was = JSON.stringify(shopInfo); shopInfo = s.data; if (was !== JSON.stringify(shopInfo)) changed = true; }
  return changed;
}
async function startCloud() {
  sb = supabase.createClient(CLOUD.url, CLOUD.key);
  const {data} = await sb.auth.getSession(); me = data.session?.user || null;
  sb.auth.onAuthStateChange((ev, s) => { me = s?.user || null; if (ev === 'SIGNED_OUT') $('#login').hidden = false, $('#app').hidden = true; });
  $('#login').hidden = !!me; $('#app').hidden = !me; if (me) joined();
}
let chan = null;
async function joined() {
  $('#login').hidden = true; $('#app').hidden = false; await sync();
  if (!chan) chan = sb.channel('records').on('postgres_changes', {event: '*', schema: 'public', table: 'records'}, () => syncSoon(600)).subscribe();
}
setInterval(() => { if (document.visibilityState === 'visible') syncSoon(); }, 60000);
addEventListener('online', () => syncSoon()); addEventListener('offline', () => { if (sb) { syncState = 'off'; renderSync(); } });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncSoon(); });

/* ---------- photos and files ---------- */
// Photos are shrunk on the device to about 1600 px. Kept here, and copied to the team's private storage when sharing is on.
const thumbCache = new Map();
async function shrink(blob, max, q) {
  let src, url; try { src = await createImageBitmap(blob, {imageOrientation: 'from-image'}); }
  catch (e) { url = URL.createObjectURL(blob); src = await new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('bad image')); im.src = url; }); }
  const w = src.width || src.naturalWidth, h = src.height || src.naturalHeight, k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k)); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height); if (url) URL.revokeObjectURL(url); src.close?.();
  return new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode failed')), 'image/jpeg', q));
}
async function storePhoto(blob, id = uid()) {
  const full = await shrink(blob, 1600, .82), th = await shrink(full, 320, .75);
  await kvSet('photo:' + id, full); await kvSet('thumb:' + id, th); mediaOut['photo:' + id] = mediaOut['thumb:' + id] = 1; thumbCache.set(id, URL.createObjectURL(th)); await persist(); syncSoon(); return id;
}
async function storeFile(file) { const id = uid(); await kvSet('file:' + id, file); mediaOut['file:' + id] = 1; await persist(); syncSoon(); return {id, name: file.name, type: file.type}; }
const mediaPath = k => k.replace(':', '/');
async function pushMedia() { for (const k of Object.keys(mediaOut)) { const b = await kvGet(k); if (b) { const {error} = await sb.storage.from('media').upload(mediaPath(k), b, {upsert: true, contentType: b.type || 'application/octet-stream'}); if (error) throw error; } delete mediaOut[k]; await persist(); } }
async function getMedia(k) { let b = await kvGet(k).catch(() => null); if (!b && sb && me) { const r = await sb.storage.from('media').download(mediaPath(k)); if (r.data) { b = r.data; kvSet(k, b).catch(() => {}); } } return b || null; }
async function thumbUrl(id) { if (thumbCache.has(id)) return thumbCache.get(id); const b = await getMedia('thumb:' + id); if (!b) return ''; const u = URL.createObjectURL(b); thumbCache.set(id, u); return u; }
const fillThumbs = root => root.querySelectorAll('img[data-thumb]').forEach(img => thumbUrl(img.dataset.thumb).then(u => { if (u) img.src = u; else img.remove(); }));
