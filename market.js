// Market prices: which TCGplayer listing an item is, and whether our price is out of line with it.
// The matching runs on the server once a day (see supabase/sync.src.js). The screen only reads the results.
const Market = (() => {
const {n, r2} = typeof Core !== 'undefined' ? Core : require('./core.js');
const fold = s => String(s ?? '').replace(/δ/g, ' delta ').replace(/☆/g, ' star ').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '');
const words = s => fold(s).split(/[^a-z0-9]+/).filter(Boolean);
const CATS = {'Pokémon': 3, 'One Piece': 68, 'Magic: The Gathering': 1, 'Union Arena': 81, 'Weiss Schwarz': 20, Riftbound: 89, Lorcana: 71, Gundam: 86, Hololive: 87, Shadowverse: 73, Palworld: 91, 'Grand Archive': 74, 'Yu-Gi-Oh!': 2, Digimon: 63, 'Dragon Ball': 80};
const LINKCATS = [['pokemon-japan', 85], ['pokemon', 3], ['one-piece-card-game', 68], ['magic', 1], ['union-arena', 81], ['weiss-schwarz', 20], ['riftbound', 89], ['lorcana', 71], ['disney-lorcana', 71], ['gundam-card-game', 86], ['hololive', 87], ['shadowverse', 73], ['palworld', 91], ['grand-archive', 74], ['yugioh', 2], ['digimon', 63], ['dragon-ball-super-fusion-world', 80]];

// Our own bundles have no market price. Slabs and supplies need a different source.
const custom = p => /\bpack bundle\b|\bmini pack\b|\bmystery\b/i.test(p.title) && !/booster bundle/i.test(p.title);
function why(p) {
  if (p.mktOff) return 'off'; if (p.type === 'Supplies' || p.type === 'Other') return 'supplies'; if (custom(p)) return 'bundle'; if (p.type === 'Slab') return 'slab';
  if (p.mkt?.i || p.mkt?.url) return ''; if (!CATS[p.game]) return 'game'; if (p.lang === 'Japanese' && p.game !== 'Pokémon' || p.lang === 'Chinese' || p.lang === 'Korean') return 'lang'; return '';
}
const catOf = p => p.game === 'Pokémon' && p.lang === 'Japanese' ? 85 : CATS[p.game];
const fromLink = url => { const m = String(url || '').match(/tcgplayer\.com\/product\/(\d+)(?:\/([a-z0-9-]+))?/i); if (!m) return null; const slug = (m[2] || '').toLowerCase(), c = LINKCATS.find(x => slug.startsWith(x[0])); return {i: +m[1], text: slug.replace(/-/g, ' '), c: c?.[1]}; };

/* ---------- reading titles ---------- */
const NOISE = new Set('pokemon tcg english japanese japanse card cards game the of on his in a an and one piece weiss schwarz edition 1x random union arena ue shadowverse evolve evolved magic gathering mtg riftbound digimon hololive ocg palworld universes beyond 1st release date trading vol with high class expansion'.split(' '));
const SAME = {display: ['box'], etb: ['elite', 'trainer'], upc: ['ultra', 'premium'], spc: [], jynx: ['jinx'], girl: ['girls'], bands: ['band'], bandai: [], celebration: ['anniversary'], celebrations: ['anniversary'], evolved: ['evolve'], advanced: ['advance'], loosing: ['losing'], airbendeer: ['airbender'], fists: ['fist'], carrying: ['carrying']};
const stem = w => w.length > 3 && !/ss$/.test(w) ? w.replace(/s$/, '') : w, STEMS = new Set([...NOISE].map(stem));
// Set codes like OP-11 or UE06ST are compared on their own, so their digits aren't mistaken for a volume number.
const tok = s => new Set(words(String(s ?? '').replace(/\b[A-Z]{2,5}-?\d{2}[A-Z]{0,2}\b/g, ' ')).flatMap(w => SAME[w] || [w]).map(stem).filter(w => !STEMS.has(w)));
// What kind of product it is. A box never matches a pack, and a pack never matches a case.
function form(s) {
  const t = ' ' + words(s).join(' ') + ' ', has = r => r.test(t);
  if (has(/ case /)) return 'case'; if (has(/ (elite trainer|etb) /)) return has(/ pokemon center /) ? 'pcetb' : 'etb'; if (has(/ display /) && has(/ (tin|bundle|deck|blister) /)) return 'display';
  if (has(/ booster bundle /) || has(/ bundle /)) return 'bundle'; if (has(/ (2|3) pack blister /) || has(/ blister /)) return 'blister'; if (has(/ (tin|tins) /)) return 'tin';
  if (has(/ (theme|starter|trial|champion|advance|advanced|commander|structure|special) deck /) || has(/ deck set /)) return 'deck';
  if (has(/ (booster|premium|jumpstart|collectors?|play|draft|set) (booster )?(box|display) /) || has(/ booster box| booster display /)) return has(/ collectors? /) ? 'cbox' : has(/ jumpstart /) ? 'jbox' : 'box';
  if (has(/ pack /) && !has(/ collection /)) return has(/ sleeved /) ? 'sleeved' : has(/ collectors? /) ? 'cpack' : 'pack'; return 'other';
}
const pno = s => { s = fold(s).split('/')[0].replace(/[^a-z0-9]/g, ''); const m = s.match(/^([a-z]*)0*(\d+)([a-z]*)$/); return m ? m[1] + m[2] + m[3] : s; };
const outOf = s => { const m = String(s || '').split('/')[1]; return m ? m.replace(/\D/g, '').replace(/^0+/, '') : ''; };
const SETS = [[/^151$/, 'scarlet violet 151'], [/^scarlet & violet$/i, 'scarlet violet base set'], [/^sword & shield$/i, 'sword shield base set'], [/^sun & moon$/i, 'sm base set'], [/^expedition base set$/i, 'expedition'], [/scarlet & violet black star promos/i, 'sv scarlet violet promo cards'], [/swsh black star promos/i, 'swsh sword shield promo cards'], [/^sm black star promos/i, 'sm promos'], [/^xy black star promos/i, 'xy promos'], [/mega evolution black star promos/i, 'me mega evolution promo'], [/^hgss black star promos/i, 'hgss promos'], [/^bw black star promos/i, 'black and white promos']];
function single(title) {
  const m = String(title).match(/^(.*?)\s*#\s*(\S+)\s*-\s*(.*)$/); if (!m) return null; let [, name, no, rest] = m;
  const cond = rest.search(/\s-\s(near mint|lightly|light played|moderately|heavily|damaged)/i), fin = cond < 0 ? '' : rest.slice(cond), stamp = (rest.match(/\[([^\]]+)\]/) || [])[1] || (/stamp|master ball|poke ?ball|peelable|cosmos|exclusive/i.test(fin) ? fin.split('/').slice(1).join(' ') : '');
  let set = (cond < 0 ? rest : rest.slice(0, cond)).replace(/\[[^\]]*\]/g, '').trim(); for (const [re, to] of SETS) if (re.test(set)) { set = to; break; }
  return {name, no, set, stamp: stamp.trim(), finish: /reverse holo/i.test(fin) && !stamp ? 'Reverse Holofoil' : /holofoil/i.test(fin) ? 'Holofoil' : /normal/i.test(fin) ? 'Normal' : '', vague: /unspecified/i.test(fin)};
}
// Set names carry a code in front ("SWSH07: Evolving Skies"). The code helps when the title has it too, and is ignored when it doesn't.
const groupCache = new WeakMap(), setWords = s => new Set(words(s).filter(w => !/^(the|and|of|sv\d*|swsh\d*|sm\d+|me\d*|xy|black|star|cards?)$/.test(w)));
function prep(groups) {
  if (groupCache.has(groups)) return groupCache.get(groups); const df = {}, rows = groups.map(g => { const m = g.name.match(/^([A-Za-z0-9-]{1,9}):\s*(.+)$/), name = m ? m[2] : g.name, t = tok(name); t.forEach(w => df[w] = (df[w] || 0) + 1); return {g, t, s: setWords(g.name), code: fold(m?.[1] || g.abbreviation).replace(/[^a-z0-9]/g, '')}; });
  const out = {rows, idf: w => Math.log(1 + groups.length / (df[w] || .5))}; groupCache.set(groups, out); return out;
}
// The sets an item could belong to, likeliest first.
function groupsFor(p, groups) {
  const link = p.mkt?.url && fromLink(p.mkt.url), text = link?.text || p.title, sg = !link && p.type === 'Single' && single(p.title), {rows, idf} = prep(groups), misc = rows.find(r => /^miscellaneous cards|^one piece promotion cards/i.test(r.g.name))?.g;
  if (sg) { const A = setWords(sg.set), best = rows.map(r => { let k = 0; A.forEach(w => { if (r.s.has(w)) k++; }); return [k / (A.size + r.s.size - k || 1), r.g]; }).filter(x => x[0] >= .4).sort((a, b) => b[0] - a[0]).slice(0, 1).map(x => x[1]); return misc && (sg.stamp || sg.vague) && !best.includes(misc) ? [...best, misc] : best; }
  const T = tok(text), codes = new Set(words(text)), joined = fold(text).replace(/[^a-z0-9 ]/g, '');
  const best = rows.map(r => { let hit = 0, all = 0; r.t.forEach(w => { const v = idf(w); all += v; if (T.has(w)) hit += v; }); const code = r.code.length > 2 && (codes.has(r.code) || joined.split(' ').includes(r.code)); return [all && hit / all >= .45 || code ? hit * (all ? hit / all : 0) + (code ? 6 : 0) : 0, r.g]; }).filter(x => x[0] > 1.5).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
  return misc && !best.includes(misc) ? [...best, misc] : best;
}

/* ---------- picking the listing ---------- */
const special = name => { const m = [...String(name).matchAll(/\(([^)]*)\)/g)].map(x => x[1]).filter(x => !/^(secret|secret rare|full art|alternate.*|alt art|holo|shiny|\d+|delta species|gold|rainbow.*|\d+ (full art|secret|secret rare))$/i.test(x)); return m.join(' '); };
const priceOf = (pr, finish) => { const has = k => pr?.[k] && (pr[k].marketPrice != null || pr[k].lowPrice != null); if (finish && has(finish)) return finish; if (finish === 'Reverse Holofoil') return ''; return ['Normal', 'Holofoil', 'Unlimited Holofoil', 'Unlimited', 'Foil', '1st Edition Holofoil', '1st Edition', 'Reverse Holofoil'].find(has) || ''; };
const row = (x, s) => ({c: x.c, g: x.g.groupId, i: x.p.productId, s, nm: x.p.name, gn: x.g.name, m: x.pr?.[s]?.marketPrice ?? null, l: x.pr?.[s]?.lowPrice ?? null});
// pool: [{c, g, products, prices: {productId: {finish: row}}}]. Gives the listing, how sure we are, and any other versions worth offering.
function choose(p, pool) {
  const all = pool.flatMap(b => b.products.map(x => ({c: b.c, g: b.g, p: x, pr: b.prices[x.productId], no: x.extendedData?.find(e => e.name === 'Number')?.value})));
  const id = p.mkt?.i || fromLink(p.mkt?.url)?.i, sg = p.type === 'Single' && single(p.title);
  if (id) { const x = all.find(y => y.p.productId === id); return x ? {...row(x, priceOf(x.pr, p.mkt.s || sg?.finish)), q: 1} : null; }
  if (sg) {
    const N = words(sg.name), k = pno(sg.no), tot = outOf(sg.no), home = pool[0]?.g, c = all.filter(x => x.no && pno(x.no) === k && N.every(w => words(x.p.name).includes(w)) && (x.g === home || !tot || !outOf(x.no) || outOf(x.no) === tot)); if (!c.length) return null;
    const want = words(sg.stamp.replace(/stamp(ed)?|reverse|holofoil/gi, ' ')).filter(w => w !== 'expansion'), exp = /expansion/i.test(sg.stamp);
    const fit = x => { const sp = special(x.p.name), S = words(sp); if (!sg.stamp) return (sp ? 0 : 1) + (x.g === home ? .5 : 0); if (!sp) return 0; return (exp ? /stamp/i.test(sp) ? 1 : 0 : want.length ? want.filter(w => S.includes(w)).length / want.length : 0) + (x.g === home ? .1 : 0); };
    c.sort((a, b) => fit(b) - fit(a)); const top = c[0], s = priceOf(top.pr, sg.finish), sure = fit(top) >= .9 && !(c[1] && fit(c[1]) > fit(top) - .05) && !!s && !(sg.vague && c.length > 1);
    return {...row(top, s), q: sure ? 1 : 0, a: c.filter(x => x !== top).slice(0, 4).map(x => row(x, priceOf(x.pr))).filter(x => x.m != null)};
  }
  const T = tok(p.title), f = form(p.title), numbers = [...T].filter(w => /^\d+$/.test(w) && w.length < 3);
  const c = all.filter(x => !x.no && !/^code card/i.test(x.p.name)).map(x => { const N = tok(x.p.name), G = tok(x.g.name), F = form(x.p.name); let hit = 0, extra = 0; T.forEach(w => { if (N.has(w)) hit++; else if (G.has(w)) hit += .9; }); N.forEach(w => { if (!T.has(w)) extra++; });
    let v = hit / Math.max(1, T.size) - .4 * extra / Math.max(1, N.size); if (F !== f) v -= f === 'other' || F === 'other' ? .12 : .6; if (/\bcase\b/i.test(x.p.name) && f !== 'case') v -= 1; if (numbers.some(w => !N.has(w) && !G.has(w))) v -= .3; if (!priceOf(x.pr)) v -= .08; return {...x, v}; }).filter(x => x.v >= .45).sort((a, b) => b.v - a.v);
  if (!c.length) return null; const top = c[0], s = priceOf(top.pr); return {...row(top, s), q: top.v >= .74 && !(c[1] && c[1].v > top.v - .04) && s ? 1 : 0, a: c.slice(1, 4).filter(x => x.v > top.v - .3).map(x => row(x, priceOf(x.pr))).filter(x => x.m != null)};
}

/* ---------- is our price right? ---------- */
const DEF = {mHigh: 20, mLow: 10, mGap: 3, mAim: 100};
// Cards end in whole dollars, small ones in quarters, sealed in .99, the way the store already prices.
const tidy = (v, p) => p.type === 'Single' ? v >= 5 ? Math.round(v) : Math.max(.25, Math.round(v * 4) / 4) : v >= 5 ? Math.max(1, Math.round(v)) - .01 : Math.max(.25, r2(v));
const agrees = (p, e) => e && (!p.mkt?.i || p.mkt.i === e.i) && !(p.mkt?.url && fromLink(p.mkt.url)?.i !== e.i);
// state: wait (approved, not sent yet), low, high, ok, kept, check (is it the same item?), none (no listing or no recent sales), skip.
function review(p, links, set = {}) {
  const s = {...DEF, ...set}, no = why(p); if (no) return {state: 'skip', why: no}; if (p.want) return {state: 'wait', e: links?.[p.id]};
  let e = links?.[p.id]; if (p.mkt?.i && !agrees(p, e)) e = p.mkt.m != null ? p.mkt : null; if (p.mkt?.url && !agrees(p, e)) return {state: 'none', why: e?.bad === p.mkt.url ? 'bad' : 'link'}; if (!e || !e.i) return {state: 'none', why: e ? 'nomatch' : 'soon'}; if (e.m == null) return {state: 'none', why: 'nosales', e};
  const wear = p.type === 'Single' && p.cond && p.cond !== 'NM' ? n(set[p.cond] ?? {LP: 85, MP: 70, HP: 50, DMG: 30}[p.cond]) / 100 : 1, ref = r2(e.m * wear), price = n(p.price), gap = r2(price - ref), pct = ref ? gap / ref * 100 : 0, to = r2(tidy(ref * s.mAim / 100, p)), out = {e, ref, wear, gap, pct, to}, far = Math.abs(gap) >= s.mGap;
  if (!price) return {...out, state: 'low'}; const off = far && Math.abs(to - price) > .004 && (pct > s.mHigh ? 'high' : pct < -s.mLow ? 'low' : ''); if (!off) return {...out, state: 'ok'};
  if (!p.mkt?.i && !p.mkt?.url && (!e.q || price > ref * 2.5 || price < ref * .4)) return {...out, state: 'check', off};
  if (p.mktKeep && Math.abs(e.m - p.mktKeep) <= p.mktKeep * .15) return {...out, state: 'kept', off}; return {...out, state: off};
}
return {why, catOf, fromLink, form, single, groupsFor, choose, review, tidy, DEF, custom};
})();
if (typeof module !== 'undefined') module.exports = Market;
