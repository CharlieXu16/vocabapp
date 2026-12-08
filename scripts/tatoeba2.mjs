// Build data/L/ex/NN.json: per lemma up to 3 short Tatoeba sentences [s, en, zh].
// Ranking prefers: sentences written by native speakers (Tatoeba user_languages level 5),
// sentences that have both English and Chinese translations, plain vocabulary (frequent words),
// and ~45 characters. Tokens whose spelling belongs to several lemmas (suis = être/suivre) are not
// used to file a sentence under a lemma. Usage: node tatoeba2.mjs fr /tmp/tato data/fr/ex [ambiguous.json]
import fs from 'fs';
import readline from 'readline';
import { wordsOf, lookup } from '../core.js';
const [L, T, OUT, AMB] = process.argv.slice(2);
const SRC = { it: 'ita', en: 'eng', fr: 'fra' }[L];
const forms = JSON.parse(fs.readFileSync(new URL(`../data/${L}/forms.json`, import.meta.url)));
const lex = JSON.parse(fs.readFileSync(new URL(`../data/${L}/lex.json`, import.meta.url)));
const amb = AMB && fs.existsSync(AMB) ? JSON.parse(fs.readFileSync(AMB)) : {};
const ambTop = (f) => amb[f].reduce((a, b) => ((lex[a]?.r || 1e9) <= (lex[b]?.r || 1e9) ? a : b));
const lines = async function* (f) { for await (const l of readline.createInterface({ input: fs.createReadStream(f), crlfDelay: Infinity })) yield l; };
const natives = new Set();
for await (const l of lines(T + '/user_languages.csv')) { const p = l.split('\t'); if (p[0] === SRC && p[1] === '5' && p[2]) natives.add(p[2]); }
const owner = new Map();
const det = `${T}/${SRC}_sentences_detailed.tsv`;
if (fs.existsSync(det)) for await (const l of lines(det)) { const p = l.split('\t'); if (p[3] && natives.has(p[3])) owner.set(+p[0], 1); }
console.error('natives', natives.size, 'native sentences', owner.size);
const S = new Map();
for await (const l of lines(T + '/' + SRC + '_sentences.tsv')) {
  const [id, , txt] = l.split('\t');
  if (!txt) continue;
  const t = txt.trim();
  if (t.length < 14 || t.length > 90) continue;
  if (/[<>{}\[\]#@_*]|https?:|\d{3,}|[A-Z]{3,}|!!|\?\?|\.\.\.|…/.test(t)) continue;
  if (!/^[\p{Lu}«"“¿¡]/u.test(t) || !/[.!?»"”]$/.test(t)) continue;
  const nw = t.split(/\s+/).length; if (nw < 4 || nw > 14) continue;
  S.set(+id, t);
}
console.error('kept', S.size);
const cmn = new Map();
for await (const l of lines(T + '/cmn_sentences.tsv')) { const [id, , txt] = l.split('\t'); if (txt && txt.length <= 60) cmn.set(+id, txt.trim()); }
const engIds = new Set();
if (L !== 'en') for await (const l of lines(T + '/eng_sentences.tsv')) { const i = l.indexOf('\t'); engIds.add(+l.slice(0, i)); }
const zhOf = new Map(), enOf = new Map();
for await (const l of lines(T + '/links.csv')) {
  const i = l.indexOf('\t'); const a = +l.slice(0, i); if (!S.has(a)) continue; const b = +l.slice(i + 1);
  if (!zhOf.has(a) && cmn.has(b)) zhOf.set(a, b);
  else if (!enOf.has(a) && engIds.has(b)) enOf.set(a, b);
}
engIds.clear();
const needEn = new Set(enOf.values()); const en = new Map();
if (L !== 'en') for await (const l of lines(T + '/eng_sentences.tsv')) { const p = l.split('\t'); const id = +p[0]; if (needEn.has(id) && p[2].length <= 120) en.set(id, p[2].trim()); }
const best = new Map();
for (const [id, t] of S) {
  const e = en.get(enOf.get(id)), z = cmn.get(zhOf.get(id));
  const toks = wordsOf(t, L);
  let rare = 0, unknown = 0;
  const hits = [];
  for (const tk of toks) {
    const hit = lookup(tk.t, forms);
    if (!hit) { if (/^\p{Ll}/u.test(tk.t)) unknown++; continue; }
    const r = lex[hit.lemma]?.r || 50000;
    if (r > 8000) rare++;
    hits.push([tk.t.toLowerCase().replace(/’/g, "'"), hit.lemma]);
  }
  if (unknown > 1) continue;
  const base = Math.abs(t.length - 45) / 9 - (z ? 2.5 : 0) - (e ? 1.5 : 0) - (owner.has(id) ? 3 : 0) + rare * 0.8;
  const seen = new Set();
  for (const [form, lem] of hits) {
    if (seen.has(lem)) continue; seen.add(lem);
    // a spelling shared by several common lemmas counts only for the most frequent one
    if (amb[form] && amb[form].length > 1 && lem !== ambTop(form)) continue;
    const r = lex[lem]?.r || 50000;
    const score = base - (r > 8000 ? 0.8 : 0); // the word itself may be rare
    let arr = best.get(lem); if (!arr) best.set(lem, arr = []);
    arr.push([score, t, e || '', z || '']);
    if (arr.length > 40) { arr.sort((x, y) => x[0] - y[0]); arr.length = 20; }
  }
}
const fnv = (s) => { let h = 0x811c9dc5; for (const b of Buffer.from(s, 'utf8')) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; } return h; };
const shards = Array.from({ length: 64 }, () => ({}));
let n = 0;
for (const [lem, arr] of best) {
  arr.sort((x, y) => x[0] - y[0]);
  const pick = [], heads = new Set(), bags = [];
  const bag = (t) => new Set(t.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean));
  const near = (a, b) => { let k = 0; for (const x of a) if (b.has(x)) k++; return k / Math.min(a.size, b.size) >= 0.7; };
  for (const c of arr) { const hd = c[1].toLowerCase().slice(0, 14); if (heads.has(hd)) continue; const bg = bag(c[1]); if (bags.some((b) => near(b, bg))) continue; heads.add(hd); bags.push(bg); pick.push(c.slice(1)); if (pick.length === 3) break; }
  shards[fnv(lem) % 64][lem] = pick.map((p) => (p[2] ? p : p[1] ? p.slice(0, 2) : [p[0]]));
  n++;
}
fs.mkdirSync(OUT, { recursive: true });
let tot = 0;
shards.forEach((s, i) => { const j = JSON.stringify(s); tot += j.length; fs.writeFileSync(`${OUT}/${String(i).padStart(2, '0')}.json`, j); });
console.error('lemmas', n, 'bytes', tot);
