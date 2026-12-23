// Code 128 (set B) barcode encoder. No dependencies, works offline.
// code128(text) -> array of module widths, starting with a bar: [bar, space, bar, space, ...]
const CODE128 = ('212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 ' +
  '221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 ' +
  '221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 ' +
  '212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 ' +
  '231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 ' +
  '231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 ' +
  '314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 ' +
  '112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 ' +
  '214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 ' +
  '114131 311141 411131 211412 211214 211232').split(' ');
const CODE128_STOP = '2331112';

function code128(text) {
  const vals = [];
  for (const ch of String(text)) {
    const c = ch.charCodeAt(0);
    if (c < 32 || c > 126) throw new Error('Barcode text can only use plain letters, numbers and symbols');
    vals.push(c - 32);
  }
  let sum = 104; // Start B
  vals.forEach((v, i) => { sum += v * (i + 1); });
  const codes = [104, ...vals, sum % 103];
  const pattern = codes.map(v => CODE128[v]).join('') + CODE128_STOP;
  return [...pattern].map(Number);
}

/* ---------- reading: Code 128 from camera pixels (used where the browser has no built-in BarcodeDetector, e.g. iPhone) ---------- */
const C128_PAT = CODE128.map(p => [...p].map(Number));
const C128_E = C128_PAT.map(p => [p[0] + p[1], p[1] + p[2], p[2] + p[3], p[3] + p[4]]);
const C128_STOP = [...CODE128_STOP].map(Number);
// Best matching symbol for the 6 runs starting at i. Edge-to-edge widths (bar+space) are compared mostly,
// because they don't change when ink spreads or the image is a little blurry.
function c128Match(r, i) {
  let s = 0; for (let k = 0; k < 6; k++) s += r[i + k];
  const m = s / 11, e = [(r[i] + r[i + 1]) / m, (r[i + 1] + r[i + 2]) / m, (r[i + 2] + r[i + 3]) / m, (r[i + 3] + r[i + 4]) / m];
  let best = -1, bd = 9;
  for (let c = 0; c < 106; c++) {
    const E = C128_E[c], P = C128_PAT[c];
    let d = Math.abs(e[0] - E[0]) + Math.abs(e[1] - E[1]) + Math.abs(e[2] - E[2]) + Math.abs(e[3] - E[3]);
    if (d >= bd) continue;
    for (let k = 0; k < 6; k++) d += .25 * Math.abs(r[i + k] / m - P[k]);
    if (d < bd) { bd = d; best = c; }
  }
  return bd < 1.5 ? best : -1;
}
function c128Stop(r, i) {
  if (i + 7 > r.length) return false;
  let s = 0; for (let k = 0; k < 7; k++) s += r[i + k];
  const m = s / 13; let d = 0; for (let k = 0; k < 7; k++) d += Math.abs(r[i + k] / m - C128_STOP[k]);
  return d < 2.2;
}
function c128Text(codes) {
  let set = codes[0] === 103 ? 'A' : codes[0] === 104 ? 'B' : 'C', out = '';
  for (const c of codes.slice(1)) {
    if (set === 'C') { if (c < 100) out += String(c).padStart(2, '0'); else if (c === 100) set = 'B'; else if (c === 101) set = 'A'; }
    else if (set === 'B') { if (c < 96) out += String.fromCharCode(c + 32); else if (c === 99) set = 'C'; else if (c === 101) set = 'A'; }
    else { if (c < 64) out += String.fromCharCode(c + 32); else if (c < 96) out += String.fromCharCode(c - 64); else if (c === 99) set = 'C'; else if (c === 100) set = 'B'; }
  }
  return out;
}
// runs: widths of alternating dark/light stretches, runs[0] dark. Returns the text or null.
function c128Runs(r) {
  for (let i = 0; i + 6 + 7 <= r.length; i += 2) {
    const st = c128Match(r, i); if (st < 103 || st > 105) continue;
    const m = (r[i] + r[i + 1] + r[i + 2] + r[i + 3] + r[i + 4] + r[i + 5]) / 11;
    if (i > 0 && r[i - 1] < m * 4) continue; // needs blank space before the start
    const codes = [st]; let p = i + 6, ok = false;
    while (p + 6 <= r.length && codes.length < 80) {
      if (c128Stop(r, p)) { ok = true; break; }
      const c = c128Match(r, p); if (c < 0) break;
      codes.push(c); p += 6;
    }
    if (!ok || codes.length < 3) continue;
    const chk = codes.pop(); let sum = codes[0];
    for (let k = 1; k < codes.length; k++) sum += codes[k] * k;
    if (sum % 103 !== chk) continue;
    const t = c128Text(codes); if (t) return t;
  }
  return null;
}
// One line of brightness values (0-255) -> text or null. Tries both directions so upside-down labels read too.
function c128Line(px) {
  const n = px.length; if (n < 40) return null;
  let lo = 255, hi = 0; for (let i = 0; i < n; i++) { const v = px[i]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 35) return null;
  // Threshold follows local brightness (shadows, glare) but never strays far from the overall middle.
  const w = Math.max(6, n >> 5), pre = new Float64Array(n + 1), mid = (lo + hi) / 2;
  for (let i = 0; i < n; i++) pre[i + 1] = pre[i] + px[i];
  // Widths of alternating dark/light stretches, starting at the first dark one.
  const runs = []; let cur = 0, len = 0, on = false;
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - w), b = Math.min(n, i + w + 1), d = px[i] < ((pre[b] - pre[a]) / (b - a) + mid) / 2 ? 1 : 0;
    if (!on) { if (d) { on = true; cur = 1; len = 1; } continue; }
    if (d === cur) len++; else { runs.push(len); cur = d; len = 1; }
  }
  if (!on) return null;
  runs.push(len);
  // Upside down, the stretches come in reverse order. Reversed again they read normally (drop a leading light one).
  const rev = runs.slice().reverse(); if (runs.length % 2 === 0) rev.shift();
  return c128Runs(runs) || c128Runs(rev);
}
// Read from canvas ImageData: several rows across the middle, then a few columns (phone held sideways).
function readCode128(img) {
  const {width: W, height: H, data: D} = img, lum = (x, y) => { const o = (y * W + x) * 4; return (D[o] + 2 * D[o + 1] + D[o + 2]) >> 2; };
  const tryLine = (len, f) => { const px = new Uint8Array(len); for (let i = 0; i < len; i++) px[i] = f(i); return c128Line(px); };
  for (const f of [.5, .45, .55, .4, .6, .35, .65, .3, .7, .25, .75]) { const y = Math.round(H * f), t = tryLine(W, x => lum(x, y)); if (t) return t; }
  for (const f of [.5, .4, .6]) { const x = Math.round(W * f), t = tryLine(H, y => lum(x, y)); if (t) return t; }
  return null;
}

// Draw bars into an SVG <g> string. x,y,w,h is the box the bars fill (quiet zone included).
function barcodeBars(text, x, y, w, h) {
  const widths = code128(text);
  const total = widths.reduce((a, b) => a + b, 0) + 20; // 10-module quiet zone each side
  const m = w / total;
  let pos = x + 10 * m, out = '';
  widths.forEach((wd, i) => {
    if (i % 2 === 0) out += '<rect x="' + pos.toFixed(2) + '" y="' + y + '" width="' + (wd * m).toFixed(2) + '" height="' + h + '"/>';
    pos += wd * m;
  });
  return '<g fill="#000" shape-rendering="crispEdges">' + out + '</g>';
}
