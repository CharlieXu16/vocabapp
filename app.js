// VocabApp — read original books, learn their words by level.
import { parseEpub, analyseBook, GROUPS, encId, shardOf, sentencesOf, wordsOf, lookup } from './core.js';
import { setUiLang } from './i18n.js';

const $app = document.getElementById('app');
let LANG = 'fr';
const LANGS = {
  fr: { name: 'French', native: 'Français', bcp: 'fr-FR', zh: '法语', zhd: '法汉', trio: [['en', 'EN'], ['it', 'IT']], test: 'Longtemps, je me suis couché de bonne heure.' },
  it: { name: 'Italian', native: 'Italiano', bcp: 'it-IT', zh: '意大利语', zhd: '意汉', trio: [['en', 'EN'], ['fr', 'FR']], test: 'Nel mezzo del cammin di nostra vita.' },
  en: { name: 'English', native: 'English', bcp: 'en-GB', zh: '英语', zhd: '英汉', trio: [['fr', 'FR'], ['it', 'IT']], test: 'It was the best of times, it was the worst of times.' },
};
const LANG_NAMES = { fr: 'French', it: 'Italian', en: 'English' };
const FLAG = { fr: ['#2453b8', '#fff', '#d23b33'], it: ['#2f8f5b', '#fff', '#d23b33'], en: ['#1d2a64', '#fff', '#b3262d'] };

// ---------- tiny DOM helper (text is always set as text, never markup) ----------
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style') el.style.cssText = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}
const flag = () => null;
const today = () => { const d = new Date(); return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`; };
const fmtTime = (s) => { s = Math.round(s); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- state ----------
const S = {
  db: null, uid: null, assets: null, sample: null, ready: false, dbError: '',
  lex: null, forms: null, names: null,
  favBy: { fr: new Map(), it: new Map(), en: new Map() }, // lang -> lemma -> { at } (favourite words)
  wordsBy: { fr: new Map(), it: new Map(), en: new Map() }, // lang -> lemma -> {s:'L'|'S', lv, t, u, n}
  books: new Map(),          // id -> book doc
  notes: new Map(),          // bookId -> [note]
  ink: new Map(),            // `${bookId}-${ch}` -> [[w, x0, y0, x1, y1, ...]]
  profile: { days: {}, settings: {} },
  events: [],                // today's events
  chapterCache: new Map(),   // assetId -> analysis
  aiCache: new Map(),        // lemma -> {fr, zh, help}
  undo: [],
  view: { name: 'home' },
  dataNote: '',
};
Object.defineProperty(S, 'words', { get: () => S.wordsBy[LANG] });
const enc = encodeURIComponent;
const DICTS = {
  it: [
    ['wikt', 'Wikizionario', (w) => 'https://it.wiktionary.org/wiki/' + enc(w)],
    ['treccani', 'Treccani', (w) => 'https://www.treccani.it/vocabolario/' + enc(w) + '/'],
    ['demauro', 'De Mauro', (w) => 'https://dizionario.internazionale.it/parola/' + enc(w)],
    ['garzanti', 'Garzanti', (w) => 'https://www.garzantilinguistica.it/ricerca/?q=' + enc(w)],
  ],
  en: [
    ['wikt', 'Wiktionary', (w) => 'https://en.wiktionary.org/wiki/' + enc(w)],
    ['cambridge', 'Cambridge', (w) => 'https://dictionary.cambridge.org/dictionary/english/' + enc(w)],
    ['oxford', 'Oxford Learner’s', (w) => 'https://www.oxfordlearnersdictionaries.com/definition/english/' + enc(w)],
    ['mw', 'Merriam-Webster', (w) => 'https://www.merriam-webster.com/dictionary/' + enc(w)],
    ['collins', 'Collins', (w) => 'https://www.collinsdictionary.com/dictionary/english/' + enc(w)],
  ],
};
const DICT_DEFAULT = { it: ['wikt', 'treccani'], en: ['wikt', 'cambridge'] };
const dictList = () => (LANG === 'fr' ? DICT_LINKS : DICTS[LANG]);
// per-language dictionary order + enabled set (French keeps its original keys)
function dictCfg(l = LANG) {
  const st = settings();
  if (l === 'fr') return { seq: st.dictSeq || DEFAULT_SETTINGS.dictSeq, on: st.dictLinks || [] };
  const all = DICTS[l].map(([k]) => k);
  return { seq: st['dictSeq_' + l] || all, on: st['dictLinks_' + l] || DICT_DEFAULT[l] };
}
function saveDictCfg(l, seq, on) {
  if (l === 'fr') saveSettings({ dictSeq: seq, dictLinks: on });
  else saveSettings({ ['dictSeq_' + l]: seq, ['dictLinks_' + l]: on });
}
function setLang(l, keep) {
  if (!LANGS[l] || l === LANG) return;
  LANG = l;
  S.lex = S.forms = S.names = null;
  wiktCache.clear(); exCache.clear(); conjP = null; S.aiCache.clear(); S.undo = [];
  loadVoices();
  if (!keep && settings().cur !== l) saveSettings({ cur: l });
  loadLexicon().catch(() => {});
}
const enabledLangs = () => { const ls = { ...DEFAULT_SETTINGS.langs, ...(settings().langs || {}) }; const out = Object.keys(LANGS).filter((k) => ls[k]); return out.length ? out : ['fr']; };
const DICT_LINKS = [
  ['wikt', 'Wiktionnaire', (w) => 'https://fr.wiktionary.org/wiki/' + encodeURIComponent(w)],
  ['littre', 'Littré', (w) => 'https://www.littre.org/definition/' + encodeURIComponent(w)],
  ['acad', 'Académie', (w) => 'https://www.dictionnaire-academie.fr/search?term=' + encodeURIComponent(w)],
  ['larousse', 'Larousse', (w) => 'https://www.larousse.fr/dictionnaires/francais/' + encodeURIComponent(w)],
  ['robert', 'Le Robert', (w) => 'https://dictionnaire.lerobert.com/definition/' + encodeURIComponent(w)],
];
const DEFAULT_SETTINGS = { dictLinks: ['wikt', 'larousse'], dictOrder: ['fr', 'en', 'zh'], dictSeq: ['wikt', 'larousse', 'robert', 'littre', 'acad'], enzh: true, autoFr: true, helpLang: 'fr', autoSpeak: true, minCount: 1, voice: '', ttsVoice: '', ttsRate: 0.95, autoSpeakEx: false, dictLinks2: true, langs: { fr: true, it: false, en: false }, newPerDay: 20, revPerDay: 100, memHints: true, poemN: 2 };
const settings = () => {
  const st = { ...DEFAULT_SETTINGS, ...(S.profile.settings || {}) };
  if (!S.profile.settings?.dictLinks2) { st.dictLinks = ['wikt', 'larousse']; st.dictSeq = DEFAULT_SETTINGS.dictSeq; st.dictLinks2 = true; }
  return st;
};

// ---------- database ----------
const userCol = () => S.db.collection('data/users/' + S.uid);
const writeQueues = new Map();
// Merge patches per document and write one at a time.
const myWrites = new Map(); // docId -> time of our last write (their echoes are not news)
function queueWrite(docId, patch, whole) {
  S.rev = (S.rev || 0) + 1; myWrites.set(docId, Date.now());
  let q = writeQueues.get(docId);
  if (!q) { q = { patch: null, whole: false, running: false }; writeQueues.set(docId, q); }
  q.patch = whole ? patch : deepMerge(q.patch || {}, patch);
  q.whole = q.whole || !!whole;
  if (!q.running) runQueue(docId, q);
}
function deepMerge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = v && typeof v === 'object' && !Array.isArray(v) && a[k] && typeof a[k] === 'object' && !Array.isArray(a[k]) ? deepMerge(a[k], v) : v;
  return out;
}
async function runQueue(docId, q) {
  q.running = true;
  while (q.patch) {
    const patch = q.patch, whole = q.whole;
    q.patch = null; q.whole = false;
    const ref = userCol().doc(docId);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        if (whole) await ref.set(patch);
        else {
          try { await ref.update(patch); }
          catch (e) { if (e && e.code === 'invalid_argument') await ref.set(patch); else throw e; }
        }
        break;
      } catch (e) {
        if (e && e.code === 'quota_exceeded') { toast('Storage full: ' + (e.message || '')); break; }
        if (attempt === 2 || (e && e.code !== 'unavailable')) { console.warn('write failed', docId, e); toast('Save failed. Check your connection.'); break; }
        await sleep(400 + Math.random() * 600);
      }
    }
  }
  q.running = false;
}

const bootStep = (t) => { const el = document.getElementById('bootStep'); if (el) el.textContent = t; };
// a Chinese font file you upload (e.g. KingHwa OldSong) is kept with your data and used for Chinese text when reading
async function loadZhFont() {
  const f = settings().zhFont;
  if (!f?.id || S.zhFontId === f.id) return;
  try {
    const buf = await (await fetch('_blob/' + f.id)).arrayBuffer();
    const face = new FontFace('VA Zh', buf);
    await face.load(); document.fonts.add(face); S.zhFontId = f.id;
  } catch (e) { console.warn('zh font', e); }
}
function initTts() {
  window.claude.use('tts').then((t) => { const same = S.tts === t; S.tts = t; if (!t || same) return; try { t.onState?.((x) => { S.ttsState = x?.state; S.ttsReason = x?.reason; if (x?.state && x.state !== 'idle') S.ttsStarted = Date.now(); document.body.classList.toggle('speaking', !!x?.state && x.state !== 'idle'); }); } catch (e) { /* ignore */ } }).catch((e) => { S.ttsErr = e?.code || e?.name || 'unavailable'; });
}
async function initDb() {
  bootStep('Connecting…');
  if (!window.claude || !window.claude.use) { S.dbError = 'Storage unavailable.'; return; }
  const [db, user, assets, sample] = await Promise.all(['db', 'user', 'assets', 'sample'].map((n) => window.claude.use(n).catch(() => null)));
  initTts();
  S.db = db; S.assets = assets; S.sample = sample;
  bootStep('Reading account…');
  S.uid = user ? await Promise.race([user.id().catch(() => null), new Promise((r) => setTimeout(() => r(null), 8000))]) : null;
  bootStep('Loading progress…');
  if (!db || !S.uid) { S.dbError = 'Storage unavailable. Progress will not be saved.'; return; }
  await new Promise((resolve) => {
    let first = true;
    const timer = setTimeout(() => { S.dataNote = 'Offline. Progress shown may be out of date.'; resolve(); render(); }, 10000);
    userCol().onSnapshot((snap) => {
      // after the first load only the documents that changed are applied; our own writes coming back do not redraw the page
      let foreign = false;
      if (first) for (const d of snap.docs) applyDoc(d.id, d.data());
      else for (const ch of snap.docChanges()) {
        if (ch.type === 'removed') { removeDoc(ch.doc.id); foreign = true; continue; }
        const mine = Date.now() - (myWrites.get(ch.doc.id) || 0) < 4000;
        if (!mine) { applyDoc(ch.doc.id, ch.doc.data()); foreign = true; }
      }
      if (!snap.metadata.fromCache) { clearTimeout(timer); S.dataNote = ''; }
      if (first) { first = false; resolve(); }
      else if (foreign && !snap.metadata.hasPendingWrites) softRender();
    }, (e) => { clearTimeout(timer); S.dataNote = 'Connection lost. Reload the page.'; console.warn(e); resolve(); render(); });
  });
}
function applyDoc(id, data0) {
  if (!data0) return;
  S.rev = (S.rev || 0) + 1;
  const data = structuredClone(data0);
  if (id === 'profile') S.profile = { days: data.days || {}, settings: data.settings || {} };
  else if (id.startsWith('book-')) { if (data.deleted || !Array.isArray(data.chapters)) S.books.delete(id); else S.books.set(id, data); }
  else if (id.startsWith('notes-')) S.notes.set(id.slice(6), data.items || []);
  else if (id.startsWith('pnote-')) (S.pnotes = S.pnotes || new Map()).set(id.slice(6), data.t || {});
  else if (id.startsWith('postits-')) { if (!S.postDirty?.has(id.slice(8))) (S.postits = S.postits || new Map()).set(id.slice(8), data.items || []); }
  else if (id.startsWith('ink-')) { const k = id.slice(4); if (data.m) (S.inkMeta = S.inkMeta || new Map()).set(k, data.m); if (data.t) (S.inkT = S.inkT || new Map()).set(k, data.t); if (!S.inkDirty?.has(k)) { const pend = S.inkPend?.get(k); S.ink.set(k, (data.s || []).concat(pend ? [...pend] : [])); } }
  else if (/^w(fr|it|en)-/.test(id)) {
    const M = S.wordsBy[id.slice(1, 3)];
    for (const [lemma, e] of Object.entries(data.w || {})) {
      if (!e || e.s === 'N') M.delete(lemma); else M.set(lemma, e);
    }
  } else if (/^fav-(fr|it|en)$/.test(id)) {
    const M = S.favBy[id.slice(4)];
    for (const [lemma, e] of Object.entries(data.f || {})) { if (e) M.set(lemma, e); else M.delete(lemma); }
  } else if (id === 'ev-' + today()) S.events = data.e || [];
}
function removeDocX() {}
function removeDoc(id) { if (id.startsWith('book-')) S.books.delete(id); }

// ---------- word status ----------
function applyWords(list, label) {
  // list: [{lemma, next}] — writes, logs and records one undo step
  const changes = [], patches = {};
  for (const { lemma, next } of list) {
    const prev = S.words.get(lemma) || null;
    S.words.set(lemma, next);
    changes.push({ lemma, prev, next });
    const docId = `w${LANG}-` + shardOf(lemma);
    (patches[docId] = patches[docId] || {})[lemma] = next;
  }
  if (!changes.length) return;
  for (const [docId, w] of Object.entries(patches)) queueWrite(docId, { w });
  logEvents(changes.map((c) => [Date.now(), c.lemma, c.prev?.s || 'N', c.next.s, c.next.r || '']));
  S.undo.push({ changes, label });
  if (S.undo.length > 200) S.undo.shift();
}
function setStatus(lemmas, s, label, extra) {
  const changes = [];
  const now = Date.now();
  const patches = {};
  for (const lemma of lemmas) {
    const prev = S.words.get(lemma) || null;
    if (prev && prev.s === s) continue;
    const lv = levelFor(lemma);
    const next = { s, lv: lv || null, t: prev?.t || now, u: now, n: (prev?.n || 0) + 1 };
    if (s === 'L') { next.due = now + 86400000; next.iv = 1; }
    const ex = extra?.[lemma] || prev?.ex;
    if (ex) next.ex = ex;
    S.words.set(lemma, next);
    changes.push({ lemma, prev, next });
    const docId = `w${LANG}-` + shardOf(lemma);
    (patches[docId] = patches[docId] || {})[lemma] = next;
  }
  if (!changes.length) return;
  for (const [docId, w] of Object.entries(patches)) queueWrite(docId, { w });
  logEvents(changes.map((c) => [Date.now(), c.lemma, c.prev?.s || 'N', c.next.s]));
  S.undo.push({ changes, label });
  if (S.undo.length > 200) S.undo.shift();
}
function undoLast() {
  const u = S.undo.pop();
  if (!u) return;
  if (u.postit) { S.postits.set(u.bookId, postitsOf(u.bookId).concat([u.postit])); savePostits(u.bookId); S.view.drawPostits?.(); refreshUndo(); return; }
  if (u.postitAdd) { S.postits.set(u.bookId, postitsOf(u.bookId).filter((x) => x !== u.postitAdd)); savePostits(u.bookId); S.view.drawPostits?.(); refreshUndo(); return; }
  if (u.erased) { S.ink.set(u.ink, (S.ink.get(u.ink) || []).concat(u.erased)); if (u.erased.some((st) => !S.inkPend?.get(u.ink)?.has(st))) saveInk(u.ink, true); S.view.redrawInk?.(); S.view.nbRedraw?.(); refreshUndo(); return; }
  if (u.ink) { const all = S.ink.get(u.ink) || [], last = all[all.length - 1], pend = S.inkPend?.get(u.ink); S.ink.set(u.ink, all.slice(0, -1)); if (pend?.has(last)) pend.delete(last); else saveInk(u.ink, true); S.view.redrawInk?.(); S.view.nbRedraw?.(); refreshUndo(); return; }
  const patches = {};
  for (const c of u.changes) {
    const docId = `w${LANG}-` + shardOf(c.lemma);
    if (c.prev) S.words.set(c.lemma, c.prev); else S.words.delete(c.lemma);
    (patches[docId] = patches[docId] || {})[c.lemma] = c.prev || { s: 'N', u: Date.now() };
  }
  for (const [docId, w] of Object.entries(patches)) queueWrite(docId, { w });
  logEvents(u.changes.map((c) => [Date.now(), c.lemma, c.next.s, c.prev?.s || 'N', 'undo']));
  toast('Undone: ' + u.label);
  if (S.view.name === 'study') studyAfterUndo(u);
  else if (S.view.name === 'review') reviewAfterUndo(u);
  else if (S.view.name === 'words') wordsAfterUndo(u);
  else if (S.view.name === 'read') readerAfterUndo(u);
  else render();
}
function logEvents(rows) {
  S.events = S.events.concat(rows).slice(-3000);
  queueWrite('ev-' + today(), { e: S.events, d: today() }, true);
}
function levelFor(lemma) { return S.lex?.[lemma]?.lv || null; }

// ---------- study time ----------
let tickStart = 0, pendingSecs = 0;
function startTick() { tickStart = Date.now(); }
function stopTick() {
  if (!tickStart) return;
  pendingSecs += (Date.now() - tickStart) / 1000;
  tickStart = 0;
}
function flushTime() {
  if (tickStart) { stopTick(); startTick(); }
  if (pendingSecs < 1) return;
  const d = today();
  S.profile.days[d] = (S.profile.days[d] || 0) + pendingSecs;
  pendingSecs = 0;
  queueWrite('profile', { days: { [d]: Math.round(S.profile.days[d]) } });
}
const todaySecs = () => (S.profile.days[today()] || 0) + pendingSecs + (tickStart ? (Date.now() - tickStart) / 1000 : 0);
setInterval(() => { if (['study', 'review', 'read'].includes(S.view.name)) flushTime(); }, 60000);
document.addEventListener('visibilitychange', () => {
  if (S.view.name !== 'study') return;
  if (document.hidden) { stopTick(); flushTime(); } else startTick();
});

const isDark = () => document.documentElement.classList.contains('dark');
function applyTheme() {
  const t = settings().theme || 'light';
  let dark = t === 'dark';
  try { if (t === 'auto') dark = matchMedia('(prefers-color-scheme: dark)').matches; localStorage.setItem('theme', t); } catch (e) { /* ignore */ }
  document.documentElement.classList.toggle('dark', dark);
}
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (settings().theme === 'auto') { applyTheme(); render(); } }); } catch (e) { /* ignore */ }
const ICON_MOON = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>';
const ICON_SUN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
function themeBtn() { return iconBtn(isDark() ? ICON_SUN : ICON_MOON, isDark() ? 'Day mode' : 'Night mode', () => { saveSettings({ theme: isDark() ? 'light' : 'dark' }); applyTheme(); render(); }); }
function saveSettings(patch) {
  S.profile.settings = { ...settings(), ...patch };
  queueWrite('profile', { settings: S.profile.settings });
}

// ---------- lexicon ----------
const lexP = {};
async function loadLexicon(onProgress) {
  if (S.lex) return;
  const L = LANG;
  if (!lexP[L]) lexP[L] = loadLexicon1(L, onProgress).catch((e) => { delete lexP[L]; throw e; });
  const v = await lexP[L];
  if (LANG === L && !S.lex) { S.lex = v.lex; S.forms = v.forms; S.names = v.names; }
}
async function loadLexicon1(LANG, onProgress) {
  const get = async (name) => {
    const r = await fetch(`data/${LANG}/${name}.json`);
    if (!r.ok) throw new Error('Lexicon failed to load: ' + name);
    const reader = r.body.getReader();
    const chunks = []; let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onProgress?.(name, got); }
    const all = new Uint8Array(got); let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    return JSON.parse(new TextDecoder().decode(all));
  };
  const [lex, forms, names] = await Promise.all([get('lex'), get('forms'), get('names')]);
  return { lex, forms, names: new Set(names) };
}

// ---------- assets ----------
async function putJson(obj) {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const r = await S.assets.upload(blob);
  return r.id;
}
async function getChapter(assetId) {
  if (S.chapterCache.has(assetId)) return S.chapterCache.get(assetId);
  const p = fetch('_blob/' + assetId).then((r) => { if (!r.ok) throw new Error('Chapter failed to load'); return r.json(); });
  S.chapterCache.set(assetId, p);
  try { const v = await p; S.chapterCache.set(assetId, v); return v; }
  catch (e) { S.chapterCache.delete(assetId); throw e; }
}

// ---------- AI ----------
const aiDocRef = (lemma) => S.db.doc(`data/users/${S.uid}/ai/${LANG}`).collection('w').doc(shardOf(lemma, 128));
async function aiGet(lemma) {
  if (S.aiCache.has(lemma)) return S.aiCache.get(lemma);
  let v = {};
  try { const snap = await aiDocRef(lemma).get(); v = (snap.exists && snap.data().w?.[lemma]) || {}; } catch (e) { /* offline: no cache */ }
  S.aiCache.set(lemma, v);
  return v;
}
const aiWrites = new Map();
async function aiPut(lemma, field, text) {
  const cur = { ...(S.aiCache.get(lemma) || {}), [field]: text };
  S.aiCache.set(lemma, cur);
  const ref = aiDocRef(lemma);
  const key = ref.path;
  const prev = aiWrites.get(key) || Promise.resolve();
  const run = prev.then(async () => {
    try { await ref.update({ w: { [lemma]: { [field]: text } } }); }
    catch (e) { if (e?.code === 'invalid_argument') await ref.set({ w: { [lemma]: { [field]: text } } }).catch(() => {}); }
  });
  aiWrites.set(key, run.catch(() => {}));
}
const aiPending = new Map();
async function askAI(kind, lemma, ctx) {
  const key = kind + '|' + lemma;
  ctx = { helpLang: settings().helpLang, ...ctx };
  if (aiPending.has(key)) return aiPending.get(key);
  const p = (async () => {
    const cached = await aiGet(lemma);
    const custom = kind === 'mr' ? settings().mrPrompt : null;
    const field = custom ? 'mr_' + (fnvHash(custom) >>> 0).toString(36) : kind;
    if (cached[field]) return cached[field];
    if (!S.sample) throw new Error('AI unavailable here');
    if (kind === 'mr' && !ctx.et) { try { const w = await getWikt(lemma); if (w?.et) ctx = { ...ctx, et: w.et }; } catch (e) { /* none */ } }
    const prompts = aiPrompts(lemma, ctx);
    const prompt = custom ? custom.replace(/\{word\}/g, lemma).replace(/\{pos\}/g, ctx.pos || '').replace(/\{etym\}/g, ctx.et ? ctx.et.slice(0, 400) : '—').replace(/\{lang\}/g, LANGS[LANG].name) : prompts[kind];
    const r = await S.sample(prompt, kind === 'mr' ? {} : { modelTier: 'quick' });
    const text = (r.text || '').trim();
    if (text) { aiPut(lemma, field, text); try { localStorage.setItem('aiOk', '1'); } catch (e) {} }
    return text;
  })();
  aiPending.set(key, p);
  try { return await p; } finally { aiPending.delete(key); }
}
function fnvHash(str) { let x = 0x811c9dc5; for (let i = 0; i < str.length; i++) { x ^= str.charCodeAt(i); x = Math.imul(x, 0x01000193); } return x; }
const mrDefault = () => aiPrompts0('{word}', { helpLang: settings().helpLang, pos: '{pos}', et: '{etym}' }).mr;
function aiPrompts(lemma, ctx) {
  const P = aiPrompts0(lemma, ctx);
  return P;
}
function aiPrompts0(lemma, ctx) {
  const L = LANGS[LANG], lv = ctx.level || 'B1', pos = ctx.pos || '';
  const zh = {
    zh: `你是${L.zhd}学习词典。${L.zh}词：「${lemma}」（${pos}）。${ctx.sentence ? '书中原句：「' + ctx.sentence + '」' : ''}\n请用中文给出 1–3 个最常用的义项（每行一个，标词性）。纯文本，不要标题或 markdown。`,
    mn: `为${L.zh}词「${lemma}」（${pos}）写一句好记的联想或口诀，不超过 40 字，只输出这一句。`,
    m4: `${L.zh}词「${lemma}」（${pos}）。只输出四行，每行不超过 45 字，不要别的内容：\n对应词：另外两种语言（英/法/意中除${L.zh}外）的对应词\n词族：同一词族的其他词（标词性），再写 词根 + 词缀 拆分\n词源：来自哪个词（拉丁语等）\n记忆：一个好记的联想或口诀`,
  };
  const et = ctx.et ? `\n${ctx.et.slice(0, 400)}` : '';
  zh.mr = `${L.zh}词「${lemma}」（${pos}）。${et ? '词典里的词源：' + et : ''}\n用词根词缀和真实词源帮学习者记住它。用中文，3 到 4 行，每行不超过 50 字，纯文本：\n拆分：前缀 + 词根 + 后缀，各自的意思（只拆真实存在的构词成分）\n来源：真实的词源（拉丁语、希腊语、古法语、古英语等），意思是怎样演变到今天的\n同根：英语、法语、意大利语里同根、好认的词\n串联：只根据上面这些事实，用一句话把形和义连起来\n只写可查证的事实，不确定的那一行写「不确定」。不要谐音，不要编故事。`;
  const mrT = { fr: `Mot français « ${lemma} » (${pos}).${et ? ' Étymologie du dictionnaire :' + et : ''}\nAide à le mémoriser par ses racines et son étymologie réelle. 3 à 4 lignes courtes, texte brut :\nDécoupage : préfixe + racine + suffixe, et le sens de chacun (seulement des éléments réels)\nOrigine : étymologie réelle (latin, grec, ancien français…) et évolution du sens\nMême racine : mots apparentés faciles en anglais, italien\nLien : une phrase qui relie forme et sens, fondée uniquement sur ces faits\nRien d'inventé : si un point est incertain, écris « incertain ». Pas de calembour ni d'histoire inventée.`,
    it: `Parola italiana «${lemma}» (${pos}).${et ? ' Etimologia dal dizionario:' + et : ''}\nAiuta a memorizzarla con radici, affissi ed etimologia reale. 3–4 righe brevi, testo semplice:\nScomposizione: prefisso + radice + suffisso e il significato di ciascuno (solo elementi reali)\nOrigine: etimologia reale (latino, greco…) ed evoluzione del significato\nStessa radice: parole affini facili in inglese e francese\nCollegamento: una frase che unisce forma e significato, basata solo su questi fatti\nNiente di inventato: se un punto è incerto scrivi «incerto». Niente giochi di parole o storie inventate.`,
    en: `English word "${lemma}" (${pos}).${et ? ' Dictionary etymology:' + et : ''}\nHelp a learner remember it through its roots, affixes and real etymology. 3–4 short lines, plain text:\nParts: prefix + root + suffix and what each means (only real word-building parts)\nOrigin: the real etymology (Latin, Greek, Old French, Old English…) and how the meaning developed\nSame root: easy related words in French and Italian\nLink: one sentence tying form to meaning, based only on these facts\nNothing invented: if a point is uncertain, write "uncertain". No puns or made-up stories.` };
  if (LANG === 'it') {
    const sent = ctx.sentence ? `\nFrase del libro: «${ctx.sentence}»` : '';
    return { ...zh, mr: ctx.helpLang === 'zh' ? zh.mr : mrT.it,
      ex: `Scrivi una sola frase italiana breve e naturale (8–12 parole, livello ${lv}) che usi la parola «${lemma}» (${pos}) nel suo senso più comune. Riga 2: la traduzione inglese. Nient'altro.`,
      fr: `Sei un dizionario monolingue italiano per studenti (livello ${lv}). Parola: «${lemma}» (${pos}).${sent}\nDai una definizione semplice in italiano (1–2 righe) del senso usato nella frase (altrimenti del senso più comune), poi un breve esempio su una nuova riga. Testo semplice, senza titoli né markdown.`,
      mn: ctx.helpLang === 'zh' ? zh.mn : `Per la parola italiana «${lemma}» (${pos}), scrivi una sola frase (max 25 parole): un'immagine o un trucco per ricordarla. Nient'altro.`,
      m4: ctx.helpLang === 'zh' ? zh.m4 : `Parola italiana «${lemma}» (${pos}). Scrivi esattamente quattro righe, max 30 parole ciascuna, nient'altro:\nTraduzioni: inglese … ; francese …\nFamiglia: parole della stessa famiglia, poi radice + affissi\nEtimologia: origine (latino, ecc.)\nMemoria: un'immagine o un trucco per ricordarla` };
  }
  if (LANG === 'en') {
    const sent = ctx.sentence ? `\nSentence from the book: "${ctx.sentence}"` : '';
    return { ...zh, mr: ctx.helpLang === 'zh' ? zh.mr : mrT.en,
      ex: `Write one short, natural English sentence (8–12 words, level ${lv}) that uses the word "${lemma}" (${pos}) in its most common sense. Line 2: its Chinese translation. Nothing else.`,
      fr: `You are a monolingual English learner's dictionary (level ${lv}). Word: "${lemma}" (${pos}).${sent}\nGive a simple English definition (1–2 lines) of the sense used in the sentence (otherwise the most common sense), then a short example on a new line. Plain text, no headings or markdown.`,
      mn: ctx.helpLang === 'zh' ? zh.mn : `For the English word "${lemma}" (${pos}), write one sentence (max 25 words): an image or trick to remember it. Nothing else.`,
      m4: ctx.helpLang === 'zh' ? zh.m4 : `English word "${lemma}" (${pos}). Write exactly four lines, max 30 words each, nothing else:\nTranslations: French … ; Italian …\nFamily: words of the same family, then root + affixes\nEtymology: origin (Latin, Old English, etc.)\nMemory: an image or trick to remember it` };
  }
  const sent = ctx.sentence ? `\nPhrase du livre : « ${ctx.sentence} »` : '';
  return {
    ex: `Écris une seule phrase française courte et naturelle (8 à 12 mots, niveau ${lv}) qui utilise le mot « ${lemma} » (${pos}) dans son sens le plus courant. Ligne 2 : sa traduction anglaise. Rien d'autre.`,
    fr: `Tu es un dictionnaire monolingue français pour apprenants (niveau ${lv}). Mot : « ${lemma} » (${pos}).${sent}\nDonne une définition simple en français (1 à 2 lignes) du sens utilisé dans la phrase (sinon du sens le plus courant), puis un court exemple sur une nouvelle ligne. Texte brut, sans titre ni markdown.`,
    zh: zh.zh,
    mr: ctx.helpLang === 'zh' ? zh.mr : mrT.fr,
    mn: ctx.helpLang === 'zh' ? zh.mn : `Pour le mot français « ${lemma} » (${pos}), écris une seule phrase (25 mots max) : une image ou une astuce pour s'en souvenir. Rien d'autre.`,
    m4: ctx.helpLang === 'zh' ? zh.m4 : `Mot français « ${lemma} » (${pos}). Écris exactement quatre lignes, 30 mots maximum chacune, rien d'autre :\nTrilingue: anglais … ; italien …\nFamille: mots de la même famille (avec catégorie), puis découpage racine + affixes\nÉtymologie: origine (latin, etc.)\nMémoire: une image ou une astuce pour s'en souvenir`,
  };
}
const aiConsented = () => { try { return localStorage.getItem('aiOk') === '1'; } catch (e) { return false; } };

// ---------- speech ----------
let voices = [];
function loadVoices() { try { voices = speechSynthesis.getVoices().filter((v) => v.lang && v.lang.toLowerCase().startsWith(LANG)); } catch (e) { voices = []; } }
try { loadVoices(); speechSynthesis.onvoiceschanged = loadVoices; } catch (e) {}
const ttsVoices = () => S.tts?.voices ? S.tts.voices.map((v, i) => [i ? v : '', 'AI · ' + v[0].toUpperCase() + v.slice(1)]) : CLAUDE_VOICES;
const CLAUDE_VOICES = [['', 'Claude'], ['buttery', 'Claude · Buttery'], ['airy', 'Claude · Airy'], ['glassy', 'Claude · Glassy'], ['rounded', 'Claude · Rounded']];
// iPad: speech is silenced by the mute switch unless the page's audio session is "playback";
// ask for that (Safari 17+) and also start a silent media element, which switches the session the old way
let silentAudio = null;
function silentWav() {
  const n = 8000, buf = new ArrayBuffer(44 + n * 2), d = new DataView(buf), w = (o, t) => { for (let i = 0; i < t.length; i++) d.setUint8(o + i, t.charCodeAt(i)); };
  w(0, 'RIFF'); d.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true);
  d.setUint32(24, 8000, true); d.setUint32(28, 16000, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); w(36, 'data'); d.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
function audioUnlock() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* ignore */ }
  try {
    if (!silentAudio) { silentAudio = new Audio(silentWav()); silentAudio.loop = true; silentAudio.setAttribute('playsinline', ''); }
    const p = silentAudio.play(); if (p && p.catch) p.catch((e) => { S.audioErr = e?.name || 'play failed'; });
    clearTimeout(S.silentT); S.silentT = setTimeout(() => { if (!S.readAloud) try { silentAudio.pause(); } catch (e) { /* ignore */ } }, 30000);
  } catch (e) { S.audioErr = e?.name || String(e); }
}
document.addEventListener('pointerdown', function unlockSpeech() {
  document.removeEventListener('pointerdown', unlockSpeech, true);
  audioUnlock();
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch (e) { /* no speech here */ }
}, true);
function audioTest(out) {
  const st = settings();
  const info = [`AI voice: ${S.tts ? 'available' : 'not available' + (S.ttsErr ? ' (' + S.ttsErr + ')' : '')}`, `device voices (${LANG}): ${voices.length}`, `speechSynthesis: ${typeof speechSynthesis !== 'undefined' ? 'yes' : 'no'}`, `session: ${navigator.audioSession ? navigator.audioSession.type : 'n/a'}`, `media: ${S.audioErr || (silentAudio && !silentAudio.paused ? 'playing' : 'off')}`];
  audioUnlock();
  out.textContent = info.join(' · ') + ' · testing…';
  const txt = LANGS[LANG].test;
  if (S.tts && st.ttsVoice !== 'device') {
    const t0 = Date.now();
    S.tts.speak(txt, { language: LANG, rate: st.ttsRate || 0.95, ...(st.ttsVoice ? { voice: st.ttsVoice } : {}) })
      .then(() => { out.textContent = info.join(' · ') + ` · AI voice OK (${((Date.now() - t0) / 1000).toFixed(1)} s)`; })
      .catch((e) => { out.textContent = info.join(' · ') + ` · AI voice error: ${e?.code || e?.name || e?.message || e}`; deviceSpeak(txt); });
  } else {
    try {
      const u = new SpeechSynthesisUtterance(txt); u.lang = LANGS[LANG].bcp;
      const bv = bestVoice(); if (bv) { u.voice = bv; u.lang = bv.lang; } out.dataset.v = bv ? bv.name + ' ' + (bv.voiceURI || '') : '';
      u.onend = () => { out.textContent = info.join(' · ') + ` · device voice finished (${out.dataset.v || 'default'})`; };
      u.onerror = (ev) => { out.textContent = info.join(' · ') + ' · device voice error: ' + ev.error; };
      speechSynthesis.speak(u);
    } catch (e) { out.textContent = info.join(' · ') + ' · device voice error: ' + (e.message || e); }
  }
}
// kind 'word' or 'sent': each has its own source in Settings → Audio (AI voice or the device's own voice)
function audioSrc(kind) {
  const st = settings();
  if (!S.tts) return 'device';
  const v = kind === 'sent' ? st.sentAudio : st.wordAudio;
  return v || (st.ttsVoice === 'device' ? 'device' : 'ai');
}
function speak(text, kind = 'word') {
  const st = settings();
  const list = (Array.isArray(text) ? text : [text]).filter(Boolean).map((x) => String(x).slice(0, 1000));
  if (!list.length) return Promise.resolve();
  if (audioSrc(kind) === 'ai') {
    try { speechSynthesis.cancel(); } catch (e) {}
    const voice = st.ttsVoice && st.ttsVoice !== 'device' ? st.ttsVoice : '';
    const opts = { language: LANG, rate: st.ttsRate || 0.95 };
    if (voice) opts.voice = voice;
    const arg = list.length === 1 ? list[0] : list.map((t) => ({ text: t, language: LANG, ...(voice ? { voice } : {}) }));
    const t0 = Date.now();
    clearTimeout(S.ttsWatch);
    S.ttsWatch = setTimeout(() => {
      if ((S.ttsStarted || 0) >= t0) return;
      toast(`AI voice silent (${S.ttsState || 'no state'}${S.ttsReason ? ', ' + S.ttsReason : ''}); using device voice`);
      try { S.tts.stop(); } catch (e) { /* ignore */ }
      deviceSpeak(list);
    }, 6000);
    return S.tts.speak(arg, opts).then(() => clearTimeout(S.ttsWatch)).catch((e) => {
      clearTimeout(S.ttsWatch);
      const code = e?.code || e?.name || 'error';
      if (code === 'viewer_stopped' || code === 'replaced' || code === 'aborted') return;
      if (code === 'not_granted') S.tts = null;
      return deviceSpeak(list, code);
    });
  }
  return deviceSpeak(list);
}
// leaving a page silences whatever it was saying (the reader's read-aloud stops in go())
function stopSound() {
  clearTimeout(S.ttsWatch);
  try { S.tts?.stop(); } catch (e) { /* ignore */ }
  try { if (typeof speechSynthesis !== 'undefined' && (speechSynthesis.speaking || speechSynthesis.pending)) speechSynthesis.cancel(); } catch (e) { /* ignore */ }
}
// word first, then sentences, each with its own source
async function speakSeq(word, sents) {
  if (word) await speak(word, 'word');
  if (sents?.length) await speak(sents, 'sent');
}
let speechWarned = false;
function deviceSpeak(text, why) {
  audioUnlock();
  const list = (Array.isArray(text) ? text : [text]).filter(Boolean);
  if (typeof speechSynthesis === 'undefined') { if (!speechWarned) { speechWarned = true; toast('Audio unavailable here' + (why ? ` (${why})` : '')); } return Promise.resolve(); }
  try { if (speechSynthesis.speaking || speechSynthesis.pending) speechSynthesis.cancel(); } catch (e) {}
  let last = Promise.resolve();
  for (const t of list) last = deviceSpeak1(t);
  if (why && !speechWarned) { speechWarned = true; toast(`AI voice failed (${why}); using device voice`); }
  return last;
}
function bestVoice() {
  const want = settings().voice; const pick = want && (voices.find((x) => x.voiceURI === want) || voices.find((x) => x.name === want));
  if (pick) return pick;
  const bcp = LANGS[LANG].bcp.toLowerCase();
  const score = (x) => (/premium/i.test(x.name + x.voiceURI) ? 4 : /enhanced|siri|neural|natural/i.test(x.name + x.voiceURI) ? 3 : 0) + (x.lang.replace('_', '-').toLowerCase() === bcp ? 1 : 0) + (x.localService === false ? 0 : 0.5);
  return voices.slice().sort((a, b) => score(b) - score(a))[0];
}
function deviceSpeak1(text) {
  return new Promise((res) => {
    try {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = LANGS[LANG].bcp;
      const v = bestVoice();
      if (v) { u.voice = v; u.lang = v.lang; }
      u.rate = settings().ttsRate || 0.95;
      const t = setTimeout(res, 4000 + text.length * 120);
      u.onend = () => { clearTimeout(t); res(); };
      u.onerror = (ev) => { clearTimeout(t); res(); if (!speechWarned && ev.error !== 'interrupted' && ev.error !== 'canceled') { speechWarned = true; toast('Audio: ' + ev.error); } };
      speechSynthesis.speak(u);
    } catch (e) { res(); }
  });
}

// ---------- UI pieces ----------
const ICON_WAVE = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>';
function waveIcon() { const i = document.createElement('span'); i.className = 'wv'; i.innerHTML = ICON_WAVE; return i; }
let toastTimer;
function toast(msg, action) {
  document.querySelector('.toast')?.remove();
  const t = h('div', { class: 'toast', role: 'status' }, h('span', {}, msg), action ? h('button', { onclick: () => { t.remove(); action.fn(); } }, action.label) : null);
  document.body.append(t);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), 4500);
}
function topBar(title, back, extra, withUndo) {
  const undo = withUndo ? iconBtn(ICON_UNDO, 'Undo', undoLast, { disabled: !S.undo.length }) : null;
  return h('div', { class: 'top' },
    back ? iconBtn(ICON_CHEV_BACK, 'Back', () => goBack(back), { class: 'ghost icon backbtn' }) : null,
    h('div', { class: 'title' }, title),
    extra || null, undo,
    searchBtn(),
    S.view.name !== 'settings' ? gearBtn() : null);
}
const ICON_CHEV_BACK = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
const ICON_UNDO = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
const ICON_PREV = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
const ICON_NEXT = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>';
function iconBtn(svg, label, onclick, extra = {}) { const b = h('button', { class: 'ghost icon', 'aria-label': label, title: label, onclick, ...extra }); b.innerHTML = svg; return b; }
function gearBtn() {
  const b = h('button', { class: 'ghost icon gear', onclick: openSettings, 'aria-label': 'Settings', title: 'Settings' });
  b.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  return b;
}
function modal(content) {
  const m = h('div', { class: 'modal', onclick: (e) => { if (e.target === m) m.remove(); } }, h('div', { class: 'sheet', role: 'dialog' }, content));
  document.body.append(m);
  return m;
}
function go(view) { if (S.readAloud && view.name !== 'read') S.readAloud.stop(); else if (S.readAloud && view.ch !== S.view.ch) S.readAloud.stop(true);
  return go0(view);
}
function go0(view) { closeLookup(); if (view.name !== S.view.name || view.name !== 'read') stopSound(); if (S.view.name === 'read' && !view._inkOk && pendingInk().length) { askInk().then(() => go({ ...view, _inkOk: true })); return; } const timed = (n) => n === 'study' || n === 'review' || n === 'read'; if (timed(S.view.name) && !timed(view.name)) { stopTick(); flushTime(); } if (timed(view.name) && !timed(S.view.name)) startTick();
  const from = S.view.name, old = S.view; old._y = window.scrollY || 0; const back = !!view._back;
  // going back to a page that opened by zooming out of a card: the page you leave shrinks back into that card
  let shrink = null;
  if (back && old._zoom && from !== 'read') { const cv = $app.querySelector(COVER_SEL); old._covFrom = cv ? coverShot(cv) : null; shrink = h('div', { class: 'zoomback', 'aria-hidden': 'true' }); const inner = h('div', { class: $app.className }); inner.append(...$app.childNodes); inner.style.transform = `translateY(${-old._y}px)`; shrink.append(inner); }
  if (!back) snapPage(S.view);
  const sn = back ? view._snap : null;
  // the page you return to comes back exactly as you left it (same nodes) unless its data changed meanwhile
  if (sn && sn.rev === (S.rev || 0) && view.name !== 'read') view._reuse = sn;
  else if (back && sn) $app.style.minHeight = sn.H + 'px';
  S.view = view; render();
  if (back && view._y) { window.scrollTo(0, view._y); keepScroll(view, view._y); } else window.scrollTo(0, 0);
  if (sn?.scr && view._snap === sn) for (const [el, l, t] of sn.scr) if (el.isConnected) { el.scrollLeft = l; el.scrollTop = t; }
  if (back) { view._snap = null; setTimeout(() => { $app.style.minHeight = ''; }, 1500); }
  pageAnim(from, view, old, back, shrink); }
// Back returns to the same spot on the page; parts that load a moment later (chapter cards) are waited for
function keepScroll(view, y) {
  const t0 = Date.now();
  const step = () => {
    if (S.view !== view) return;
    const max = document.documentElement.scrollHeight - innerHeight;
    window.scrollTo(0, Math.min(y, Math.max(0, max)));
    if (max < y - 2 && Date.now() - t0 < 2000) requestAnimationFrame(step);
  };
  step();
}
// a still picture (DOM copy) of the page being left, shown underneath while swiping back to it
function snapPage(v) {
  if (!v || v.name === 'read') { if (v) v._snap = null; return; }
  try {
    const scr = []; for (const el of $app.querySelectorAll('*')) if (el.scrollTop || el.scrollLeft) scr.push([el, el.scrollLeft, el.scrollTop]);
    const y = window.scrollY || 0, H = $app.scrollHeight; // read before the nodes leave the page
    const node = document.createElement('div'); node.className = $app.className; node.append(...$app.childNodes);
    v._snap = { node, y, scr, rev: S.rev || 0, H };
  } catch (e) { v._snap = null; }
  const withSnap = navHist.filter((x) => x._snap); if (withSnap.length > 8) withSnap[0]._snap = null;
}
// page transitions: a new page grows out of what was tapped, Back slides the previous page in from the left
const lastTap = { t: 0, r: null };
addEventListener('click', (e) => { const el = e.target.closest?.('.book,.pcard,.step,.chap,.secrow,.bm,.nbcard,.ncard,button'); if (!el || el.closest('.top,.modal,.lookup')) return; const r = el.getBoundingClientRect(); lastTap.t = Date.now(); lastTap.r = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }; const cv = el.querySelector?.(':scope > .pcov, :scope > .bcov'); lastTap.r.cov = cv ? { ...coverShot(cv), el: cv } : null; lastTap.r.card = !!el.matches?.('.book,.pcard'); }, true);
function pageAnim(from, view, old, wasBack, shrink) {
  if (!$app.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (shrink) { shrinkBack(shrink, old._zoom, view._swiped ? old._drag : null, old._covFrom); view._swiped = false; old._drag = null; old._covFrom = null; return; }
  if (from === view.name && ['read', 'study', 'review', 'words'].includes(from)) return;
  const back = wasBack ?? !!view._back;
  if (view._swiped) { view._swiped = false; return; } // the swipe already moved it into place
  // only shelf cards (books and poem collections) zoom open; everything else opens plainly and slides back
  const r = !back && Date.now() - lastTap.t < 700 && lastTap.r?.card ? lastTap.r : null;
  if (!back) view._zoom = r && view.name !== 'read' ? r : null;
  let kf, dur = back ? 260 : 300;
  if (view.name === 'read') { kf = [{ opacity: 0 }, { opacity: 1 }]; dur = 220; }
  // Back: the previous page slides in and settles with a small spring
  else if (back) { kf = [{ transform: 'translateX(-26%)', opacity: 0.6 }, { transform: 'none', opacity: 1 }]; dur = 300; }
  else if (r) {
    // grow out of the card or button that was tapped (transform + opacity only, so the GPU does it)
    kf = cardFrames(r);
    dur = 400;
    const dst = r.cov && $app.querySelector(COVER_SEL);
    if (dst) {
      const to = coverShot(dst);
      // the page grows out of the cover and fades in at its edges while the cover itself flies to its new place
      kf = cardFrames(r.cov); kf[0].opacity = 0; kf.splice(1, 0, { ...kf[1], opacity: 1, offset: 0.55 }); kf[1].transform = undefined; kf[1].clipPath = undefined; delete kf[1].transform; delete kf[1].clipPath;
      kf[2].opacity = 1;
      flyCover(r.cov, to, dur, dst);
      // the shelf cover lifts off (it is the one flying); it is back in place when you return
      if (r.cov.el) { const el = r.cov.el; el.style.visibility = 'hidden'; setTimeout(() => { el.style.visibility = ''; }, dur + 20); }
    }
    // while it grows, the new page is one screen-sized card (small layer for the GPU, rounded corners, full height even if the page is short)
    $app.classList.add('opening');
    setTimeout(() => $app.classList.remove('opening'), dur + 20);
    // the page you came from stays visible underneath while the new one grows out of it
    const sn = old?._snap;
    if (sn) {
      const under = h('div', { class: 'swipeunder', 'aria-hidden': 'true' });
      const inner = sn.node; inner.style.transform = `translateY(${-sn.y}px)`;
      under.append(inner); document.body.append(under);
      setTimeout(() => under.remove(), dur + 30);
    }
  } else kf = [{ transform: 'scale(.965)', opacity: 0 }, { transform: 'none', opacity: 1 }];
  // layouts that measured the page mid-animation measure again once it has settled
  try { $app.animate(kf, { duration: dur, easing: back ? 'cubic-bezier(.25,.8,.35,1)' : r ? 'cubic-bezier(.32,.72,0,1)' : 'cubic-bezier(.2,.8,.2,1)' }).onfinish = () => { if (view.name === 'read') dispatchEvent(new Event('resize')); }; } catch (e) { /* ignore */ }
}
// covers fly between the shelf and the book page; the rest of the page opens out of (and folds back under) the cover
const COVER_SEL = '.pbhead > .pcov, .bkhead > .bkcov';
function coverShot(el) { const b = el.getBoundingClientRect(); return { left: b.left, top: b.top, width: b.width, height: b.height, node: el.cloneNode(true) }; }
function flyCover(from, to, dur, hide) {
  if (!from?.node || !to || to.width < 4 || from.width < 4) return;
  const n = from.node.cloneNode(true);
  n.classList.add('flycov'); n.removeAttribute('onclick');
  Object.assign(n.style, { left: to.left + 'px', top: to.top + 'px', width: to.width + 'px', height: to.height + 'px' });
  document.body.append(n);
  if (hide) hide.style.visibility = 'hidden';
  const t0 = `translate(${(from.left - to.left).toFixed(1)}px,${(from.top - to.top).toFixed(1)}px) scale(${(from.width / to.width).toFixed(4)},${(from.height / to.height).toFixed(4)})`;
  const end = () => { n.remove(); if (hide) hide.style.visibility = ''; };
  try { n.animate([{ transform: t0 }, { transform: 'none' }], { duration: dur, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' }).onfinish = end; } catch (e) { end(); }
  setTimeout(end, dur + 300);
}
// one screen-sized card moving between the tapped card's exact box and the full screen: scale + clip only, no fading
function cardFrames(r, from) {
  const W = innerWidth, H = innerHeight, s = Math.max(0.05, r.width / W);
  const small = { transformOrigin: '0 0', transform: `translate(${r.left.toFixed(1)}px,${r.top.toFixed(1)}px) scale(${s.toFixed(4)})`, clipPath: `inset(0px 0px ${Math.max(0, H - r.height / s).toFixed(1)}px 0px round ${(14 / s).toFixed(1)}px)` };
  const full = { transformOrigin: '0 0', transform: 'translate(0px,0px) scale(1)', clipPath: 'inset(0px 0px 0px 0px round 0px)' };
  return [from || small, full];
}
// the page being left shrinks back into the card it grew out of; the page underneath is already in place
function shrinkBack(layer, r, drag, cov) {
  document.body.append(layer);
  const W = innerWidth, H = innerHeight;
  const two = !!(cov && r.cov);
  const [small, full] = cardFrames(two ? r.cov : r);
  // after a swipe the card starts from where the finger left it
  const start = drag ? { transformOrigin: '0 0', transform: `translate(${(drag.x + W / 2 * (1 - drag.s)).toFixed(1)}px,${(H / 2 * (1 - drag.s)).toFixed(1)}px) scale(${drag.s})`, clipPath: 'inset(0px 0px 0px 0px round 18px)' } : full;
  let kf = [start, small];
  if (two) {
    // the page folds back under the cover (fading at the end) while the cover flies home
    kf = [{ ...start, opacity: 1 }, { opacity: 1, offset: 0.45 }, { ...small, opacity: 0 }];
    let from = cov;
    if (drag) { const ox = drag.x + W / 2 * (1 - drag.s), oy = H / 2 * (1 - drag.s); from = { ...cov, left: ox + cov.left * drag.s, top: oy + cov.top * drag.s, width: cov.width * drag.s, height: cov.height * drag.s }; }
    layer.querySelectorAll(COVER_SEL).forEach((x) => { x.style.visibility = 'hidden'; });
    flyCover(from, r.cov, 400, r.cov.el?.isConnected ? r.cov.el : null);
  }
  try { layer.animate(kf, { duration: 400, easing: 'cubic-bezier(.32,.72,0,1)', fill: 'forwards' }).onfinish = () => layer.remove(); } catch (e) { layer.remove(); }
  setTimeout(() => layer.remove(), 700);
}
let softTimer;
function softRender() { if (['study', 'review', 'words', 'read'].includes(S.view.name)) return; clearTimeout(softTimer); softTimer = setTimeout(render, 300); }

// navigation history: Back returns to whatever page came before, not a fixed parent
const navHist = [];
let navLast = null;
function trackNav(v) {
  if (v === navLast) return;
  const prev = navLast; navLast = v;
  if (v._back) { delete v._back; return; }
  if (v.name === 'home') { navHist.length = 0; return; }
  if (!prev) return;
  // moving inside the same reader/study session (next chapter, next word list) replaces instead of stacking
  if (prev.name === v.name && ['read', 'study', 'review', 'settings'].includes(v.name) && prev.bookId === v.bookId) return;
  navHist.push(prev);
  if (navHist.length > 40) navHist.shift();
}
function goBack(fallback) {
  const prev = navHist.pop();
  if (!prev) return fallback ? fallback() : go({ name: 'home' });
  prev._back = true; prev._swiped = swiping;
  go(prev);
}
// interface language: settings.uiLang 'en' | 'fr' | 'it' | 'auto' (= the language being learnt)
function applyUiLang() { const u = settings().uiLang || 'en'; setUiLang(u === 'auto' ? LANG : u); }
function render() {
  try { applyUiLang(); } catch (e) { console.warn('ui lang', e); }
  const v = S.view;
  if (v?.name !== 'read') chromeColour(null);
  trackNav(v);
  if (v.name !== 'read') document.documentElement.classList.remove('csread');
  { const H = document.documentElement, t = isDark() ? '' : (settings().studyBg || 'white'); for (const k of ['grey', 'paper', 'night']) H.classList.toggle('th-' + k, v.name !== 'read' && t === k); }
  document.querySelectorAll(v.name === 'read' ? '.cshand,.selpop,.moremenu' : '.cshand,.selpop,.chcover,.moremenu').forEach((x) => x.remove()); S.csel = null; try { CSS.highlights?.get('csel')?.clear(); } catch (_) { /* ignore */ }
  $app.replaceChildren();
  if (v._reuse) { const sn = v._reuse; v._reuse = null; $app.append(...sn.node.childNodes); sn.node.style.transform = ''; return; }
  if (v.name === 'home') return renderHome();
  if (v.name === 'book') return renderBook(v.id);
  if (v.name === 'study') return renderStudy();
  if (v.name === 'review') return renderReview();
  if (v.name === 'words') return renderWords();
  if (v.name === 'read') return renderReader();
  if (v.name === 'notes') return renderNotes();
  if (v.name === 'nbread') return renderNbRead();
  if (v.name === 'names') return renderNames();
  if (v.name === 'settings') return renderSettings();
  if (v.name === 'word') return renderWordPage();
  if (v.name === 'favs') return renderFavs();
}

// ---------- home ----------
const dayKey = (x) => `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`;
function timeCharts() {
  const days = S.profile.days || {};
  const now = new Date(); now.setHours(12, 0, 0, 0);
  const monday = new Date(now); monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const wk = [], names = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  for (let i = 0; i < 7; i++) { const d = new Date(monday); d.setDate(monday.getDate() + i); wk.push({ l: names[i], v: days[dayKey(d)] || 0, cur: dayKey(d) === dayKey(now), fut: d > now }); }
  const weekTotal = wk.reduce((a, x) => a + x.v, 0);
  // weeks from the first recorded day to now
  const keys = Object.keys(days).sort();
  const first = keys.length ? new Date(+keys[0].slice(0, 4), +keys[0].slice(4, 6) - 1, +keys[0].slice(6, 8), 12) : new Date(now);
  const fm = new Date(first); fm.setDate(first.getDate() - ((first.getDay() + 6) % 7));
  const weeks = [];
  for (let m = new Date(Math.min(fm, monday - 7 * 7 * 86400000)); m <= monday; m.setDate(m.getDate() + 7)) {
    let v = 0; for (let i = 0; i < 7; i++) { const d = new Date(m); d.setDate(m.getDate() + i); v += days[dayKey(d)] || 0; }
    weeks.push({ l: `${m.getMonth() + 1}/${m.getDate()}`, v, cur: dayKey(m) === dayKey(monday) });
  }
  const total = Object.values(days).reduce((a, x) => a + (+x || 0), 0);
  const bars = (arr, cls) => { const mx = Math.max(60, ...arr.map((x) => x.v)); return h('div', { class: 'bars ' + cls }, arr.map((x) => h('div', { class: 'bc' + (x.cur ? ' cur' : '') + (x.fut ? ' fut' : ''), title: fmtTime(x.v) },
    h('div', { class: 'bt' }, h('i', { style: `height:${Math.round((100 * x.v) / mx)}%` })), h('span', {}, x.l)))); };
  const wkBars = bars(weeks, 'scroll');
  requestAnimationFrame(() => { wkBars.scrollLeft = wkBars.scrollWidth; });
  return h('div', { class: 'charts' },
    h('div', { class: 'chart' }, h('div', { class: 'lbl' }, h('span', {}, 'This week'), h('b', {}, fmtTime(weekTotal))), bars(wk, '')),
    h('div', { class: 'chart' }, h('div', { class: 'lbl' }, h('span', {}, 'Weekly'), h('b', {}, fmtTime(total))), wkBars));
}
function homeSteps(books) {
  const learnN = h('b', {}, '–'), learnSub = h('span', { class: 'sub' }, books.length ? '' : '—');
  const learn = h('button', { class: 'step primary', disabled: true }, h('span', { class: 'no' }, '01'), h('span', { class: 'nm' }, 'Learn'), learnN, learnSub);
  let due = 0; const now = Date.now();
  for (const e of S.words.values()) if (e.s === 'L' && (e.due || 0) <= now) due++;
  const review = h('button', { class: 'step' + (due ? ' primary2' : ''), disabled: !due, onclick: startReview }, h('span', { class: 'no' }, '02'), h('span', { class: 'nm' }, 'Review'), h('b', {}, due), h('span', { class: 'sub' }, due ? 'Due today' : ''));
  const rb = books[0]?.[1];
  const rch = rb ? (rb.pos?.ch ?? Math.max(0, (rb.chapters || []).findIndex((c) => !c.done))) : 0;
  const read = h('button', { class: 'step', disabled: !rb, onclick: () => openReader(books[0][0], rch, rb.pos?.ch === rch ? rb.pos.sp : 0) }, h('span', { class: 'no' }, '03'), h('span', { class: 'nm' }, 'Read'), h('b', {}, rb ? `${(rb.chapters || []).filter((c) => c.done).length}/${(rb.chapters || []).length}` : '–'), h('span', { class: 'sub' }, rb ? `${rb.title} · ${rb.chapters?.[rch]?.t || ''}` : ''));
  if (books.length) {
    const [bookId, b] = books[0];
    const chs = b.chapters || [];
    const start = Math.max(0, chs.findIndex((c) => !c.done));
    // first chapter (from the first unread one on) that still has new words
    (async () => {
      let failed = null;
      for (let k = 0; k < chs.length; k++) {
        const idx = (start + k) % chs.length, c = chs[idx];
        let ch;
        try { ch = await getChapter(c.asset); } catch (e) { failed = failed || c; continue; }
        if (studyBySec(b) && hasSecs(c)) {
          let hit = false;
          for (let k = 0; k < c.secs.length && !hit; k++) {
            const u = await unitData(b, idx, k).catch(() => null); if (!u) continue;
            const su = chapterStats(u), G = GROUPS.find((g) => (su.g[g.key]?.nw || 0) > 0);
            if (!G) continue;
            learnN.textContent = String(su.g[G.key].nw);
            learnSub.textContent = `${c.t} · ${c.secs[k].t} · ${G.label}`;
            learn.disabled = false;
            learn.onclick = () => startStudy(bookId, idx, G.key, k).catch((e) => toast('Learn failed: ' + (e.message || e)));
            hit = true;
          }
          if (hit) return;
          continue;
        }
        const st = chapterStats(ch);
        const G = GROUPS.find((g) => (st.g[g.key]?.nw || 0) > 0);
        if (!G) continue;
        learnN.textContent = String(st.g[G.key].nw);
        learnSub.textContent = `${c.t} · ${G.label}`;
        learn.disabled = false;
        learn.onclick = () => startStudy(bookId, idx, G.key).catch((e) => toast('Learn failed: ' + (e.message || e)));
        return;
      }
      learn.disabled = false;
      learn.onclick = () => openBook(bookId);
      if (failed) { learnN.textContent = '!'; learnSub.textContent = 'Chapter not loaded · open book'; }
      else { learnN.textContent = '0'; learnSub.textContent = 'All learned · open book'; }
    })();
  }
  return h('div', { class: 'steps' }, learn, review, read);
}
function renderHome() {
  let sure = 0, learning = 0;
  for (const e of S.words.values()) { if (e.s === 'S') sure++; else if (e.s === 'L') learning++; }
  const week = (() => { let s = 0; const d = new Date(); for (let i = 0; i < 7; i++) { const x = new Date(d - i * 86400000); const k = `${x.getFullYear()}${String(x.getMonth() + 1).padStart(2, '0')}${String(x.getDate()).padStart(2, '0')}`; s += S.profile.days[k] || 0; } return s; })();
  const fileIn = h('input', { type: 'file', accept: '.epub,application/epub+zip', style: 'display:none', onchange: (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importEpub(f); } });
  const all = [...S.books.entries()].filter(([, b]) => (b.lang || 'fr') === LANG);
  const books = shelfSort(all.filter(([, b]) => b.kind !== 'poems'), 'books');
  const ens = enabledLangs();
  const lsw = ens.length > 1 ? h('div', { class: 'langsw', role: 'tablist' }, ens.map((l) => h('button', { class: 'lsw' + (l === LANG ? ' on' : ''), role: 'tab', 'aria-selected': String(l === LANG), onclick: () => { setLang(l); render(); } }, LANGS[l].native))) : null;
  $app.append(topBar('', null, h('span', { class: 'topx' }, lsw)), h('div', { class: 'wrap' },
    S.dbError ? h('p', { class: 'err' }, S.dbError) : null,
    S.dataNote ? h('p', { class: 'err small' }, S.dataNote) : null,
    homeSteps(all.filter(([, b]) => b.kind !== 'poems' || b.mode === 'study')),
    oneCard(all),
    ...homeOrder().flatMap((key) => key === 'words' ? [
    h('div', { class: 'stats' },
      h('button', { class: 'stat go', onclick: () => go({ name: 'words', filter: null, col: 'S' }) }, h('span', { class: 'small mute' }, enabledLangs().length > 1 ? `${LANGS[LANG].name} · Sure` : 'Sure'), h('b', {}, sure)),
      h('button', { class: 'stat go', onclick: () => go({ name: 'words', filter: null, col: 'L' }) }, h('span', { class: 'small mute' }, enabledLangs().length > 1 ? `${LANGS[LANG].name} · Studying` : 'Studying'), h('b', {}, learning)),
      h('button', { class: 'stat go', onclick: () => go({ name: 'favs' }) }, h('span', { class: 'small mute' }, 'Favourites'), h('b', {}, S.favBy[LANG].size))),
    ] : key === 'time' ? [settings().homeCharts === false ? null : timeCharts()] : key === 'books' ? [
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap' },
      h('h2', {}, 'Library'),
      h('span', { class: 'shelfbtns' }, shelfToggle('books'), h('button', { class: 'small imp', onclick: () => fileIn.click(), disabled: !S.db || !S.assets }, '+ Import')), fileIn),
    books.length ? shelfGrid('books', innerWidth < 600 ? 150 : 180, innerWidth < 600 ? 10 : 16, books.map(([id, b]) => {
      const done = (b.chapters || []).filter((c) => c.done).length, total = (b.chapters || []).length;
      return h('button', { class: 'book' + (b.cover ? ' hascov' : ''), 'data-id': id, onclick: () => openBook(id) },
        b.cover ? h('span', { class: 'bcov' }, h('img', { src: '_blob/' + b.cover, alt: '', loading: 'lazy' })) : null,
        h('span', { class: 'small mute' }, flag(b.lang || 'fr'), b.author || ''),
        h('span', { class: 'bt' }, b.title),
        h('span', { class: 'small mute', style: 'margin-bottom:8px' }, `${done} / ${total} chapters`),
        h('span', { class: 'bar' }, h('i', { style: `width:${total ? (100 * done) / total : 0}%` })));
    })) : h('div', { class: 'empty' }, h('p', {}, 'No books yet'))] : [poemShelf()])));
}
// ---------- One sentence: a second way in, for spare moments — one sentence of the current book or poem collection ----------
function oneBookId(all) {
  const pick = settings().oneBook?.[LANG];
  if (pick && S.books.get(pick) && !S.books.get(pick).deleted && (S.books.get(pick).lang || 'fr') === LANG) return pick;
  // otherwise whatever was opened last (books and Florilège alike)
  return all.slice().sort((a, b) => (b[1].opened || b[1].added || 0) - (a[1].opened || a[1].added || 0))[0]?.[0] || null;
}
function openOne(bookId) {
  const b = S.books.get(bookId); if (!b?.chapters?.length) return;
  const ch = Math.min(b.chapters.length - 1, b.pos?.ch ?? Math.max(0, b.chapters.findIndex((c) => !c.done)));
  { const rv = S.rev; b.opened = Date.now(); queueWrite(bookId, { opened: b.opened }); S.rev = rv; }
  go({ name: 'read', bookId, ch, sp: null, one: true });
}
function oneCard(all) {
  const id = oneBookId(all), b = id ? S.books.get(id) : null;
  const cov = b?.cover ? h('span', { class: 'ocov' }, h('img', { src: '_blob/' + b.cover, alt: '' })) : h('span', { class: 'ocov blank' }, h('i', {}, (b?.title || '·')[0]));
  const line = h('span', { class: 'oline' });
  const ch = b ? Math.min(b.chapters.length - 1, b.pos?.ch ?? Math.max(0, b.chapters.findIndex((c) => !c.done))) : 0;
  // the sentence you will land on, as a quiet preview
  if (b?.chapters?.[ch]?.asset) getChapter(b.chapters[ch].asset).then((data) => {
    const t0 = String(b.chapters[ch].t || '').trim().toLowerCase();
    const sents = chapterSentences(data || {}).filter((y) => !(y.p === 0 && (data.paras[0] || '').trim().toLowerCase() === t0)), s0 = b.pos?.ch === ch ? b.pos.s : null;
    const x = sents[Math.max(0, s0 ? sents.findIndex((y) => y.p > s0.p || (y.p === s0.p && s0.o < y.b)) : 0)];
    if (x) line.textContent = '“' + x.t.replace(/\s+/g, ' ').trim() + '”';
  }).catch(() => {});
  S.oneAll = all;
  // the switch sits beside the title (grey, small) so the Read button can be big
  return h('div', { class: 'onecard' + (b ? '' : ' none') },
    h('div', { class: 'obody', role: 'button', tabindex: b ? 0 : -1, onclick: (e) => { if (b && !e.target.closest('.oswitch')) openOne(id); } }, cov,
      h('span', { class: 'otext' },
        h('span', { class: 'ot' }, b ? b.title : '—'),
        b ? h('span', { class: 'small mute osub' }, b.chapters[ch]?.t || '') : null,
        h('button', { class: 'oswitch', disabled: !all.length, onclick: (e) => { e.stopPropagation(); pickOneBook(all); } }, 'Switch'))),
    // the sentence you will land on sits in the open middle of the card
    h('div', { class: 'oquote', onclick: () => { if (b) openOne(id); } }, line),
    h('div', { class: 'oright' },
      h('button', { class: 'primary obtn', disabled: !b, onclick: () => openOne(id) }, 'Read')));
}
// Home: pull the page down while it is already at the top → One sentence (the page follows the finger, the line appears above it)
(() => {
  let y0 = null, x0 = 0, dy = 0, hint = null, on = false;
  const ready = 110;
  const reset = (anim) => {
    const h0 = hint; hint = null; on = false;
    if (anim) { $app.style.transition = 'transform .22s ease-out'; $app.style.transform = 'translateY(0)'; if (h0) { h0.style.transition = 'opacity .2s'; h0.style.opacity = '0'; } setTimeout(() => { if (!on) { $app.style.transition = ''; $app.style.transform = ''; $app.style.position = ''; $app.style.zIndex = ''; $app.style.background = ''; } h0?.remove(); }, 240); }
    else { $app.style.transition = ''; $app.style.transform = ''; $app.style.position = ''; $app.style.zIndex = ''; $app.style.background = ''; h0?.remove(); }
  };
  addEventListener('touchstart', (e) => {
    y0 = null;
    if (S.view?.name !== 'home' || e.touches.length !== 1 || document.querySelector('.modal') || (window.scrollY || document.documentElement.scrollTop) > 0) return;
    if (!oneBookId(S.oneAll || [])) return;
    y0 = e.touches[0].clientY; x0 = e.touches[0].clientX; dy = 0;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (y0 == null) return;
    const t = e.touches[0]; dy = t.clientY - y0;
    if (!on && Math.abs(t.clientX - x0) > Math.max(24, dy)) { y0 = null; return; }
    if (dy < 6 || (!on && (window.scrollY || 0) > 0)) { if (on) $app.style.transform = 'translateY(0)'; return; }
    if (!on) {
      on = true;
      const b = S.books.get(oneBookId(S.oneAll || []));
      hint = h('div', { class: 'onepull2' }, h('i'), h('span', { class: 'olbl' }, 'One sentence'), h('span', { class: 'ot' }, b?.title || ''));
      document.body.append(hint);
      $app.style.position = 'relative'; $app.style.zIndex = '2'; $app.style.background = 'var(--bg)'; $app.style.transition = 'none';
    }
    // resistance: the further you pull, the slower the page follows
    const off = 150 * (1 - Math.exp(-dy / 170)), k = Math.min(1, dy / ready);
    $app.style.transform = `translateY(${off.toFixed(1)}px)`;
    hint.style.setProperty('--k', k.toFixed(3)); hint.classList.toggle('ready', k >= 1);
  }, { passive: true });
  const end = () => {
    if (y0 == null && !on) return; y0 = null;
    if (!on) return;
    if (dy >= ready && S.view?.name === 'home') {
      const id = oneBookId(S.oneAll || []);
      $app.style.transition = 'transform .2s ease-in, opacity .2s'; $app.style.transform = `translateY(${innerHeight * 0.35}px)`; $app.style.opacity = '0';
      setTimeout(() => { reset(false); $app.style.opacity = ''; if (id) openOne(id); }, 190);
    } else reset(true);
  };
  addEventListener('touchend', end, { passive: true });
  addEventListener('touchcancel', () => { y0 = null; if (on) reset(true); }, { passive: true });
})();
function pickOneBook(all) {
  const cur = oneBookId(all);
  const choose = (bid) => { saveSettings({ oneBook: { ...(settings().oneBook || {}), [LANG]: bid } }); m.remove(); render(); };
  const row = ([bid, b]) => h('button', { class: 'opick' + (bid === cur ? ' on' : ''), onclick: () => choose(bid) },
    b.cover ? h('span', { class: 'ocov' }, h('img', { src: '_blob/' + b.cover, alt: '', loading: 'lazy' })) : h('span', { class: 'ocov blank' }, h('i', {}, (b.title || '?')[0])),
    h('span', { class: 'otext' }, h('span', { class: 'ot' }, b.title), b.author ? h('span', { class: 'small mute' }, b.author) : null));
  const books = shelfSort(all.filter(([, b]) => b.kind !== 'poems'), 'books'), poems = shelfSort(all.filter(([, b]) => b.kind === 'poems'), 'poems');
  const m = modal([h('h2', {}, 'One sentence'),
    h('div', { class: 'oplist' },
      books.length ? h('div', { class: 'lbl' }, 'Library') : null, ...books.map(row),
      poems.length ? h('div', { class: 'lbl' }, 'Florilège') : null, ...poems.map(row)),
    h('div', { style: 'display:flex;justify-content:flex-end;margin-top:14px' }, h('button', { onclick: () => m.remove() }, 'Cancel'))]);
}
// home sections in the order chosen in Settings (time stats, Library, Florilège)
function homeOrder() { const d = ['words', 'time', 'books', 'poems'], o = (settings().homeOrder || []).flatMap((k) => (k === 'stats' ? ['words', 'time'] : [k])).filter((k) => d.includes(k)); return [...o, ...d.filter((k) => !o.includes(k))]; }

// ---------- home shelves: two rows, swipe sideways for more, or open the whole shelf ----------
function shelfToggle(key) {
  const open = !!S.shelfOpen?.[key];
  return h('button', { class: 'shelftog', 'data-shelf': key, hidden: true, onclick: () => { S.shelfOpen = { ...(S.shelfOpen || {}), [key]: !open }; render(); } }, open ? 'Less' : 'All');
}
// shelf order: settings.shelfOrder 'recent' (last opened) | 'added' (import order) | 'title' (A–Z)
function shelfSort(list, key) {
  const o = settings().shelfOrder || 'recent';
  if (o === 'manual') {
    // your own order (long-press a cover on Home and drag it); books added since go first, newest first
    const man = settings().shelfManual?.[key] || [], pos = new Map(man.map((id, i) => [id, i]));
    return list.sort((a, b) => { const pa = pos.has(a[0]) ? pos.get(a[0]) : -1 - (a[1].added || 0) / 1e13, pb = pos.has(b[0]) ? pos.get(b[0]) : -1 - (b[1].added || 0) / 1e13; return pa - pb; });
  }
  if (o === 'title') return list.sort((a, b) => (a[1].title || '').localeCompare(b[1].title || '', undefined, { sensitivity: 'base', numeric: true }));
  if (o === 'added') return list.sort((a, b) => (a[1].added || 0) - (b[1].added || 0));
  return list.sort((a, b) => (b[1].opened || b[1].added || 0) - (a[1].opened || a[1].added || 0));
}
function shelfGrid(key, minW, gap, cards) {
  const g = h('div', { class: key + ' shelf' }, cards);
  S.shelfX = S.shelfX || {};
  const edge = () => g.classList.toggle('atend', g.scrollLeft + g.clientWidth >= g.scrollWidth - 4);
  g.addEventListener('scroll', () => { S.shelfX[key] = g.scrollLeft; edge(); }, { passive: true });
  requestAnimationFrame(() => requestAnimationFrame(edge));
  requestAnimationFrame(() => requestAnimationFrame(() => { if (S.shelfX[key]) g.scrollLeft = S.shelfX[key]; }));
  const fit = () => {
    if (!g.isConnected) { if (g.dataset.on) window.removeEventListener('resize', fit); return; }
    g.dataset.on = 1;
    const W = g.getBoundingClientRect().width, cols = Math.max(1, Math.floor((W + gap) / (minW + gap)));
    // folded: two rows showing cols + a half cover, so the next one peeks in; open: one more cover per row
    const rows = settings().shelfRows === 1 ? 1 : 2;
    const many = cards.length > (cols + 1) * rows, open = !!S.shelfOpen?.[key];
    const tog = document.querySelector(`.shelftog[data-shelf="${key}"]`);
    if (tog) { tog.hidden = !many; tog.textContent = open ? 'Less' : `All · ${cards.length}`; }
    g.classList.toggle('rows2', many && !open);
    g.style.gridTemplateRows = many && !open ? `repeat(${rows},auto)` : '';
    g.style.gridAutoColumns = many && !open ? `${((W - gap * cols) / (cols + 0.5)).toFixed(2)}px` : '';
    g.style.gridTemplateColumns = many && !open ? '' : `repeat(${cols + 1},minmax(0,1fr))`;
  };
  requestAnimationFrame(fit);
  window.addEventListener('resize', fit, { passive: true });
  if (settings().shelfOrder === 'manual') shelfDrag(g, key);
  return g;
}
// manual order: hold a cover ~0.45 s, it lifts; drag it over the others to move it; let go to save
function shelfDrag(g, key) {
  let hold = null, drag = null;
  const cards = () => [...g.children].filter((x) => x.dataset.id);
  const cancelHold = () => { clearTimeout(hold?.timer); hold = null; };
  g.addEventListener('pointerdown', (e) => {
    const c = e.target.closest?.('[data-id]'); if (!c || !g.contains(c) || drag || (e.pointerType === 'mouse' && e.button !== 0)) return;
    hold = { c, x: e.clientX, y: e.clientY, id: e.pointerId, timer: setTimeout(() => start(e), 450) };
  });
  const start = (e) => {
    const c = hold?.c; if (!c) return; hold = null;
    const r = c.getBoundingClientRect();
    drag = { c, id: e.pointerId, dx: e.clientX - r.left, dy: e.clientY - r.top, x: e.clientX, y: e.clientY };
    try { g.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    c.classList.add('lift'); g.classList.add('sorting');
    try { navigator.vibrate?.(10); } catch (_) { /* ignore */ }
    place();
  };
  const place = () => {
    const c = drag.c; c.style.transform = 'none';
    const r = c.getBoundingClientRect();
    c.style.transform = `translate(${(drag.x - drag.dx - r.left).toFixed(1)}px,${(drag.y - drag.dy - r.top).toFixed(1)}px) scale(1.06)`;
  };
  g.addEventListener('pointermove', (e) => {
    if (hold && e.pointerId === hold.id && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) cancelHold();
    if (!drag || e.pointerId !== drag.id) return;
    e.preventDefault();
    drag.x = e.clientX; drag.y = e.clientY;
    // the card under the finger makes room: the dragged one moves before or after it
    const over = cards().find((x) => { if (x === drag.c) return false; const b = x.getBoundingClientRect(); return e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom; });
    if (over) {
      const list = cards(), from = list.indexOf(drag.c), to = list.indexOf(over);
      const before = list.map((x) => [x, x.getBoundingClientRect()]);
      if (from < to) over.after(drag.c); else over.before(drag.c);
      // the others slide to their new places
      for (const [x, b0] of before) { if (x === drag.c) continue; const b1 = x.getBoundingClientRect(); const dx = b0.left - b1.left, dy = b0.top - b1.top; if (dx || dy) x.animate?.([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 200, easing: 'cubic-bezier(.2,.8,.2,1)' }); }
    }
    place();
  });
  const end = (e) => {
    cancelHold();
    if (!drag || e.pointerId !== drag.id) return;
    const c = drag.c; drag = null;
    c.classList.remove('lift'); g.classList.remove('sorting');
    const t = c.style.transform; c.style.transform = '';
    c.animate?.([{ transform: t }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
    // the release is not a tap
    const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); }; addEventListener('click', eat, true); setTimeout(() => removeEventListener('click', eat, true), 350);
    const ids = cards().map((x) => x.dataset.id);
    const man = { ...(settings().shelfManual || {}) }; const old = (man[key] || []).filter((id) => !ids.includes(id)); man[key] = [...ids, ...old];
    saveSettings({ shelfManual: man });
  };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  // while a cover is lifted the page must not scroll
  g.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });
  g.addEventListener('contextmenu', (e) => { if (drag || hold) e.preventDefault(); });
}
// ---------- covers ----------
async function shrinkImage(blob, maxH = 600) {
  const url = URL.createObjectURL(blob);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Cover image unreadable')); i.src = url; });
    const k = Math.min(1, maxH / img.naturalHeight), w = Math.max(1, Math.round(img.naturalWidth * k)), hh = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, hh); g.drawImage(img, 0, 0, w, hh);
    return await new Promise((res) => c.toBlob((b) => res(b || blob), 'image/jpeg', 0.86));
  } finally { URL.revokeObjectURL(url); }
}
async function coverFromZip(zip, href) {
  if (!href) return null;
  const f = zip.file(href) || zip.file(decodeURIComponent(href));
  if (!f) return null;
  const raw = await f.async('blob');
  const typed = new Blob([raw], { type: /\.png$/i.test(href) ? 'image/png' : /\.gif$/i.test(href) ? 'image/gif' : /\.svg$/i.test(href) ? 'image/svg+xml' : 'image/jpeg' });
  const small = await shrinkImage(typed);
  const r = await S.assets.upload(small);
  return r.id;
}
// set or replace a book's cover from an EPUB or an image file
async function pickCover(bookId) {
  const inp = h('input', { type: 'file', accept: '.epub,application/epub+zip,image/*', style: 'display:none' });
  inp.onchange = async () => {
    const f = inp.files[0]; inp.remove(); if (!f) return;
    try {
      let id = null;
      if (/^image\//.test(f.type)) id = (await S.assets.upload(await shrinkImage(f))).id;
      else { const zip = await window.JSZip.loadAsync(f); const bk = await parseEpub(zip, DOMParser); id = await coverFromZip(zip, bk.meta.coverHref); }
      if (!id) { toast('No cover found'); return; }
      const b = S.books.get(bookId); b.cover = id; queueWrite(bookId, { cover: id }); render();
    } catch (e) { toast('Cover failed: ' + (e.message || e)); }
  };
  document.body.append(inp); inp.click();
}

// ---------- manual chapters: mark where each chapter starts while looking at the book's pages ----------
const CH_HEAD = /^\s*((chap(itre|ter)?|capitolo|part(ie|e)?|livre|libro|book|act[eo]?|scene|scène)\b|[IVXLC]{1,7}\.?\s*$|\d{1,3}\.?\s*$)/i;
function splitEditor(paras, starts0, title, unit = 'Chapter') {
  const units = unit === 'Section' ? 'sections' : 'chapters';
  return new Promise((resolve) => {
    // in the book-wide editor every start is a chapter or (inside one) a section
    const kinds = unit === 'Chapter';
    const starts = new Map(starts0.map((x) => [x.i, x.t || '']));
    const isSec = new Set(kinds ? starts0.filter((x) => x.sec && x.i).map((x) => x.i) : []);
    let newSec = false; // what a tap adds: a chapter or a section (top switch)
    const secNo = (i) => { const ks = [...starts.keys()].filter((k) => k < i).sort((a, b) => a - b); let n = 1; for (const k of ks) n = isSec.has(k) ? n + 1 : 1; return n + 1; };
    if (!starts.has(0)) starts.set(0, starts0[0]?.t || `${unit} 1`);
    const rows = [];
    const side = h('div', { class: 'spside' });
    const flow = h('div', { class: 'spflow' });
    const count = h('span', { class: 'mute small' });
    const defTitle = (i) => { const t = (paras[i] || '').trim(); return t.length <= 80 ? t : `${unit} ${[...starts.keys()].filter((k) => k < i).length + 1}`; };
    const drawSide = () => {
      const ks = [...starts.keys()].sort((a, b) => a - b);
      const nc = ks.filter((k) => !isSec.has(k)).length, ns = ks.length - nc;
      count.textContent = `${nc} ${units}` + (ns ? ` · ${ns} sections` : '');
      let cn = 0, sn = 0;
      side.replaceChildren(...ks.map((k) => { const sec = isSec.has(k); if (sec) sn++; else { cn++; sn = 0; } return h('button', { class: 'spch' + (sec ? ' sec' : ''), onclick: () => rows[k].scrollIntoView({ block: 'start', behavior: 'smooth' }) }, h('span', { class: 'mute small' }, sec ? `${cn}.${sn + 1}` : String(cn)), h('span', {}, starts.get(k) || '—')); }));
    };
    const paint = (i) => {
      const r = rows[i], on = starts.has(i);
      if (!on) isSec.delete(i);
      const sec = isSec.has(i);
      r.classList.toggle('start', on && !sec);
      r.classList.toggle('secstart', on && sec);
      r.querySelector('.sphead')?.remove();
      if (on) {
        const inp = h('input', { class: 'sptitle', value: starts.get(i) || '', placeholder: unit === 'Section' || sec ? 'Section title' : 'Chapter title', oninput: () => { starts.set(i, inp.value); drawSide(); } });
        const kind = kinds && i ? h('span', { class: 'seg spkind' },
          h('button', { class: sec ? '' : 'on', onclick: (e) => { e.stopPropagation(); isSec.delete(i); paint(i); drawSide(); } }, 'Chapter'),
          h('button', { class: sec ? 'on' : '', onclick: (e) => { e.stopPropagation(); isSec.add(i); if (/^Chapter \d+$/.test(starts.get(i) || '')) starts.set(i, `Section ${secNo(i)}`); paint(i); drawSide(); } }, 'Section')) : null;
        r.prepend(h('div', { class: 'sphead' }, inp, kind, i === 0 ? null : h('button', { class: 'ghost icon', 'aria-label': unit === 'Section' ? 'Remove section start' : 'Remove start', onclick: (e) => { e.stopPropagation(); starts.delete(i); paint(i); drawSide(); } }, '×')));
      }
    };
    paras.forEach((p, i) => {
      const r = h('div', { class: 'sprow', onclick: (e) => { if (e.target.closest('input,button') || starts.has(i)) return; if (kinds && newSec && i) { isSec.add(i); starts.set(i, (paras[i] || '').trim().length <= 80 ? paras[i].trim() : `Section ${secNo(i)}`); } else starts.set(i, defTitle(i)); paint(i); drawSide(); } },
        h('p', { class: 'sptext' + (CH_HEAD.test(p) && p.length < 80 ? ' looks' : '') }, p.length > 420 ? p.slice(0, 420) + '…' : p));
      rows.push(r); flow.append(r);
    });
    for (const k of starts.keys()) if (rows[k]) paint(k);
    drawSide();
    const auto = () => {
      let n = 0;
      paras.forEach((p, i) => { if (i && p.trim().length < 80 && CH_HEAD.test(p) && !starts.has(i)) { starts.set(i, p.trim()); paint(i); n++; } });
      drawSide(); toast(n ? `${n} ${unit.toLowerCase()} starts found` : 'Nothing found');
    };
    // AI split: your own instructions ("chapters start with a line in capitals", "Roman numerals are sections"…)
    const aiSplit = () => {
      const ta = h('textarea', { class: 'ctext', rows: 4 }); ta.value = settings().splitPrompt || '';
      const msg = h('p', { class: 'small mute', style: 'min-height:1.2em;margin:8px 0 0' });
      const run = h('button', { class: 'primary', onclick: async () => {
        const guide = ta.value.trim(); saveSettings({ splitPrompt: guide || null });
        if (!S.sample) { msg.textContent = 'Add an API key in Settings → AI'; return; }
        // headings are short lines: send the short paragraphs (index + start), plus a peek at the long ones around them
        const cand = []; paras.forEach((p0, i) => { const t = p0.trim().replace(/\s+/g, ' '); if (t.length <= 120) cand.push(`${i}|${t.slice(0, 90)}`); else if (cand.length && !cand[cand.length - 1].endsWith('…')) cand.push(`${i}|${t.slice(0, 40)}…`); });
        const lines = cand.slice(0, 2500);
        const prompt = `You split a book into chapters${kinds ? ' and sections' : ''}. Below are its paragraphs as "index|text" (long paragraphs are cut and end with …; most body text is left out). Decide which paragraphs START a ${unit.toLowerCase()}${kinds ? ' (or a section inside a chapter)' : ''}.\n` +
          (guide ? `The reader's instructions (follow them first): ${guide}\n` : 'Typical starts: headings like "Chapitre 1", "I.", "CHAPTER ONE", a short line in capitals, a numbered line.\n') +
          `Reply with one line per start, nothing else, in this form:\nindex|title${kinds ? '|S   (add |S only for a section)' : ''}\nUse the heading text as the title (tidy it, keep the book's language). Paragraph 0 always starts the first ${unit.toLowerCase()}.\n\n` + lines.join('\n');
        run.disabled = true; msg.textContent = 'Asking AI…';
        try {
          const r = await S.sample(prompt);
          const got = String(r?.text || '').split(/\n+/).map((l) => l.trim().match(/^(\d+)\s*\|\s*(.*?)(\s*\|\s*S)?$/i)).filter(Boolean).map((x) => ({ i: +x[1], t: x[2].trim(), sec: !!x[3] })).filter((x) => x.i >= 0 && x.i < paras.length);
          if (!got.length) { msg.textContent = 'No chapter starts found'; run.disabled = false; return; }
          for (const k of [...starts.keys()]) { starts.delete(k); isSec.delete(k); if (rows[k]) paint(k); }
          if (!got.some((x) => x.i === 0)) got.unshift({ i: 0, t: (paras[0] || '').trim().length <= 80 ? paras[0].trim() : `${unit} 1` });
          for (const x of got) { starts.set(x.i, x.t.slice(0, 200)); if (x.sec && x.i && kinds) isSec.add(x.i); }
          for (const k of starts.keys()) if (rows[k]) paint(k);
          drawSide(); am.remove();
          const nc = got.filter((x) => !x.sec).length, ns = got.length - nc;
          toast(`${nc} ${units}` + (ns ? ` · ${ns} sections` : ''));
        } catch (e) { msg.textContent = 'AI failed: ' + (e?.message || e); run.disabled = false; }
      } }, 'Split');
      const am = modal([h('h2', {}, 'AI split'), ta, msg, h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px' }, h('button', { onclick: () => am.remove() }, 'Cancel'), run)]);
      setTimeout(() => ta.focus(), 30);
    };
    const m = modal([h('div', { class: 'sptop' }, h('div', {}, h('h2', { style: 'margin:0' }, title || (unit === 'Section' ? 'Sections' : 'Chapters')), count),
      h('div', { style: 'display:flex;gap:8px;align-items:center' }, kinds ? (() => { const sg = h('span', { class: 'seg spmode' }); const draw = () => sg.replaceChildren(h('button', { class: newSec ? '' : 'on', onclick: () => { newSec = false; draw(); } }, 'Split chapters'), h('button', { class: newSec ? 'on' : '', onclick: () => { newSec = true; draw(); } }, 'Split sections')); draw(); return sg; })() : null, h('button', { onclick: auto }, 'Auto-detect'), h('button', { onclick: aiSplit }, 'AI split'), h('button', { onclick: () => { m.remove(); resolve(null); } }, 'Cancel'),
        h('button', { class: 'primary', onclick: () => { m.remove(); resolve([...starts.entries()].sort((a, b) => a[0] - b[0]).map(([i, t]) => ({ i, t: (t || '').trim(), ...(isSec.has(i) ? { sec: true } : {}) }))); } }, 'Done'))),
      h('div', { class: 'spbody' }, side, flow)]);
    m.classList.add('splitm'); m.onclick = null;
  });
}
// chapter starts only; section starts inside a chapter become its secs [{ t, p }] (the first section opens the chapter)
const chapterStarts = (starts) => starts.filter((x) => !x.sec || x.i === 0);
function secsFor(starts, ci, end, title) {
  const inner = starts.filter((x) => x.sec && x.i > ci && x.i < end);
  return inner.length ? [{ t: title, p: 0 }, ...inner.map((x, n) => ({ t: (x.t || `${n + 2}`).slice(0, 200), p: x.i - ci }))] : null;
}
const chaptersFromStarts = (paras, all) => { const starts = chapterStarts(all); return starts.map((st, n) => {
  const end = n + 1 < starts.length ? starts[n + 1].i : paras.length;
  const ps = paras.slice(st.i, end);
  const title = st.t || `Chapter ${n + 1}`;
  return { title, paras: ps, secs: secsFor(all, st.i, end, title), words: ps.reduce((a, p) => a + p.split(/\s+/).length, 0) };
}); };
// re-split a book that is already in the library; highlights move with their paragraphs
async function editChapters(bookId) {
  const b = S.books.get(bookId); if (!b) return;
  toast('Loading chapters…');
  const chs = await Promise.all(b.chapters.map((c) => getChapter(c.asset)));
  const paras = [], startsOld = [], base = [];
  chs.forEach((c, k) => {
    base.push(paras.length); startsOld.push({ i: paras.length, t: b.chapters[k].t });
    for (const x of b.chapters[k].secs || []) if (x.p > 0) startsOld.push({ i: paras.length + x.p, t: x.t, sec: true });
    paras.push(...(c.paras || []));
  });
  const all = await splitEditor(paras, startsOld, b.title);
  if (!all) return;
  const starts = chapterStarts(all);
  // only sections changed: keep the chapters as they are
  if (starts.length === b.chapters.length && starts.every((x, k) => x.i === base[k])) {
    b.chapters.forEach((c, k) => { const end = k + 1 < base.length ? base[k + 1] : paras.length; c.t = (starts[k].t || c.t).slice(0, 200); c.secs = secsFor(all, base[k], end, (c.secs?.[0]?.t) || c.t); });
    queueWrite(bookId, { chapters: b.chapters }); secCache.clear();
    const ns = b.chapters.reduce((a, c) => a + (c.secs?.length || 0), 0);
    toast(`${b.chapters.length} chapters` + (ns ? ` · ${ns} sections` : '')); render();
    return;
  }
  const st = h('p', { class: 'mute' }, 'Analysing words…');
  const m = modal([h('h2', {}, b.title), st]); m.onclick = null;
  try {
    if (b.lang && b.lang !== LANG) setLang(b.lang);
    await loadLexicon();
    const nch = chaptersFromStarts(paras, all);
    await sleep(30);
    const a = analyseBook(nch, S.forms, S.lex, S.names, LANG);
    const chapters = [];
    for (let i = 0; i < nch.length; i++) {
      st.textContent = `Saving chapter ${i + 1} / ${nch.length}…`;
      const assetId = await putJson({ title: nch[i].title, paras: nch[i].paras, ...a.chapters[i] });
      const summary = {};
      for (const e of Object.values(a.chapters[i].words)) summary[e.g] = (summary[e.g] || 0) + 1;
      chapters.push({ t: nch[i].title.slice(0, 200), asset: assetId, tokens: a.chapters[i].tokens, groups: summary, done: false, secs: nch[i].secs || null });
    }
    const counts = await putJson(a.bookCount);
    // global paragraph -> new chapter/paragraph
    const where = (g) => { let k = 0; while (k + 1 < starts.length && starts[k + 1].i <= g) k++; return { ch: k, p: g - starts[k].i }; };
    const notes = notesOf(bookId).map((n) => {
      if (n.ref) return n;
      const g1 = (base[n.ch] ?? 0) + n.p1, g2 = (base[n.ch] ?? 0) + n.p2, w1 = where(g1), w2 = where(g2);
      return { ...n, ch: w1.ch, p1: w1.p, p2: w2.ch === w1.ch ? w2.p : w1.p, e: w2.ch === w1.ch ? n.e : 1e9, sp: 0 };
    });
    saveNotes(bookId, notes);
    const pos = b.pos ? { ch: where(base[b.pos.ch] ?? 0).ch, sp: 0 } : null;
    Object.assign(b, { chapters, counts, ...(pos ? { pos } : {}) });
    queueWrite(bookId, { chapters, counts, ...(pos ? { pos } : {}) });
    m.remove(); toast(`${chapters.length} chapters`); render();
  } catch (e) { st.className = 'err'; st.textContent = 'Failed: ' + (e.message || e); m.append(h('button', { onclick: () => m.remove() }, 'Close')); }
}

// ---------- sections inside a chapter: c.secs = [{ t, p }] (p = first paragraph; the first one starts at 0) ----------
const hasSecs = (c) => (c?.secs || []).length > 1;
const secRange = (c, ch, k) => { const s = c.secs, end = k + 1 < s.length ? s[k + 1].p : (ch.paras || []).length; return [s[k].p, end]; };
const secCache = new Map();
// the words of one section: same entries as the chapter's (level, lemma), counted in that section only
async function unitData(b, chIdx, sec) {
  const c = b.chapters[chIdx];
  const ch = await getChapter(c.asset);
  if (sec == null || !hasSecs(c) || !c.secs[sec]) return ch;
  const [p0, p1] = secRange(c, ch, sec);
  const key = `${c.asset}:${p0}:${p1}`;
  if (secCache.has(key)) return secCache.get(key);
  await loadLexicon();
  const paras = (ch.paras || []).slice(p0, p1);
  const a = analyseBook([{ title: c.secs[sec].t, paras }], S.forms, S.lex, S.names, LANG).chapters[0];
  const words = {};
  for (const [l, e] of Object.entries(a.words)) if (ch.words[l]) words[l] = { ...ch.words[l], c: e.c };
  const out = { ...ch, paras, words, tokens: a.tokens, p0 };
  secCache.set(key, out);
  return out;
}
async function editSections(bookId, chIdx, after) {
  const b = S.books.get(bookId); const c = b?.chapters[chIdx]; if (!c) return;
  const ch = await getChapter(c.asset);
  const paras = ch.paras || [];
  const starts = await splitEditor(paras, (c.secs || []).map((x) => ({ i: x.p, t: x.t })), c.t, 'Section');
  if (!starts) return;
  c.secs = starts.length > 1 ? starts.map((x, n) => ({ t: (x.t || `${n + 1}`).slice(0, 200), p: x.i })) : null;
  queueWrite(bookId, { chapters: b.chapters });
  toast(c.secs ? `${c.secs.length} sections` : 'No sections');
  after ? after() : render();
}
const studyBySec = (b) => b.studyBy === 'section';
function studyBySeg(id, b) {
  if (!(b.chapters || []).some(hasSecs)) return null;
  const set = (x) => { if ((b.studyBy || 'chapter') === x) return; b.studyBy = x; queueWrite(id, { studyBy: x }); render(); };
  return h('span', { class: 'seg studyby' }, h('button', { class: studyBySec(b) ? '' : 'on', onclick: () => set('chapter') }, 'By chapter'), h('button', { class: studyBySec(b) ? 'on' : '', onclick: () => set('section') }, 'By section'));
}

// ---------- chapters: rename / delete ----------
function manageChapters(bookId) {
  const b = S.books.get(bookId); if (!b) return;
  const list = h('div', { class: 'chmgr' });
  const draw = () => {
    list.replaceChildren(...(b.chapters || []).map((c, i) => {
      const inp = h('input', { class: 'search', value: c.t || '', placeholder: `${i + 1}` });
      inp.addEventListener('change', () => { const t = inp.value.trim().slice(0, 200); if (t === (c.t || '')) return; c.t = t; queueWrite(bookId, { chapters: b.chapters }); toast('Renamed'); });
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur(); });
      const del = h('button', { class: 'icon', 'aria-label': 'Delete chapter', title: 'Delete chapter', onclick: () => {
        if ((b.chapters || []).length <= 1) return toast('A book needs one chapter');
        const cm = modal([h('h2', {}, 'Delete chapter?'), h('p', { class: 'serifq' }, c.t || `${i + 1}`),
          h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' },
            h('button', { onclick: () => cm.remove() }, 'Cancel'),
            h('button', { class: 'primary danger', onclick: () => { cm.remove(); deleteChapter(bookId, i); draw(); } }, 'Delete'))]);
      } }, '×');
      const secB = h('button', { class: 'small chsec', onclick: () => editSections(bookId, i, draw) }, hasSecs(c) ? `${c.secs.length} sections` : 'Sections');
      return h('div', { class: 'chmrow' }, h('span', { class: 'small mute chmn' }, String(i + 1)), inp, secB, del);
    }));
  };
  draw();
  const m = modal([h('h2', {}, 'Chapters'), list, h('div', { style: 'display:flex;justify-content:flex-end;margin-top:14px' }, h('button', { class: 'primary', onclick: () => { document.activeElement?.blur?.(); m.remove(); render(); } }, 'Done'))]);
  m.classList.add('chmgrm');
}
function deleteChapter(bookId, k) {
  const b = S.books.get(bookId); if (!b) return;
  const sh = (ch) => (ch > k ? ch - 1 : ch);
  b.chapters.splice(k, 1);
  // notes on the original text (reference-book notes keep their own chapter numbers)
  saveNotes(bookId, notesOf(bookId).filter((n) => n.ref || n.ch !== k).map((n) => (n.ref ? n : { ...n, ch: sh(n.ch) })));
  // post-its, typed poem notes, bookmarks, position, reference mapping
  const pi = postitsOf(bookId);
  if (pi.length) { const items = pi.filter((x) => x.ch !== k).map((x) => ({ ...x, ch: sh(x.ch) })); S.postits.set(bookId, items); queueWrite('postits-' + bookId, { items }, true); }
  const pn = S.pnotes?.get(bookId);
  if (pn) { const t = {}; for (const [key, val] of Object.entries(pn)) { const [c, sp] = key.split(':').map(Number); if (c !== k && val) t[`${sh(c)}:${sp}`] = val; } S.pnotes.set(bookId, t); queueWrite('pnote-' + bookId, { t }, true); }
  const patch = { chapters: b.chapters, counts: null };
  if (b.marks) { b.marks = b.marks.filter((x) => x.ch !== k).map((x) => ({ ...x, ch: sh(x.ch) })); patch.marks = b.marks; }
  if (b.pos) { b.pos = b.pos.ch === k ? { ch: Math.min(k, b.chapters.length - 1), sp: 0 } : { ...b.pos, ch: sh(b.pos.ch) }; patch.pos = b.pos; }
  if (b.refMap) { const r = {}; for (const [c, v] of Object.entries(b.refMap)) { if (+c !== k && v != null) r[sh(+c)] = v; } const n = Math.max(b.chapters.length + 1, ...Object.keys(b.refMap).map(Number).map((x) => x + 1)); const full = {}; for (let i = 0; i < n; i++) full[i] = r[i] ?? null; b.refMap = r; patch.refMap = full; }
  // handwriting on the original text and on poem note pages moves down with its chapter
  for (const pre of [`${bookId}-`, `${bookId}-pn-`]) {
    const n = b.chapters.length + 1;
    for (let i = k; i < n; i++) {
      const from = pre + (i + 1), to = pre + i;
      const st = i + 1 < n ? S.ink.get(from) || [] : [];
      if (!st.length && !(S.ink.get(to) || []).length) continue;
      S.ink.set(to, st); if (S.inkMeta?.has(from)) S.inkMeta.set(to, S.inkMeta.get(from)); else S.inkMeta?.delete(to);
      queueWrite('ink-' + to, st.length ? inkDoc(to) : { s: [] }, true);
    }
  }
  b.counts = null; countsCache.clear();
  queueWrite(bookId, patch);
  toast('Chapter deleted');
}

// ---------- import ----------
// analyse chapters and store them as a book (used for books and poem collections)
async function saveBook(chosen, meta, extra = {}, say = () => {}, getCover) {
  await loadLexicon((n, got) => say(`Loading lexicon ${n} ${(got / 1e6).toFixed(1)} MB…`));
  say('Analysing words…');
  await sleep(30);
  const a = analyseBook(chosen, S.forms, S.lex, S.names, LANG);
  const id = 'book-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const chapters = [];
  for (let i = 0; i < chosen.length; i++) {
    say(`Saving chapter ${i + 1} / ${chosen.length}…`);
    const assetId = await putJson({ title: chosen[i].title, paras: chosen[i].paras, ...a.chapters[i] });
    const summary = {};
    for (const e of Object.values(a.chapters[i].words)) summary[e.g] = (summary[e.g] || 0) + 1;
    chapters.push({ t: String(chosen[i].title || '').slice(0, 200), asset: assetId, tokens: a.chapters[i].tokens, groups: summary, done: false, ...(chosen[i].secs ? { secs: chosen[i].secs } : {}) });
  }
  say('Saving…');
  const countsAsset = await putJson(a.bookCount);
  let cover = null;
  if (getCover) { say('Saving cover…'); cover = await getCover(); }
  const doc = { title: String(meta.title || 'Untitled').slice(0, 300), author: (meta.author || '').slice(0, 200), lang: LANG, added: Date.now(), opened: Date.now(), chapters, counts: countsAsset, ...(cover ? { cover } : {}), ...extra };
  S.books.set(id, doc);
  queueWrite(id, doc, true);
  return id;
}
async function importEpub(file) {
  const status = h('p', { class: 'mute' }, 'Reading EPUB…');
  const m = modal([h('h2', {}, 'Import ' + file.name), status]);
  try {
    const zip = await window.JSZip.loadAsync(file);
    const book = await parseEpub(zip, DOMParser);
    const list = h('div', { class: 'list' });
    const checks = book.chapters.map((c, i) => {
      const cb = h('input', { type: 'checkbox' });
      cb.checked = c.words >= 80;
      list.append(h('label', {}, cb, h('span', { style: 'flex:1' }, c.title), h('span', { class: 'small mute' }, `${c.words} words`)));
      return cb;
    });
    const det = LANGS[book.meta.lang] ? book.meta.lang : LANG;
    const langSel = h('select', { class: 'langsel' }, Object.keys(LANGS).map((l) => { const o = h('option', { value: l }, LANGS[l].native); if (l === det) o.selected = true; return o; }));
    const langWarn = h('label', { class: 'setrow', style: 'margin:4px 0 8px' }, h('span', {}, 'Language'), langSel);
    const go1 = h('button', { class: 'primary' }, 'Import');
    const splitBtn = h('button', {}, 'Split chapters…');
    m.querySelector('.sheet').replaceChildren(
      h('h2', {}, book.meta.title), h('p', { class: 'mute small' }, `${book.meta.author || ''} · ${book.chapters.length} chapters (${book.tocSource === 'toc' ? 'from TOC' : 'by file'})`),
      ...[langWarn, list,
      h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' }, h('button', { onclick: () => m.remove() }, 'Cancel'), splitBtn, go1)].filter(Boolean));
    let manual = null;
    splitBtn.onclick = async () => {
      const src = book.chapters.filter((_, i) => checks[i].checked);
      const use = src.length ? src : book.chapters;
      const paras = [], starts = [];
      for (const c of use) { starts.push({ i: paras.length, t: c.title }); paras.push(...c.paras); }
      const r = await splitEditor(paras, manual ? manual.starts : starts, book.meta.title);
      if (!r) return;
      manual = { paras, starts: r };
      go1.onclick();
    };
    go1.onclick = async () => {
      const chosen = manual ? chaptersFromStarts(manual.paras, manual.starts) : book.chapters.filter((_, i) => checks[i].checked);
      if (!chosen.length) return;
      go1.disabled = true;
      const bl = langSel.value;
      if (!enabledLangs().includes(bl)) saveSettings({ langs: { ...DEFAULT_SETTINGS.langs, ...(settings().langs || {}), [bl]: true } });
      setLang(bl);
      const st = h('p', { class: 'mute' }, 'Loading lexicon…');
      m.querySelector('.sheet').replaceChildren(h('h2', {}, book.meta.title), st);
      let cover = null;
      const id = await saveBook(chosen, book.meta, {}, (t) => { st.textContent = t; }, async () => { try { cover = await coverFromZip(zip, book.meta.coverHref); } catch (e) { console.warn('cover', e); } return cover; });
      m.remove();
      openBook(id);
    };
  } catch (e) {
    console.error(e);
    status.className = 'err';
    status.textContent = 'Import failed: ' + (e.message || e);
    m.querySelector('.sheet').append(h('button', { onclick: () => m.remove() }, 'Close'));
  }
}

// deleting a book hides it everywhere (and on other devices); words you studied stay in your word list
const ICON_MORE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>';
// the book's ⋯ menu sits at the top-right corner of the book header (not in the top bar)
function liftMore(body, head) { const mm = body.querySelector('.bkright > button.icon'), hd = body.querySelector(head); if (mm && hd) { mm.classList.add('bkmore'); mm.style.marginLeft = ''; hd.append(mm); } }
function moreMenu(items) {
  const btn = iconBtn(ICON_MORE, 'More', () => {
    document.querySelector('.moremenu')?.remove();
    const r = btn.getBoundingClientRect();
    const menu = h('div', { class: 'moremenu', style: `top:${r.bottom + 6}px;right:${Math.max(8, innerWidth - r.right)}px` },
      ...items.map(([t, fn, cls]) => h('button', { class: cls || '', onclick: () => { menu.remove(); fn(); } }, t)));
    document.body.append(menu);
    setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!menu.contains(e.target)) { menu.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
  });
  btn.style.marginLeft = 'auto';
  return btn;
}
function renameBook(id) {
  const b = S.books.get(id); if (!b) return;
  const ti = h('input', { class: 'search', style: 'width:100%;margin:6px 0 12px', value: b.title || '' });
  const au = h('input', { class: 'search', style: 'width:100%;margin:6px 0 4px', value: b.author || '' });
  const ok = () => {
    const title = ti.value.trim().slice(0, 300), author = au.value.trim().slice(0, 200);
    if (!title) return ti.focus();
    m.remove(); b.title = title; b.author = author; queueWrite(id, { title, author }); render();
  };
  ti.addEventListener('keydown', (e) => { if (e.key === 'Enter') ok(); });
  const m = modal([h('h2', {}, 'Rename'), h('div', { class: 'lbl' }, 'Title'), ti, h('div', { class: 'lbl' }, 'Author'), au,
    h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:14px' }, h('button', { onclick: () => m.remove() }, 'Cancel'), h('button', { class: 'primary', onclick: ok }, 'Save'))]);
  setTimeout(() => { ti.focus(); ti.select(); }, 50);
}
function confirmDeleteBook(id) {
  const b = S.books.get(id); if (!b) return;
  const m = modal([h('h2', {}, 'Delete book?'), h('p', {}, b.title), h('p', { class: 'mute small' }, 'Your studied and sure words stay.'),
    h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' },
      h('button', { onclick: () => m.remove() }, 'Cancel'),
      h('button', { class: 'primary', onclick: () => { S.books.delete(id); queueWrite(id, { deleted: true, deletedAt: Date.now() }); m.remove(); toast('Book deleted'); go({ name: 'home' }); } }, 'Delete'))]);
}
// ---------- book ----------
const countsCache = new Map();
async function openBook(id) {
  const b = S.books.get(id);
  // the shelf you leave stays as it was when you come back, so this bookkeeping does not count as a change
  if (b) { const rv = S.rev; b.opened = Date.now(); queueWrite(id, { opened: b.opened }); S.rev = rv; setLang(b.lang || 'fr'); }
  go({ name: 'book', id });
}
function renderBook(id) {
  const b = S.books.get(id);
  if (!b) return go({ name: 'home' });
  if (isPoemRead(b)) return renderPoemBook(id);
  const body = h('div', { class: 'wrap' },
    h('div', { class: 'bkhead' },
      h('button', { class: 'bkcov' + (b.cover ? '' : ' empty'), 'aria-label': b.cover ? 'Change cover' : 'Add cover', title: b.cover ? 'Change cover' : 'Add cover', onclick: () => pickCover(id) },
        b.cover ? h('img', { src: '_blob/' + b.cover, alt: '' }) : h('span', {}, '+')),
      h('div', {},
        h('p', { class: 'small mute', style: 'margin:0' }, flag(b.lang || 'fr'), b.author || ''),
        h('h1', {}, b.title))));
  const list = h('div', {});
  body.append(bookmarksRow(id) || '', bookNotesRow(id), refRow(id), h('div', { class: 'booktools' },
    h('div', { class: 'bkleft' }, b.kind === 'poems' ? poemModeSeg(id, b) : null, studyBySeg(id, b)),
    h('div', { class: 'bkright' }, moreMenu([['Rename', () => renameBook(id)], ['Chapters', () => manageChapters(id)], ['Split chapters', () => editChapters(id)], ['Names', () => go({ name: 'names', bookId: id })], b.kind === 'poems' ? ['Move to Library', () => { b.kind = null; b.poem = false; queueWrite(id, { kind: null, poem: false }); poemsChanged(); render(); }] : ['Move to Florilège', () => { b.kind = 'poems'; b.mode = 'study'; queueWrite(id, { kind: 'poems', mode: 'study' }); poemsChanged(); render(); }], ['Delete book', () => confirmDeleteBook(id), 'danger']]), h('button', { class: 'primary bkopen', onclick: () => openReader(id, b.pos?.ch ?? 0, b.pos?.sp || 0) }, b.pos ? 'Continue reading' : 'Read'))), list);
  liftMore(body, '.bkhead');
  $app.append(topBar(b.title, () => go({ name: 'home' })), body);
  const needLex = loadLexicon();
  (b.chapters || []).forEach((c, idx) => {
    const box = h('div', { class: 'chap' }, h('div', { class: 'row1' }, h('span', { class: 'ct' }, c.t), h('span', { class: 'small mute' }, 'Loading…')));
    list.append(box);
    Promise.all([getChapter(c.asset), needLex]).then(([ch]) => fillChapter(box, id, b, c, idx, ch)).catch((e) => { box.querySelector('.small').textContent = e.message; });
  });
}
function chapterStats(ch) {
  const minC = settings().minCount;
  const g = {};
  let known = 0, knownL = 0;
  for (const [lemma, e] of Object.entries(ch.words)) {
    const st = S.words.get(lemma)?.s;
    if (st === 'S') known += e.c;
    if (st === 'S' || st === 'L') knownL += e.c;
    const x = (g[e.g] = g[e.g] || { nw: 0, rv: 0, sure: 0 });
    if (st === 'S') x.sure++;
    else if (e.c >= minC) { if (st === 'L') x.rv++; else x.nw++; }
  }
  return { g, cov: ch.tokens ? known / ch.tokens : 0, covL: ch.tokens ? knownL / ch.tokens : 0 };
}
function fillChapter(box, bookId, b, c, idx, ch) {
  const st = chapterStats(ch);
  box.classList.toggle('done', !!c.done);
  S.openDone = S.openDone || new Set();
  const key = bookId + ':' + idx;
  const collapsed = c.done && !S.openDone.has(key);
  box.classList.toggle('collapsed', collapsed);
  if (collapsed) {
    box.replaceChildren(h('button', { class: 'crow', onclick: () => { S.openDone.add(key); fillChapter(box, bookId, b, c, idx, ch); } },
      h('span', { class: 'cno' }, ROMAN(idx + 1)), h('span', { class: 'ct' }, c.t), h('span', { class: 'small mute' }, `${(st.cov * 100).toFixed(0)}%`), h('span', { class: 'cdone' }, '✓ Done'), h('span', { class: 'chev' }, '▾')));
    return;
  }
  const bySec = studyBySec(b) && hasSecs(c);
  const doneBtn = h('button', { class: 'small ' + (c.done ? 'primary' : ''), onclick: () => { c.done = !c.done; S.openDone?.delete(key); queueWrite(bookId, { chapters: b.chapters }); fillChapter(box, bookId, b, c, idx, ch); } }, c.done ? '✓ Done' : 'Mark done');
  box.replaceChildren(
    h('div', { class: 'chead' },
      h('div', { class: 'ctitle' + (hasSecs(c) ? ' ctog' : ''), onclick: hasSecs(c) ? () => { S.secOpen = S.secOpen || new Map(); const k = bookId + ':' + idx; const cur = S.secOpen.has(k) ? S.secOpen.get(k) : (studyBySec(b) && hasSecs(c)); S.secOpen.set(k, !cur); fillChapter(box, bookId, b, c, idx, ch); } : null },
        h('span', { class: 'cno' }, ROMAN(idx + 1)),
        h('span', { class: 'ct' }, c.t),
        h('span', { class: 'cov small mute' }, `Coverage ${(st.cov * 100).toFixed(1)}% · ${(st.covL * 100).toFixed(1)}% with Studying`)),
      h('div', { class: 'cact' }, h('button', { class: 'small', onclick: () => openReader(bookId, idx, 0) }, 'Read'), doneBtn)),
    ...[bySec ? null : groupTiles(st, ch, bookId, b, c, idx, null),
      hasSecs(c) ? sectionList(bookId, b, c, idx, ch, bySec) : null].filter(Boolean));
}
function groupTiles(st, ch, bookId, b, c, idx, sec) {
  return h('div', { class: 'groups' }, GROUPS.map((G) => {
    const x = st.g[G.key] || { nw: 0, rv: 0, sure: 0 };
    const n = x.nw + x.rv;
    return h('div', { class: 'gtile' + (n ? '' : ' zero') },
      h('button', { class: `grp lv${G.key}`, disabled: !n && !x.sure, onclick: () => go({ name: 'words', filter: { bookId, chIdx: idx, gKey: G.key, ...(sec != null ? { sec } : {}) } }) },
        h('b', {}, G.label), h('span', { class: 'gnum' }, String(x.nw)), h('span', { class: 'small mute' }, x.rv ? `new · ${x.rv} seen` : 'new')),
      n ? h('button', { class: 'gsure', 'aria-label': G.label + ' mark all Sure', onclick: () => bulkSure(ch, G, null, bookId, b, c, idx) }, 'All Sure') : null);
  }));
}
// sections of a chapter on the book page: fold open / shut; with "By section" each one has its own level tiles
function sectionList(bookId, b, c, idx, ch, bySec) {
  S.secOpen = S.secOpen || new Map();
  const key = bookId + ':' + idx;
  const open = S.secOpen.has(key) ? S.secOpen.get(key) : bySec;
  const body = h('div', { class: 'secs' });
  const tog = h('button', { class: 'sectog' + (open ? ' open' : ''), 'aria-expanded': String(open), onclick: () => { S.secOpen.set(key, !open); const box = tog.closest('.chap'); fillChapter(box, bookId, b, c, idx, ch); } },
    h('span', { class: 'chev' }, '▸'), h('span', {}, `${c.secs.length} sections`));
  if (open) {
    c.secs.forEach((x, k) => {
      const row = h('div', { class: 'secrow' },
        h('div', { class: 'shead' }, h('span', { class: 'sno small mute' }, `${idx + 1}.${k + 1}`), h('span', { class: 'st' }, x.t || `${k + 1}`),
          h('button', { class: 'small', onclick: () => go({ name: 'read', bookId, ch: idx, sp: 0, findP: x.p }) }, 'Read')));
      body.append(row);
      if (bySec) unitData(b, idx, k).then((u) => { if (row.isConnected) row.append(groupTiles(chapterStats(u), u, bookId, b, c, idx, k)); }).catch(() => {});
    });
    body.append(h('button', { class: 'small ghost secedit', onclick: () => editSections(bookId, idx) }, 'Edit sections'));
  }
  return h('div', { class: 'secwrap' }, tog, body);
}
function bulkSure(ch, G, box, bookId, b, c, idx) {
  const lemmas = Object.entries(ch.words).filter(([l, e]) => e.g === G.key && S.words.get(l)?.s !== 'S').map(([l]) => l);
  const m = modal([h('h2', {}, `Mark ${lemmas.length} ${G.label} words as Sure?`),
    h('div', { style: 'display:flex;gap:10px;justify-content:flex-end' }, h('button', { onclick: () => m.remove() }, 'Cancel'),
      h('button', { class: 'primary', onclick: () => { m.remove(); setStatus(lemmas, 'S', `${c.t} ${G.label} all Sure`); toast(`${lemmas.length} words marked Sure`, { label: 'Undo', fn: undoLast }); render(); } }, 'Mark all Sure'))]);
}

// ---------- study ----------
// how often each word occurs in the whole book (orders the Learn list); rebuilt from the chapters if the file is missing
async function bookCounts(bookId) {
  const b = S.books.get(bookId);
  if (b.counts && countsCache.has(b.counts)) return countsCache.get(b.counts);
  try { const c = await getChapter(b.counts); countsCache.set(b.counts, c); return c; } catch (e) { /* missing on this device: rebuild */ }
  const counts = {};
  for (const c of b.chapters || []) {
    try { const ch = await getChapter(c.asset); for (const [l, e] of Object.entries(ch.words || {})) counts[l] = (counts[l] || 0) + (e.c || 0); } catch (e) { /* skip */ }
  }
  try { const id = await putJson(counts); b.counts = id; queueWrite(bookId, { counts: id }); countsCache.set(id, counts); } catch (e) { /* keep in memory only */ }
  return counts;
}
async function startStudy(bookId, chIdx, gKey, sec) {
  const b = S.books.get(bookId);
  const c = b.chapters[chIdx];
  const [ch, counts] = await Promise.all([unitData(b, chIdx, sec), bookCounts(bookId)]);
  const minC = settings().minCount;
  const items = Object.entries(ch.words)
    .filter(([l, e]) => e.g === gKey && !S.words.get(l)?.s && e.c >= minC)
    .sort((x, y) => (counts[y[0]] || 0) - (counts[x[0]] || 0) || y[1].c - x[1].c)
    .map(([l]) => l);
  S.view = { name: 'study', bookId, chIdx, sec, gKey, ch, counts, items, i: 0, history: [], done: 0, title: `${c.t}${sec != null && c.secs?.[sec] ? ' · ' + c.secs[sec].t : ''} · ${GROUPS.find((g) => g.key === gKey).label}` };
  startTick();
  render();
  window.scrollTo(0, 0);
}
function studyAfterUndo(u) {
  const v = S.view;
  // step back to the undone word when it is the previous one
  if (v.history.length && u.changes.some((c) => c.lemma === v.items[v.history[v.history.length - 1]])) v.i = v.history.pop();
  render();
}
let timerEl, timerInt;
function renderStudy() {
  const v = S.view;
  clearInterval(timerInt);
  timerEl = h('span', { class: 'timer small mute', title: 'Time today' }, fmtTime(todaySecs()));
  timerInt = setInterval(() => { if (timerEl.isConnected) timerEl.textContent = fmtTime(todaySecs()); else clearInterval(timerInt); }, 1000);
  const back = () => go({ name: 'book', id: v.bookId });
  const prevBtn = iconBtn(ICON_UNDO, 'Undo', () => { if (S.undo.length) undoLast(); else if (v.history.length) { v.i = v.history.pop(); render(); } }, { disabled: !S.undo.length && !v.history.length });
  const total = v.items.length;
  const cnt = v.i < total ? h('span', { class: 'small mute topcnt' }, `${v.i + 1} / ${total}`) : null;
  const tb = topBar(v.title, back, h('span', { style: 'display:flex;gap:10px;align-items:center' }, cnt, timerEl, prevBtn), false);
  tb.classList.add('withprog');
  tb.append(h('div', { class: 'topprog', 'aria-hidden': 'true' }, h('i', { style: `width:${total ? (100 * Math.min(v.i, total)) / total : 0}%` })));
  $app.append(tb);
  const wrap = h('div', { class: 'wrap fixed', style: 'padding-top:4px' });
  $app.append(wrap);
  fitFixed(wrap);
  if (v.i >= total) {
    stopTick(); flushTime();
    wrap.append(h('div', { class: 'center' }, h('div', { style: 'font:700 40px/1 Raleway,sans-serif;letter-spacing:-.02em' }, 'Done'), h('p', { class: 'mute' }, `${total} words`),
      h('div', { style: 'display:flex;gap:10px' }, h('button', { onclick: () => { v.i = 0; v.history = []; startTick(); render(); } }, 'Again'), h('button', { class: 'primary', onclick: back }, 'Back to book'))));
    return;
  }
  const lemma = v.items[v.i];
  const e = v.ch.words[lemma];
  const lx = S.lex?.[lemma] || {};
  const st = S.words.get(lemma)?.s;
  const G = GROUPS.find((g) => g.key === e.g);
  const sentence = e.ex[0] || '';

  // head: word, ipa, pills
  const head = h('div', { class: 'panel head' }, ...wordHead(lemma, lx,
    h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px' },
      h('span', { class: `pill lv hdr lv${e.g}` }, (e.lv || 'Off-list') + (lx.est ? ' EST' : '')),
      st === 'L' ? h('span', { class: 'pill' }, 'Seen') : h('span', { class: 'pill' }, 'NEW'),
      h('span', { class: 'pill' }, `${e.c}× chapter · ${v.counts[lemma] || e.c}× book`)),
    h('div', { class: 'small mute', style: 'margin-top:8px' }, 'Forms: ' + Object.keys(e.f).join(', '))));

  // sentences
  const forms = Object.keys(e.f);
  const markSentence = (s) => {
    const out = []; let last = 0;
    for (const w of wordsOf(s, LANG)) {
      if (forms.includes(w.t.toLowerCase().replace(/’/g, "'"))) { out.push(s.slice(last, w.start), h('mark', {}, w.t)); last = w.start + w.t.length; }
    }
    out.push(s.slice(last));
    return out;
  };

  // dictionaries
  const ctx = { sentence, pos: lx.p?.[0] || e.pos, level: e.lv };

  const actions = h('div', { class: 'actions dock split' },
    h('button', { onclick: () => answer('S') }, 'SURE'),
    h('button', { class: 'primary', onclick: () => answer('L') }, 'STUDY'));

  wrap.classList.add('lkable');
  wrap.append(wordColumns(head, lemma, lx, { ...ctx, helpLang: settings().helpLang }), actions);

  setTimeout(() => autoPlay(lemma), 150);
  // warm the next word's definition
  const nxt = v.items[v.i + 1];
  if (nxt && settings().autoFr && aiConsented() && true) {
    const ne = v.ch.words[nxt];
    // only when the built-in dictionary has nothing for it (otherwise the AI text is never shown)
    getWikt(nxt).then((r) => { if (r?.d?.length) return; askAI('fr', nxt, { sentence: ne.ex[0] || '', pos: S.lex?.[nxt]?.p?.[0] || ne.pos, level: ne.lv }).catch(() => {}); }).catch(() => {});
  }
}
// study + word pages on wide screens: page itself doesn't scroll, each column scrolls on its own
function fitFixed(wrap) {
  // layout offsets, not the on-screen box: the page may still be scaled by its opening animation
  const fit = () => { if (!wrap.isConnected) { removeEventListener('resize', fit); return; } let y = 0; for (let el = wrap; el; el = el.offsetParent) y += el.offsetTop; wrap.style.height = Math.max(320, innerHeight - y) + 'px'; };
  requestAnimationFrame(fit); setTimeout(fit, 450);
  addEventListener('resize', fit);
}
function aiSlot(body, kind, lemma, ctx, btnLabel) {
  if (settings().autoFr && aiConsented()) { fillAI(body, kind, lemma, ctx); return; }
  aiGet(lemma).then((c) => {
    if (c[kind]) { body.dataset.loaded = '1'; showAI(body, kind, c[kind]); }
    else body.replaceChildren(h('button', { class: 'small', onclick: () => fillAI(body, kind, lemma, ctx) }, btnLabel));
  });
}
const autoExN = () => { const st = settings(); return st.autoExN ?? (st.autoSpeakEx ? 1 : 0); };
function autoPlay(lemma) {
  const st = settings(), n = autoExN();
  if (!st.autoSpeak && !n) return;
  if (!n) return speak(lemma);
  exampleTexts(lemma).then((ex) => speakSeq(st.autoSpeak ? lemma : null, ex.slice(0, n)));
}
// ---------- example sentences (Tatoeba, prebuilt shards in data/fr/ex) ----------
const exCache = new Map();
async function getExamples(w) {
  const k = wiktShard(w);
  if (!exCache.has(k)) exCache.set(k, fetch(`data/${LANG}/ex/${k}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  const sh = await exCache.get(k);
  return sh[w] || null;
}
function markLemma(s, lemma) {
  const out = []; let last = 0;
  for (const w of wordsOf(s, LANG)) {
    const hit = S.forms ? lookup(w.t, S.forms) : null;
    if ((hit?.lemma || w.t.toLowerCase()) === lemma) { out.push(s.slice(last, w.start), h('mark', {}, w.t)); last = w.start + w.t.length; }
  }
  out.push(s.slice(last));
  return out;
}
function exampleRow(fr, en, zh, lemma) {
  return h('div', { class: 'exrow' },
    h('p', { class: 'sent', lang: LANG }, h('span', { class: 'say', onclick: () => speak(fr, 'sent') }, markLemma(fr, lemma))),
    (() => { const st = settings(); const t = [st.exEn !== false ? en : '', st.exZh !== false ? zh : ''].filter(Boolean); return t.length ? h('p', { class: 'extr small mute' }, t.join('  ·  ')) : null; })());
}
// ---------- irregular verb conjugation (data/fr/conj.json) ----------
let conjP = null;
const getConj = (w) => (conjP = conjP || fetch(`data/${LANG}/conj.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({}))).then((d) => d[w] || null);
const TENSES = {
  fr: [['pres', 'Présent'], ['pc', 'Passé composé'], ['imp', 'Imparfait'], ['fut', 'Futur'], ['ps', 'Passé simple'], ['cond', 'Conditionnel'], ['subj', 'Subjonctif']],
  it: [['pres', 'Presente'], ['pc', 'Passato prossimo'], ['imp', 'Imperfetto'], ['fut', 'Futuro'], ['ps', 'Passato remoto'], ['cond', 'Condizionale'], ['subj', 'Congiuntivo']],
};
const AUX = {
  avoir: ['ai', 'as', 'a', 'avons', 'avez', 'ont'], 'être': ['suis', 'es', 'est', 'sommes', 'êtes', 'sont'],
  avere: ['ho', 'hai', 'ha', 'abbiamo', 'avete', 'hanno'], essere: ['sono', 'sei', 'è', 'siamo', 'siete', 'sono'],
};
function conjBlock(lemma) {
  const box = h('div', { class: 'lksec conj', hidden: true });
  const L = LANG;
  getConj(lemma).then((c) => {
    if (!c || L !== LANG) return;
    box.hidden = false;
    if (L === 'en') {
      const rows = [['Past', c.past], ['Past participle', c.pp], ['3rd person', c.s3], ['-ing', c.ing]].filter((r) => r[1]);
      const grid = h('div', { class: 'cgrid en', lang: 'en' }, rows.map(([k, v]) => h('div', { class: 'cf' }, h('span', { class: 'cp' }, k + ' '), h('b', {}, v))));
      const extra = c.pres ? h('div', { class: 'cgrid', lang: 'en' }, ['I', 'you', 'he/she', 'we', 'you', 'they'].map((p, i) => h('div', { class: 'cf' }, h('span', { class: 'cp' }, p + ' '), h('b', {}, `${c.pres[i]} · ${c.pt[i]}`)))) : null;
      box.append(...[h('div', { class: 'lbl' }, 'Irregular verb'), grid, extra].filter(Boolean));
      return;
    }
    const PR = L === 'it' ? ['io', 'tu', 'lui', 'noi', 'voi', 'loro'] : ['je', 'tu', 'il', 'nous', 'vous', 'ils'];
    const pron = (i, f) => (L === 'fr' && i === 0 && /^[aeiouyhâéèêîôœ]/i.test(f) ? "j'" : PR[i] + ' ');
    const ppOf = (i) => (L === 'it' && c.aux === 'essere' && i >= 3 ? c.pp.replace(/o$/, 'i') : c.pp);
    const forms = (k) => (k === 'pc' ? (AUX[c.aux] || AUX[L === 'it' ? 'avere' : 'avoir']).map((a, i) => `${a} ${ppOf(i)}`) : c[k]);
    const avail = TENSES[L].filter(([k]) => (k === 'pc' ? c.pp : c[k]));
    let cur = avail[0][0];
    const tabs = h('div', { class: 'ctabs' });
    const grid = h('div', { class: 'cgrid', lang: L });
    const draw = () => {
      tabs.replaceChildren(...avail.map(([k, n]) => h('button', { class: 'ctab' + (k === cur ? ' on' : ''), onclick: () => { cur = k; draw(); } }, n)));
      const subj = cur === 'subj';
      const sp = (i) => (!subj ? '' : L === 'it' ? 'che ' : i === 2 || i === 5 ? "qu'" : 'que ');
      grid.replaceChildren(...forms(cur).map((f, i) => h('div', { class: 'cf' }, h('span', { class: 'cp' }, sp(i) + (f === '-' ? '' : pron(i, f))), h('b', {}, f))));
    };
    draw();
    box.append(h('div', { class: 'lbl' }, 'Conjugation'), h('div', { class: 'cmeta small' }, h('span', {}, `${c.aux} + ${c.pp}`), c.gp ? h('span', {}, c.gp) : null), tabs, grid);
  });
  return box;
}
// ---------- built-in Wiktionnaire (prebuilt shards in data/fr/wikt) ----------
const wiktCache = new Map();
function wiktShard(w) {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(w)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
  return String(h % 64).padStart(2, '0');
}
async function getWikt(w) {
  const k = wiktShard(w);
  if (!wiktCache.has(k)) wiktCache.set(k, fetch(`data/${LANG}/wikt/${k}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  const sh = await wiktCache.get(k);
  return sh[w] || null;
}
const deacc = (x) => x.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function cognate(fr, other) {
  const a = deacc(fr), b = deacc(other);
  if (a.length < 3 || b.length < 3) return a === b;
  let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
  if (p >= 4 || (p >= 3 && Math.min(a.length, b.length) <= 5)) return true;
  // edit distance ratio
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length] / Math.max(a.length, b.length) <= 0.4;
}
const AFFIX = {
  fr: { pre: ['anti', 'contre', 'entre', 'sur', 'sous', 'super', 'trans', 'inter', 'pré', 'pro', 'dé', 'dés', 'mé', 'mal', 'mis', 're', 'ré', 'in', 'im', 'il', 'ir', 'en', 'em', 'co', 'con', 'com', 'para', 'auto'],
    suf: ['issement', 'ement', 'ment', 'ation', 'ition', 'tion', 'sion', 'eur', 'euse', 'rice', 'able', 'ible', 'ité', 'age', 'esse', 'ier', 'ière', 'iste', 'isme', 'ette', 'oir', 'oire', 'ure', 'ance', 'ence', 'eux', 'if', 'ive', 'al', 'elle', 'ique', 'ifier', 'iser'],
    stem: (st) => [st, st + 'e', st + 'er', st + 'ir', st + 're'] },
  it: { pre: ['anti', 'contro', 'sopra', 'sotto', 'super', 'tras', 'inter', 'pre', 'pro', 'dis', 'ri', 'in', 'im', 'il', 'ir', 'con', 'com', 'co', 'auto', 'para', 's'],
    suf: ['mento', 'zione', 'sione', 'tore', 'trice', 'bile', 'ità', 'aggio', 'ezza', 'iere', 'ista', 'ismo', 'etto', 'etta', 'ino', 'ina', 'oso', 'osa', 'ale', 'ico', 'izzare', 'ificare', 'mente', 'ante', 'ente', 'anza', 'enza'],
    stem: (st) => [st, st + 'o', st + 'a', st + 'e', st + 'are', st + 'ere', st + 'ire'] },
  en: { pre: ['anti', 'counter', 'over', 'under', 'super', 'trans', 'inter', 'pre', 'pro', 'dis', 'mis', 're', 'un', 'in', 'im', 'il', 'ir', 'non', 'co', 'auto', 'sub', 'out'],
    suf: ['ness', 'ment', 'ation', 'tion', 'sion', 'able', 'ible', 'ity', 'ful', 'less', 'ish', 'ist', 'ism', 'ly', 'ous', 'ive', 'al', 'ize', 'ify', 'ship', 'hood', 'er', 'or'],
    stem: (st) => [st, st + 'e', st.endsWith('i') ? st.slice(0, -1) + 'y' : st] },
};
function affixSplit(w) {
  const L = S.lex || {}, A = AFFIX[LANG];
  for (const p of [...A.pre].sort((x, y) => y.length - x.length)) {
    if (w.startsWith(p) && w.length - p.length >= 4) { const rest = w.slice(p.length); if (L[rest]) return [p + '-', rest]; }
  }
  for (const sx of [...A.suf].sort((x, y) => y.length - x.length)) {
    if (w.endsWith(sx) && w.length - sx.length >= 3) {
      const stem = w.slice(0, -sx.length);
      for (const c of A.stem(stem)) if (L[c] && c !== w && c.length >= 3 && (L[c].r || 1e9) < 25000) return [c, '-' + sx];
    }
  }
  return null;
}
function dictBlock(lemma, lx, ctx) {
  const box = h('div', { class: 'ai frdef' }, h('span', { class: 'mute' }, '…'));
  const tabs = h('div', { class: 'tabs' });
  const { on, seq } = dictCfg();
  const DL = dictList();
  const ext = seq.map((k) => DL.find(([x]) => x === k)).filter((d) => d && d[0] !== 'wikt' && on.includes(d[0])).slice(0, 1);
  const wiktOn = on.includes('wikt');
  const showWikt = (r) => {
    if (!r?.d?.length) return false;
    box.replaceChildren(...r.d.slice(0, 3).map(([pos, gl]) => h('div', { class: 'sense' }, h('div', { class: 'pos' }, pos), h('ol', {}, gl.map((g) => h('li', {}, g))))));
    if (r.ex && r.ex.length <= 160) box.append(h('p', { class: 'wex', lang: LANG }, r.ex));
    return true;
  };
  let cur = 'wikt';
  const bWikt = h('button', { class: 'tab on', onclick: () => { cur = 'wikt'; sel(); getWikt(lemma).then((r) => { if (cur === 'wikt' && !showWikt(r)) box.replaceChildren(h('span', { class: 'mute' }, '—')); }); } }, DL[0][1]);
  const bAI = h('button', { class: 'tab', onclick: () => { cur = 'ai'; sel(); box.replaceChildren(); aiSlot(box, 'fr', lemma, ctx, 'Generate'); } }, 'AI');
  const sel = () => { bWikt.classList.toggle('on', cur === 'wikt'); bAI.classList.toggle('on', cur === 'ai'); };
  if (!wiktOn) { cur = 'ai'; bWikt.hidden = true; }
  tabs.append(bWikt, bAI, ...ext.map(([, name, url]) => h('a', { class: 'tab ext', href: url(lemma), target: '_blank', rel: 'noopener noreferrer' }, name + ' ↗')));
  if (!wiktOn) { sel(); box.replaceChildren(); aiSlot(box, 'fr', lemma, ctx, 'Generate'); }
  else getWikt(lemma).then((r) => { if (cur !== 'wikt') return; if (!showWikt(r)) { cur = 'ai'; sel(); box.replaceChildren(); aiSlot(box, 'fr', lemma, ctx, 'Generate'); } });
  const enBody = h('div', { class: 'dictbody', hidden: true }, lx.en?.length ? h('ol', {}, lx.en.map(([p, g]) => h('li', {}, h('span', { class: 'mute small' }, p + ' '), g))) : h('span', { class: 'mute' }, '—'));
  const zhBody = h('div', { class: 'dictbody ai', hidden: true });
  const tog = (label, body, onOpen) => {
    const b = h('button', { class: 'link', 'aria-expanded': 'false', onclick: () => {
      body.hidden = !body.hidden; b.setAttribute('aria-expanded', String(!body.hidden)); b.textContent = label + (body.hidden ? ' +' : ' –');
      if (!body.hidden && onOpen) onOpen();
    } }, label + ' +');
    return b;
  };
  const openZh = () => {
    if (zhBody.dataset.loaded) return;
    zhBody.dataset.loaded = '1';
    getWikt(lemma).then((r) => {
      if (r?.zh?.length) { zhBody.replaceChildren(h('div', {}, r.zh.join('；')), h('button', { class: 'link', onclick: (ev) => { ev.target.remove(); const more = h('div', { class: 'ai' }); zhBody.append(more); fillAI(more, 'zh', lemma, ctx); } }, 'AI +')); }
      else { delete zhBody.dataset.loaded; fillAI(zhBody, 'zh', lemma, ctx); }
    });
  };
  const dst = settings(), showEn = LANG !== 'en' && (dst.dictEn ?? dst.enzh) !== false, showZh = (dst.dictZh ?? dst.enzh) !== false;
  const links = showEn || showZh ? h('div', { class: 'links' }, showEn ? tog('EN', enBody) : null, showZh ? tog('ZH', zhBody, openZh) : null) : null;
  return h('div', {}, tabs, box, links, enBody, zhBody);
}
function showAI(body, kind, text) {
  body.classList.remove('mute');
  if (kind !== 'm4') { body.textContent = text; body.style.whiteSpace = kind === 'mr' ? 'pre-line' : ''; return; }
  const labels = ['EN · IT', 'Family · affixes', 'Etymology', 'Memory · AI'];
  const lines = text.split(/\n+/).map((l) => l.trim()).filter(Boolean).slice(0, 4);
  body.replaceChildren(...lines.map((l, i) => h('div', { class: 'memrow' }, h('span', { class: 'lbl' }, labels[i] || ''), h('span', {}, l.replace(/^[^:：]{1,14}[:：]\s*/, '')))));
}
async function fillAI(body, kind, lemma, ctx) {
  body.dataset.loaded = '1';
  body.classList.add('mute');
  body.textContent = '…';
  try {
    const t = await askAI(kind, lemma, ctx);
    if (S.view.name === 'study' && S.view.items[S.view.i] !== lemma) return;
    if (t) showAI(body, kind, t); else { body.classList.remove('mute'); body.textContent = '—'; }
  } catch (e) {
    delete body.dataset.loaded;
    const msg = e?.code === 'rate_limited' ? 'Too many AI calls. Try again shortly.' : e?.code === 'not_granted' ? 'AI not allowed.' : 'AI unavailable.';
    body.replaceChildren(h('span', { class: 'err small' }, msg + ' '), h('button', { onclick: () => fillAI(body, kind, lemma, ctx) }, 'Retry'));
  }
}
function answer(s) {
  const v = S.view;
  const lemma = v.items[v.i];
  setStatus([lemma], s, `${lemma} → ${s === 'S' ? 'Sure' : 'Studying'}`, { [lemma]: v.ch.words[lemma]?.ex?.[0] });
  if (s === 'L' && S.words.get(lemma)?.s === 'L') {
    // already studying: count a review touch without a status change
  }
  v.history.push(v.i);
  v.i++;
  render();
  window.scrollTo(0, 0);
}
document.addEventListener('keydown', (e) => {
  if (S.view.name !== 'study' || e.target.closest?.('input,select,textarea')) return;
  // SURE sits left, STUDY right: the arrow keys follow the buttons
  if (e.key === 'ArrowRight' || e.key === '1' || e.key === 'Enter') { e.preventDefault(); answer('L'); }
  else if (e.key === 'ArrowLeft' || e.key === '2') { e.preventDefault(); answer('S'); }
  else if (e.key === 'Backspace' && S.view.history.length) { e.preventDefault(); S.view.i = S.view.history.pop(); render(); }
  else if ((e.metaKey || e.ctrlKey) && e.key === 'z') { e.preventDefault(); undoLast(); }
});

// word page and reader lookup panel: ← SURE, → STUDY (same sides as the buttons)
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('input,select,textarea') || document.querySelector('.modal') || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  const bar = document.querySelector('aside.lookup .lkact') || (S.view.name === 'word' ? document.querySelector('.actions.dock.split') : null);
  if (!bar) return;
  const b = bar.querySelectorAll('button')[e.key === 'ArrowLeft' ? 0 : 1];
  if (!b) return;
  e.preventDefault(); e.stopImmediatePropagation(); b.click();
}, true);

// ---------- settings ----------
function openSettings() { if (S.view.name !== 'settings') go({ name: 'settings', prev: S.view }); }
function renderSettings() {
  const v = S.view, st = settings();
  $app.append(topBar('Settings', () => { const p = v.prev && v.prev.name !== 'settings' ? v.prev : { name: 'home' }; go(p); }));
  const sw = (checked, onchange, disabled) => { const cb = h('input', { type: 'checkbox', class: 'sw', disabled: !!disabled, onchange: () => onchange(cb.checked) }); cb.checked = !!checked; return cb; };
  const row = (label, ctl, sub) => h(ctl?.tagName === 'INPUT' ? 'label' : 'div', { class: 'setrow' }, h('span', {}, label, sub ? h('span', { class: 'small mute' }, ' ' + sub) : null), ctl);
  const stepper = (key, step, min, max, fmt) => {
    const val = h('b', { class: 'stv' }, fmt ? fmt(st[key]) : String(st[key]));
    const set = (d) => { const x = Math.min(max, Math.max(min, Math.round(((settings()[key] || 0) + d) * 100) / 100)); saveSettings({ [key]: x }); val.textContent = fmt ? fmt(x) : String(x); };
    return h('span', { class: 'stepper' }, h('button', { 'aria-label': 'Less', onclick: (e) => { e.preventDefault(); set(-step); } }, '−'), val, h('button', { 'aria-label': 'More', onclick: (e) => { e.preventDefault(); set(step); } }, '+'));
  };
  const sec = (title, ...rows) => h('section', { class: 'setsec' }, h('div', { class: 'lbl' }, title), ...rows);
  // languages
  const langs = { ...DEFAULT_SETTINGS.langs, ...(st.langs || {}) };
  const langRows = Object.keys(LANGS).map((k) => row(LANGS[k].native, sw(langs[k], (on) => {
    const cur = { ...DEFAULT_SETTINGS.langs, ...(settings().langs || {}), [k]: on };
    if (!Object.values(cur).some(Boolean)) { render(); return; }
    saveSettings({ langs: cur });
    if (!on && k === LANG) setLang(enabledLangs()[0]);
    render();
  })));
  // dictionaries per language (drag to reorder)
  const dictSection = (l) => {
    const dictBox = h('div', { class: 'dlist' });
    const DL = l === 'fr' ? DICT_LINKS : DICTS[l];
    const drawDicts = () => {
      const { seq: seq0, on: on0 } = dictCfg(l);
      const seq = [...seq0];
      for (const [k] of DL) if (!seq.includes(k)) seq.push(k);
      const on = new Set(on0);
      dictBox.replaceChildren(...seq.map((k) => {
        const name = DL.find(([x]) => x === k)?.[1] || k;
        const handle = h('span', { class: 'grip', 'aria-label': 'Drag to reorder', role: 'button' }, '⋮⋮');
        const r = h('div', { class: 'drow', 'data-k': k }, handle, h('span', { class: 'dname' }, name), h('span', { class: 'small mute dkind' }, k === 'wikt' ? 'Built in' : 'Link'),
          sw(on.has(k), (x) => { const cur = new Set(dictCfg(l).on); x ? cur.add(k) : cur.delete(k); saveDictCfg(l, seq, seq.filter((y) => cur.has(y))); }));
        handle.addEventListener('pointerdown', (e) => startDrag(e, r));
        return r;
      }));
    };
    const startDrag = (e, r) => {
      e.preventDefault();
      const rows = [...dictBox.children];
      const y0 = e.clientY;
      r.classList.add('drag');
      try { r.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      const move = (ev) => { r.style.transform = `translateY(${ev.clientY - y0}px)`; };
      const up = () => {
        r.removeEventListener('pointermove', move); r.removeEventListener('pointerup', up); r.removeEventListener('pointercancel', up);
        const mid = r.getBoundingClientRect().top + r.offsetHeight / 2;
        r.style.transform = ''; r.classList.remove('drag');
        const others = rows.filter((o) => o !== r);
        let idx = others.findIndex((o) => { const b = o.getBoundingClientRect(); return mid < b.top + b.height / 2; });
        if (idx < 0) idx = others.length;
        const seq = others.map((o) => o.dataset.k); seq.splice(idx, 0, r.dataset.k);
        saveDictCfg(l, seq, seq.filter((k) => dictCfg(l).on.includes(k)));
        drawDicts();
      };
      r.addEventListener('pointermove', move); r.addEventListener('pointerup', up); r.addEventListener('pointercancel', up);
    };
    drawDicts();
    const open = !!S.dictOpen?.[l];
    const body = h('div', { hidden: !open }, dictBox);
    const head = h('button', { class: 'lbl sechead', 'aria-expanded': String(open), onclick: () => { S.dictOpen = { ...(S.dictOpen || {}), [l]: body.hidden }; body.hidden = !body.hidden; head.setAttribute('aria-expanded', String(!body.hidden)); } }, 'Dictionaries · ' + LANGS[l].native);
    return h('section', { class: 'setsec' }, head, body);
  };
  loadVoices();
  // data
  const exportData = () => ({ app: 'VocabApp', version: 2, exported: new Date().toISOString(), words: Object.fromEntries(S.wordsBy.fr), wordsBy: Object.fromEntries(Object.entries(S.wordsBy).map(([l, m]) => [l, Object.fromEntries(m)])), books: Object.fromEntries(S.books), notes: Object.fromEntries(S.notes || new Map()), profile: S.profile });
  const expBtn = h('button', { onclick: async () => {
    const txt = JSON.stringify(exportData());
    let copied = false;
    try { await Promise.race([navigator.clipboard.writeText(txt), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1200))]); copied = true; } catch (e) { /* fall back to the text box */ }
    const ta = h('textarea', { class: 'search', rows: 8, readonly: true, style: 'width:100%;font:12px/1.4 ui-monospace,monospace' }); ta.value = txt;
    const m = modal([h('h2', {}, copied ? 'Copied' : 'Export'), ta, h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px' },
      h('a', { class: 'btnlink', href: URL.createObjectURL(new Blob([txt], { type: 'application/json' })), download: `vocabapp-${today()}.json` }, 'Save file'),
      h('button', { class: 'primary', onclick: () => m.remove() }, 'Done'))]);
    setTimeout(() => ta.select(), 50);
  } }, 'Export');
  const impBtn = h('button', { onclick: () => {
    const ta = h('textarea', { class: 'search', rows: 8, style: 'width:100%;font:12px/1.4 ui-monospace,monospace', placeholder: '{ "app": "VocabApp", … }' });
    const fi = h('input', { type: 'file', accept: '.json,application/json', onchange: async () => { const f = fi.files[0]; if (f) ta.value = await f.text(); } });
    const msg = h('p', { class: 'err small' });
    const m = modal([h('h2', {}, 'Import'), fi, ta, msg, h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px' },
      h('button', { onclick: () => m.remove() }, 'Cancel'),
      h('button', { class: 'primary', onclick: () => {
        let d; try { d = JSON.parse(ta.value); } catch (e) { msg.textContent = 'Invalid JSON'; return; }
        if (!d || d.app !== 'VocabApp' || typeof d.words !== 'object') { msg.textContent = 'Not a VocabApp backup'; return; }
        let total = 0;
        const byLang = d.wordsBy && typeof d.wordsBy === 'object' ? d.wordsBy : { fr: d.words };
        const keepL = LANG;
        for (const [l, ws] of Object.entries(byLang)) {
          if (!S.wordsBy[l] || !ws) continue;
          LANG = l;
          const list = [];
          for (const [lemma, e] of Object.entries(ws)) { if (!e || !e.s) continue; const cur = S.words.get(lemma); if (!cur || (e.u || 0) > (cur.u || 0)) list.push({ lemma, next: e }); }
          if (list.length) applyWords(list, `Import ${list.length} words`);
          total += list.length;
        }
        LANG = keepL;
        const list = { length: total };
        if (d.profile?.settings) saveSettings(d.profile.settings);
        for (const [bid, items] of Object.entries(d.notes || {})) if (S.books.has(bid) && Array.isArray(items)) { const have = new Set(notesOf(bid).map((n) => n.id)); saveNotes(bid, notesOf(bid).concat(items.filter((n) => !have.has(n.id)))); }
        m.remove(); toast(`${list.length} words imported`); render();
      } }, 'Import'))]);
  } }, 'Import');
  // ---- standalone build: account / sync, API key, full backup ----
  const VA = window.VA || null;
  const accountSec = (() => {
    if (!VA) return null;
    const sy = VA.sync;
    if (!sy.configured()) return sec('Account', row('Cloud sync', h('span', { class: 'small mute' }, 'Not set up')));
    if (!sy.signedIn()) {
      const em = h('input', { type: 'email', class: 'search', placeholder: 'Email', autocomplete: 'username', style: 'max-width:260px' });
      const pw = h('input', { type: 'password', class: 'search', placeholder: 'Password', autocomplete: 'current-password', style: 'max-width:260px' });
      const msg = h('span', { class: 'small err' });
      const btn = h('button', { class: 'primary', onclick: async () => {
        btn.disabled = true; msg.textContent = '';
        try { await sy.signIn(em.value.trim(), pw.value); render(); } catch (e) { msg.textContent = e.message || String(e); btn.disabled = false; }
      } }, 'Sign in');
      return sec('Account', h('div', { class: 'setrow', style: 'flex-wrap:wrap;gap:8px' }, em, pw, btn), msg);
    }
    const stEl = h('span', { class: 'small mute' });
    const showSt = (x) => { if (!stEl.isConnected && x) return; const t = x || sy.status(); stEl.textContent = t.state === 'ok' ? `Synced ${new Date(t.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : t.state === 'syncing' ? 'Syncing…' : t.state === 'error' ? 'Error: ' + t.error : t.state === 'offline' ? 'Offline' : t.state; };
    showSt(); sy.onStatus(showSt);
    return sec('Account',
      row(sy.email(), stEl),
      h('div', { class: 'setrow' }, h('span', {}, 'Cloud sync'), h('span', { style: 'display:flex;gap:8px' },
        h('button', { onclick: () => sy.run() }, 'Sync now'),
        h('button', { onclick: async () => { await sy.signOut(); render(); } }, 'Sign out'))));
  })();
  const aiRows = (() => {
    if (!VA?.ai) return [];
    const ai = VA.ai, p = ai.provider(), P = ai.providers[p];
    const provSel = h('select', { onchange: () => { ai.setProvider(provSel.value); render(); } },
      Object.entries(ai.providers).map(([k, v]) => { const o = h('option', { value: k }, v.label); if (k === p) o.selected = true; return o; }));
    const has = !!ai.key(p);
    const inp = h('input', { type: 'password', class: 'search', placeholder: has ? '•••••••• saved' : P.hint, autocomplete: 'off', style: 'max-width:240px' });
    const keyRow = h('div', { class: 'setrow', style: 'flex-wrap:wrap;gap:8px' }, h('span', {}, 'API key'), h('span', { style: 'display:flex;gap:8px;align-items:center' }, inp,
      h('button', { onclick: () => { if (!inp.value.trim()) return; ai.setKey(p, inp.value); toast('Key saved on this device'); initTts(); render(); } }, 'Save'),
      has ? h('button', { onclick: () => { ai.setKey(p, ''); render(); } }, 'Remove') : null));
    const rows = [row('Provider', provSel)];
    if (p === 'compat') {
      const b = h('input', { class: 'search', placeholder: 'https://…/v1', value: ai.base('compat'), autocomplete: 'off', style: 'max-width:240px', onchange: () => ai.setBase(b.value) });
      rows.push(row('Address', b));
    }
    rows.push(keyRow);
    // model: free text with suggestions; "Load" asks the service which models this key can use
    const dl = h('datalist', { id: 'aimodels' });
    const fill = (ids) => { dl.replaceChildren(...ids.map((id) => h('option', { value: id }))); };
    if (p === 'anthropic') fill(['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5']);
    const mi = h('input', { class: 'search', value: ai.model(p), list: 'aimodels', autocomplete: 'off', style: 'max-width:200px', onchange: () => ai.setModel(p, mi.value) });
    const load = p === 'anthropic' ? null : h('button', { onclick: async () => {
      try {
        if (inp.value.trim()) { ai.setKey(p, inp.value); inp.value = ''; inp.placeholder = '•••••••• saved'; }
        const ids = await ai.listModels(p); fill(ids);
        const cur = ai.model(p); if (cur && !ids.includes(cur)) ids.unshift(cur);
        const sel = h('select', { style: 'max-width:200px', onchange: () => { ai.setModel(p, sel.value); mi.value = sel.value; } }, ids.map((id) => { const o = h('option', { value: id }, id); if (id === cur) o.selected = true; return o; }));
        mi.replaceWith(sel);
      } catch (e) { toast(e.message || String(e)); }
    } }, 'Load');
    rows.push(h('div', { class: 'setrow', style: 'flex-wrap:wrap;gap:8px' }, h('span', {}, 'Model'), h('span', { style: 'display:flex;gap:8px;align-items:center' }, mi, dl, load)));
    rows.push(h('div', { class: 'setrow' }, h('span', {}, 'Test'), h('span', { style: 'display:flex;gap:8px;align-items:center' }, (() => {
      const out = h('span', { class: 'small' });
      return [out, h('button', { onclick: async () => { out.textContent = '…'; try { if (inp.value.trim()) { ai.setKey(p, inp.value); inp.value = ''; } const r = await window.claude.use('sample').then((f) => f('Reply with the single French word: bonjour')); out.textContent = (r.text || '').slice(0, 40) || '(empty)'; } catch (e) { out.textContent = e.message || String(e); } } }, 'Test')];
    })())));
    return rows;
  })();
  const fullRow = VA ? h('div', { class: 'setrow' }, h('span', {}, 'Full backup'), h('span', { style: 'display:flex;gap:8px' },
    h('button', { onclick: async () => {
      toast('Preparing…');
      const data = await VA.exportAll();
      const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), download: `vocabapp-full-${today()}.json` });
      document.body.append(a); a.click(); a.remove();
    } }, 'Save file'),
    h('button', { onclick: () => {
      const msg = h('p', { class: 'err small' });
      const ta = h('textarea', { class: 'search', rows: 6, style: 'width:100%;font:11px/1.3 ui-monospace,monospace', placeholder: '{ "app": "vocabapp", "kind": "full", … }' });
      const fi = h('input', { type: 'file', accept: '.json,application/json,text/plain', onchange: async () => { const f = fi.files[0]; if (f) ta.value = await f.text(); } });
      const run = async (txt) => {
        let d; try { d = JSON.parse(txt); } catch (e) { msg.textContent = 'Invalid backup text'; return; }
        try { msg.textContent = ''; const r = await VA.importAll(d); m.remove(); toast(`Restored ${r.docs} items, ${r.files} files`); setTimeout(() => location.reload(), 900); } catch (e) { msg.textContent = 'Restore failed: ' + (e.message || e); }
      };
      const m = modal([h('h2', {}, 'Restore'), fi, ta, msg, h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px;flex-wrap:wrap' },
        h('button', { onclick: () => m.remove() }, 'Cancel'),
        h('button', { onclick: async () => { try { ta.value = await navigator.clipboard.readText(); } catch (e) { msg.textContent = 'Paste into the box instead'; ta.focus(); } } }, 'Paste'),
        h('button', { class: 'primary', onclick: () => run(ta.value) }, 'Restore'))]);
    } }, 'Restore'))) : null;
  // --- word page: which sections, examples, poems ---
  const segPick = (key, opts, cur) => h('span', { class: 'seg', style: 'min-width:180px' }, opts.map(([val, t]) => h('button', { class: cur === val ? 'on' : '', onclick: (e) => { saveSettings({ [key]: val }); e.currentTarget.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === e.currentTarget)); } }, t)));
  const snap = (key, max, cur, labels, off = 0) => {
    const r = h('input', { type: 'range', min: 0, max, step: 1, value: cur });
    const ticks = h('div', { class: 'ticks' }, labels.map((t, i) => h('span', { class: i === +cur ? 'on' : '' }, t)));
    r.addEventListener('input', () => { [...ticks.children].forEach((x, i) => x.classList.toggle('on', i === +r.value)); });
    r.addEventListener('change', () => saveSettings({ [key]: +r.value + off }));
    return h('span', { class: 'snap' }, r, ticks);
  };
  const wsec = { ...(st.wsec || {}) };
  const secRows = WSECS.map(([k, name]) => row(name, sw(wsecOn(k), (x) => { const cur = { ...(settings().wsec || {}), [k]: x }; const patch = { wsec: cur }; if (k === 'mem') patch.memHints = x; saveSettings(patch); })));
  const TABS = [['general', 'General'], ['word', 'Word page'], ['audio', 'Audio'], ['dicts', 'Dictionaries'], ['ai', 'AI'], ['data', 'Account & data']];
  const tab = TABS.some(([k]) => k === v.tab) ? v.tab : 'general';
  const PANES = {
    general: () => [
      sec('Languages', ...langRows,
        row('Interface language', (() => { const s2 = h('select', { onchange: () => { saveSettings({ uiLang: s2.value }); applyUiLang(); } }, [['en', 'English'], ['fr', 'Français'], ['it', 'Italiano'], ['auto', 'Learning language']].map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.uiLang || 'en') === val) o.selected = true; return o; })); return s2; })())),
      sec('Home',
        row('Time charts', sw(st.homeCharts !== false, (on) => saveSettings({ homeCharts: on }))),
        row('Home order', (() => {
          const names = { words: 'Words', time: 'Time', books: 'Library', poems: 'Florilège' };
          const box = h('span', { class: 'ordlist' });
          const draw = () => { const o = homeOrder(); box.replaceChildren(...o.map((k, i) => h('span', { class: 'orditem' }, h('span', {}, names[k]),
            h('button', { class: 'ghost icon small', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { const n = o.slice(); [n[i - 1], n[i]] = [n[i], n[i - 1]]; saveSettings({ homeOrder: n }); draw(); } }, '↑'),
            h('button', { class: 'ghost icon small', 'aria-label': 'Move down', disabled: i === o.length - 1, onclick: () => { const n = o.slice(); [n[i + 1], n[i]] = [n[i], n[i + 1]]; saveSettings({ homeOrder: n }); draw(); } }, '↓')))); };
          draw(); return box;
        })()),
        row('Shelf rows', (() => { const s2 = h('select', { onchange: () => saveSettings({ shelfRows: +s2.value }) }, [[1, '1'], [2, '2']].map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.shelfRows === 1 ? 1 : 2) === val) o.selected = true; return o; })); return s2; })()),
        row('Shelf order', (() => { const s2 = h('select', { onchange: () => { saveSettings({ shelfOrder: s2.value }); } }, [['recent', 'Last opened'], ['added', 'Import order'], ['title', 'A–Z'], ['manual', 'Manual']].map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.shelfOrder || 'recent') === val) o.selected = true; return o; })); return s2; })())),
      sec('Notebook',
        row('Notebook side', segPick('nbSide', [['left', 'Left'], ['right', 'Right']], st.nbSide === 'left' ? 'left' : 'right')),
        row('New page for each chapter', sw(!!st.nbAutoPage, (x) => saveSettings({ nbAutoPage: x }))),
        row('Typing', sw(st.nbType !== false, (x) => saveSettings({ nbType: x })))),
      sec('Appearance',
      row('Theme', (() => { const s2 = h('select', { onchange: () => { saveSettings({ theme: s2.value }); applyTheme(); render(); } }, [['light', 'Day'], ['dark', 'Night'], ['auto', 'Follow system']].map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.theme || 'light') === val) o.selected = true; return o; })); return s2; })()),
      row('Page colour', (() => { const s2 = h('select', { onchange: () => saveSettings({ studyBg: s2.value }) }, [['white', 'White'], ['grey', 'Light grey'], ['paper', 'Paper'], ['night', 'Night']].map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.studyBg || 'white') === val) o.selected = true; return o; })); return s2; })()),

      (() => {
        const f = st.zhFont;
        const fi = h('input', { type: 'file', accept: '.ttf,.otf,.woff,.woff2,font/*', style: 'display:none', onchange: async () => {
          const file = fi.files[0]; fi.value = ''; if (!file) return;
          toast('Saving font…');
          try { const buf = await file.arrayBuffer(); await new FontFace('VA Zh test', buf).load(); const r = await S.assets.upload(new Blob([buf], { type: file.type || 'font/ttf' })); saveSettings({ zhFont: { id: r.id, name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) } }); await loadZhFont(); toast('Chinese font set'); render(); }
          catch (e) { toast('Not a usable font file'); }
        } });
        return h('div', { class: 'setrow' }, h('span', {}, 'Chinese font', h('span', { class: 'mute small', style: 'margin-left:10px' }, f?.name || 'Noto Serif SC')),
          h('span', { style: 'display:flex;gap:8px' }, fi, h('button', { onclick: () => fi.click() }, f ? 'Replace' : 'Upload'), f ? h('button', { onclick: () => { saveSettings({ zhFont: null }); S.zhFontId = null; toast('Using Noto Serif SC after reload'); render(); } }, 'Remove') : null));
      })(),
      ),
      sec('Learning',
      row('Reviews per day', stepper('revPerDay', 10, 0, 500)),
      row('Word lists include', stepper('minCount', 1, 1, 10, (x) => `≥ ${x}×`)))],
    word: () => [
      sec('Layout', layoutEditor()),
      sec('Examples',
        row('Examples shown', snap('exN', 4, exN() - 1, ['1', '2', '3', '4', '5'], 1)),
        row('Poem lines', snap('poemN', 3, Math.min(3, st.poemN ?? 2), ['0', '1', '2', '3'])),
        row('English translation', sw(st.exEn !== false, (x) => saveSettings({ exEn: x }))),
        row('Chinese translation', sw(st.exZh !== false, (x) => saveSettings({ exZh: x }))))],
    audio: () => [
      sec('Source',
        S.tts ? row('Words', segPick('wordAudio', [['ai', 'AI voice'], ['device', 'Device voice']], audioSrc('word'))) : row('Words', h('span', { class: 'small mute' }, 'Device voice')),
        S.tts ? row('Sentences', segPick('sentAudio', [['ai', 'AI voice'], ['device', 'Device voice']], audioSrc('sent'))) : row('Sentences', h('span', { class: 'small mute' }, 'Device voice'))),
      (() => {
        // read aloud in the reader: keep going or stop after the sentence; side buttons jump a sentence or a few seconds
        const secIn = h('input', { type: 'number', class: 'numin', min: 1, max: RA_SEC_MAX, step: 1, inputmode: 'numeric', value: raSec(), onchange: () => { const n = Math.max(1, Math.min(RA_SEC_MAX, Math.round(+secIn.value || 5))); secIn.value = n; saveSettings({ raSec: n }); } });
        const secRow = row('Seconds', h('span', { class: 'numwrap' }, secIn, h('span', { class: 'small mute' }, `s · max ${RA_SEC_MAX}`)));
        secRow.hidden = (st.raSkip || 'sent') !== 'sec';
        const skip = segPick('raSkip', [['sent', 'One sentence'], ['sec', 'Seconds']], st.raSkip || 'sent');
        skip.addEventListener('click', () => { secRow.hidden = settings().raSkip !== 'sec'; });
        return sec('Read aloud',
          row('Playback', segPick('raPlay', [['all', 'Continuous'], ['one', 'This sentence']], st.raPlay || 'all')),
          row('Back / forward buttons', skip), secRow,
          row('When I turn the page', segPick('raTurn', [['stop', 'Stop'], ['keep', 'Keep reading'], ['page', 'Read this page']], st.raTurn || 'keep')));
      })(),
      sec('Reading',
        row('Page turn sound', sw(!!st.turnSound, (x) => { saveSettings({ turnSound: x }); if (x) pageSound(true); }))),
      sec('Auto-play',
        row('Word', sw(st.autoSpeak, (x) => saveSettings({ autoSpeak: x }))),
        row('Example sentences', snap('autoExN', 3, autoExN(), ['0', '1', '2', 'All']))),
      window.VA?.ttsCache ? (() => {
        // AI voice clips kept on this device (auto-trimmed past 300 MB, least recently heard first)
        const fmt = (b) => (b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB');
        const size = h('span', { class: 'small mute' }, fmt(VA.ttsCache.size()));
        const btn = h('button', { onclick: () => { const m = modal([h('h2', {}, 'Clear voice cache?'), h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' }, h('button', { onclick: () => m.remove() }, 'Cancel'), h('button', { class: 'primary', onclick: async () => { m.remove(); await VA.ttsCache.clear(); size.textContent = fmt(0); toast('Voice cache cleared'); } }, 'Clear'))]); } }, 'Clear');
        return sec('Voice cache', row('Saved voice clips', h('span', { style: 'display:flex;gap:12px;align-items:center' }, size, btn)));
      })() : null,
      sec('Voices',
        S.tts ? row('AI voice', (() => { const s2 = h('select', { onchange: () => { saveSettings({ ttsVoice: s2.value }); } }, ttsVoices().map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.ttsVoice && st.ttsVoice !== 'device' ? st.ttsVoice : '') === val) o.selected = true; return o; })); return s2; })()) : null,
        S.tts?.provider === 'openai' ? (() => { const i = h('textarea', { class: 'ctext', rows: 3, placeholder: 'Calm teacher, standard accent…', style: 'font-size:13px', onchange: () => { try { if (i.value.trim()) localStorage.setItem('ttsStyle', i.value.trim()); else localStorage.removeItem('ttsStyle'); } catch (e) { /* ignore */ } } }); try { i.value = localStorage.getItem('ttsStyle') || ''; } catch (e) { /* ignore */ } return h('div', { class: 'setrow', style: 'flex-direction:column;align-items:stretch;gap:8px' }, h('span', {}, 'AI voice style'), i); })() : null,
        voices.length ? row('Device voice', (() => { const s2 = h('select', { onchange: () => saveSettings({ voice: s2.value }) }, [['', 'Auto'], ...voices.map((x) => [x.voiceURI || x.name, x.name + (/premium/i.test(x.name + x.voiceURI) ? ' · Premium' : /enhanced/i.test(x.name + x.voiceURI) ? ' · Enhanced' : '') + ' · ' + x.lang])].map(([val, t]) => { const o = h('option', { value: val }, t); if (st.voice === val) o.selected = true; return o; })); return s2; })()) : null,
      row('Speed', stepper('ttsRate', 0.05, 0.7, 1.5, (x) => `${Math.round((x || 0.95) * 100)}%`)),
      (() => { const out = h('div', { class: 'small mute diag' }); return h('div', {}, h('div', { class: 'setrow' }, h('span', {}, 'Test'), h('button', { onclick: () => audioTest(out) }, waveIcon())), out); })())],
    dicts: () => [
      ...enabledLangs().map(dictSection),
      sec('Other dictionaries', row('English dictionary', sw((st.dictEn ?? st.enzh) !== false, (x) => saveSettings({ dictEn: x }))), row('Chinese dictionary', sw((st.dictZh ?? st.enzh) !== false, (x) => saveSettings({ dictZh: x }))))],
    ai: () => [sec('AI',
      ...aiRows,
      (() => {
        const ta = h('textarea', { class: 'ctext', rows: 7, style: 'font-size:13px' });
        ta.value = st.mrPrompt || mrDefault();
        ta.addEventListener('change', () => { const x = ta.value.trim(); saveSettings({ mrPrompt: x && x !== mrDefault() ? x : null }); });
        return h('div', { class: 'setrow', style: 'display:block' },
          h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, h('span', {}, 'Memory prompt'), h('button', { onclick: () => { saveSettings({ mrPrompt: null }); ta.value = mrDefault(); toast('Prompt reset'); } }, 'Reset')),
          ta);
      })(),
      (() => {
        const ta = h('textarea', { class: 'ctext', rows: 9, style: 'font-size:13px' });
        ta.value = trPrompt();
        const save = () => { const x = ta.value.trim(); saveSettings({ trPrompt: x && x !== TR_PROMPT ? x : null }); };
        ta.addEventListener('change', save);
        return h('div', { class: 'setrow', style: 'display:block' },
          h('div', { style: 'display:flex;justify-content:space-between;align-items:center' }, h('span', {}, 'Translate prompt'), h('button', { onclick: () => { ta.value = TR_PROMPT; saveSettings({ trPrompt: null }); toast('Prompt reset'); } }, 'Reset')),
          ta);
      })(),
      row('Hint language', (() => { const s2 = h('select', { onchange: () => saveSettings({ helpLang: s2.value }) }, [['fr', 'Word’s language'], ['zh', '中文']].map(([val, t]) => { const o = h('option', { value: val }, t); if ((st.helpLang === 'zh' ? 'zh' : 'fr') === val) o.selected = true; return o; })); return s2; })()))],
    data: () => [accountSec, sec('Backup', fullRow, h('div', { class: 'setrow' }, h('span', {}, 'Words only'), h('span', { style: 'display:flex;gap:8px' }, expBtn, impBtn)))],
  };
  const wrap = h('div', { class: 'wrap setpage' },
    h('h1', {}, 'Settings'),
    h('div', { class: 'setgrid' },
      h('nav', { class: 'setnav' }, TABS.map(([k, t]) => h('button', { class: k === tab ? 'on' : '', onclick: () => { v.tab = k; render(); } }, t))),
      h('div', { class: 'setbody' }, ...PANES[tab]().filter(Boolean))));
  $app.append(wrap);
  // wide screens: the title and the tab list stay put, only the right column scrolls
  if (innerWidth > 760) { wrap.classList.add('fixed'); fitFixed(wrap); const body = wrap.querySelector('.setbody'); if (v.setY) requestAnimationFrame(() => { body.scrollTop = v.setY[tab] || 0; }); body.addEventListener('scroll', () => { (v.setY = v.setY || {})[tab] = body.scrollTop; }, { passive: true }); }
}

// ---------- boot ----------
(async () => {
  try { await initDb(); } catch (e) { console.error(e); S.dbError = 'Connection failed: ' + (e.message || e); }
  applyTheme();
  document.documentElement.classList.toggle('touchdev', !!TOUCH_DEV);
  const cl = settings().cur;
  if (cl && cl !== LANG && enabledLangs().includes(cl)) setLang(cl, true);
  S.ready = true;
  window.__vaReady = true;
  window.__va = { go, S, setLang, lookupWord, sentenceBoxes, setTouch: (x) => { TOUCH_DEV = x; } };
  render();
  loadLexicon().then(() => migratePoems()).catch((e) => console.warn(e));
})();

// ---------- review ----------
function dueList() {
  const now = Date.now();
  return [...S.words.entries()].filter(([, e]) => e.s === 'L' && (e.due || 0) <= now).sort((a, b) => (a[1].due || 0) - (b[1].due || 0)).map(([l]) => l)
    .slice(0, Math.max(0, settings().revPerDay - reviewedToday()));
}
const dayStart = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return +d; };
function newToday() { return new Set((S.events || []).filter((e) => e[2] === 'N' && e[3] === 'L').map((e) => e[1])).size; }
function reviewedToday() { const t0 = dayStart(); let n = 0; for (const e of S.words.values()) if (e.r && (e.u || 0) >= t0) n++; return n; }
function startReview() {
  const items = dueList();
  if (!items.length) return toast('Nothing due');
  go({ name: 'review', items, i: 0, shown: false, history: [], done: 0 });
}
function reviewAfterUndo(u) {
  const v = S.view;
  if (v.history.length && u.changes.some((c) => c.lemma === v.items[v.history[v.history.length - 1]])) { v.i = v.history.pop(); v.shown = false; }
  render();
}
function rate(r) {
  const v = S.view, lemma = v.items[v.i], prev = S.words.get(lemma);
  if (!prev) return;
  const now = Date.now(), iv0 = prev.iv || 1;
  let iv, due;
  if (r === 'forgot') { iv = 1; due = now + 10 * 60000; v.items.push(lemma); }
  else if (r === 'unsure') { iv = Math.max(1, Math.round(iv0 * 1.3)); due = now + iv * 86400000; }
  else { iv = Math.max(3, Math.round(iv0 * 2.5)); due = now + iv * 86400000; }
  applyWords([{ lemma, next: { ...prev, iv, due, u: now, r, n: (prev.n || 0) + 1, lapses: (prev.lapses || 0) + (r === 'forgot' ? 1 : 0) } }], `${lemma}: ${r}`);
  nextReview();
}
function reviewSure() {
  const v = S.view, lemma = v.items[v.i];
  setStatus([lemma], 'S', `${lemma} → Sure`);
  v.items = v.items.filter((x, k) => k <= v.i || x !== lemma);
  nextReview();
}
function nextReview() { const v = S.view; v.history.push(v.i); v.i++; v.shown = false; v.done++; render(); window.scrollTo(0, 0); }
function renderReview() {
  const v = S.view;
  const back = () => go({ name: 'home' });
  const prevBtn = iconBtn(ICON_UNDO, 'Undo', () => { if (S.undo.length) undoLast(); else if (v.history.length) { v.i = v.history.pop(); v.shown = false; render(); } }, { disabled: !S.undo.length && !v.history.length });
  const total = v.items.length;
  const rtb = topBar('Review', back, h('span', { style: 'display:flex;gap:10px;align-items:center' }, v.i < total ? h('span', { class: 'small mute topcnt' }, `${v.i + 1} / ${total}`) : null, prevBtn), false);
  rtb.classList.add('withprog');
  rtb.append(h('div', { class: 'topprog', 'aria-hidden': 'true' }, h('i', { style: `width:${total ? (100 * Math.min(v.i, total)) / total : 0}%` })));
  $app.append(rtb);
  const wrap = h('div', { class: 'wrap rv' });
  $app.append(wrap);
  { const fit = () => { if (!wrap.isConnected) return removeEventListener('resize', fit); let y = 0; for (let el = wrap; el; el = el.offsetParent) y += el.offsetTop; wrap.style.minHeight = (innerHeight - y) + 'px'; }; requestAnimationFrame(fit); addEventListener('resize', fit); }
  if (v.i >= total) {
    stopTick(); flushTime();
    wrap.append(h('div', { class: 'center' }, h('div', { style: 'font:700 40px/1 var(--hd);letter-spacing:-.02em' }, 'Done'), h('p', { class: 'mute' }, `${v.done} reviewed`),
      h('button', { class: 'primary', onclick: back }, 'Home')));
    return;
  }
  const lemma = v.items[v.i], e = S.words.get(lemma) || {}, lx = S.lex?.[lemma] || {};
  wrap.append(h('div', { class: 'small mute', style: 'margin-bottom:10px' }, `${v.i + 1} / ${total}`));
  const head = h('div', { class: 'rvhead' },
    h('div', {},
      h('div', { class: 'tags' }, e.lv ? h('span', { class: `pill lv hdr lv${e.lv[0]}` }, e.lv) : null),
      ...wordHead(lemma, lx, null)),
    h('button', { class: 'suresm', onclick: reviewSure }, 'SURE'));
  const card = h('div', { class: 'panel rvcard lkable' }, head);
  wrap.append(card);
  if (!v.shown) {
    wrap.append(h('div', { class: 'actions one dock' }, h('button', { class: 'primary', onclick: () => { v.shown = true; render(); } }, 'SHOW')));
  } else {
    card.append(exampleBlock(lemma, { pos: lx.p?.[0], level: e.lv }, 3));
    const def = h('div', { class: 'frdef' }, '…');
    card.append(def);
    getWikt(lemma).then((r) => {
      if (r?.d?.length) def.replaceChildren(...r.d.slice(0, 2).map(([pos, gl]) => h('div', { class: 'sense' }, h('div', { class: 'pos' }, pos), h('ol', {}, gl.slice(0, 3).map((g) => h('li', {}, g))))));
      else { def.replaceChildren(); aiSlot(def, 'fr', lemma, { pos: lx.p?.[0], level: e.lv }, 'Generate'); }
      const tr = [r?.en?.length ? 'EN ' + r.en.slice(0, 2).join(', ') : '', r?.it?.length ? 'IT ' + r.it.slice(0, 2).join(', ') : ''].filter(Boolean).join('   ');
      if (tr) def.append(h('p', { class: 'small mute' }, tr));
    });
    wrap.append(h('div', { class: 'actions three dock' },
      h('button', { onclick: () => rate('forgot') }, 'Forgot'),
      h('button', { onclick: () => rate('unsure') }, 'Unsure'),
      h('button', { class: 'primary', onclick: () => rate('good') }, 'Got it')));
  }
  if (settings().autoSpeak && !v.shown) setTimeout(() => speak(lemma), 150);
}
document.addEventListener('keydown', (ev) => {
  if (S.view.name !== 'review' || ev.target.closest?.('input,select,textarea')) return;
  const v = S.view;
  if (v.i >= v.items.length) return;
  if (!v.shown && (ev.key === ' ' || ev.key === 'Enter')) { ev.preventDefault(); v.shown = true; render(); }
  else if (v.shown && ev.key === '1') rate('forgot');
  else if (v.shown && ev.key === '2') rate('unsure');
  else if (v.shown && (ev.key === '3' || ev.key === 'Enter')) rate('good');
  else if (ev.key === 's') reviewSure();
  else if ((ev.metaKey || ev.ctrlKey) && ev.key === 'z') { ev.preventDefault(); undoLast(); }
});

// ---------- word list (global, or one chapter + level) ----------
async function renderWords() {
  const v = S.view;
  const f = v.filter;
  const b = f ? S.books.get(f.bookId) : null;
  const back = () => (f ? go({ name: 'book', id: f.bookId }) : go({ name: 'home' }));
  const title = f && b ? `${b.chapters[f.chIdx].t}${f.sec != null && b.chapters[f.chIdx].secs?.[f.sec] ? ' · ' + b.chapters[f.chIdx].secs[f.sec].t : ''}` : 'Words';
  $app.append(topBar(title, back, null, true));
  const wrap = h('div', { class: 'wrap fixed wpage' });
  $app.append(wrap);
  fitFixed(wrap);
  let rows; // [{lemma, lv, c, isNew}]
  if (f && b) {
    const tabs = h('div', { class: 'tabs' }, GROUPS.map((G) => h('button', { class: 'tab' + (G.key === f.gKey ? ' on' : ''), onclick: () => go({ ...v, filter: { ...f, gKey: G.key } }) }, G.label)));
    wrap.append(tabs);
    const ch = await unitData(b, f.chIdx, f.sec);
    if (S.view !== v) return;
    const minC = settings().minCount;
    rows = Object.entries(ch.words).filter(([, e]) => e.g === f.gKey && e.c >= minC).sort((x, y) => y[1].c - x[1].c)
      .map(([l, e]) => ({ lemma: l, lv: e.lv, c: e.c, isNew: !S.words.has(l) }));
  } else {
    rows = [...S.words.entries()].filter(([, e]) => e.s === 'L' || e.s === 'S').sort((x, y) => (y[1].u || 0) - (x[1].u || 0)).map(([l, e]) => ({ lemma: l, lv: e.lv, isNew: false }));
  }
  const q = h('input', { type: 'search', class: 'search', placeholder: 'Search', value: v.q || '', oninput: () => { v.q = q.value; draw(); } });
  const startBtn = f ? h('button', { class: 'primary', onclick: () => startStudy(f.bookId, f.chIdx, f.gKey, f.sec) }, 'Start learning') : null;
  wrap.append(h('div', { class: 'wltools' }, q, startBtn));
  const colL = h('div', { class: 'wcol' }), colS = h('div', { class: 'wcol' });
  wrap.append(h('div', { class: 'wlist' }, colL, colS));
  // each column scrolls on its own; remember where it was so Back from a word returns to the same spot
  v.scr = v.scr || {};
  colL.addEventListener('scroll', () => { v.scr.L = colL.scrollTop; }, { passive: true });
  colS.addEventListener('scroll', () => { v.scr.S = colS.scrollTop; }, { passive: true });
  const onWin = () => { if (S.view === v) v.scr.win = window.scrollY; else removeEventListener('scroll', onWin); };
  addEventListener('scroll', onWin, { passive: true });
  // statuses are frozen for placement until the view is rebuilt (no live re-sorting)
  const placed = v.keepPlaced && v.placed ? v.placed : new Map(rows.map((r) => [r.lemma, S.words.get(r.lemma)?.s === 'S' ? 'S' : 'L']));
  for (const r of rows) if (!placed.has(r.lemma)) placed.set(r.lemma, S.words.get(r.lemma)?.s === 'S' ? 'S' : 'L');
  v.placed = placed; v.keepPlaced = false;
  v.rowEls = new Map();
  const rowEl = (r) => {
    const st = () => S.words.get(r.lemma)?.s;
    const dot = h('button', { class: 'dot2', 'aria-label': 'Toggle Sure', onclick: () => {
      const cur = st();
      setStatus([r.lemma], cur === 'S' ? 'L' : 'S', `${r.lemma} → ${cur === 'S' ? 'Studying' : 'Sure'}`);
      paint(); refreshUndo();
    } });
    const tag = h('span', { class: 'pill' }, 'NEW');
    const el = h('div', { class: 'wrow' }, dot, h('button', { class: 'ww', lang: LANG, onclick: () => go({ name: 'word', lemma: r.lemma, prev: v }) }, r.lemma), r.lv ? h('span', { class: `pill lv lv${r.lv[0]}` }, r.lv) : null, tag,
      r.c ? h('span', { class: 'small mute' }, `${r.c}×`) : null, h('button', { class: 'spk', 'aria-label': 'Play word', onclick: () => speak(r.lemma) }, waveIcon()));
    const paint = () => { const s2 = st(); dot.classList.toggle('on', s2 === 'S'); tag.hidden = !!s2; };
    paint();
    v.rowEls.set(r.lemma, paint);
    return el;
  };
  const LIMIT = 400, STEP = 200;
  v.show = v.show || {};
  const lim = (k) => v.show[k] || LIMIT;
  const draw = () => {
    const needle = (v.q || '').trim().toLowerCase();
    const vis = rows.filter((r) => !needle || deacc(r.lemma).includes(deacc(needle)));
    const L = vis.filter((r) => placed.get(r.lemma) !== 'S'), Sx = vis.filter((r) => placed.get(r.lemma) === 'S');
    const allBtn = (arr, colKey) => {
      const allOn = arr.length && arr.every((r) => S.words.get(r.lemma)?.s === 'S');
      return h('button', { class: 'dot2 all' + (allOn ? ' on' : ''), 'aria-label': 'Select all', title: 'Select all', disabled: !arr.length, onclick: () => {
        const target = allOn ? 'L' : 'S';
        const lem = arr.slice(0, lim(colKey)).map((r) => r.lemma).filter((l) => (S.words.get(l)?.s || 'N') !== target);
        if (lem.length) setStatus(lem, target, `${lem.length} words → ${target === 'S' ? 'Sure' : 'Studying'}`);
        for (const l of lem) v.rowEls.get(l)?.();
        refreshUndo(); draw();
      } });
    };
    const fill = (col, name, arr, k) => {
      const n = lim(k), more = arr.length - n;
      const moreBtn = more > 0 ? h('button', { class: 'wmore', onclick: () => { const top = col.scrollTop, wy = window.scrollY; v.show[k] = n + STEP; draw(); col.scrollTop = top; window.scrollTo(0, wy); } }, `Show ${Math.min(STEP, more)} more`, h('span', { class: 'mute' }, `  +${more}`)) : null;
      col.replaceChildren(...[h('div', { class: 'lbl whead' }, allBtn(arr, k), h('span', {}, name), h('b', {}, String(arr.length))), ...arr.slice(0, n).map(rowEl), moreBtn].filter(Boolean));
    };
    fill(colL, 'Studying', L, 'L'); fill(colS, 'Known', Sx, 'S');
  };
  draw();
  const restore = () => { if (v.scr.L) colL.scrollTop = v.scr.L; if (v.scr.S) colS.scrollTop = v.scr.S; if (v.scr.win) window.scrollTo(0, v.scr.win); };
  restore(); requestAnimationFrame(restore);
}
function renderWordPage() {
  const v = S.view, lemma = v.lemma;
  const back = () => { const p = v.prev || { name: 'home' }; p.keepPlaced = true; go(p); };
  $app.append(topBar(lemma, back, null, true));
  const lx = S.lex?.[lemma] || {}, st = S.words.get(lemma)?.s;
  const lv = lx.lv || S.words.get(lemma)?.lv;
  const ctx = { pos: lx.p?.[0], level: lv };
  const head = h('div', { class: 'panel head' }, ...wordHead(lemma, lx,
    h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px' }, h('span', { class: `pill lv hdr lv${(lv || 'X')[0]}` }, lv || 'Off-list'), h('span', { class: 'pill' }, st === 'S' ? 'Sure' : st === 'L' ? 'Studying' : 'NEW'))));
  const set = (s2) => { setStatus([lemma], s2, `${lemma} → ${s2 === 'S' ? 'Sure' : 'Studying'}`); refreshUndo(); render(); };
  const wrap = h('div', { class: 'wrap fixed lkable', style: 'padding-top:16px' },
    wordColumns(head, lemma, lx, ctx),
    h('div', { class: 'actions dock split' }, h('button', { class: st === 'S' ? 'cur' : '', onclick: () => set('S') }, 'SURE'), h('button', { class: 'primary' + (st === 'L' ? ' cur' : ''), onclick: () => set('L') }, 'STUDY')));
  $app.append(wrap);
  fitFixed(wrap);
  setTimeout(() => autoPlay(lemma), 150);
}
function wordsAfterUndo(u) {
  const v = S.view;
  for (const c of u.changes) v.rowEls?.get(c.lemma)?.();
  refreshUndo();
}
function refreshUndo() { const ub = document.querySelector('button[aria-label="Undo"]'); if (ub) ub.disabled = !S.undo.length && !S.view?.history?.length; const ib = document.querySelector('button.inkundo'); if (ib) { const ks = S.view?.inkKeys || [S.view?.inkKey]; ib.disabled = !S.undo.some((u) => u.ink && ks.includes(u.ink)); } }
// undo the last stroke (or erase) on this chapter's pages, even if something else was done after it
function undoInk(key) {
  const ks = S.view?.inkKeys || [key];
  let i = -1; for (let k = S.undo.length - 1; k >= 0; k--) if (ks.includes(S.undo[k].ink)) { i = k; break; }
  if (i < 0) return;
  const [u] = S.undo.splice(i, 1); S.undo.push(u); undoLast();
}

// ---------- names overrides ----------
function bookOfAsset(assetId) { for (const [id, b] of S.books) if ((b.chapters || []).some((c) => c.asset === assetId)) return [id, b]; return [null, null]; }
function chapterView(ch, b) {
  // apply the book's name overrides: notNames come back as words, addNames leave the lists
  const not = new Set(b?.notNames || []), add = new Set((b?.addNames || []).map((x) => x.toLowerCase()));
  if (!not.size && !add.size) return ch;
  const words = { ...ch.words };
  for (const n of not) {
    const c = ch.names?.[n]; if (!c) continue;
    const hit = S.forms ? lookup(n, S.forms) : null;
    const lemma = hit?.lemma || n.toLowerCase();
    const lv = hit && S.lex?.[lemma] ? S.lex[lemma].lv : null;
    const prev = words[lemma];
    words[lemma] = prev ? { ...prev, c: prev.c + c } : { c, pos: hit?.pos || '?', f: { [n.toLowerCase()]: c }, ex: [], lv, g: lv ? lv[0] : 'X' };
  }
  for (const a of add) delete words[a];
  return { ...ch, words };
}

// ---------- reader ----------
const RD = { size: 19, font: 'Literata', bg: 'white', lh: 'normal', turn: 'flip', voice: '', hl: { A: false, B: true, C: true } };
const rset = () => ({ ...RD, ...(settings().read || {}), hl: { ...RD.hl, ...(settings().read?.hl || {}) } });
const rbg = () => (isDark() ? 'night' : rset().bg);
const inkColor = () => (rbg() === 'night' ? '#E6E6E6' : '#1A1A1A');
function openReader(bookId, ch, sp) { go({ name: 'read', bookId, ch, sp: sp || 0 }); }
function noteDoc(bookId) { return 'notes-' + bookId; }
const inkTimers = new Map();
// stored strokes are thinned (points that don't change the line are dropped) to keep the notes small
function simplifyStroke(st, eps = 0.35) {
  const n = (st.length - 1) / 2; if (n <= 2) return st;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  const X = (i) => st[1 + 2 * i], Y = (i) => st[2 + 2 * i];
  const stack = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(); let dm = 0, im = -1;
    const dx = X(b) - X(a), dy = Y(b) - Y(a), L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * X(i) - dx * Y(i) + X(b) * Y(a) - Y(b) * X(a)) / L; if (d > dm) { dm = d; im = i; } }
    if (dm > eps && im > 0) { keep[im] = 1; stack.push([a, im], [im, b]); }
  }
  const out = [st[0]]; for (let i = 0; i < n; i++) if (keep[i]) out.push(X(i), Y(i));
  return out;
}
function inkMeta(key) {
  const v = S.view; if (v?.name !== 'read') return S.inkMeta?.get(key) || null;
  if (key.includes('-nb-')) return null;
  const isRef = key.includes('-ref-'), isPn = key.includes('-pn-');
  const pg = document.querySelector(isPn ? '.pages.npage' : isRef ? '.pages.rpg' : '.rpane:not(.rref):not(.rnote) .pages');
  const step = isPn ? v.pnStep : isRef ? v.refStep : v.step;
  return pg && step ? { step, w: pg.clientWidth, h: pg.clientHeight } : S.inkMeta?.get(key) || null;
}
function inkDoc(key) {
  const pend = S.inkPend?.get(key), m = inkMeta(key);
  if (m) (S.inkMeta = S.inkMeta || new Map()).set(key, m);
  return { s: (S.ink.get(key) || []).filter((st) => !pend?.has(st)).map((st) => simplifyStroke(st)), ...(m ? { m } : {}), t: Date.now() };
}
function saveInk(key, now) {
  (S.inkDirty = S.inkDirty || new Set()).add(key);
  clearTimeout(inkTimers.get(key));
  const run = () => { inkTimers.delete(key); queueWrite('ink-' + key, inkDoc(key), true); setTimeout(() => S.inkDirty.delete(key), 4000); };
  if (now) run(); else inkTimers.set(key, setTimeout(run, 1500));
}
function flushInk() { for (const [key, t] of inkTimers) { clearTimeout(t); inkTimers.delete(key); queueWrite('ink-' + key, inkDoc(key), true); } }
// handwriting is kept on screen until you leave the chapter; then you choose which pages to keep
// small picture of one page: the text (cloned) with all handwriting on it
function inkThumb(key, sp, step) {
  const isRef = key.includes('-ref-'), isPn = key.includes('-pn-'), main = !isRef && !isPn;
  const pg = document.querySelector(isPn ? '.pages.npage' : isRef ? '.pages.rpg' : '.rpane:not(.rref):not(.rnote) .pages'), fl = isPn ? null : pg?.querySelector(':scope > .flow');
  // main book pages: the Pencil can write in the margins too, so the picture shows the whole screen area
  const pane = main ? pg?.parentElement : null, ox = pane ? pg.offsetLeft : 0, oy = pane ? pg.offsetTop : 0;
  const W = (pane || pg)?.clientWidth || 800, H = (pane || pg)?.clientHeight || 600, sc = Math.min(260 / W, 180 / H);
  const box = h('div', { class: 'ithumb', style: `width:${Math.round(W * sc)}px;height:${Math.round(H * sc)}px` });
  const inner = h('div', { style: `position:absolute;left:0;top:0;width:${W}px;height:${H}px;transform:scale(${sc});transform-origin:0 0` });
  if (fl && S.view?.name === 'read' && (isRef ? S.view.refKey : S.view.inkKey) === key) {
    const c = fl.cloneNode(true);
    c.style.transition = 'none'; c.style.transform = `translateX(${-sp * step}px)`; c.style.opacity = '.55';
    c.querySelectorAll('.rdcur,.rabox').forEach((e) => (e.classList.contains('rabox') ? e.remove() : e.classList.remove('rdcur')));
    // keep the reader's layout rules (columns, one-sentence pages) around the copy
    const st = document.querySelector('.reader');
    inner.append(h('div', { class: (st?.className || 'reader') + ' ithumbpg', style: `position:absolute;left:${ox}px;top:${oy}px;width:${pg.clientWidth}px;height:${pg.clientHeight}px;overflow:hidden;background:transparent` }, c));
  }
  const cv = h('canvas', { width: W, height: H, style: 'position:absolute;inset:0' });
  const g = cv.getContext('2d');
  g.translate(ox - sp * step, oy); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = inkColor();
  for (const st of S.ink.get(key) || []) {
    if (main ? inkPage(st, step) !== sp : st[0] >= 1000 && inkPage(st) !== sp) continue;
    g.lineWidth = Math.max(2, inkW(st));
    if (inkAnch(st) && pg) { pg.__step = step; const A = oneAnchor(pg, sp); g.save(); g.translate(sp * step + A.x, A.y); smoothStroke(g, st); g.restore(); } else smoothStroke(g, st);
  }
  inner.append(cv);
  box.append(inner);
  return box;
}
// handwriting not yet kept/discarded survives closing the app: it is parked on the device and comes back with its chapter
function saveInkDraft() {
  try { const d = {}; for (const [k, set] of S.inkPend || []) if (set.size) d[k] = [...set]; if (Object.keys(d).length) localStorage.setItem('inkDraft', JSON.stringify(d)); else localStorage.removeItem('inkDraft'); } catch (e) { /* full */ }
}
function restoreInkDraft(key) {
  try {
    const d = JSON.parse(localStorage.getItem('inkDraft') || '{}'); const list = d[key]; if (!list?.length) return;
    const pend = (S.inkPend = S.inkPend || new Map()).get(key) || new Set(); if (pend.size) return;
    for (const st of list) pend.add(st);
    S.inkPend.set(key, pend); S.ink.set(key, (S.ink.get(key) || []).concat(list));
  } catch (e) { /* ignore */ }
}
document.addEventListener('visibilitychange', () => { if (document.hidden) { saveInkDraft(); flushInk(); } });
addEventListener('pagehide', () => { saveInkDraft(); flushInk(); });
function pendingInk() { const out = []; for (const [key, set] of S.inkPend || []) if (set.size) out.push(key); return out; }
function askInk() {
  return new Promise((resolve) => {
    const v = S.view, step = v.step || 1;
    const rows = [];
    for (const key of pendingInk()) {
      const by = new Map();
      const kStep = key.includes('-ref-') ? (v.refStep || 1) : key.includes('-pn-') ? (v.pnStep || 1) : step;
      for (const st of S.inkPend.get(key)) { const sp = inkPage(st, kStep); if (!by.has(sp)) by.set(sp, []); by.get(sp).push(st); }
      for (const [sp, list] of [...by.entries()].sort((a, b) => a[0] - b[0])) {
        const cb = h('input', { type: 'checkbox' }); cb.checked = true;
        rows.push({ key, list, cb, sp, step: kStep, label: (key.includes('-ref-') ? 'Reference · page ' : key.includes('-pn-') ? 'Notes · page ' : key.includes('-one-') ? 'Sentence ' : 'Page ') + (sp + 1) });
      }
    }
    const finish = (keepAll) => {
      for (const r of rows) {
        const keep = keepAll === false ? false : r.cb.checked;
        if (!keep) { const drop = new Set(r.list); S.ink.set(r.key, (S.ink.get(r.key) || []).filter((st) => !drop.has(st))); }
      }
      // pending marks must go first: saving skips strokes still pending
      for (const key of new Set(rows.map((r) => r.key))) { S.inkPend.delete(key); saveInk(key, true); }
      saveInkDraft();
      S.undo = S.undo.filter((u) => !u.ink);
      m.remove(); resolve();
    };
    const m = modal([h('h2', {}, 'Keep handwriting?'),
      h('div', { class: 'inkthumbs' }, rows.map((r) => h('label', { class: 'inkthumb' }, inkThumb(r.key, r.sp, r.step), h('span', { class: 'itl' }, r.cb, r.label)))),
      h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' },
        h('button', { onclick: () => finish(false) }, 'Discard all'),
        h('button', { class: 'primary', onclick: () => finish(true) }, 'Save'))]);
    m.onclick = null;
  });
}
function notesOf(bookId) { return S.notes.get(bookId) || []; }
function saveNotes(bookId, items) { S.notes.set(bookId, items); queueWrite(noteDoc(bookId), { items }, true); }
async function renderReader() {
  const v = S.view, b = S.books.get(v.bookId);
  if (!b) return go({ name: 'home' });
  const c = b.chapters[v.ch];
  const rs = rset();
  const aa = h('button', { class: 'ghost', 'aria-label': 'Reading settings', onclick: () => readerSettings(aa) }, 'Aa');
  const rdBox = h('span', { class: 'rdbox' });
  const erBtn = iconBtn(ICON_ERASER, 'Eraser (hold)', null, { class: 'ghost icon eraser' });
  // One-sentence mode (Home "One sentence"): the same reader, but every page holds a single sentence
  v.one = !!v.one;
  v.poem = !v.one && isPoemRead(b);
  // the second pane: reference book or the book's notebook (one at a time; the last one you opened wins)
  v.nb = !v.poem && !isPhone() && !!b.nbOn;
  v.dual = !v.one && !v.poem && !v.nb && !!(b.ref && b.refOn);
  // the shared reading place: opened from the other mode, land on the sentence it was at
  if (!v.one && !v.poem && b.pos?.by === 'page' && b.pos.lay && b.pos.lay !== (v.dual || v.nb ? 'dual' : 'book') && b.pos.ch === v.ch && b.pos.s && (v.sp == null || v.sp === b.pos.sp) && v.findP == null && !v.seekS) v.seekS = b.pos.s;
  if (!v.one && b.pos?.by === 'one' && b.pos.ch === v.ch && b.pos.s && (v.sp == null || v.sp === b.pos.sp) && v.findP == null) v.seekS = b.pos.s;
  const postBtn = iconBtn(ICON_POST, 'Add post-it', () => { if (Date.now() - (postBtn._lp || 0) < 600) return; v.addPostit?.(); }, { class: 'ghost icon' });
  // long-press the post-it button: paper colour, fixed or a new one each time
  { let t = 0; postBtn.addEventListener('pointerdown', () => { clearTimeout(t); t = setTimeout(() => { postBtn._lp = Date.now(); postitColours(postBtn); }, 450); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) postBtn.addEventListener(ev, () => clearTimeout(t)); postBtn.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!TOUCH_DEV && Date.now() - (postBtn._lp || 0) > 600) { postBtn._lp = Date.now(); postitColours(postBtn); } }); }
  const bmBtn = bookmarkBtn(v, b, () => document.querySelector('.rpane:not(.rref):not(.rnote) .flow') || document.querySelector('.reader .flow'));
  // switching the side pane on/off re-lays the book out: land on the same words, not the same page number
  const hereS = () => { if (v.one) return null; const r = pages.getBoundingClientRect(); for (const x of flow.querySelectorAll('p[data-p] .w')) { const q = x.getBoundingClientRect(); if (q.right > r.left + 2 && q.left < r.right) return { p: +x.closest('p').dataset.p, o: +x.dataset.o }; } return null; };
  const dualBtn = b.ref && !v.poem && !v.one ? iconBtn(ICON_DUAL, 'Reference book', () => { v.seekS = hereS(); b.refOn = !v.dual; const patch = { refOn: b.refOn }; if (b.refOn && b.nbOn) { b.nbOn = false; patch.nbOn = false; } queueWrite(v.bookId, patch); go({ ...v, _inkOk: true }); }, { class: 'ghost icon' + (v.dual ? ' on' : '') }) : null;
  const nbBtn = !v.poem && !isPhone() ? iconBtn(ICON_NB, 'Notebook', () => { v.seekS = hereS(); b.nbOn = !v.nb; const patch = { nbOn: b.nbOn }; if (b.nbOn && b.refOn) { b.refOn = false; patch.refOn = false; } queueWrite(v.bookId, patch); go({ ...v, _inkOk: true }); }, { class: 'ghost icon' + (v.nb ? ' on' : '') }) : null;
  const fsOk = !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
  const fsBtn = fsOk ? iconBtn(ICON_FS, 'Full screen', () => { const d = document; if (d.fullscreenElement || d.webkitFullscreenElement) (d.exitFullscreen || d.webkitExitFullscreen).call(d); else { const el = d.documentElement; const p = (el.requestFullscreen || el.webkitRequestFullscreen).call(el); p?.catch?.(() => toast('Full screen not available here')); } }, { class: 'ghost icon' }) : null;
  const tb = topBar(`${b.title} · ${c.t}`, () => go(v.one ? { name: 'home' } : { name: 'book', id: v.bookId }), h('span', { class: 'topx' }, bmBtn, postBtn, dualBtn, nbBtn, rdBox, aa, fsBtn), !PEN_DEV());
  tb.classList.add('rtop', 'autohide');
  $app.append(tb);
  const stage = h('div', { class: `reader bg-${rbg()}` });
  const flow = h('div', { class: 'flow', lang: LANG });
  const pages = h('div', { class: 'pages' }, flow);
  const pgLabel = h('span', { class: 'pg' });
  v.eraser = false; let erLock = false, erDown = 0;
  const erSet = () => erBtn.classList.toggle('on', v.eraser);
  erBtn.addEventListener('pointerdown', (e) => { if (e.pointerType === 'pen') { e.preventDefault(); erLock = !erLock; v.eraser = erLock; erSet(); return; } e.preventDefault(); erDown = Date.now(); v.eraser = true; erSet(); });
  const erUp = (e) => { if (!erDown) return; const tap = Date.now() - erDown < 300; erDown = 0; if (tap) erLock = !erLock; v.eraser = erLock; erSet(); };
  erBtn.addEventListener('pointerup', erUp); erBtn.addEventListener('pointercancel', erUp);
  erBtn.addEventListener('contextmenu', (e) => e.preventDefault());
  // undo handwriting sits next to the eraser (the reader's top bar has no undo)
  const inkUndo = iconBtn(ICON_UNDO, 'Undo handwriting', () => undoInk(v.inkKey), { class: 'ghost icon inkundo', disabled: true });
  const foot = h('div', { class: 'rfoot' }, PEN_DEV() ? erBtn : null, PEN_DEV() ? inkUndo : null, iconBtn(ICON_PREV, 'Previous page', () => v.turn?.(-1)), pgLabel, iconBtn(ICON_NEXT, 'Next page', () => v.turn?.(1)));
  // the Pencil can write anywhere on the screen, not only over the text: ink + live canvases cover the whole pane
  const ink = h('canvas', { class: 'ink inkfull' });
  const mainPane = h('div', { class: 'rpane' }, pages, ink, foot);
  const live = makeLive(mainPane);
  const row = h('div', { class: 'rrow' }, mainPane);
  stage.append(row);
  if (v.dual || v.nb || (v.poem && !isPhone())) stage.classList.add('dual');
  if (v.nb) stage.classList.add('hasnb');
  if (v.poem) stage.classList.add('poem');
  if (v.one) stage.classList.add('one');
  if (v.one && PEN_DEV()) stage.classList.add('uptop');
  if (v.one && b.kind === 'poems') stage.classList.add('verse');
  // the top bar hides while reading; a finger (or mouse) tap in the top strip brings it back over the page for a while
  const barShow = (on) => {
    clearTimeout(v.barT);
    if (on && !tb.classList.contains('show')) tb._shownAt = Date.now();
    tb.classList.toggle('show', on);
    if (on) v.barT = setTimeout(function hideLater() { if (document.querySelector('.rpop') || tb.matches(':hover')) { v.barT = setTimeout(hideLater, 1500); return; } tb.classList.remove('show'); }, 4000);
  };
  v.barShow = barShow;
  // the tap that brings the bar back must not also press the button that slides in under the finger
  for (const ev of ['click', 'pointerdown', 'pointerup', 'contextmenu']) tb.addEventListener(ev, (e) => { if (Date.now() - (tb._shownAt || 0) < 450) { e.stopPropagation(); e.preventDefault(); } }, true);
  stage.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'pen') return;
    const r = stage.getBoundingClientRect();
    if (e.clientY - r.top < 44 && !e.target.closest?.('button,select,.postit,.rpop')) barShow(!tb.classList.contains('show'));
  });
  stage.addEventListener('mousemove', (e) => { if (e.clientY - stage.getBoundingClientRect().top < 18 && !tb.classList.contains('show')) barShow(true); });
  $app.append(stage);
  if (v.dual) mountRef(v, b, row, stage);
  if (v.nb) mountNotebook(v, b, row, stage, mainPane);
  if (v.poem && !isPhone()) mountNotePage(v, b, row, stage);
  mountPostits(v, b, stage);
  flow.append(h('p', { class: 'mute' }, 'Loading…'));
  const [ch0] = await Promise.all([getChapter(c.asset), loadLexicon()]);
  if (S.view !== v) return;
  const ch = chapterView(ch0, b);
  v.chData = ch;
  flow.replaceChildren(v.one ? '' : h('h2', { class: 'rch' }, c.t));
  const forms = S.forms || {};
  const secAt = new Map(hasSecs(c) ? c.secs.filter((x) => x.p > 0).map((x) => [x.p, x.t]) : []);
  const oneSents = v.one ? chapterSentences(ch) : null;
  if (v.one) v.oneSents = [];
  (ch.paras || []).forEach((para, pi) => {
    if (pi === 0 && para.trim().toLowerCase() === String(c.t).trim().toLowerCase()) return;
    // a section always begins on a fresh page
    if (!v.one && secAt.has(pi)) flow.append(h('h3', { class: 'rsec' }, para.trim() === String(secAt.get(pi)).trim() ? '' : secAt.get(pi)));
    const pe = h('p', { 'data-p': pi });
    let at = 0;
    // one-sentence mode: the paragraph's words are dealt out to one page per sentence (offsets stay paragraph-based, so notes and ink keys match)
    const ss = v.one ? oneSents.filter((x) => x.p === pi) : null;
    const sp0 = ss ? ss.map((x) => { const q = h('p', { 'data-p': pi }); v.oneSents.push(x); flow.append(h('div', { class: 'opage' }, q)); return q; }) : null;
    if (ss && !ss.length) return;
    const put = (el, o) => { if (!ss) { pe.append(el); return; } let k = 0; while (k < ss.length - 1 && o >= ss[k + 1].a) k++; sp0[k].append(el); };
    for (const tk of wordsOf(para)) {
      if (tk.start > at) put(h('span', { class: 'g', 'data-o': at }, para.slice(at, tk.start)), at);
      const hit = lookup(tk.t, forms);
      const lemma = hit?.lemma || tk.t.toLowerCase();
      const isName = /^\p{Lu}/u.test(tk.t) && ch.names?.[tk.t] && !(b.notNames || []).includes(tk.t);
      const e = ch.words[lemma];
      const sp = h('span', { class: 'w' + (isName ? ' nm' : ''), 'data-o': tk.start, 'data-l': isName ? '' : lemma, 'data-g': isName ? '' : (e?.g || '') }, tk.t);
      put(sp, tk.start);
      at = tk.start + tk.t.length;
    }
    if (at < para.length) put(h('span', { class: 'g', 'data-o': at }, para.slice(at)), at);
    if (!ss) flow.append(pe);
  });
  if (v.one) {
    if (!v.oneSents.length) flow.append(h('div', { class: 'opage' }, h('p', {}, '…')));
    // where to start: the sentence the shared reading place points at (either mode), else the chapter's first
    if (v.sp == null) {
      const s0 = b.pos?.ch === v.ch ? b.pos.s : null;
      const k = s0 ? v.oneSents.findIndex((x) => x.p > s0.p || (x.p === s0.p && s0.o < x.b)) : 0;
      v.sp = Math.max(0, k);
    }
  }
  applyReadStyle(stage, flow);
  paintWords(flow);
  paintNotes(flow, v.bookId, v.ch);
  // pagination
  const layout = () => {
    // a layout after you left (the reader being taken off screen shrinks it to nothing) must not touch your page
    if (S.view !== v || !stage.isConnected || pages.clientWidth < 80) return;
    // reach the very bottom of the screen (under the home bar), not a few pixels short
    { const top = Math.max(0, stage.getBoundingClientRect().top + (window.scrollY || 0)); const full = Math.max(innerHeight, document.documentElement.clientHeight, window.visualViewport?.height || 0); stage.style.height = Math.max(300, full - top) + 'px'; }
    // every device lays a page out at the same size (the smallest page that fits all your devices), so pages and handwriting match
    const { W, H, two, gap } = sharedPage(pages, v.one ? (v.nb ? 'one:nb' : 'one') : v.poem ? 'poem' : v.dual || v.nb ? 'dual' : 'book', !v.one);
    flow.style.setProperty('--oh', H + 'px');
    flow.style.right = 'auto'; flow.style.width = W + 'px';
    flow.style.columnWidth = 'auto'; flow.style.columnCount = two ? 2 : 1;
    flow.style.columnGap = `${gap}px`;
    flow.style.height = H + 'px';
    // a sentence too long for the page gets a smaller size rather than being cut
    if (v.one) for (const pg of flow.querySelectorAll(':scope > .opage')) { pg.classList.remove('long', 'longer'); const q = pg.firstElementChild; if (q && q.offsetHeight > H) { pg.classList.add('long'); if (q.offsetHeight > H) pg.classList.add('longer'); } }
    v.step = W + gap;
    v.nsp = Math.max(1, Math.ceil((flow.scrollWidth + gap) / v.step));
    // the page you asked for (or came back to) is kept until you turn a page yourself:
    // an early layout (page not full size yet, e.g. while returning from Settings) must not clamp it to page 1
    if (v.spWant == null) v.spWant = v.sp || 0;
    v.sp = Math.max(0, Math.min(v.spWant, v.nsp - 1));
    if (v.seekS) { const s0 = v.seekS; v.seekS = null; const pe = flow.querySelector(`p[data-p="${s0.p}"]`); let tok = null; if (pe) for (const x of pe.querySelectorAll('span[data-o]')) { if (+x.dataset.o > s0.o) break; tok = x; } const el = tok || pe; if (el) { const fr = flow.getBoundingClientRect(), xr = el.getBoundingClientRect(); v.sp = Math.max(0, Math.min(v.nsp - 1, Math.floor((xr.left - fr.left + 2) / v.step))); v.spWant = v.sp; } }
    if (v.findP != null && v.one) { const k = v.oneSents.findIndex((x) => x.p >= v.findP); if (k >= 0) v.sp = k; v.findP = null; v.spWant = v.sp; }
    if (v.findP != null) { const pe = flow.querySelector(`p[data-p="${v.findP}"]`); if (pe) { v.sp = Math.max(0, Math.min(v.nsp - 1, Math.floor((pe.offsetLeft + 2) / v.step))); pe.classList.add('pvflash'); setTimeout(() => pe.classList.remove('pvflash'), 2200); } v.findP = null; v.spWant = v.sp; }
    const dpr = window.devicePixelRatio || 1;
    ink.width = mainPane.clientWidth * dpr; ink.height = mainPane.clientHeight * dpr;
    noteBoxes(flow);
    turn(0);
  };
  const turn = (d) => {
    v.clearSel?.();
    const nsp = v.nsp || 1;
    const chTurn = () => { pageSound(); S.chTurn = turnMode() === 'flip' && !v.noFlip ? { flow: flow.cloneNode(true), sp: v.sp, step: v.step, d, t: Date.now(), cover: chapterCover(pages, flow, v) } : null; };
    if (d > 0 && v.sp >= nsp - 1) { if (v.ch < b.chapters.length - 1) { chTurn(); return go({ name: 'read', bookId: v.bookId, ch: v.ch + 1, sp: 0, ...(v.one ? { one: true } : {}) }); } return; }
    if (d < 0 && v.sp <= 0) { if (v.ch > 0) { chTurn(); return go({ name: 'read', bookId: v.bookId, ch: v.ch - 1, sp: 1e6, ...(v.one ? { one: true } : {}) }); } return; }
    const old = v.sp;
    v.sp += d; v.spWant = v.sp;
    if (d && !v.noFlip && !(S.readAloud?.v === v && S.readAloud.auto)) pageSound();
    if (d && turnMode() === 'flip' && !v.noFlip) turnAnim(pages, flow, old, v.sp, v.step, d);
    else flow.style.transition = v.noFlip || !d || turnMode() === 'none' ? 'none' : '';
    flow.style.transform = `translateX(${-v.sp * v.step}px)`;
    // arriving from the previous/next chapter: the old page turns over onto this one, like any other page
    if (!d && S.chTurn) { const o = S.chTurn; S.chTurn = null; if (Date.now() - o.t < 5000 && v.chData) { try { chapterTurnAnim(pages, flow, v, o); } catch (e) { o.cover?.remove(); } } else o.cover?.remove(); }
    redrawInk(); v.drawPostits?.();
    pgLabel.textContent = `${v.sp + 1} / ${nsp}`;
    if (d && S.readAloud?.v === v && !S.readAloud.auto) S.readAloud.onTurn?.();
    v.noteShow?.(); v.bmkSync?.();
    clearTimeout(v.posT);
    // one reading place for both modes: the page (normal reader) plus the sentence it starts at, so either mode can pick it up
    v.posT = setTimeout(() => {
      if (S.view !== v) return;
      if (v.one) { const x = v.oneSents[v.sp]; b.pos = { ch: v.ch, sp: b.pos?.ch === v.ch ? (b.pos.sp || 0) : 0, by: 'one', at: Date.now(), ...(x ? { s: { p: x.p, o: x.a } } : {}) }; }
      else { const r = pages.getBoundingClientRect(); let tok = null; for (const x of flow.querySelectorAll('p[data-p] .w')) { const q = x.getBoundingClientRect(); if (q.right > r.left + 2 && q.left < r.right) { tok = x; break; } } b.pos = { ch: v.ch, sp: v.sp, by: 'page', lay: v.dual || v.nb ? 'dual' : 'book', at: Date.now(), ...(tok ? { s: { p: +tok.closest('p').dataset.p, o: +tok.dataset.o } } : {}) }; }
      queueWrite(v.bookId, { pos: b.pos });
    }, 800);
    if (v.sp >= nsp - 1) { if (!c.done) { c.done = true; queueWrite(v.bookId, { chapters: b.chapters }); } }
  };
  v.turn = turn; v.relayout = layout;
  readAloudControl(rdBox, v, pages, flow);
  // Apple Pencil handwriting: pen strokes only, stored in flow coordinates per chapter
  const inkKey = v.one ? `${v.bookId}-one-${v.ch}` : `${v.bookId}-${v.ch}`;
  v.inkKey = inkKey;
  setTimeout(refreshUndo, 0);
  restoreInkDraft(inkKey);
  const redrawInk = () => {
    const g = ink.getContext('2d'), dpr = window.devicePixelRatio || 1;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ink.width, ink.height);
    g.setTransform(dpr, 0, 0, dpr, (pages.offsetLeft - (v.sp || 0) * (v.step || 0)) * dpr, pages.offsetTop * dpr);
    g.lineCap = 'round'; g.lineJoin = 'round';
    g.strokeStyle = inkColor();
    pages.__step = v.step;
    const A = v.one ? oneAnchor(pages, v.sp || 0) : null;
    for (const st of S.ink.get(inkKey) || []) {
      if (inkPage(st, v.step) !== (v.sp || 0)) continue;
      g.lineWidth = inkW(st);
      if (A && inkAnch(st)) { g.save(); g.translate((v.sp || 0) * (v.step || 0) + A.x, A.y); smoothStroke(g, st); g.restore(); } else smoothStroke(g, st);
    }
  };
  v.redrawInk = () => { redrawInk(); v.refRedraw?.(); };
  let cur = null, erasing = null;
  // the Pencil must never start a text selection
  const stylus = (e) => [...(e.touches || [])].some((t) => t.touchType === 'stylus');
  const onBtn = (e) => !!e.target.closest?.('button,input,select,textarea,.rfoot');
  mainPane.addEventListener('touchstart', (e) => { if (stylus(e) && !onBtn(e)) { e.preventDefault(); stage.classList.add('pen'); } }, { passive: false });
  mainPane.addEventListener('touchmove', (e) => { if (stylus(e) && !onBtn(e)) e.preventDefault(); }, { passive: false });
  const eraseAt = (e) => {
    const r = pages.getBoundingClientRect();
    const x0 = e.clientX - r.left + v.sp * v.step, y0 = e.clientY - r.top, R = 14;
    const A = v.one ? oneAnchor(pages, v.sp || 0) : null;
    const all = S.ink.get(inkKey) || [];
    const hit = all.filter((st) => { if (inkPage(st, v.step) !== (v.sp || 0)) return false; const an = A && inkAnch(st), x = an ? x0 - v.sp * v.step - A.x : x0, y = an ? y0 - A.y : y0; for (let i = 1; i < st.length; i += 2) if (Math.abs(st[i] - x) < R && Math.abs(st[i + 1] - y) < R) return true; return false; });
    if (!hit.length) return;
    const gone = new Set(hit);
    S.ink.set(inkKey, all.filter((st) => !gone.has(st)));
    const pend = S.inkPend?.get(inkKey);
    let saved = false;
    for (const st of hit) { if (pend?.has(st)) pend.delete(st); else saved = true; erasing.push(st); }
    if (saved) erasing.saved = true;
    redrawInk();
  };
  let anc = null; // the sentence corner a one-sentence stroke is measured from
  const liveOff = () => anc ? [-pages.offsetLeft - anc.x, pages.offsetTop + anc.y] : [v.sp * v.step - pages.offsetLeft, pages.offsetTop];
  mainPane.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'pen' || onBtn(e)) return;
    e.preventDefault(); getSelection()?.removeAllRanges(); stage.classList.add('pen');
    if (v.eraser || (e.buttons & 32)) { erasing = []; eraseAt(e); return; }
    try { mainPane.setPointerCapture(e.pointerId); } catch (_) { /* synthetic or lost pointer */ }
    const r = pages.getBoundingClientRect();
    pages.__step = v.step; anc = v.one ? oneAnchor(pages, v.sp || 0) : null;
    cur = [Math.round(10 * (1 + 1.6 * (e.pressure || 0.5))) + 1000 * ((v.sp || 0) + 1) + (anc ? 500 : 0), anc ? Math.round(e.clientX - r.left - anc.x) : Math.round(e.clientX - r.left + v.sp * v.step), Math.round(e.clientY - r.top - (anc ? anc.y : 0))];
    const [ox, oy] = liveOff(); live.draw(cur, ox, inkColor(), null, null, oy);
  });
  mainPane.addEventListener('pointermove', (e) => {
    if (erasing && e.pointerType === 'pen') { e.preventDefault(); eraseAt(e); return; }
    if (!cur || e.pointerType !== 'pen') return;
    e.preventDefault();
    const r = pages.getBoundingClientRect(), o = anc ? -anc.x : v.sp * v.step, oy0 = anc ? anc.y : 0;
    const xy = (ev) => [Math.round((ev.clientX - r.left + o) * 4) / 4, Math.round((ev.clientY - r.top - oy0) * 4) / 4];
    for (const ev of penSamples(e)) {
      const [x, y] = xy(ev), lx = cur[cur.length - 2], ly = cur[cur.length - 1];
      if (Math.abs(x - lx) + Math.abs(y - ly) < 0.75) continue;
      cur.push(x, y);
    }
    const [ox, oy] = liveOff(); live.draw(cur, ox, inkColor(), penPredicted(e, xy), null, oy);
  });
  const endStroke = (e) => {
    if (erasing && e.pointerType === 'pen') {
      const er = erasing; erasing = null;
      if (er.length) { S.undo.push({ ink: inkKey, erased: er, changes: [], label: 'Erase' }); if (er.saved) saveInk(inkKey, true); refreshUndo(); }
      return;
    }
    if (!cur || e.pointerType !== 'pen') return;
    const st = cur; cur = null;
    live.clear();
    S.ink.set(inkKey, (S.ink.get(inkKey) || []).concat([st]));
    S.undo.push({ ink: inkKey, changes: [], label: 'Ink' });
    (S.inkPend = S.inkPend || new Map()).set(inkKey, (S.inkPend.get(inkKey) || new Set()).add(st)); clearTimeout(S.draftT); S.draftT = setTimeout(saveInkDraft, 800);
    redrawInk(); refreshUndo();
  };
  mainPane.addEventListener('pointerup', endStroke);
  mainPane.addEventListener('pointercancel', endStroke);
  v.lastPen = 0;
  mainPane.addEventListener('pointerdown', (e) => { v.ptr = e.pointerType; if (e.pointerType === 'pen') v.lastPen = Date.now(); }, true);
  requestAnimationFrame(layout);
  const ro = new ResizeObserver(() => layout()); ro.observe(pages); ro.observe(pages.parentElement); v.ro = ro;
  // pull the page down with a finger to bookmark it (or remove the bookmark)
  {
    let pl = null;
    const PULL = 80;
    const tip = () => { let t = stage.querySelector(':scope .pulltip'); if (!t) { t = h('div', { class: 'pulltip' }, h('i'), h('span')); pages.parentElement.append(t); } return t; };
    stage.addEventListener('pointerdown', (e) => {
      pl = null;
      if (e.pointerType !== 'touch' || !v.bmkToggle || e.target.closest?.('button,input,select,textarea,.rpop,.rref,.rnote,.rnb,.postit,.cshand')) return;
      pl = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, dy: 0 };
    });
    stage.addEventListener('pointermove', (e) => {
      if (!pl || e.pointerId !== pl.id) return;
      const dx = e.clientX - pl.x, dy = e.clientY - pl.y;
      if (!pl.on) {
        if (dy < -8 || Math.abs(dx) > 14 || curl || hasSel()) { pl = null; return; }
        if (dy > 14 && Math.abs(dx) < dy * 0.6) { pl.on = true; pages.style.transition = 'none'; const t = tip(); t.querySelector('span').textContent = v.bmkOn() ? 'Remove bookmark' : 'Bookmark'; t.style.left = `${pages.offsetLeft + pages.offsetWidth - 34}px`; t.classList.add('show'); }
        else return;
      }
      e.preventDefault();
      pl.dy = Math.max(0, dy - 14);
      const k = Math.min(1, pl.dy / PULL), off = pl.dy < PULL ? pl.dy * 0.45 : PULL * 0.45 + (pl.dy - PULL) * 0.12;
      pages.style.transform = `translateY(${off.toFixed(1)}px)`;
      const t = tip(); t.style.setProperty('--k', k.toFixed(3)); t.classList.toggle('ready', k >= 1);
    });
    const done = (e, cancel) => {
      if (!pl || e.pointerId !== pl.id) { return; }
      const was = pl; pl = null; if (!was.on) return;
      pages.style.transition = 'transform .32s cubic-bezier(.2,.9,.3,1.2)'; pages.style.transform = '';
      setTimeout(() => { pages.style.transition = ''; }, 340);
      const t = tip(); t.classList.remove('show', 'ready');
      if (!cancel && was.dy >= PULL) v.bmkToggle();
    };
    stage.addEventListener('pointerup', (e) => done(e, false));
    stage.addEventListener('pointercancel', (e) => done(e, true));
  }
  // finger-only page turns (swipe); a pen never turns pages
  let sx = null, sy = 0, st = 0, curl = null, curlD = 0, curlAt = null, lastX = 0, lastT = 0, vel = 0, curlEnd = 0;
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('button,input,select,.rpop')) return;
    if (e.pointerType === 'touch' || e.pointerType === 'mouse') stage.classList.remove('pen');
    if (e.pointerType === 'touch') { sx = e.clientX; sy = e.clientY; st = Date.now(); }
    curlD = 0; curlAt = null;
    if ((e.pointerType === 'touch' || (e.pointerType === 'mouse' && e.button === 0)) && turnMode() === 'flip' && !v.eraser && !v.dual && !v.poem && !e.target.closest?.('.rref,.rnote,.rnb')) {
      const r = stage.getBoundingClientRect(), x = e.clientX - r.left, zone = Math.min(170, r.width * 0.18);
      const two = pages.clientWidth >= 760;
      if (x > r.width - zone && v.sp < (v.nsp || 1) - 1) curlD = 1;
      else if (two && x < zone && v.sp > 0) curlD = -1;
      if (curlD) curlAt = { x: e.clientX, y: e.clientY, id: e.pointerId };
    }
  });
  stage.addEventListener('pointermove', (e) => {
    if (curl) { e.preventDefault(); const r = pages.getBoundingClientRect(), t = performance.now(); vel = (e.clientX - lastX) / Math.max(1, t - lastT); lastX = e.clientX; lastT = t; curl.move(e.clientX - r.left, e.clientY - r.top); return; }
    if (!curlAt || e.pointerId !== curlAt.id) return;
    const dx = e.clientX - curlAt.x;
    if (Math.abs(dx) < 10 || (curlD > 0 ? dx > 0 : dx < 0) || hasSel()) return;
    const r = pages.getBoundingClientRect();
    try { stage.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ }
    try { getSelection().removeAllRanges(); } catch (er) { /* ignore */ }
    stage.classList.add('curling');
    curl = pageCurl(pages, flow, v, curlD, curlAt.x - r.left, curlAt.y - r.top);
    lastX = e.clientX; lastT = performance.now(); vel = 0;
    curl.move(e.clientX - r.left, e.clientY - r.top);
  });
  const curlStop = (e, cancel) => {
    curlAt = null;
    if (!curl) return false;
    const c = curl; curl = null; sx = null; curlEnd = Date.now();
    stage.classList.remove('curling');
    if (cancel) c.cancel(); else c.release(performance.now() - lastT > 120 ? 0 : vel);
    return true;
  };
  stage.addEventListener('pointercancel', (e) => curlStop(e, true));
  stage.addEventListener('pointerup', (e) => {
    if (curlStop(e)) return;
    if (sx == null || e.pointerType !== 'touch') return;
    if (e.target.closest?.('.rref,.rnote,.rnb')) { sx = null; return; }
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - st < 800 && !hasSel()) turn(dx < 0 ? 1 : -1);
  });
  pages.addEventListener('click', (e) => {
    if (hasSel() || Date.now() - (v.lastPen || 0) < 600 || Date.now() - curlEnd < 400 || Date.now() - (v.csEnd || 0) < 450 || Date.now() - (v.noteTap || 0) < 700) return;
    const w = e.target.closest('.w');
    const ns = e.target.closest('[data-n]');
    if (ns) return notePopover(ns, true);
    if (w && w.dataset.l) { if (v.ptr === 'touch') return; return openLookup(w.dataset.l, w); }
    const r = pages.getBoundingClientRect(), x = e.clientX - r.left;
    if (x < r.width * 0.12) turn(-1); else if (x > r.width * 0.88) turn(1);
  });
  document.onkeydown = (ev) => {
    if (S.view !== v || ev.target.closest?.('input,textarea,select') || document.querySelector('.modal')) return;
    if (v.dual && ev.shiftKey && (ev.key === 'ArrowRight' || ev.key === 'ArrowLeft')) { ev.preventDefault(); v.refTurn?.(ev.key === 'ArrowRight' ? 1 : -1); return; }
    if (['ArrowRight', 'PageDown', ' '].includes(ev.key)) { ev.preventDefault(); turn(1); }
    else if (['ArrowLeft', 'PageUp'].includes(ev.key)) { ev.preventDefault(); turn(-1); }
  };
  // notes: hover (mouse) or tap shows the note, editable
  flow.addEventListener('mouseover', (ev) => { if (TOUCH_DEV) return; const sp = ev.target.closest?.('[data-n]'); if (sp && !hasSel()) notePopover(sp, false); });
  // long-press selection -> popover
  if (TOUCH_DEV) customSelect(v, stage, pages, flow);
  document.onselectionchange = () => { const sl = getSelection(); stage.classList.toggle('sel', !!sl && !sl.isCollapsed && flow.contains(sl.anchorNode)); if (stage.classList.contains('pen')) { const sel = getSelection(); if (sel && !sel.isCollapsed) sel.removeAllRanges(); return; } clearTimeout(v.selT); v.selT = setTimeout(() => selPopover(flow), 350); };
}
// ---------- smooth handwriting: every pen sample the screen saw (coalesced), drawn as curves through midpoints ----------
// the stroke being written is redrawn whole on its own layer each frame (clean edges), with the pen's predicted next points to cut lag
// handwriting strokes: [w, x, y, x, y, …]; w = width×10, plus 1000×(page+1) when the stroke knows its page
// (main book pages: the Pencil writes anywhere on the screen, margins included, so x alone can't tell the page)
const inkW = (st) => (st[0] % 1000 % 500) / 10;
// one-sentence mode: strokes tagged +500 are kept relative to the sentence's top-left corner, so they stay beside it when the page width changes (notebook on/off, rotation)
const inkAnch = (st) => st[0] % 1000 >= 500;
function oneAnchor(pages, sp) {
  const fl = pages?.querySelector(':scope > .flow'), p = fl?.querySelectorAll(':scope > .opage')[sp]?.querySelector('p');
  if (!p) return { x: 0, y: 0 };
  const fr = fl.getBoundingClientRect(), r = p.getBoundingClientRect(), step = pages.__step || 0;
  return { x: r.left - fr.left - sp * step, y: r.top - pages.getBoundingClientRect().top };
}
const inkPage = (st, step) => (st[0] >= 1000 ? Math.floor(st[0] / 1000) - 1 : Math.max(0, Math.floor(st[1] / (step || 1))));
function makeLive(host) {
  const cv = h('canvas', { class: 'live' });
  let g = null; try { g = cv.getContext('2d', { desynchronized: true }); } catch (_) { /* ignore */ }
  g = g || cv.getContext('2d');
  host.append(cv);
  let raf = 0, job = null;
  const frame = () => {
    raf = 0; if (!job) return;
    const { st, off, color, pred, oy } = job, dpr = window.devicePixelRatio || 1;
    const W = Math.round(host.clientWidth * dpr), H = Math.round((job.h || host.clientHeight) * dpr);
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; if (job.h) cv.style.height = job.h + 'px'; }
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
    g.setTransform(dpr, 0, 0, dpr, -off * dpr, (oy || 0) * dpr);
    g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = color; g.lineWidth = inkW(st);
    smoothStroke(g, pred && pred.length ? st.concat(pred) : st);
  };
  return {
    draw(st, off, color, pred, hh, oy) { job = { st, off, color, pred, h: hh, oy }; if (!raf) raf = requestAnimationFrame(frame); },
    clear() { job = null; cancelAnimationFrame(raf); raf = 0; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); },
  };
}
function penPredicted(e, toXY) { try { const p = e.getPredictedEvents?.() || []; const out = []; for (const ev of p.slice(0, 3)) { const [x, y] = toXY(ev); out.push(x, y); } return out; } catch (_) { return []; } }
function penSamples(e) { try { const c = e.getCoalescedEvents?.(); if (c && c.length) return c; } catch (_) { /* ignore */ } return [e]; }
function smoothStroke(g, st) {
  const n = (st.length - 1) / 2;
  g.beginPath(); g.moveTo(st[1], st[2]);
  if (n === 1) { g.lineTo(st[1] + 0.1, st[2]); g.stroke(); return; }
  for (let i = 1; i < n - 1; i++) { const x = st[1 + 2 * i], y = st[2 + 2 * i], nx = st[3 + 2 * i], ny = st[4 + 2 * i]; g.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2); }
  g.lineTo(st[st.length - 2], st[st.length - 1]);
  g.stroke();
}
// draw only the newest piece of a stroke while the pen moves
function smoothTail(g, st) {
  const n = (st.length - 1) / 2; if (n < 2) return;
  const P = (i) => [st[1 + 2 * i], st[2 + 2 * i]];
  const [ax, ay] = P(n - 2), [bx, by] = P(n - 1);
  const start = n >= 3 ? (() => { const [px, py] = P(n - 3); return [(px + ax) / 2, (py + ay) / 2]; })() : [ax, ay];
  g.beginPath(); g.moveTo(start[0], start[1]); g.quadraticCurveTo(ax, ay, (ax + bx) / 2, (ay + by) / 2); g.stroke();
}
// ---------- post-it notes: drag, resize, write with the Pencil (the note grows as you write) or type ----------
const ICON_FS = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICON_POST = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M4 4h16v11l-5 5H4z"/><path d="M15 20v-5h5"/></svg>';
function postitsOf(bookId) { return (S.postits = S.postits || new Map()).get(bookId) || []; }
function savePostits(bookId) {
  (S.postDirty = S.postDirty || new Set()).add(bookId);
  clearTimeout(S.postT); S.postT = setTimeout(() => { queueWrite('postits-' + bookId, { items: postitsOf(bookId) }, true); setTimeout(() => S.postDirty.delete(bookId), 4000); }, 700);
}
// post-it papers: quiet, low-saturation colours (day / night)
const PI_COLOURS = [
  ['sand', '#E8DFC6', '#3A3628'], ['sage', '#D6DCCB', '#2F3529'], ['mist', '#D2DADF', '#2A3136'],
  ['rose', '#E2D3CF', '#3A2F2D'], ['lilac', '#D9D4DF', '#322E38'], ['stone', '#DCD8CF', '#33312C'],
];
function piColour(n) {
  const c = PI_COLOURS.find((x) => x[0] === n.c) || PI_COLOURS[0];
  return document.querySelector('.reader.bg-night') ? c[2] : c[1];
}
function nextPiColour() {
  const st = settings(), keys = PI_COLOURS.map((x) => x[0]);
  if (st.piMode !== 'random') return keys.includes(st.piColour) ? st.piColour : 'sand';
  const last = S.lastPi, pool = keys.filter((k) => k !== last);
  return (S.lastPi = pool[Math.floor(Math.random() * pool.length)]);
}
function postitColours(anchor) {
  document.querySelector('.picolpop')?.remove();
  const r = anchor.getBoundingClientRect();
  const pop = h('div', { class: 'rpop picolpop', style: `top:${Math.round(r.bottom + 8)}px` });
  const draw = () => {
    const st = settings(), rnd = st.piMode === 'random', night = !!document.querySelector('.reader.bg-night');
    pop.replaceChildren(
      h('span', { class: 'lbl' }, 'Post-it colour'),
      h('div', { class: 'picols' }, PI_COLOURS.map(([k, d, nn]) => h('button', { class: 'picol' + (!rnd && (st.piColour || 'sand') === k ? ' on' : ''), 'aria-label': k, style: `--pc:${night ? nn : d}`, onclick: () => { saveSettings({ piColour: k, piMode: 'fixed' }); draw(); } }))),
      h('div', { class: 'seg' }, h('button', { class: rnd ? '' : 'on', onclick: () => { saveSettings({ piMode: 'fixed' }); draw(); } }, 'Fixed colour'), h('button', { class: rnd ? 'on' : '', onclick: () => { saveSettings({ piMode: 'random' }); draw(); } }, 'Random each time')));
  };
  draw();
  document.body.append(pop);
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target) && e.target !== anchor) { pop.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
}
function mountPostits(v, b, stage) {
  const layer = h('div', { class: 'postits' });
  stage.append(layer);
  const list = () => postitsOf(v.bookId);
  const setList = (items) => { S.postits.set(v.bookId, items); savePostits(v.bookId); };
  const draw = () => {
    layer.replaceChildren(...list().filter((n) => n.ch === v.ch && n.sp === (v.sp || 0) && !!n.one === !!v.one).map(card));
  };
  const card = (n) => {
    const W = stage.clientWidth, H = stage.clientHeight;
    n.w = Math.max(160, Math.min(n.w || 240, W - 20)); n.h = Math.max(120, n.h || 200);
    n.x = n.dock ? n.x : Math.max(0, Math.min(n.x ?? (W - n.w) / 2, W - 60)); n.y = Math.max(0, Math.min(n.y ?? 60, H - 40));
    // tucked into the page edge: only a small paper tongue shows; tap it to bring the note back
    if (n.dock) {
      const tab = h('button', { class: `pitab ${n.dock === 'l' ? 'l' : 'r'}`, style: `top:${n.y}px;--pc:${piColour(n)}`, 'aria-label': 'Open post-it' });
      tab.addEventListener('pointerdown', (e) => e.stopPropagation());
      tab.addEventListener('click', (e) => { e.stopPropagation(); n.x = n.dock === 'l' ? 12 : W - n.w - 12; delete n.dock; savePostits(v.bookId); draw(); requestAnimationFrame(() => layer.lastElementChild?.classList.add('piopen')); });
      return tab;
    }
    // folded: a small paper tab that keeps its place and doesn't cover the text
    if (n.min) { delete n.min; }
    if (false) {
      const tab = h('button', { class: 'pitab', style: `left:${Math.min(n.x + n.w - 34, W - 40)}px;top:${n.y}px`, 'aria-label': 'Open post-it', onclick: (e) => { e.stopPropagation(); n.min = false; savePostits(v.bookId); draw(); } }, (n.text || '').trim().slice(0, 1) || '');
      return tab;
    }
    if (n.r == null) n.r = +(Math.random() * 3 - 1.5).toFixed(2);
    const el = h('div', { class: 'postit', style: `left:${n.x}px;top:${n.y}px;width:${n.w}px;height:${n.h}px;--pc:${piColour(n)};--pr:${n.r}deg` });
    const del = () => {
      const m = modal([h('h2', {}, 'Delete this post-it?'), h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' },
        h('button', { onclick: () => m.remove() }, 'Cancel'),
        h('button', { class: 'primary', onclick: () => { m.remove(); const all = list(); setList(all.filter((x) => x !== n)); S.undo.push({ postit: n, bookId: v.bookId, changes: [], label: 'Delete post-it' }); refreshUndo(); draw(); } }, 'Delete'))]);
    };
    const bar = h('div', { class: 'pibar' },
      h('button', { class: 'ghost icon pix', 'aria-label': 'Delete post-it', title: 'Delete', onclick: (e) => { e.stopPropagation(); del(); } }, '×'));
    const ta = h('textarea', { class: 'pitext', placeholder: '', spellcheck: false, oninput: () => { n.text = ta.value; savePostits(v.bookId); } });
    ta.value = n.text || '';
    const cv = h('canvas', { class: 'piink' });
    const body = h('div', { class: 'pibody' }, ta, cv);
    fingerTyping(ta, body);
    const live = makeLive(body);
    const grip = h('div', { class: 'pigrip', 'aria-label': 'Resize' });
    el.append(bar, body, grip);
    // ink canvas covers the written height; it grows when you write near the bottom
    const size = () => {
      const need = Math.max(body.clientHeight, ...(n.s || []).map((st) => Math.max(...st.filter((_, i) => i > 1 && i % 2 === 0)) + 40), n.ih || 0);
      n.ih = need;
      const dpr = window.devicePixelRatio || 1;
      cv.style.height = need + 'px'; ta.style.minHeight = need + 'px';
      cv.width = body.clientWidth * dpr; cv.height = need * dpr;
      paint();
    };
    const paint = () => {
      const g = cv.getContext('2d'), dpr = window.devicePixelRatio || 1;
      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = inkColor();
      for (const st of n.s || []) { g.lineWidth = inkW(st); smoothStroke(g, st); }
    };
    requestAnimationFrame(size);
    // Pencil writes; a finger scrolls or types
    let cur = null;
    const pt = (e) => { const r = cv.getBoundingClientRect(); return [Math.round((e.clientX - r.left) * 4) / 4, Math.round((e.clientY - r.top) * 4) / 4]; };
    body.addEventListener('touchstart', (e) => { if ([...e.touches].some((t) => t.touchType === 'stylus')) e.preventDefault(); }, { passive: false });
    // finger or mouse: type with the keyboard; Pencil: handwriting only (the text box is never under the pen, so iPad Scribble can't turn ink into text)
    let lastType = '';
    body.addEventListener('pointerdown', (e) => { lastType = e.pointerType; if (e.pointerType === 'pen') { ta.blur(); el.classList.remove('typing'); } }, true);
    body.addEventListener('click', () => { if (lastType === 'pen' || el.classList.contains('typing')) return; el.classList.add('typing'); ta.focus(); const n2 = ta.value.length; try { ta.setSelectionRange(n2, n2); } catch (_) { /* ignore */ } });
    ta.addEventListener('blur', () => el.classList.remove('typing'));
    body.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'pen') return;
      e.preventDefault(); e.stopPropagation(); v.lastPen = Date.now();
      if (v.eraser) { cur = 'erase'; } else cur = [Math.round(10 * (1 + 1.4 * (e.pressure || 0.5))), ...pt(e)];
      try { body.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    });
    body.addEventListener('pointermove', (e) => {
      if (!cur || e.pointerType !== 'pen') return;
      e.preventDefault();
      const [x, y] = pt(e);
      if (cur === 'erase') { const before = (n.s || []).length; n.s = (n.s || []).filter((st) => { for (let i = 1; i < st.length; i += 2) if (Math.abs(st[i] - x) < 12 && Math.abs(st[i + 1] - y) < 12) return false; return true; }); if (n.s.length !== before) { paint(); savePostits(v.bookId); } return; }
      for (const ev of penSamples(e)) {
        const [px, py] = pt(ev), lx = cur[cur.length - 2], ly = cur[cur.length - 1];
        if (Math.abs(px - lx) + Math.abs(py - ly) < 0.75) continue;
        cur.push(px, py);
      }
      live.draw(cur, 0, inkColor(), penPredicted(e, pt), n.ih);
      // continuous writing: extend the page and follow the pen down
      if (y > (n.ih || 0) - 50) { n.ih = (n.ih || 0) + 200; const keep = cur; size(); cur = keep; }
    });
    const end = (e) => {
      if (!cur || e.pointerType !== 'pen') return;
      if (cur !== 'erase') {
        live.clear(); n.s = (n.s || []).concat([cur]); paint();
        // after the stroke, bring the fresh space into view so writing can continue below
        const yMax = Math.max(...cur.filter((_, i) => i > 1 && i % 2 === 0));
        if (yMax > body.scrollTop + body.clientHeight - 70) body.scrollTo({ top: yMax - body.clientHeight + 140, behavior: 'smooth' });
      }
      cur = null; savePostits(v.bookId);
    };
    body.addEventListener('pointerup', end); body.addEventListener('pointercancel', end);
    // move by the top bar, resize by the corner
    const dragger = (target, apply) => target.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault(); e.stopPropagation();
      const x0 = e.clientX, y0 = e.clientY, s0 = { x: n.x, y: n.y, w: n.w, h: n.h };
      try { target.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (target === bar) el.classList.add('lifted');
      const mv = (ev) => { apply(s0, ev.clientX - x0, ev.clientY - y0); el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; el.style.width = n.w + 'px'; el.style.height = n.h + 'px'; };
      const up = () => {
        target.removeEventListener('pointermove', mv); target.removeEventListener('pointerup', up); target.removeEventListener('pointercancel', up);
        el.classList.remove('lifted');
        // dragged more than half past the left or right edge: it tucks into that edge
        if (target === bar) {
          const W2 = stage.clientWidth;
          const side = n.x < -n.w / 2 ? 'l' : n.x + n.w > W2 + n.w / 2 ? 'r' : null;
          if (side) { n.dock = side; el.classList.add('pitucking', side); savePostits(v.bookId); setTimeout(draw, 260); return; }
          if (n.x < 0 || n.x + n.w > W2) { n.x = Math.max(0, Math.min(W2 - n.w, n.x)); el.classList.add('pisettle'); el.style.left = n.x + 'px'; setTimeout(() => el.classList.remove('pisettle'), 300); }
        }
        size(); savePostits(v.bookId);
      };
      target.addEventListener('pointermove', mv); target.addEventListener('pointerup', up); target.addEventListener('pointercancel', up);
    });
    dragger(bar, (s0, dx, dy) => { n.x = Math.max(-n.w + 24, Math.min(stage.clientWidth - 24, s0.x + dx)); n.y = Math.max(0, Math.min(stage.clientHeight - 40, s0.y + dy)); });
    dragger(grip, (s0, dx, dy) => { n.w = Math.max(160, Math.min(stage.clientWidth - n.x, s0.w + dx)); n.h = Math.max(120, Math.min(stage.clientHeight - n.y, s0.h + dy)); });
    // keep page taps and selections from reaching the book underneath
    for (const t of ['click', 'pointerup']) el.addEventListener(t, (e) => e.stopPropagation());
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    return el;
  };
  v.addPostit = () => {
    const n = { id: 'p' + Date.now().toString(36), ch: v.ch, sp: v.sp || 0, ...(v.one ? { one: 1 } : {}), x: null, y: null, w: 260, h: 220, text: '', s: [], c: nextPiColour(), r: +(Math.random() * 3 - 1.5).toFixed(2) };
    setList(list().concat([n]));
    S.undo.push({ postitAdd: n, bookId: v.bookId, changes: [], label: 'Add post-it' }); refreshUndo();
    draw();
    v.barShow?.(false); // the new post-it is what you look at: the top bar tucks away
  };
  v.drawPostits = draw;
  draw();
}

// ---------- Notebook: one per book, beside the book (left or right), Pencil only ----------
// pages: b.nb {pages:[{id, ch, t, h}], cur, marks:[pageId], lastCh}; strokes live in S.ink under `${bookId}-nb-${pageId}` (logical units, page width NB_W)
const NB_W = 600, NB_H0 = 850, NB_LINE = 34, NB_PAGE = 850; // NB_PAGE = one read page (25 lines): a darker line marks it while writing
const ICON_NBNEW = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8z"/><path d="M14 3.5V8h4.5M12 11v6M9 14h6"/></svg>';
const nbRuled = (k) => ({ backgroundSize: `100% ${(NB_PAGE * k).toFixed(2)}px, 100% ${(NB_LINE * k).toFixed(2)}px`, backgroundPosition: `0 ${(-7 * k).toFixed(2)}px, 0 ${(-7 * k).toFixed(2)}px` }); // lines sit just under typed text
const ICON_NB = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3.5" width="13" height="17" rx="1.5"/><path d="M4 7h3M4 12h3M4 17h3M10 8h6M10 11.5h6"/></svg>';
const ICON_SWAP = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h12l-3-3M17 17H5l3 3"/></svg>';
const nbKey = (bookId, pg) => `${bookId}-nb-${pg.id}`;
const nbNewPage = (ch) => ({ id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 4), ch: ch ?? null, t: Date.now(), h: NB_H0 });
function nbState(b) {
  if (!b.nb || !Array.isArray(b.nb.pages) || !b.nb.pages.length) b.nb = { pages: [nbNewPage(null)], cur: 0, marks: [], ...(b.nb && !Array.isArray(b.nb.pages) ? {} : {}) };
  b.nb.cur = Math.max(0, Math.min(b.nb.pages.length - 1, b.nb.cur || 0));
  b.nb.marks = b.nb.marks || [];
  return b.nb;
}
// a bookmark belongs to one read page (the stretch between two dark lines): key = pageId (first) or pageId:j
const nbMk = (pg, j) => (j ? `${pg.id}:${j}` : pg.id);
const nbSecTitle = (b, pg) => pg.title || (pg.ch != null ? b.chapters?.[pg.ch]?.t || '' : '');
// "New page" starts a section; the list of sections (and the bookmarks in each) is the notebook's table of contents
function nbSections(b, onPick, curPi) {
  const nb = nbState(b);
  const draw = () => box.replaceChildren(...nb.pages.map((pg, i) => {
    const mk = nb.marks.map((k) => { const [id, j] = String(k).split(':'); return id === pg.id ? +(j || 0) : null; }).filter((j) => j != null).sort((a, c) => a - c);
    return h('div', { class: 'nbsec' + (i === curPi ? ' on' : '') },
      h('button', { class: 'nbsecgo', onclick: () => { m.remove(); onPick(i, 0); } }, h('span', { class: 'nbsecn' }, `§ ${i + 1}`), h('span', { class: 'nbsect' }, nbSecTitle(b, pg) || '—')),
      h('button', { class: 'ghost icon small nbsecren', 'aria-label': 'Rename', title: 'Rename', onclick: () => {
        const inp = h('input', { value: pg.title || nbSecTitle(b, pg), style: 'width:100%' });
        const m2 = modal([h('h2', {}, 'Section title'), inp, h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:14px' }, h('button', { onclick: () => m2.remove() }, 'Cancel'), h('button', { class: 'primary', onclick: () => { pg.title = inp.value.trim(); queueWrite(nbBookId(b), { nb: b.nb }); m2.remove(); draw(); } }, 'Save'))]);
        setTimeout(() => inp.focus(), 50);
      } }, '✎'),
      mk.length ? h('div', { class: 'nbsecmk' }, ...mk.map((j) => h('button', { class: 'nbbm', onclick: () => { m.remove(); onPick(i, j); } }, h('i', { class: 'nbrib' }), `p. ${j + 1}`))) : null);
  }));
  const box = h('div', { class: 'nblist' });
  const m = modal([h('h2', {}, 'Sections'), box, h('div', { style: 'display:flex;justify-content:flex-end;margin-top:14px' }, h('button', { onclick: () => m.remove() }, 'Close'))]);
  draw();
}
function mountNotebook(v, b, row, stage, mainPane) {
  const nb = nbState(b);
  const save = () => queueWrite(v.bookId, { nb: b.nb });
  // a new chapter can start a fresh notebook page (Settings → Reading → Notebook)
  if (settings().nbAutoPage && nb.lastCh != null && nb.lastCh !== v.ch) {
    const last = nb.pages[nb.pages.length - 1];
    if ((S.ink.get(nbKey(v.bookId, last)) || []).length) { nb.pages.push(nbNewPage(v.ch)); nb.cur = nb.pages.length - 1; }
  }
  if (nb.lastCh !== v.ch) { nb.lastCh = v.ch; save(); }
  const pg = () => nb.pages[nb.cur];
  const key = () => nbKey(v.bookId, pg());
  let z = 1;
  const sheet = h('div', { class: 'nbsheet' });
  // typing: a finger / mouse tap puts the caret on the page; the Pencil never types (Settings → Notebook → Typing turns it off)
  const typeOk = settings().nbType !== false;
  const ta = typeOk ? h('textarea', { class: 'nbtxt', spellcheck: 'false', 'aria-label': 'Notebook text' }) : null;
  if (ta) {
    sheet.append(ta);
    let tT = 0;
    ta.addEventListener('input', () => {
      // how tall the typed text is (the box itself is the whole page, so measure it collapsed)
      const hh = ta.style.height; ta.style.height = '0px'; const th = ta.scrollHeight; ta.style.height = hh;
      pg().text = ta.value; pg().th = th;
      if (th > (pg().h || NB_H0) - NB_LINE) { pg().h = Math.ceil((th + NB_LINE * 2) / (NB_PAGE / 2)) * (NB_PAGE / 2); fit(); }
      clearTimeout(tT); tT = setTimeout(save, 700);
    });
    ta.addEventListener('blur', () => { clearTimeout(tT); save(); });
    ta.addEventListener('keydown', (e) => e.stopPropagation());
  }
  const paper = h('div', { class: 'nbpaper' }, sheet);
  const lv = h('canvas', { class: 'nbink' });
  const pgLabel = h('button', { class: 'pg nbpg', onclick: () => pageList() });
  // which read page (between dark lines) is in view: the one under the upper third of the pane
  const sheetJ = () => Math.max(0, Math.floor((paper.scrollTop + paper.clientHeight * 0.3) / (NB_PAGE * kk())));
  const mark = iconBtn(ICON_BMK, 'Bookmark this page', () => { const key0 = nbMk(pg(), sheetJ()), i = nb.marks.indexOf(key0); if (i >= 0) nb.marks.splice(i, 1); else nb.marks.push(key0); save(); foot(); ribbons(); }, { class: 'ghost icon nbmark' });
  const ribbons = () => { sheet.querySelectorAll(':scope > .nbsrib2').forEach((x) => x.remove()); const k = kk(); for (const key0 of nb.marks) { const [id, j] = String(key0).split(':'); if (id !== pg().id) continue; sheet.append(h('i', { class: 'nbsrib2', style: `top:${Math.round(+(j || 0) * NB_PAGE * k)}px` })); } };
  const footEl = h('div', { class: 'rfoot nbfoot' },
    iconBtn(ICON_SWAP, 'Swap sides', () => { const sd = settings().nbSide === 'left' ? 'right' : 'left'; saveSettings({ nbSide: sd }); stage.classList.toggle('nbleft', sd === 'left'); requestAnimationFrame(() => { v.relayout?.(); fit(); }); }, { class: 'ghost icon nbswap' }),
    iconBtn(ICON_PREV, 'Previous notebook page', () => turnTo(nb.cur - 1)), pgLabel, iconBtn(ICON_NEXT, 'Next notebook page', () => turnTo(nb.cur + 1)),
    h('span', { class: 'nbright' }, mark, iconBtn(ICON_NBNEW, 'New section', () => newPage(), { class: 'nbnew' })));
  const grip = h('div', { class: 'nbgrip', 'aria-label': 'Resize notebook' }, h('i'));
  const pane = h('div', { class: 'rpane rnb' }, paper, lv, grip, footEl);
  row.append(pane);
  if (settings().nbSide === 'left') stage.classList.add('nbleft');
  const foot = () => {
    pgLabel.textContent = `§ ${nb.cur + 1} / ${nb.pages.length}`;
    mark.classList.toggle('on', nb.marks.includes(nbMk(pg(), sheetJ())));
    v.inkKeys = [v.inkKey, key()]; refreshUndo();
  };
  // geometry: the page is NB_W logical units wide; k = screen px per unit
  const kk = () => (paper.clientWidth * z) / NB_W;
  const fit = () => {
    const k = kk();
    sheet.style.width = Math.round(paper.clientWidth * z) + 'px';
    sheet.style.height = Math.round((pg().h || NB_H0) * k) + 'px';
    Object.assign(sheet.style, nbRuled(k));
    ribbons();
    if (ta) { if (ta.value !== (pg().text || '')) ta.value = pg().text || ''; ta.style.height = (pg().h || NB_H0) + 'px'; ta.style.transform = `scale(${k})`; }
    const dpr = window.devicePixelRatio || 1;
    for (const c of [lv]) { c.style.left = paper.offsetLeft + 'px'; c.style.top = paper.offsetTop + 'px'; c.style.width = paper.clientWidth + 'px'; c.style.height = paper.clientHeight + 'px'; c.width = Math.round(paper.clientWidth * dpr); c.height = Math.round(paper.clientHeight * dpr); }
    redraw();
  };
  const xf = (g) => { const dpr = window.devicePixelRatio || 1, k = kk(); g.setTransform(dpr * k, 0, 0, dpr * k, -paper.scrollLeft * dpr, -paper.scrollTop * dpr); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = inkColor(); };
  // the ink lives on the paper itself (one canvas per read page), so scrolling moves it with no redrawing
  const tiles = [];
  const redraw = () => {
    const k = kk(), dpr = window.devicePixelRatio || 1, Hp = pg().h || NB_H0, n = Math.max(1, Math.ceil(Hp / NB_PAGE)), W = Math.round(paper.clientWidth * z), th = NB_PAGE * k;
    while (tiles.length < n) { const c = h('canvas', { class: 'nbtile' }); tiles.push(c); sheet.append(c); }
    while (tiles.length > n) tiles.pop().remove();
    const strokes = (S.ink.get(key()) || []).map((st) => { let a = Infinity, b2 = -Infinity; for (let i = 2; i < st.length; i += 2) { if (st[i] < a) a = st[i]; if (st[i] > b2) b2 = st[i]; } return [st, a, b2]; });
    tiles.forEach((c, j) => {
      const cw = Math.round(W * dpr), ch = Math.round(Math.min(th, Hp * k - j * th) * dpr);
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = Math.max(1, ch); }
      c.style.top = (j * th) + 'px'; c.style.width = W + 'px'; c.style.height = (c.height / dpr) + 'px';
      const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, c.width, c.height);
      g.setTransform(dpr * k, 0, 0, dpr * k, 0, -j * th * dpr); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = inkColor();
      const y0 = j * NB_PAGE - 20, y1 = (j + 1) * NB_PAGE + 20;
      for (const [st, a, b2] of strokes) if (b2 >= y0 && a <= y1) { g.lineWidth = inkW(st); smoothStroke(g, st); }
    });
  };
  let raf = 0; const redrawSoon = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; redraw(); }); };
  paper.addEventListener('scroll', () => { mark.classList.toggle('on', nb.marks.includes(nbMk(pg(), sheetJ()))); });
  v.nbRedraw = redraw;
  const turnTo = (i) => { if (i < 0 || i >= nb.pages.length) return; nb.cur = i; save(); paper.scrollTop = 0; foot(); fit(); pane.classList.remove('nbflip'); void pane.offsetWidth; pane.classList.add('nbflip'); };
  const newPage = () => { nb.pages.push(nbNewPage(v.ch)); save(); turnTo(nb.pages.length - 1); };
  const pageList = () => nbSections(b, (i, j) => { turnTo(i); if (j) requestAnimationFrame(() => { paper.scrollTop = j * NB_PAGE * kk(); redraw(); foot(); }); }, nb.cur);
  // input: Pencil writes (eraser tip / eraser button erase); one finger scrolls; two fingers zoom
  const lp = (e) => { const r = paper.getBoundingClientRect(), k = kk(); return [Math.round(((e.clientX - r.left + paper.scrollLeft) / k) * 4) / 4, Math.round(((e.clientY - r.top + paper.scrollTop) / k) * 4) / 4]; };
  let cur = null, erasing = null; const touches = new Map(); let pinch = null, pan = null, tap = null, glide = 0;
  paper.addEventListener('touchstart', (e) => { if ([...e.touches].some((t) => t.touchType === 'stylus')) e.preventDefault(); }, { passive: false });
  const liveDraw = () => { const g = lv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, lv.width, lv.height); if (!cur) return; xf(g); g.lineWidth = inkW(cur); smoothStroke(g, cur); };
  const eraseAt = (e) => {
    const [x, y] = lp(e), R = 12 / kk(), all = S.ink.get(key()) || [];
    const hit = all.filter((st) => { for (let i = 1; i < st.length; i += 2) if (Math.abs(st[i] - x) < R && Math.abs(st[i + 1] - y) < R) return true; return false; });
    if (!hit.length) return; const gone = new Set(hit); S.ink.set(key(), all.filter((st) => !gone.has(st))); erasing.push(...hit); redraw();
  };
  paper.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') {
      e.preventDefault(); e.stopPropagation(); v.lastPen = Date.now(); stage.classList.add('pen');
      if (ta && document.activeElement === ta) ta.blur();
      try { paper.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
      if (v.eraser || (e.buttons & 32)) { erasing = []; eraseAt(e); return; }
      cur = [Math.round(10 * (1 + 1.6 * (e.pressure || 0.5))), ...lp(e)]; liveDraw(); return;
    }
    if (e.pointerType !== 'touch') return;
    e.stopPropagation();
    if (!(ta && e.target === ta && document.activeElement === ta)) try { paper.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    touches.set(e.pointerId, [e.clientX, e.clientY]); cancelAnimationFrame(glide);
    tap = touches.size === 1 ? { id: e.pointerId, x: e.clientX, y: e.clientY, t: Date.now() } : null;
    if (touches.size === 1) pan = { x: e.clientX, y: e.clientY, l: paper.scrollLeft, t: paper.scrollTop };
    if (touches.size === 2) {
      const [a, c] = [...touches.values()], r = paper.getBoundingClientRect();
      const mx = (a[0] + c[0]) / 2 - r.left, my = (a[1] + c[1]) / 2 - r.top;
      pinch = { d: Math.hypot(a[0] - c[0], a[1] - c[1]) || 1, z0: z, lx: (mx + paper.scrollLeft) / kk(), ly: (my + paper.scrollTop) / kk() }; pan = null;
    }
  });
  paper.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'pen') {
      if (erasing) { e.preventDefault(); eraseAt(e); return; }
      if (!cur) return; e.preventDefault();
      for (const ev of penSamples(e)) { const [x, y] = lp(ev), lx = cur[cur.length - 2], ly = cur[cur.length - 1]; if (Math.abs(x - lx) + Math.abs(y - ly) < 0.75 / kk()) continue; cur.push(x, y); }
      const yl = cur[cur.length - 1];
      // continuous writing: the page grows as you reach its bottom
      if (yl > (pg().h || NB_H0) - 120) { pg().h = (pg().h || NB_H0) + NB_PAGE / 2; fit(); save(); }
      liveDraw(); return;
    }
    if (!touches.has(e.pointerId)) return;
    touches.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && touches.size >= 2) {
      const [a, c] = [...touches.values()], r = paper.getBoundingClientRect();
      z = Math.max(1, Math.min(3, pinch.z0 * (Math.hypot(a[0] - c[0], a[1] - c[1]) / pinch.d)));
      const mx = (a[0] + c[0]) / 2 - r.left, my = (a[1] + c[1]) / 2 - r.top;
      sheet.style.width = Math.round(paper.clientWidth * z) + 'px'; sheet.style.height = Math.round((pg().h || NB_H0) * kk()) + 'px';
      const k = kk(); Object.assign(sheet.style, nbRuled(k)); if (ta) ta.style.transform = `scale(${k})`;
      paper.scrollLeft = pinch.lx * k - mx; paper.scrollTop = pinch.ly * k - my; redrawSoon();
    } else if (pan) {
      const now = performance.now(), dt = Math.max(1, now - (pan.lt || now - 16));
      pan.vx = 0.8 * (pan.vx || 0) + 0.2 * ((pan.lx ?? e.clientX) - e.clientX) / dt; pan.vy = 0.8 * (pan.vy || 0) + 0.2 * ((pan.ly ?? e.clientY) - e.clientY) / dt;
      pan.lx = e.clientX; pan.ly = e.clientY; pan.lt = now;
      paper.scrollLeft = pan.l - (e.clientX - pan.x); paper.scrollTop = pan.t - (e.clientY - pan.y);
    }
  });
  const end = (e) => {
    if (e.pointerType === 'pen') {
      if (erasing) { const er = erasing; erasing = null; if (er.length) { S.undo.push({ ink: key(), erased: er, changes: [], label: 'Erase' }); saveInk(key(), true); refreshUndo(); } return; }
      if (!cur) return; const st = cur; cur = null; liveDraw();
      S.ink.set(key(), (S.ink.get(key()) || []).concat([st])); S.undo.push({ ink: key(), changes: [], label: 'Ink' }); saveInk(key()); redraw(); refreshUndo(); return;
    }
    touches.delete(e.pointerId);
    // a still finger tap = start typing (caret at the end of the text unless the page is already being typed on)
    if (tap && tap.id === e.pointerId && e.type === 'pointerup' && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 8 && Date.now() - tap.t < 450 && ta && document.activeElement !== ta) {
      ta.focus({ preventScroll: true }); const n = ta.value.length; try { ta.setSelectionRange(n, n); } catch (_) { /* ignore */ }
    }
    tap = null;
    // a flick keeps the paper gliding, slowing down like a native scroll
    if (!touches.size && pan && !pinch && performance.now() - (pan.lt || 0) < 80 && Math.hypot(pan.vx || 0, pan.vy || 0) > 0.15) {
      let vx = pan.vx * 16, vy = pan.vy * 16; cancelAnimationFrame(glide);
      const step = () => { paper.scrollLeft += vx; paper.scrollTop += vy; vx *= 0.95; vy *= 0.95; if (Math.abs(vx) + Math.abs(vy) > 0.4 && !touches.size) glide = requestAnimationFrame(step); };
      glide = requestAnimationFrame(step);
    }
    if (touches.size < 2) pinch = null;
    if (touches.size === 1) { const [a] = [...touches.values()]; pan = { x: a[0], y: a[1], l: paper.scrollLeft, t: paper.scrollTop }; } else pan = null;
  };
  paper.addEventListener('pointerup', end); paper.addEventListener('pointercancel', end);
  paper.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); z = Math.max(1, Math.min(3, z * (e.deltaY < 0 ? 1.1 : 0.9))); fit(); }, { passive: false });
  // drag the inner edge: the notebook grows over the book (the book is not re-laid out) and turns into a paper notebook; back to half and it returns
  grip.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') return;
    e.preventDefault(); e.stopPropagation();
    try { grip.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    const W0 = pane.offsetWidth, x0 = e.clientX, half = W0, left = stage.classList.contains('nbleft'), portrait = getComputedStyle(row).flexDirection.startsWith('column');
    if (portrait) return;
    if (!pane.classList.contains('nbfloat')) {
      const mw = mainPane.getBoundingClientRect().width; mainPane.style.width = mw + 'px'; mainPane.style.flex = 'none';
      pane.classList.add('nbfloat'); pane.style.width = W0 + 'px';
      v.nbHalf = W0;
    }
    const base = v.nbHalf || half, start = pane.offsetWidth;
    const mv = (ev) => {
      const w = Math.max(base, Math.min(stage.clientWidth - 40, start + (left ? ev.clientX - x0 : x0 - ev.clientX)));
      pane.style.width = w + 'px';
      pane.classList.toggle('nbphys', w > base + 30);
      fit();
    };
    const up = () => {
      grip.removeEventListener('pointermove', mv); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
      if (pane.offsetWidth <= base + 30) {
        pane.classList.add('nbsnap'); pane.style.width = base + 'px';
        setTimeout(() => { pane.classList.remove('nbsnap', 'nbfloat', 'nbphys'); pane.style.width = ''; mainPane.style.flex = ''; mainPane.style.width = ''; fit(); }, 260);
      }
    };
    grip.addEventListener('pointermove', mv); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  for (const t of ['click', 'pointerup']) pane.addEventListener(t, (e) => e.stopPropagation());
  pane.addEventListener('pointerdown', (e) => e.stopPropagation());
  new ResizeObserver(() => { if (S.view === v && pane.isConnected) fit(); }).observe(paper);
  foot(); requestAnimationFrame(fit);
}

// ---------- reference book (a second edition, e.g. Chinese, read side by side; no word analysis) ----------
const ICON_DUAL = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 5.5c3-1 6-1 9 1v13c-3-2-6-2-9-1z"/><path d="M21 5.5c-3-1-6-1-9 1v13c3-2 6-2 9-1z"/></svg>';
async function mountRef(v, b, row, stage) {
  const sel = h('select', { class: 'refsel', 'aria-label': 'Reference chapter' });
  const runHead = h('span', { class: 'runhead' });
  const flow = h('div', { class: 'flow rflow' });
  const ink = h('canvas', { class: 'ink' });
  const pages = h('div', { class: 'pages rpg' }, flow, ink);
  const pgLabel = h('span', { class: 'pg' });
  const foot = h('div', { class: 'rfoot' }, iconBtn(ICON_PREV, 'Previous page (reference)', () => turn(-1)), pgLabel, iconBtn(ICON_NEXT, 'Next page (reference)', () => turn(1)));
  foot.append(h('label', { class: 'refhead' }, runHead, sel));
  const pane = h('div', { class: 'rpane rref' }, pages, foot);
  row.append(pane);
  flow.append(h('p', { class: 'mute' }, 'Loading…'));
  let data;
  try { data = await getChapter(b.ref.asset); } catch (e) { flow.replaceChildren(h('p', { class: 'err' }, 'Reference failed to load')); return; }
  if (S.view !== v) return;
  const chs = data.chapters || [];
  if (!chs.length) return;
  sel.replaceChildren(...chs.map((c, i) => h('option', { value: i }, c.t || `Part ${i + 1}`)));
  const st = { rch: refChFor(b, v.ch, chs.length), sp: 0, step: 1, nsp: 1 };
  const style = () => { applyReadStyle(stage, flow); flow.lang = b.ref.lang || ''; flow.classList.remove('hlA', 'hlB', 'hlC'); };
  const show = (rch, sp) => {
    st.rch = rch; sel.value = String(rch); runHead.textContent = chs[rch].t || `${rch + 1}`;
    v.refKey = `${v.bookId}-ref-${rch}`;
    restoreInkDraft(v.refKey);
    const c = chs[rch];
    flow.replaceChildren(h('h2', { class: 'rch' }, c.t || ''), ...(c.paras || []).map((p, i) => (i === 0 && p.trim().toLowerCase() === String(c.t || '').trim().toLowerCase()) ? null : refPara(p, i)).filter(Boolean));
    style();
    paintNotes(flow, v.bookId, rch, true);
    st.sp = sp === 'end' ? 1e6 : (sp ?? b.refSp?.[rch] ?? 0);
    layout();
  };
  const save = () => {
    clearTimeout(st.t);
    st.t = setTimeout(() => {
      b.refMap = { ...(b.refMap || {}), [v.ch]: st.rch }; b.refSp = { ...(b.refSp || {}), [st.rch]: st.sp };
      queueWrite(v.bookId, { refMap: b.refMap, refSp: b.refSp });
    }, 800);
  };
  const layout = () => {
    if (!pages.isConnected) return;
    const { W, H, gap } = sharedPage(pages, 'ref', false);
    flow.style.right = 'auto'; flow.style.width = W + 'px';
    flow.style.columnWidth = 'auto'; flow.style.columnCount = 1; flow.style.columnGap = `${gap}px`; flow.style.height = H + 'px';
    st.step = W + gap; v.refStep = st.step;
    st.nsp = Math.max(1, Math.ceil((flow.scrollWidth + gap) / st.step));
    st.sp = Math.max(0, Math.min(st.sp, st.nsp - 1));
    const dpr = window.devicePixelRatio || 1;
    ink.width = W * dpr; ink.height = pages.clientHeight * dpr;
    noteBoxes(flow);
    place(0);
  };
  const place = (d, old) => {
    if (d && turnMode() === 'flip') turnAnim(pages, flow, old, st.sp, st.step, d);
    else flow.style.transition = d && turnMode() === 'slide' ? '' : 'none';
    flow.style.transform = `translateX(${-st.sp * st.step}px)`;
    pgLabel.textContent = `${st.sp + 1} / ${st.nsp}`;
    redraw();
  };
  const turn = (d) => {
    if (d > 0 && st.sp >= st.nsp - 1) { if (st.rch < chs.length - 1) { show(st.rch + 1, 0); save(); } return; }
    if (d < 0 && st.sp <= 0) { if (st.rch > 0) { show(st.rch - 1, 'end'); save(); } return; }
    const old = st.sp; st.sp += d; pageSound(); place(d, old); save();
  };
  v.refTurn = turn;
  // highlights and comments on the reference book (kept per reference chapter)
  flow.vaCtx = { ref: true, ch: () => st.rch, sp: () => st.sp, title: b.ref.title || '', chTitle: () => chs[st.rch]?.t || '' };
  v.refPaint = () => paintNotes(flow, v.bookId, st.rch, true);
  if (TOUCH_DEV) customSelect(v, stage, pages, flow, flow.vaCtx);
  else {
    const onSel = () => { if (S.view !== v) { document.removeEventListener('selectionchange', onSel); return; } const sl = getSelection(); if (!sl || sl.isCollapsed || !flow.contains(sl.anchorNode)) return; clearTimeout(st.selT); st.selT = setTimeout(() => selPopover(flow), 350); };
    document.addEventListener('selectionchange', onSel);
    pages.addEventListener('click', (e) => { const ns = e.target.closest?.('[data-n]'); if (ns && !hasSel()) notePopover(ns, true); });
  }
  sel.onchange = () => { show(+sel.value, 0); save(); };
  // handwriting on the reference page (same rules as the main page)
  const redraw = () => {
    const g = ink.getContext('2d'), dpr = window.devicePixelRatio || 1;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ink.width, ink.height);
    g.setTransform(dpr, 0, 0, dpr, -st.sp * st.step * dpr, 0);
    g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = inkColor();
    for (const s2 of S.ink.get(v.refKey) || []) {
      g.lineWidth = inkW(s2); smoothStroke(g, s2);
    }
  };
  v.refRedraw = redraw;
  penInk(pages, ink, stage, v, () => v.refKey, () => st.sp * st.step, redraw);
  // finger: tap the outer edges or swipe to turn the reference only
  let sx = null, sy = 0, t0 = 0;
  pages.addEventListener('pointerdown', (e) => { if (e.pointerType === 'touch') { sx = e.clientX; sy = e.clientY; t0 = Date.now(); } });
  pages.addEventListener('pointerup', (e) => {
    if (sx == null || e.pointerType !== 'touch') return;
    const dx = e.clientX - sx, dy = e.clientY - sy; sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - t0 < 800) { pages.dataset.swiped = Date.now(); turn(dx < 0 ? 1 : -1); }
  });
  pages.addEventListener('click', (e) => {
    if (hasSel() || Date.now() - (v.lastPen || 0) < 600 || Date.now() - (+pages.dataset.swiped || 0) < 400) return;
    const r = pages.getBoundingClientRect(), x = e.clientX - r.left;
    if (x < r.width * 0.15) turn(-1); else if (x > r.width * 0.85) turn(1);
  });
  { const ro2 = new ResizeObserver(() => layout()); ro2.observe(pages); ro2.observe(pages.parentElement); }
  show(st.rch);
}
// Apple Pencil strokes on one pane: pen only, flow coordinates, kept until you leave (then "Keep handwriting?")
function penInk(pages, ink, stage, v, keyOf, offOf, redraw) {
  let cur = null, erasing = null;
  const live = makeLive(pages);
  const stylus = (e) => [...(e.touches || [])].some((t) => t.touchType === 'stylus');
  pages.addEventListener('touchstart', (e) => { if (stylus(e)) { e.preventDefault(); stage.classList.add('pen'); } }, { passive: false });
  pages.addEventListener('touchmove', (e) => { if (stylus(e)) e.preventDefault(); }, { passive: false });
  const pt = (e) => { const r = pages.getBoundingClientRect(); return [Math.round((e.clientX - r.left + offOf()) * 4) / 4, Math.round((e.clientY - r.top) * 4) / 4]; };
  const eraseAt = (e) => {
    const [x, y] = pt(e), R = 14, key = keyOf();
    const all = S.ink.get(key) || [];
    const hit = all.filter((s2) => { for (let i = 1; i < s2.length; i += 2) if (Math.abs(s2[i] - x) < R && Math.abs(s2[i + 1] - y) < R) return true; return false; });
    if (!hit.length) return;
    const gone = new Set(hit);
    S.ink.set(key, all.filter((s2) => !gone.has(s2)));
    const pend = S.inkPend?.get(key);
    for (const s2 of hit) { if (pend?.has(s2)) pend.delete(s2); else erasing.saved = true; erasing.push(s2); }
    redraw();
  };
  pages.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'pen') return;
    v.lastPen = Date.now();
    e.preventDefault(); e.stopPropagation(); getSelection()?.removeAllRanges(); stage.classList.add('pen');
    if (v.eraser || (e.buttons & 32)) { erasing = []; eraseAt(e); return; }
    try { pages.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    cur = [Math.round(10 * (1 + 1.6 * (e.pressure || 0.5))), ...pt(e)];
    live.draw(cur, offOf(), inkColor());
  });
  pages.addEventListener('pointermove', (e) => {
    if (erasing && e.pointerType === 'pen') { e.preventDefault(); eraseAt(e); return; }
    if (!cur || e.pointerType !== 'pen') return;
    e.preventDefault();
    for (const ev of penSamples(e)) {
      const [x, y] = pt(ev), lx = cur[cur.length - 2], ly = cur[cur.length - 1];
      if (Math.abs(x - lx) + Math.abs(y - ly) < 0.75) continue;
      cur.push(x, y);
    }
    live.draw(cur, offOf(), inkColor(), penPredicted(e, pt));
  });
  const end = (e) => {
    const key = keyOf();
    if (erasing && e.pointerType === 'pen') { const er = erasing; erasing = null; if (er.length) { S.undo.push({ ink: key, erased: er, changes: [], label: 'Erase' }); if (er.saved) saveInk(key, true); refreshUndo(); } return; }
    if (!cur || e.pointerType !== 'pen') return;
    const s2 = cur; cur = null;
    live.clear();
    S.ink.set(key, (S.ink.get(key) || []).concat([s2]));
    S.undo.push({ ink: key, changes: [], label: 'Ink' });
    (S.inkPend = S.inkPend || new Map()).set(key, (S.inkPend.get(key) || new Set()).add(s2)); clearTimeout(S.draftT); S.draftT = setTimeout(saveInkDraft, 800);
    redraw(); refreshUndo();
  };
  pages.addEventListener('pointerup', end);
  pages.addEventListener('pointercancel', end);
}
// before the reference book goes: keep its highlights/comments and handwriting (shown in Notes / Notebook) or delete them
function refHasNotes(bookId) { return notesOf(bookId).some((n) => n.ref && !n.gone) || [...S.ink.keys()].some((k) => k.startsWith(bookId + '-ref-') && S.ink.get(k)?.length); }
function retireRefNotes(bookId, keep) {
  const items = notesOf(bookId);
  if (items.some((n) => n.ref && !n.gone)) saveNotes(bookId, keep ? items.map((n) => (n.ref && !n.gone ? { ...n, gone: 1 } : n)) : items.filter((n) => !n.ref || n.gone));
  const tag = '-xref' + Date.now().toString(36) + '-';
  for (const k of [...S.ink.keys()]) {
    if (!k.startsWith(bookId + '-ref-') || !S.ink.get(k)?.length) continue;
    if (keep) { const nk = bookId + tag + k.slice((bookId + '-ref-').length); S.ink.set(nk, S.ink.get(k)); if (S.inkMeta?.has(k)) S.inkMeta.set(nk, S.inkMeta.get(k)); queueWrite('ink-' + nk, inkDoc(nk), true); }
    S.ink.set(k, []); queueWrite('ink-' + k, { s: [] }, true);
  }
}
function askRefNotes(bookId) {
  return new Promise((resolve) => {
    if (!refHasNotes(bookId)) return resolve(true);
    const m = modal([h('h2', {}, 'Notes on the reference book'),
      h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px;flex-wrap:wrap' },
        h('button', { onclick: () => { m.remove(); resolve(null); } }, 'Cancel'),
        h('button', { onclick: () => { m.remove(); retireRefNotes(bookId, false); resolve(true); } }, 'Delete notes'),
        h('button', { class: 'primary', onclick: () => { m.remove(); retireRefNotes(bookId, true); resolve(true); } }, 'Keep notes'))]);
    m.onclick = null;
  });
}
async function importRefBook(bookId, file) {
  const b = S.books.get(bookId); if (!b) return;
  if (b.ref && (await askRefNotes(bookId)) == null) return;
  const status = h('p', { class: 'mute' }, 'Reading EPUB…');
  const m = modal([h('h2', {}, 'Reference book'), status]);
  try {
    const zip = await window.JSZip.loadAsync(file);
    const bk = await parseEpub(zip, DOMParser);
    if (!bk.chapters.length) throw new Error('No text found');
    status.textContent = 'Saving…';
    const asset = await putJson({ title: bk.meta.title, chapters: bk.chapters.map((c) => ({ t: (c.title || '').slice(0, 200), paras: c.paras })) });
    b.ref = { asset, title: (bk.meta.title || file.name).slice(0, 300), lang: bk.meta.lang || '', n: bk.chapters.length };
    b.refOn = true; b.refMap = {}; b.refSp = {};
    queueWrite(bookId, { ref: b.ref, refOn: true });
    m.remove(); toast('Reference book added'); render();
  } catch (e) {
    status.className = 'err'; status.textContent = 'Import failed: ' + (e.message || e);
    m.querySelector('.sheet').append(h('button', { onclick: () => m.remove() }, 'Close'));
  }
}
// which reference chapter goes with chapter ch: an explicit match, else follow the nearest earlier match (keeps a shift going)
function refChFor(b, ch, n) {
  const m = b.refMap || {};
  if (m[ch] != null) return Math.max(0, Math.min(n - 1, +m[ch]));
  let k = -1; for (const key of Object.keys(m)) { const i = +key; if (m[key] != null && i < ch && i > k) k = i; }
  const r = k >= 0 ? +m[k] + (ch - k) : ch;
  return Math.max(0, Math.min(n - 1, r));
}
async function matchChapters(id) {
  const b = S.books.get(id); if (!b?.ref) return;
  let data; try { data = await getChapter(b.ref.asset); } catch (e) { toast('Reference failed to load'); return; }
  const rchs = data.chapters || []; if (!rchs.length) return;
  const snip = (c) => { const p = (c.paras || []).find((x) => x && x.trim().length > 20) || (c.paras || [])[0] || ''; return p.trim().slice(0, 48); };
  const ropts = rchs.map((c, i) => [i, `${i + 1}. ${(c.t || 'Part ' + (i + 1)).slice(0, 40)}${snip(c) ? ' — ' + snip(c) : ''}`]);
  let orig = null; const list = h('div', { class: 'chmatch' });
  const draw = () => {
    list.replaceChildren(...b.chapters.map((c, i) => {
      const cur = refChFor(b, i, rchs.length), own = b.refMap?.[i] != null;
      const sel = h('select', { onchange: () => {
        const m = { ...(b.refMap || {}) };
        for (const k of Object.keys(m)) if (+k > i) m[k] = null;   // later chapters follow this one (null = cleared; writes merge)
        m[i] = +sel.value; b.refMap = m; queueWrite(id, { refMap: m }); draw();
      } }, ropts.map(([val, t]) => { const o = h('option', { value: val }, t); if (val === cur) o.selected = true; return o; }));
      return h('div', { class: 'chmrow' + (own ? ' own' : '') }, h('span', { class: 'chmt' }, `${i + 1}. ${c.t || 'Chapter ' + (i + 1)}`), sel);
    }));
  };
  draw();
  const m = modal([h('h2', {}, 'Match chapters'), list,
    h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:14px' },
      h('button', { onclick: () => { const m = {}; for (const k of Object.keys(b.refMap || {})) m[k] = null; b.refMap = m; queueWrite(id, { refMap: m }); draw(); } }, 'Reset'),
      h('button', { class: 'primary', onclick: () => m.remove() }, 'Done'))]);
  m.classList?.add('wide');
}
function refRow(id) {
  const b = S.books.get(id);
  const fi = h('input', { type: 'file', accept: '.epub,application/epub+zip', style: 'display:none', onchange: () => { const f = fi.files[0]; fi.value = ''; if (f) importRefBook(id, f); } });
  if (!b.ref) return h('div', { class: 'setrow refrow' }, h('span', {}, 'Reference book'), h('span', {}, fi, h('button', { class: 'small imp', onclick: () => fi.click() }, '+ Add EPUB')));
  return h('div', { class: 'setrow refrow' }, h('span', {}, 'Reference', h('span', { class: 'mute small', style: 'margin-left:10px' }, b.ref.title)),
    h('span', { style: 'display:flex;gap:8px;align-items:center' }, fi, moreMenu([['Match chapters', () => matchChapters(id)], ['Replace', () => fi.click()],
      ['Remove', async () => { if ((await askRefNotes(id)) == null) return; delete b.ref; b.refOn = false; queueWrite(id, { ref: null, refOn: false }); render(); }, 'danger']])));
}

// book-like page turn: a leaf hinged at the spine turns over, showing the old page on its front and the new page on its back
let flipCleanup = null;
// computers slide; touch devices can turn pages like paper
// no pinch / double-tap zoom of the whole app (iOS ignores the viewport tag in some cases)
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
// handwriting only where a Pencil can be: a touch screen of tablet size (not a phone, not a computer)
const isPhone = () => Math.min(innerWidth, innerHeight) < 600;
const PEN_DEV = () => TOUCH_DEV && !isPhone();
let swiping = false;
// touch screens: swipe right from the left edge = Back, the page follows the finger (the reader keeps its own page swipes)
(() => {
  let sx = null, sy = 0, t0 = 0, dx = 0, drag = false, under = null;
  const reset = () => { $app.style.minHeight = ''; $app.style.transformOrigin = ''; $app.style.borderRadius = ''; $app.style.transform = ''; $app.style.boxShadow = ''; $app.style.transition = ''; $app.style.position = ''; $app.style.zIndex = ''; $app.style.background = ''; under?.remove(); under = null; };
  // the page you are going back to sits underneath and slides in with the finger
  const showUnder = () => {
    const prev = navHist[navHist.length - 1], sn = prev?._snap; if (!sn) return;
    under = h('div', { class: 'swipeunder', 'aria-hidden': 'true' });
    const inner = sn.node; inner.style.transform = `translateY(${-sn.y}px)`;
    under.append(inner); document.body.append(under);
    $app.style.position = 'relative'; $app.style.zIndex = '2'; $app.style.background = 'var(--bg)';
  };
  addEventListener('touchstart', (e) => {
    const t = e.touches[0];
    sx = e.touches.length === 1 && t.clientX < 28 && S.view?.name !== 'read' && S.view?.name !== 'home' && !document.querySelector('.modal') && (LK.el?.isConnected || document.querySelector('.top > button.backbtn')) ? t.clientX : null;
    sy = t?.clientY; t0 = Date.now(); dx = 0; drag = false;
  }, { passive: true });
  addEventListener('touchmove', (e) => {
    if (sx == null) return;
    const t = e.touches[0]; dx = Math.max(0, t.clientX - sx);
    if (!drag && Math.abs(t.clientY - sy) > 30 && dx < 20) { sx = null; return; }
    if (LK.el?.isConnected) return;
    if (!drag && dx > 8) { drag = true; showUnder(); }
    if (drag && S.view._zoom) {
      // a page that zoomed open shrinks as you pull it, ready to fly back into its card
      const p = Math.min(1, dx / innerWidth), sc = 1 - 0.22 * p;
      $app.style.transition = 'none'; $app.style.transformOrigin = `50% ${scrollY + innerHeight / 2}px`; $app.style.transform = `translateX(${(dx * 0.35).toFixed(1)}px) scale(${sc.toFixed(4)})`; $app.style.boxShadow = '0 10px 40px rgba(0,0,0,.18)'; $app.style.background = 'var(--bg)'; $app.style.minHeight = '100vh'; $app.style.borderRadius = `${Math.round(18 * p * 3) > 18 ? 18 : Math.round(18 * p * 3)}px`;
      S.view._drag = { x: +(dx * 0.35).toFixed(1), s: +sc.toFixed(4) };
    } else if (drag) {
      $app.style.transition = 'none'; $app.style.transform = `translateX(${dx}px)`; $app.style.boxShadow = '-12px 0 30px rgba(0,0,0,.12)';
      if (under && S.view._zoom) { under.style.transition = 'none'; under.style.opacity = '1'; }
      else if (under) { under.style.transition = 'none'; under.style.transform = `translateX(${(-0.28 * (innerWidth - dx)).toFixed(1)}px)`; under.style.opacity = String(0.55 + 0.45 * dx / innerWidth); }
    }
  }, { passive: true });
  const end = () => {
    if (sx == null) return; sx = null;
    const fast = dx > 40 && Date.now() - t0 < 300;
    if (LK.el?.isConnected) { if (dx > 70 || fast) popLookup?.(); return; }
    if (!drag) return;
    const back = document.querySelector('.top > button.backbtn');
    if ((dx > innerWidth * 0.33 || fast) && back && S.view._zoom) {
      swiping = true; back.click(); swiping = false; reset();
    } else if ((dx > innerWidth * 0.33 || fast) && back) {
      $app.style.transition = 'transform .18s ease-out'; $app.style.transform = `translateX(${innerWidth}px)`;
      if (under) { under.style.transition = 'transform .18s ease-out, opacity .18s'; under.style.transform = 'none'; under.style.opacity = '1'; }
      setTimeout(() => { swiping = true; back.click(); swiping = false; reset(); }, 175);
    } else {
      $app.style.transition = 'transform .2s ease-out, border-radius .2s'; $app.style.transform = S.view._zoom ? 'translateX(0) scale(1)' : 'translateX(0)'; $app.style.borderRadius = '0px'; S.view._drag = null;
      if (under && S.view._zoom) { under.style.transition = 'opacity .2s'; under.style.opacity = '0'; } else if (under) { under.style.transition = 'transform .2s ease-out'; under.style.transform = `translateX(${-0.28 * innerWidth}px)`; }
      setTimeout(reset, 220);
    }
  };
  addEventListener('touchend', end, { passive: true });
  addEventListener('touchcancel', end, { passive: true });
})();
let TOUCH_DEV = (() => { try { return navigator.maxTouchPoints > 0 || matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } })();
const turnMode = () => rset().turn || 'flip';
// a soft paper rustle made on the spot (filtered noise, no sound file); Settings → Audio → Page turn sound
let PSND = null;
function pageSound(force) {
  if (!force && !settings().turnSound) return;
  try {
    const C = PSND || (PSND = new (window.AudioContext || window.webkitAudioContext)());
    if (C.state === 'suspended') C.resume();
    const t = C.currentTime + 0.01, dur = 0.42, sr = C.sampleRate, n = Math.floor(sr * dur);
    const buf = C.createBuffer(1, n, sr), d = buf.getChannelData(0);
    // grainy noise: paper fibres catch now and then
    let last = 0; for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; last = last * 0.6 + w * 0.4; d[i] = (Math.random() < 0.02 ? w * 2.2 : last) * (0.7 + 0.3 * Math.sin(i / sr * 90)); }
    const src = C.createBufferSource(); src.buffer = buf;
    const bp = C.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.8;
    bp.frequency.setValueAtTime(2600, t); bp.frequency.exponentialRampToValueAtTime(900, t + dur);
    const hp = C.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 350;
    const g = C.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.05); g.gain.exponentialRampToValueAtTime(0.07, t + 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(bp); bp.connect(hp); hp.connect(g); g.connect(C.destination);
    src.start(t); src.stop(t + dur + 0.02);
  } catch (_) { /* no audio here */ }
}
// the paper is the whole reader stage, so margins turn with the text
function paperFrame(pages) {
  const stage = pages.parentElement;
  return { stage, ox: pages.offsetLeft, oy: pages.offsetTop, SW: stage.clientWidth, SH: stage.clientHeight, W: pages.clientWidth, H: pages.clientHeight };
}
function paperRegion(fr, flow, sp, step, x0, w, extra = '') {
  const f = h('div', { style: `position:absolute;top:0;left:0;width:${w}px;height:${fr.SH}px;overflow:hidden;background:var(--rbg);transform-origin:0 0;${extra}` });
  const win = h('div', { style: `position:absolute;left:${fr.ox - x0}px;top:${fr.oy}px;width:${fr.W}px;height:${fr.H}px;overflow:hidden` });
  const c = flow.cloneNode(true);
  c.style.transition = 'none'; c.style.width = flow.style.width || fr.W + 'px'; c.style.right = 'auto';
  c.style.transform = `translateX(${-sp * step}px)`;
  c.querySelectorAll('.rdcur,.rabox').forEach((e) => (e.classList.contains('rabox') ? e.remove() : e.classList.remove('rdcur')));
  // poems: word spans carry no colour there, so the moving copies can be plain text (far less to lay out per turn)
  if (flow.closest('.reader.poem')) c.querySelectorAll('p').forEach((p) => { if (!p.querySelector('.hl,.hlc')) p.textContent = p.textContent; });
  win.append(c); f.append(win);
  return f;
}
function flipPage(pages, flow, oldSp, newSp, step, d) {
  flipCleanup?.();
  flow.style.transition = 'none';
  const fr = paperFrame(pages);
  const W = fr.SW, H = fr.SH, two = fr.W >= 760, half = W / 2;
  const layer = h('div', { class: 'flip', style: `position:absolute;inset:0;z-index:6;pointer-events:none;perspective:${Math.round(W * 2.2)}px` });
  const region = (sp, x0, w, extra = '') => paperRegion(fr, flow, sp, step, x0, w, extra);
  const shade = (from, to) => { const sh = h('div', { style: 'position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.28),rgba(0,0,0,0) 60%)' }); return [sh, from, to]; };
  const anims = [];
  const ease = { duration: 620, easing: 'cubic-bezier(.45,.05,.25,1)', fill: 'forwards' };
  if (two) {
    // flat (2D) turn: the old half folds into the spine, then the new half unfolds on the other side.
    // No 3D faces, so no browser draws one page through another.
    const fwd = d > 0;
    const still = region(oldSp, fwd ? 0 : half, half, `left:${fwd ? 0 : half}px`);
    const front = region(oldSp, fwd ? half : 0, half, `left:${fwd ? half : 0}px;transform-origin:${fwd ? 'left' : 'right'} center;box-shadow:0 0 24px rgba(0,0,0,.18)`);
    const back = region(newSp, fwd ? 0 : half, half, `left:${fwd ? 0 : half}px;transform-origin:${fwd ? 'right' : 'left'} center;transform:scaleX(0);box-shadow:0 0 24px rgba(0,0,0,.18)`);
    const g1 = h('div', { style: `position:absolute;inset:0;background:linear-gradient(${fwd ? 90 : 270}deg,rgba(0,0,0,.35),rgba(0,0,0,.08) 70%,rgba(0,0,0,0));opacity:0` });
    const g2 = h('div', { style: `position:absolute;inset:0;background:linear-gradient(${fwd ? 270 : 90}deg,rgba(0,0,0,.3),rgba(0,0,0,.05) 70%,rgba(0,0,0,0));opacity:.9` });
    front.append(g1); back.append(g2);
    layer.append(still, front, back);
    fr.stage.append(layer);
    const half1 = { duration: 300, easing: 'cubic-bezier(.5,0,.9,.6)', fill: 'forwards' };
    const half2 = { duration: 320, delay: 300, easing: 'cubic-bezier(.1,.4,.5,1)', fill: 'forwards' };
    anims.push(front.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], half1), g1.animate([{ opacity: 0 }, { opacity: 1 }], half1));
    anims.push(back.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], half2), g2.animate([{ opacity: 0.9 }, { opacity: 0 }], half2));
  } else {
    // one page: the old page folds away to the left (forward) or the new one unfolds from the left (back)
    const fwd = d > 0;
    const under = fwd ? null : region(oldSp, 0, W);
    const leaf = region(fwd ? oldSp : newSp, 0, W, 'transform-origin:left center;box-shadow:0 0 30px rgba(0,0,0,.2)');
    const g = h('div', { style: 'position:absolute;inset:0;background:linear-gradient(90deg,rgba(0,0,0,.3),rgba(0,0,0,.06) 70%,rgba(0,0,0,0))' });
    leaf.append(g);
    if (under) layer.append(under);
    layer.append(leaf);
    fr.stage.append(layer);
    const kf = fwd ? [{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }] : [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }];
    anims.push(leaf.animate(kf, ease), g.animate(fwd ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 1 }, { opacity: 0 }], ease));
  }
  let done = false;
  const end = () => { if (done) return; done = true; layer.remove(); flipCleanup = null; };
  flipCleanup = end;
  Promise.all(anims.map((a) => a.finished)).then(end, end);
  setTimeout(end, 1200);
}
// soft page curl: drag a page corner with a finger (or mouse); the fold follows the pointer
function pageCurl(pages, flow, v, d, startX, startY, flowUnder, src) {
  flipCleanup?.();
  if (flowUnder) flow.style.transition = 'none';
  const fr = paperFrame(pages);
  const W = fr.SW, H = fr.SH, two = fr.W >= 760, half = two ? W / 2 : W;
  startX += fr.ox; startY += fr.oy;
  const oldSp = v.sp, newSp = v.sp + d, step = v.step;
  const fwd = d > 0;
  const spineX = two ? half : 0;
  const R = fwd ? [spineX, W] : [0, spineX];          // the turning page, x range
  const C = { x: fwd ? W : 0, y: startY > H / 2 ? H : 0 };
  const layer = h('div', { class: 'flip curl', style: 'position:absolute;inset:0;z-index:6;pointer-events:none' });
  const region = (sp) => paperRegion(fr, flow, sp, step, 0, W);
  const poly = (pts) => pts.length < 3 ? 'polygon(0 0,0 0,0 0)' : `polygon(${pts.map((p) => `${p.x.toFixed(1)}px ${p.y.toFixed(1)}px`).join(',')})`;
  const rect = (x0, x1) => [{ x: x0, y: 0 }, { x: x1, y: 0 }, { x: x1, y: H }, { x: x0, y: H }];
  // keep only the points on one side of the fold (Sutherland–Hodgman against one line)
  const clip = (pts, f) => {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length], fa = f(a), fb = f(b);
      if (fa <= 0) out.push(a);
      if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) { const t = fa / (fa - fb); out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
    }
    return out;
  };
  // fewer copies of the chapter = smoother: the live text is the page underneath when it already shows the new page,
  // and the resting half and the turning page share one copy (two shapes in one clip path)
  const rg = (k, sp) => src?.[k] ? paperRegion(fr, src[k][0], src[k][1], src[k][2] || step, 0, W) : region(sp);
  const under = flowUnder ? h('div', { style: 'display:none' }) : rg('under', newSp), still = h('div', { style: 'display:none' }), front = rg('front', oldSp);
  for (const el of [under, front]) { el.style.willChange = 'clip-path'; el.style.contain = 'strict'; }
  const back = two ? rg('back', newSp) : h('div', { style: `position:absolute;top:0;left:0;width:${W}px;height:${H}px;background:var(--rbg);transform-origin:0 0` });
  under.style.clipPath = poly(rect(R[0], R[1]));
  const stillPts = two ? (fwd ? rect(0, spineX) : rect(spineX, W)) : [];
  const sub = (pts) => (pts.length < 3 ? '' : 'M' + pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L') + ' Z');
  const frontClip = (pts) => `path('${sub(pts)} ${sub(stillPts)}')`;
  const shadeU = h('div', { style: 'position:absolute;inset:0' });   // shadow the leaf casts on the page below
  const shadeB = h('div', { style: 'position:absolute;inset:0' });   // light/shade on the back of the leaf
  const edge = h('div', { style: 'position:absolute;inset:0' });     // soft shadow around the lifted leaf
  layer.append(under, still, shadeU, front, edge, back, shadeB);
  fr.stage.append(layer);
  // one sentence: the copy must sit exactly on the live sentence, or the line visibly jumps as the turn starts
  if (flow.closest('.reader.one') && !src && flowUnder) {
    const align = (reg, sp0) => { const cl = reg.querySelector('.flow'), a = flow.querySelectorAll(':scope > .opage')[sp0]?.querySelector('p'), b = cl?.querySelectorAll(':scope > .opage')[sp0]?.querySelector('p'); if (!a || !b) return; const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect(), dx = ra.left - rb.left, dy = ra.top - rb.top; if (Math.abs(dx) > 0.2 || Math.abs(dy) > 0.2) cl.style.transform = `translate(${-sp0 * step + dx}px,${dy}px)`; };
    try { align(front, oldSp); } catch (_) { /* ignore */ }
  }
  const grad = (dir, s, stops) => {
    const th = Math.atan2(dir.x, -dir.y);
    const L = Math.abs(W * Math.sin(th)) + Math.abs(H * Math.cos(th));
    const s0 = (s.x - (W / 2 - dir.x * L / 2)) * dir.x + (s.y - (H / 2 - dir.y * L / 2)) * dir.y;
    return `linear-gradient(${(th * 180 / Math.PI).toFixed(1)}deg,${stops.map(([c, o]) => `${c} ${(s0 + o).toFixed(1)}px`).join(',')})`;
  };
  const S1 = { x: spineX, y: C.y }, S2 = { x: spineX, y: H - C.y };
  const R1 = two ? half : W, R2 = Math.hypot(R1, H);
  let P = { ...C };
  const place = (px, py) => {
    let p = { x: px, y: Math.max(-H * 0.1, Math.min(H * 1.1, py)) };
    // the paper is attached at the spine: the corner can't move further from it than the page is wide
    let dx = p.x - S1.x, dy = p.y - S1.y, r = Math.hypot(dx, dy);
    if (r > R1) { p = { x: S1.x + dx / r * R1, y: S1.y + dy / r * R1 }; }
    dx = p.x - S2.x; dy = p.y - S2.y; r = Math.hypot(dx, dy);
    if (r > R2) { p = { x: S2.x + dx / r * R2, y: S2.y + dy / r * R2 }; }
    P = p;
    const vx = C.x - p.x, vy = C.y - p.y, len = Math.hypot(vx, vy);
    if (len < 0.5) { front.style.clipPath = frontClip(rect(R[0], R[1])); back.style.display = shadeB.style.display = shadeU.style.display = edge.style.display = 'none'; return; }
    back.style.display = shadeB.style.display = shadeU.style.display = edge.style.display = '';
    const n = { x: vx / len, y: vy / len }, M = { x: (C.x + p.x) / 2, y: (C.y + p.y) / 2 };
    const side = (q) => (q.x - M.x) * n.x + (q.y - M.y) * n.y;       // > 0: the part that has been lifted
    const page = rect(R[0], R[1]);
    const keep = clip(page, side);
    const lifted = clip(page, (q) => -side(q));
    const refl = (q) => { const k = 2 * side(q); return { x: q.x - k * n.x, y: q.y - k * n.y }; };
    front.style.clipPath = frontClip(keep);
    // back of the leaf: the next page, mirrored at the spine then at the fold (two mirrors = a rotation, so text reads normally)
    const a = 1 - 2 * n.x * n.x, b = -2 * n.x * n.y, dd = 1 - 2 * n.y * n.y, k = 2 * (M.x * n.x + M.y * n.y);
    const e = k * n.x, f = k * n.y;
    if (two) {
      // compose with x -> 2*spine - x
      back.style.transform = `matrix(${-a},${-b},${b},${dd},${(a * 2 * spineX + e).toFixed(2)},${(b * 2 * spineX + f).toFixed(2)})`;
      back.style.clipPath = poly(lifted.map((q) => ({ x: 2 * spineX - q.x, y: q.y })));
    } else {
      back.style.transform = 'none';
      back.style.clipPath = poly(lifted.map(refl));
    }
    const lp = poly(lifted.map(refl));
    const dark = isDark();
    shadeB.style.clipPath = lp;
    shadeB.style.background = grad({ x: -n.x, y: -n.y }, M, dark ? [['rgba(255,255,255,.10)', 0], ['rgba(255,255,255,.03)', 18], ['rgba(0,0,0,.25)', 60], ['rgba(0,0,0,0)', 140]] : [['rgba(0,0,0,.16)', 0], ['rgba(255,255,255,.0)', 16], ['rgba(0,0,0,.05)', 50], ['rgba(0,0,0,0)', 160]]);
    shadeU.style.clipPath = poly(lifted);
    shadeU.style.background = grad(n, M, [[`rgba(0,0,0,${dark ? .6 : .32})`, 0], ['rgba(0,0,0,0)', Math.min(60, len / 2 + 8)]]);
    edge.style.clipPath = poly(keep);
    edge.style.background = grad({ x: -n.x, y: -n.y }, M, [[`rgba(0,0,0,${dark ? .35 : .12})`, 0], ['rgba(0,0,0,0)', Math.min(40, len / 3 + 6)]]);
  };
  place(C.x, C.y);
  let raf = 0, done = false;
  const tween = (to, ms, cb) => {
    cancelAnimationFrame(raf);
    const from = { ...P }, t0 = performance.now();
    const tick = (t) => {
      const u = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - u, 3);
      place(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e);
      if (u < 1) raf = requestAnimationFrame(tick); else cb();
    };
    raf = requestAnimationFrame(tick);
  };
  const end = () => { if (done) return; done = true; cancelAnimationFrame(raf); layer.remove(); if (flipCleanup === end) flipCleanup = null; };
  flipCleanup = end;
  const dragOff = { x: C.x - startX, y: C.y - startY };   // keep the corner where the finger grabbed it
  return {
    move: (x, y) => place(x + fr.ox + dragOff.x * 0.4, y + fr.oy + dragOff.y * 0.4),
    release: (vx) => {
      const turned = fwd ? (P.x < spineX + (R[1] - R[0]) * 0.55 || vx < -0.5) : (P.x > spineX - (R[1] - R[0]) * 0.55 || vx > 0.5);
      const keepGoing = fwd ? vx <= 0.5 : vx >= -0.5;
      if (turned && keepGoing) {
        const target = two ? { x: 2 * spineX - C.x, y: C.y } : { x: -W, y: C.y };
        pageSound();
        tween(target, 260, () => { v.noFlip = true; v.turn(d); v.noFlip = false; requestAnimationFrame(end); });
      } else tween(C, 220, end);
    },
    cancel: () => tween(C, 180, end),
    // a click/key turn: the corner travels across on a gentle arc (a little stiff, not floppy); reverse plays it backwards
    play: (reverse) => {
      const target = two ? { x: 2 * spineX - C.x, y: C.y } : { x: -W, y: C.y };
      const a = reverse ? target : C, b = reverse ? C : target, lift = (C.y > H / 2 ? -1 : 1) * H * 0.13;
      const ms = 640, t0 = performance.now();
      cancelAnimationFrame(raf);
      const tick = (t) => {
        const u = Math.min(1, (t - t0) / ms), e = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
        place(a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e + lift * Math.sin(Math.PI * e));
        if (u < 1) raf = requestAnimationFrame(tick); else requestAnimationFrame(end);
      };
      raf = requestAnimationFrame(tick);
    },
  };
}
// page turn for taps, keys and the ‹ › buttons: the same paper curl as dragging, played by itself
function turnAnim(pages, flow, oldSp, newSp, step, d) {
  const fr = paperFrame(pages), two = fr.W >= 760;
  if (d > 0 || two) pageCurl(pages, flow, { sp: oldSp, step }, d, d > 0 ? fr.W : 0, fr.H, true).play(false);
  else pageCurl(pages, flow, { sp: newSp, step }, 1, fr.W, fr.H).play(true);
}
function chapterCover(pages, flow, v) {
  try {
    const fr = paperFrame(pages), cs = getComputedStyle(fr.stage), r = fr.stage.getBoundingClientRect();
    const vars = ['--rbg', '--rfg', '--rhA', '--rhB', '--rhC', '--rnote'].map((k) => `${k}:${cs.getPropertyValue(k)}`).join(';');
    const box = h('div', { class: 'chcover', style: `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;z-index:30;pointer-events:none;overflow:hidden;${vars};background:var(--rbg);color:var(--rfg)` });
    box.append(paperRegion(fr, flow, v.sp, v.step, 0, fr.SW));
    document.body.append(box);
    setTimeout(() => box.remove(), 4000);
    return box;
  } catch (e) { return null; }
}
function chapterTurnAnim(pages, flow, v, o) {
  const fr = paperFrame(pages), two = fr.W >= 760;
  requestAnimationFrame(() => o.cover?.remove());
  if (o.d > 0 || two) pageCurl(pages, flow, { sp: o.sp, step: o.step }, o.d, o.d > 0 ? fr.W : 0, fr.H, true, { front: [o.flow, o.sp, o.step], back: [flow, v.sp, v.step] }).play(false);
  else pageCurl(pages, flow, { sp: v.sp, step: v.step }, 1, fr.W, fr.H, false, { front: [flow, v.sp, v.step], under: [o.flow, o.sp, o.step] }).play(true);
}
// ---------- read aloud: sentence by sentence from the current page ----------
const ICON_ERASER = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M16.2 3.8 20.2 7.8a1.5 1.5 0 0 1 0 2.1L11 19H6.5l-3-3a1.5 1.5 0 0 1 0-2.1L14.1 3.8a1.5 1.5 0 0 1 2.1 0z"/><path d="M9 8.5l6.5 6.5M11 19h9"/></svg>';
const ICON_SPK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 11v2"/></svg>';
const ICON_PLAY = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';
const ICON_PAUSE = '<svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5" width="4" height="14" rx="1"/><rect x="13.5" y="5" width="4" height="14" rx="1"/></svg>';
const ICON_BACK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/><path d="M14 9l-3 3 3 3"/></svg>';
const ICON_FWD = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/><path d="M10 9l3 3-3 3"/></svg>';
function chapterSentences(ch) {
  const out = [];
  (ch.paras || []).forEach((para, pi) => {
    let at = 0;
    for (const sn of sentencesOf(para, LANG)) { const i = para.indexOf(sn, at); if (i < 0) continue; out.push({ p: pi, a: i, b: i + sn.length, t: sn }); at = i + sn.length; }
  });
  return out;
}
const RA_SEC_MAX = 30;
const raSec = () => Math.max(1, Math.min(RA_SEC_MAX, Math.round(+settings().raSec || 5)));
const ICON_SKIPB = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 5v14"/><path d="M18 6l-8.5 6L18 18z" fill="currentColor" stroke="none"/></svg>';
const ICON_SKIPF = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M18 5v14"/><path d="M6 6l8.5 6L6 18z" fill="currentColor" stroke="none"/></svg>';
const iconSec = (fwd, n) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${fwd ? '<path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v4.5h-4.5"/>' : '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4.5h4.5"/>'}<text x="12" y="15.6" text-anchor="middle" font-size="${n > 9 ? 8.5 : 10}" font-weight="600" fill="currentColor" stroke="none" font-family="Raleway,sans-serif">${n}</text></svg>`;
function readAloudControl(box, v, pages, flow) {
  const draw = () => {
    const ra = S.readAloud;
    if (!ra || ra.v !== v) { box.replaceChildren(iconBtn(ICON_SPK, 'Read aloud', () => startReadAloud(v, pages, flow, draw))); return; }
    const bySec = settings().raSkip === 'sec', n = raSec();
    box.replaceChildren(h('span', { class: 'rdctl' },
      iconBtn(bySec ? iconSec(false, n) : ICON_SKIPB, bySec ? `Back ${n} s` : 'Previous sentence', () => ra.jump(-1)),
      iconBtn(ra.paused ? ICON_PLAY : ICON_PAUSE, ra.paused ? 'Play' : 'Pause', () => ra.toggle()),
      iconBtn(bySec ? iconSec(true, n) : ICON_SKIPF, bySec ? `Forward ${n} s` : 'Next sentence', () => ra.jump(1))));
  };
  draw();
  v.drawRead = draw;
}
function firstVisibleSentence(pages, flow, sents) {
  const r = pages.getBoundingClientRect();
  let tok = null;
  for (const sp of flow.querySelectorAll('p[data-p] .w')) { const x = sp.getBoundingClientRect(); if (x.right > r.left + 2 && x.left < r.right) { tok = sp; break; } }
  if (!tok) return 0;
  const p = +tok.closest('p').dataset.p, o = +tok.dataset.o;
  const i = sents.findIndex((s2) => s2.p === p && o < s2.b);
  return Math.max(0, i);
}
function startReadAloud(v, pages, flow, draw) {
  S.readAloud?.stop();
  const sents = chapterSentences(v.chData || {});
  if (!sents.length) return;
  const voice = settings().ttsVoice && settings().ttsVoice !== 'device' ? settings().ttsVoice : '';
  const rate = settings().ttsRate || 0.95;
  const CH = 25;
  const ra = { v, i: firstVisibleSentence(pages, flow, sents), paused: false, gen: 0, sentTo: 0 };
  // Playback "This sentence": read the one sentence, then wait (Play reads it again, → goes on to the next)
  const single = () => settings().raPlay === 'one';
  const ended = () => { ra.paused = true; ra.done = true; draw(); };
  const mark = (i) => {
    flow.querySelectorAll('.rdcur,.rabox').forEach((e) => (e.classList.contains('rabox') ? e.remove() : e.classList.remove('rdcur')));
    try { CSS.highlights?.delete('rd'); } catch (e) { /* ignore */ }
    const s2 = sents[i]; if (!s2) return;
    const pes = flow.querySelectorAll(`p[data-p="${s2.p}"]`); if (!pes.length) return;
    let first = null;
    let last = null;
    for (const sp of [...pes].flatMap((pe) => [...pe.children])) { const o = +sp.dataset.o; if (o >= s2.a && o < s2.b) { first = first || sp; last = sp; } }
    // one even fill per line behind the sentence (like a highlight), translucent so level tints still show through
    if (first) sentenceBoxes(flow, first, last);
    // turn the page when the sentence starts beyond it
    if (first && S.view === v) { const r = pages.getBoundingClientRect(), x = first.getBoundingClientRect(); ra.auto = true; try { if (x.left >= r.right - 2) v.turn(1); else if (x.right <= r.left + 2) v.turn(-1); } finally { ra.auto = false; } }
  };
  const lines = (from, n) => sents.slice(from, from + n).map((s2, k) => ({ text: s2.t, id: String(from + k), language: LANG, ...(voice ? { voice } : {}), rate }));
  const useClaude = () => audioSrc('sent') === 'ai' && !ra.device;
  const play = (from) => {
    const g = ++ra.gen;
    ra.i = from; ra.paused = false; ra.done = false; draw();
    if (from >= sents.length) { ra.stop(); return; }
    if (useClaude()) {
      ra.sentTo = Math.min(sents.length, from + (single() ? 1 : CH));
      mark(from);
      const t0 = Date.now();
      setTimeout(() => { if (g === ra.gen && S.readAloud === ra && !ra.paused && (S.ttsStarted || 0) < t0) { toast(`AI voice silent (${S.ttsState || 'no state'}); using device voice`); ra.device = true; try { S.tts.stop(); } catch (e) { /* ignore */ } play(ra.i); } }, 6000);
      S.tts.speak(lines(from, single() ? 1 : CH)).catch((e) => { if (g === ra.gen && e?.code && !['viewer_stopped', 'replaced', 'aborted'].includes(e.code)) { toast('Read aloud: ' + e.code); } });
    } else {
      try { speechSynthesis.cancel(); } catch (e) { toast('Audio unavailable here'); return; }
      const say = (i) => {
        if (g !== ra.gen || i >= sents.length) { if (i >= sents.length) ra.stop(); return; }
        ra.i = i; mark(i);
        const u = new SpeechSynthesisUtterance(sents[i].t);
        u.lang = LANGS[LANG].bcp; u.rate = rate;
        const vv = bestVoice(); if (vv) { u.voice = vv; u.lang = vv.lang; }
        u.onend = () => { if (g !== ra.gen) return; if (single()) ended(); else say(i + 1); };
        speechSynthesis.speak(u);
      };
      say(from);
    }
  };
  if (S.tts) {
    ra.offLine = S.tts.onLine?.(({ id }) => {
      if (S.readAloud !== ra || id == null) return;
      const i = +id; ra.i = i; mark(i);
      if (!single() && i >= ra.sentTo - 5 && ra.sentTo < sents.length) { const from = ra.sentTo; ra.sentTo = Math.min(sents.length, from + CH); S.tts.add(lines(from, CH)).catch(() => {}); }
    });
    ra.offState = S.tts.onState?.(({ state, reason }) => {
      if (S.readAloud !== ra) return;
      if (state === 'idle' && reason === 'completed' && single() && ra.i < sents.length - 1) ended();
      else if (state === 'idle' && reason === 'completed' && ra.i >= sents.length - 1) ra.stop();
      else if (state === 'idle' && reason === 'viewer_stopped') ra.stop();
    });
  }
  ra.toggle = () => {
    if (ra.done) { play(ra.i); return; }
    if (useClaude()) { if (ra.paused) S.tts.resume(); else S.tts.pause(); }
    else { try { if (ra.paused) speechSynthesis.resume(); else speechSynthesis.pause(); } catch (e) { /* ignore */ } }
    ra.paused = !ra.paused; draw();
  };
  // you turned the page while it was reading: Settings → Read aloud → "When I turn the page"
  ra.onTurn = () => {
    const how = settings().raTurn || 'keep';
    if (how === 'stop') { ra.stop(); return; }
    if (how !== 'page') return;
    // first sentence that starts on the page now shown (flow coordinates, so a running slide animation doesn't matter)
    const fr = flow.getBoundingClientRect(), x0 = (v.sp || 0) * (v.step || 0);
    let tok = null;
    for (const w of flow.querySelectorAll('p[data-p] .w')) { const q = w.getBoundingClientRect(); if (q.left - fr.left >= x0 - 2) { tok = w; break; } }
    if (!tok) return;
    const p = +tok.closest('p').dataset.p, o = +tok.dataset.o;
    const i = sents.findIndex((s2) => s2.p === p && o < s2.b);
    if (i >= 0) play(i);
  };
  ra.jump = (d) => {
    // "Seconds": move inside the sentence being read (AI voice); past either end it steps to the next / previous sentence
    if (settings().raSkip === 'sec' && useClaude() && S.tts.seek && !ra.done) {
      const r = S.tts.seek(d * raSec());
      if (r === 'ok') return;
      if (r === 'before') return play(Math.max(0, ra.i - 1));
      if (r === 'after') return play(Math.min(sents.length - 1, ra.i + 1));
    }
    if (ra.done && d < 0 && settings().raSkip === 'sec') return play(ra.i);
    play(Math.max(0, Math.min(sents.length - 1, ra.i + d)));
  };
  ra.stop = (keepCtl) => {
    ra.gen++;
    try { if (S.tts) S.tts.stop(); } catch (e) { /* ignore */ }
    try { speechSynthesis.cancel(); } catch (e) { /* ignore */ }
    try { typeof ra.offLine === 'function' && ra.offLine(); typeof ra.offState === 'function' && ra.offState(); } catch (e) { /* ignore */ }
    flow.querySelectorAll('.rdcur,.rabox').forEach((e) => (e.classList.contains('rabox') ? e.remove() : e.classList.remove('rdcur')));
    try { CSS.highlights?.delete('rd'); } catch (e) { /* ignore */ }
    if (S.readAloud === ra) S.readAloud = null;
    v.drawRead?.();
  };
  S.readAloud = ra;
  play(ra.i);
}
const hasSel = () => { if (S.csel) return true; const s2 = getSelection(); return s2 && !s2.isCollapsed && String(s2).trim().length > 0; };
// upright screen (iPad portrait): side-by-side panes stack, the word panel comes from the top or bottom
const isPortrait = () => innerHeight > innerWidth && innerWidth < 1100;
let lastPtrY = null;
addEventListener('pointerdown', (e) => { lastPtrY = e.clientY; }, true);
function lkSide(x, y) {
  if (isPortrait()) { y = y ?? lastPtrY; return y != null && y > innerHeight / 2 ? 'top' : 'bottom'; }
  return x != null && x > innerWidth / 2 ? 'left' : 'right';
}
// ---------- one page size for all devices ----------
// each device records the page it could show (column width, height) per reader layout; all use the smallest seen in 30 days
const devId = (() => { try { let d = localStorage.getItem('devId'); if (!d) { d = Math.random().toString(36).slice(2, 10); localStorage.setItem('devId', d); } return d; } catch (e) { return 'x'; } })();
function sharedPage(pages, mode, allowTwo) {
  if (isPortrait()) mode += ':p'; // upright and sideways keep their own page sizes
  if (Math.min(innerWidth, innerHeight) < 600) mode += ':m'; // a phone keeps its own page size and never shrinks the iPad/computer pages
  pages.style.width = ''; pages.style.height = ''; pages.style.flex = ''; pages.style.marginLeft = ''; pages.style.marginRight = '';
  const r = pages.getBoundingClientRect(), gap = 64;
  const avW = Math.floor(r.width), avH = Math.floor(r.height);
  const two = allowTwo && avW >= 760;
  const cw0 = two ? Math.floor((avW - gap) / 2) : avW;
  const all = settings().pageFit || {}, key = devId + ':' + mode, now = Date.now(), mine = all[key];
  if (avH > 200 && cw0 > 200 && (!mine || Math.abs(mine.cw - cw0) > 2 || Math.abs(mine.h - avH) > 2 || now - (mine.t || 0) > 864e5)) {
    clearTimeout(sharedPage.t);
    sharedPage.t = setTimeout(() => saveSettings({ pageFit: { ...(settings().pageFit || {}), [key]: { cw: cw0, h: avH, t: now } } }), 1500);
  }
  let cw = cw0, H = avH;
  for (const [k, x] of Object.entries(all)) {
    if (k === key || !k.endsWith(':' + mode) || !x || now - (x.t || 0) > 30 * 864e5) continue;
    if (x.cw >= 200) cw = Math.min(cw, x.cw);
    if (x.h >= 200) H = Math.min(H, x.h);
  }
  // book beside the notebook / reference: one page of exactly the size a page has in the two-page book, so the text keeps its lines and page breaks
  if (/^dual(:|$)/.test(mode) && !two) {
    const bm = mode.replace(/^dual/, 'book'); let bc = Infinity, bh = Infinity;
    for (const [k, x] of Object.entries(all)) { if (!k.endsWith(':' + bm) || !x || now - (x.t || 0) > 30 * 864e5) continue; if (x.cw >= 200) bc = Math.min(bc, x.cw); if (x.h >= 200) bh = Math.min(bh, x.h); }
    if (bc < Infinity && bc <= avW && bh <= avH) { cw = bc; H = bh; }
  }
  const W = two ? cw * 2 + gap : cw;
  if (W < avW - 1 || H < avH - 1) { pages.style.flex = 'none'; pages.style.width = W + 'px'; pages.style.height = H + 'px'; pages.style.marginLeft = pages.style.marginRight = 'auto'; }
  return { W, H, two, gap };
}
// the strip under the clock (home-screen app) takes the colour of the page being read, and returns to normal elsewhere
function chromeColour(c) {
  document.body.style.background = c || '';
  document.documentElement.style.background = c || '';
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) {
    if (!m.dataset.orig) m.dataset.orig = m.getAttribute('content');
    m.setAttribute('content', c || m.dataset.orig);
  }
}
function applyReadStyle(stage, flow) {
  const rs = rset();
  stage.className = `reader bg-${rbg()}` + ['dual', 'poem', 'cs', 'pen', 'one', 'verse', 'uptop', 'hasnb', 'nbleft'].filter((k) => stage.classList.contains(k)).map((k) => ' ' + k).join('');
  // Latin face first; Chinese falls through to an old-style Song (your uploaded font, an installed KingHwa OldSong, then Noto Serif SC)
  loadZhFont();
  const ZH = "'VA Zh','KingHwa_OldSong','京华老宋体','Noto Serif SC','Songti SC',serif";
  const fam = { Literata: 'Literata,Georgia,' + ZH, Garamond: "'EB Garamond',Garamond,Georgia," + ZH, Raleway: "Raleway,'Noto Sans SC',sans-serif" }[rs.font] || 'Literata,' + ZH;
  flow.style.fontFamily = fam;
  flow.style.fontSize = rs.size + 'px';
  flow.style.lineHeight = { tight: 1.45, normal: 1.65, loose: 1.9 }[rs.lh] || 1.65;
  for (const k of ['A', 'B', 'C']) flow.classList.toggle('hl' + k, !!rs.hl[k]);
  // the reading top bar takes the page colour, no separate strip
  const tb = document.querySelector('.top.rtop');
  if (tb) { const cs = getComputedStyle(stage); tb.style.background = cs.getPropertyValue('--rbg'); tb.style.color = cs.getPropertyValue('--rfg'); }
  try { chromeColour(getComputedStyle(stage).getPropertyValue('--rbg').trim() || null); } catch (e) { /* ignore */ }
}
function paintWords(flow, only) {
  for (const sp of flow.querySelectorAll(only ? `.w[data-l="${CSS.escape(only)}"]` : '.w[data-l]')) {
    const st = S.words.get(sp.dataset.l)?.s;
    sp.classList.toggle('sure', st === 'S');
    sp.classList.toggle('lrn', st === 'L');
  }
}
function readerAfterUndo(u) {
  const flow = document.querySelector('.flow'); if (!flow) return;
  for (const c of u.changes) paintWords(flow, c.lemma);
  refreshUndo();
  if (LK.el?.isConnected) drawLookup(false, true);
}
const FONT_CSS = { Literata: 'Literata,Georgia,serif', Garamond: "'EB Garamond',Garamond,Georgia,serif", Raleway: 'Raleway,sans-serif' };
function readerSettings(anchor) {
  document.querySelector('.rpop')?.remove();
  const rs = rset();
  const save = (patch) => { saveSettings({ read: { ...rset(), ...patch } }); const st = document.querySelector('.reader'), fl = document.querySelector('.flow'); applyReadStyle(st, fl); S.view.relayout?.(); };
  // one change redraws the panel in place (no close/reopen)
  const redraw = () => { const y = pop.scrollTop; pop.replaceChildren(...body()); pop.scrollTop = y; };
  const pick = (key, val) => { save({ [key]: val }); redraw(); };
  const seg = (key, opts, font) => h('div', { class: 'seg' + (opts[0][2] ? ' iseg' : '') }, opts.map(([val, txt, svg]) => { const bt = h('button', { class: rset()[key] === val ? 'on' : '', style: font ? `font-family:${FONT_CSS[val] || 'inherit'};font-weight:500;font-size:13px` : '', onclick: () => pick(key, val), ...(svg ? { 'aria-label': txt, title: txt } : {}) }, svg ? '' : txt); if (svg) bt.innerHTML = svg; return bt; }));
  const sv = (d) => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const body = () => {
    const r = rset();
    const size = h('input', { type: 'range', min: 14, max: 28, value: r.size, 'aria-label': 'Size', oninput: () => { save({ size: +size.value }); val.textContent = size.value; } });
    const val = h('span', { class: 'aaval' }, String(r.size));
    return [
      h('div', { class: 'aarow' }, h('span', { class: 'lbl' }, 'Size'), h('div', { class: 'aasize' }, h('span', { class: 'aas' }, 'A'), size, h('span', { class: 'aal' }, 'A'), val)),
      h('div', { class: 'aarow' }, h('span', { class: 'lbl' }, 'Font'), seg('font', [['Literata', 'Literata'], ['Garamond', 'Garamond'], ['Raleway', 'Raleway']], true)),
      h('div', { class: 'aarow' }, h('span', { class: 'lbl' }, 'Background'), h('div', { class: 'aasw' }, [['white', 'White', '#FFFFFF'], ['grey', 'Light grey', '#F3F3F3'], ['paper', 'Paper', '#F4EDDF'], ['night', 'Night', '#121212']].map(([v2, t, c]) =>
        h('button', { class: 'aaswb' + (r.bg === v2 ? ' on' : ''), 'aria-label': t, onclick: () => pick('bg', v2) }, h('i', { style: `background:${c}` }), h('span', {}, t))))),
      h('div', { class: 'aarow aatwo' },
        h('div', {}, h('span', { class: 'lbl' }, 'Line spacing'), seg('lh', [['tight', 'Tight', sv('<path d="M5 9h14M5 12h14M5 15h14"/>')], ['normal', 'Normal', sv('<path d="M5 7.5h14M5 12h14M5 16.5h14"/>')], ['loose', 'Loose', sv('<path d="M5 5.5h14M5 12h14M5 18.5h14"/>')]])),
        h('div', {}, h('span', { class: 'lbl' }, 'Page turn'), seg('turn', [['flip', 'Book', sv('<path d="M5 4h14v10l-6 6H5z"/><path d="M19 14h-4.5a1.5 1.5 0 0 0-1.5 1.5V20"/>')], ['slide', 'Slide', sv('<rect x="3.5" y="5.5" width="9" height="13" rx="1"/><path d="M15.5 12h5M18 9.5l2.5 2.5-2.5 2.5"/>')], ['none', 'Instant', sv('<rect x="7.5" y="5" width="9" height="14" rx="1"/><path d="M4 9.5v5M20 9.5v5"/>')]]))),
      h('div', { class: 'aarow' }, h('span', { class: 'lbl' }, 'Level highlights'), h('div', { class: 'aachips' }, GROUPS.filter((g) => g.key !== 'X').map((G) =>
        h('button', { class: 'aachip lv' + G.key + (r.hl?.[G.key] ? ' on' : ''), 'aria-pressed': String(!!r.hl?.[G.key]), onclick: () => { save({ hl: { ...rset().hl, [G.key]: !rset().hl?.[G.key] } }); redraw(); } }, h('i'), G.label)))),
    ];
  };
  const pop = h('div', { class: 'rpop aapop' }, ...body());
  document.body.append(pop);
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.contains(e.target) && e.target !== anchor) { pop.remove(); document.removeEventListener('pointerdown', off); } }), 0);
}
function sentenceAround(el) {
  const pe = el.closest('p[data-p]'); if (!pe) return '';
  const para = S.view.chData?.paras?.[+pe.dataset.p] || '';
  const o = +el.dataset.o;
  let at = 0;
  for (const s2 of sentencesOf(para)) { const i = para.indexOf(s2, at); if (i <= o && o < i + s2.length) return s2; at = i + s2.length; }
  return '';
}
function selOffsets(range) {
  const pos = (node, off) => {
    const el = (node.nodeType === 3 ? node.parentElement : node).closest('span[data-o]');
    const pe = (node.nodeType === 3 ? node.parentElement : node).closest('p[data-p]');
    if (!el || !pe) return null;
    return { p: +pe.dataset.p, o: +el.dataset.o + (node.nodeType === 3 ? off : 0) };
  };
  const a = pos(range.startContainer, range.startOffset), z = pos(range.endContainer, range.endOffset);
  return a && z ? { p1: a.p, s: a.o, p2: z.p, e: z.o } : null;
}
// reference paragraphs: one span per word / CJK character so they can be selected and highlighted like the book
function refPara(p, i) {
  const pe = h('p', { 'data-p': i });
  const re = /[\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]|[^\s\u3400-\u9fff\uf900-\ufaff\u3000-\u303f\uff00-\uffef]+|\s+/g;
  let m;
  while ((m = re.exec(p))) pe.append(h('span', { 'data-o': m.index, class: /\s/.test(m[0][0]) ? 'g' : 'rw' }, m[0]));
  return pe;
}
function selPopover(flow, custom, rctx) {
  rctx = rctx || custom?.ctx || flow.vaCtx || null;
  document.querySelector('.selpop')?.remove();
  let range, sel;
  if (custom) { range = custom.range; sel = { removeAllRanges: custom.clear }; }
  else { sel = getSelection(); if (!sel || sel.isCollapsed || !flow.contains(sel.anchorNode)) return; range = sel.getRangeAt(0); }
  const text = range.toString().trim();
  if (!text) return;
  const rect = range.getBoundingClientRect();
  const v = S.view;
  const off = selOffsets(range); if (!off) return;
  const add = (comment) => {
    const extra = rctx ? { ref: 1, ch: rctx.ch(), sp: rctx.sp(), rt: rctx.title, rct: rctx.chTitle() } : (v.one ? { ch: v.ch, sp: null } : { ch: v.ch, sp: v.sp });
    const items = notesOf(v.bookId).concat([{ id: Date.now().toString(36), ...off, text: text.slice(0, 1200), c: comment || '', t: Date.now(), ...extra }]);
    saveNotes(v.bookId, items); sel.removeAllRanges(); pop.remove(); repaintNotes();
  };
  // native selection (desktop): menu below; custom selection (iPad, no system menu): above, below when near the top
  const below = custom ? rect.top < 110 : true;
  const pop = h('div', { class: 'selpop' }, h('div', { class: 'selrow' },
    h('button', { onclick: () => { copyText(text); sel.removeAllRanges(); pop.remove(); } }, 'Copy'),
    h('button', { onclick: () => translateSel(text, pop) }, 'Translate'),
    (() => {
      const ids = [...new Set([...flow.querySelectorAll('span[data-n]')].filter((x) => range.intersectsNode(x)).map((x) => x.dataset.n))];
      if (!ids.length) return h('button', { onclick: () => add('') }, 'Highlight');
      return h('button', { onclick: () => { saveNotes(v.bookId, notesOf(v.bookId).filter((x) => !ids.includes(x.id))); sel.removeAllRanges(); pop.remove(); repaintNotes(); } }, 'Remove');
    })(),
    h('button', { onclick: () => { const ta = h('textarea', { rows: 8, class: 'ctext', style: 'width:100%' }); const m = modal([h('h2', {}, 'Comment'), h('blockquote', { class: 'q' }, text.slice(0, 300)), ta, h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:12px' }, h('button', { onclick: () => m.remove() }, 'Cancel'), h('button', { class: 'primary', onclick: () => { m.remove(); add(ta.value.trim()); } }, 'Save'))]); setTimeout(() => ta.focus(), 50); pop.remove(); } }, 'Comment'),
    rctx ? null : h('button', { onclick: () => { const w = (range.startContainer.parentElement || range.startContainer).closest?.('.w') || flow.querySelector('.w'); const words = wordsOf(text); const hit = words[0] && S.forms ? lookup(words[0].t, S.forms) : null; pop.remove(); sel.removeAllRanges(); openLookup(hit?.lemma || (words[0]?.t || text).toLowerCase(), w); } }, 'Look up')));
  document.body.append(pop);
  pop.place = () => {
    const W = pop.offsetWidth, H = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(innerWidth - W - 8, rect.left + rect.width / 2 - W / 2)) + 'px';
    const up = rect.top - H - 12, down = rect.bottom + (custom ? 26 : 12);
    pop.style.top = ((below || up < 8) && down + H < innerHeight - 8 ? down : Math.max(8, up)) + 'px';
  };
  pop.place();
}
const TR_PROMPT = `You help a Chinese reader understand a {lang} book. For the text below, reply in Simplified Chinese, plain text, no Markdown, in this layout:
译文：a natural, faithful translation
结构：how the sentence is built (main clause, subordinate clauses, what each pronoun or relative word refers to), one or two short lines
语法：the tenses, moods and forms that matter here (e.g. passé simple, subjonctif, gerundio, present perfect) with why they are used, short bullet lines starting with "· "
表达：idioms, fixed phrases or tricky words, if any (omit this line if none)
Keep it brief and concrete; quote the original words you explain.`;
const trPrompt = () => settings().trPrompt || TR_PROMPT;
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (_) { const ta = h('textarea', { style: 'position:fixed;top:-100px;opacity:0' }); ta.value = text; document.body.append(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } ta.remove(); }
  toast('Copied');
}
async function translateSel(text, pop) {
  pop.querySelector('.seltr')?.remove();
  const box = h('div', { class: 'seltr' }, '…');
  pop.append(box); pop.place?.();
  const t = text.slice(0, 1500), src = LANGS[LANG]?.name || LANG;
  const key = 'tr3:' + LANG + ':' + trPrompt() + ':' + t;
  try {
    S.trCache = S.trCache || new Map();
    let out = S.trCache.get(key);
    if (!out) {
      const f = await window.claude.use('sample');
      if (!f) throw new Error('Add an AI key in Settings');
      const r = await f(trPrompt().replace(/\{lang\}/g, src) + `\n\n${t}`);
      out = (r.text || '').trim(); S.trCache.set(key, out);
    }
    box.textContent = out || '—';
  } catch (e) { box.textContent = e.message || String(e); }
  pop.place?.();
}
// iPad: our own word-by-word selection (the system text menu can't be turned off on the web, so system selection is off in the book)
function customSelect(v, stage, pages, flow, ctx) {
  stage.classList.add('cs'); document.documentElement.classList.add('csread');
  // any system selection that still starts in the book (e.g. long-press on a gap) is dropped at once
  const dropNative = () => { if (S.view !== v) { document.removeEventListener('selectionchange', dropNative); document.documentElement.classList.remove('csread'); return; } const sl = getSelection(); if (sl && !sl.isCollapsed && (stage.contains(sl.anchorNode) || sl.anchorNode === document.body || sl.anchorNode === document.documentElement) && !sl.anchorNode?.parentElement?.closest?.('.postit')) sl.removeAllRanges(); };
  document.addEventListener('selectionchange', dropNative);
  const hl = (() => { try { return new Highlight(); } catch (_) { return null; } })();
  if (hl) CSS.highlights.set('csel', hl);
  let a = null, z = null, timer = 0, start = null, dragging = null, handles = [], tap0 = null;
  const tokAt = (x, y) => { const el = document.elementFromPoint(x, y); const t = el?.closest?.('span[data-o]'); return t && flow.contains(t) ? t : null; };
  const range = () => {
    let p = a, q = z;
    if (p.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_PRECEDING) [p, q] = [q, p];
    // trim leading/trailing gap spans so a word-only selection stays tidy
    const r = new Range(); r.setStart(p.firstChild || p, 0); r.setEnd(q.firstChild || q, (q.firstChild || q).textContent.length); return r;
  };
  const clear = () => {
    a = z = null; S.csel = null; hl?.clear(); for (const el of flow.querySelectorAll('span.csel')) el.classList.remove('csel'); handles.forEach((x) => x.remove()); handles = [];
    document.querySelector('.selpop')?.remove(); stage.classList.remove('csel');
  };
  const prevClear = v.clearSel; v.clearSel = () => { prevClear?.(); clear(); };
  const paint = (withPop) => {
    if (!a) return;
    const r = range(); S.csel = r; hl?.clear(); stage.classList.add('csel');
    for (const el of flow.querySelectorAll('span.csel')) el.classList.remove('csel');
    { let p = a, q = z; if (p.compareDocumentPosition(q) & Node.DOCUMENT_POSITION_PRECEDING) [p, q] = [q, p];
      const all = [...flow.querySelectorAll('span[data-o]')], i0 = all.indexOf(p), i1 = all.indexOf(q);
      for (let i = i0; i >= 0 && i <= i1; i++) all[i].classList.add('csel'); }
    const rs = r.getClientRects(); if (!rs.length) return;
    const f = rs[0], l = rs[rs.length - 1];
    if (!handles.length) handles = ['s', 'e'].map((k) => { const el = h('div', { class: 'cshand ' + k }); el.addEventListener('pointerdown', (e) => grab(e, k, el)); document.body.append(el); return el; });
    Object.assign(handles[0].style, { left: f.left - 9 + 'px', top: f.top - 14 + 'px', height: f.height + 14 + 'px' });
    Object.assign(handles[1].style, { left: l.right - 9 + 'px', top: l.top + 'px', height: l.height + 14 + 'px' });
    if (withPop) selPopover(flow, { range: r, clear, ctx });
    else document.querySelector('.selpop')?.remove();
  };
  const grab = (e, k, el) => {
    e.preventDefault(); e.stopPropagation();
    try { el.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    // the handle being dragged becomes the moving end
    const r = range(); const first = r.startContainer.parentElement.closest('span[data-o]'), last = r.endContainer.parentElement.closest('span[data-o]');
    if (k === 's') { a = last; z = first; } else { a = first; z = last; }
    dragging = el; handles.forEach((x) => { x.style.pointerEvents = 'none'; });
    const mv = (ev) => { const t = tokAt(ev.clientX, ev.clientY - (k === 's' ? -6 : 10)); if (t && t !== z) { z = t; paint(false); } };
    const up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); dragging = null; handles.forEach((x) => { x.style.pointerEvents = ''; }); paint(true); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  pages.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    if (S.csel) { if (!e.target.closest?.('.selpop,.cshand')) { v.clearSel(); v.csEnd = Date.now(); } return; }
    const t = e.target.closest?.('span[data-o]'); if (!t || !flow.contains(t)) return;
    tap0 = { x: e.clientX, y: e.clientY, t: Date.now(), el: t };
    start = { x: e.clientX, y: e.clientY, id: e.pointerId };
    clearTimeout(timer);
    // hold ~0.5 s: the word lights up; let go now = look it up. Keep holding (1 s) or drag = select text
    timer = setTimeout(() => {
      start = null; a = z = t.classList.contains('w') || t.classList.contains('rw') ? t : (t.nextElementSibling || t);
      const word = a.classList.contains('w') && a.dataset.l ? a : null;
      start = { live: true, id: e.pointerId, word, sel: !word };
      if (word) { word.classList.add('cspress'); timer = setTimeout(() => { if (start?.live && !start.sel) { start.sel = true; word.classList.remove('cspress'); paint(false); } }, 550); }
      else paint(false);
      try { pages.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
    }, 300);
  });
  pages.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== start.id) return;
    if (start.live) { e.preventDefault(); const t = tokAt(e.clientX, e.clientY); if (t && t !== z) { if (!start.sel) { start.sel = true; clearTimeout(timer); start.word?.classList.remove('cspress'); } z = t; paint(false); } return; }
    if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) { clearTimeout(timer); start = null; }
  });
  const end = (e) => {
    clearTimeout(timer);
    if (start?.live && !start.sel && start.word && e.type === 'pointerup') { const w = start.word; w.classList.remove('cspress'); v.csEnd = Date.now(); a = z = null; openLookup(w.dataset.l, w); }
    else if (start?.live) { v.csEnd = Date.now(); paint(true); }
    else if (e.type === 'pointerup' && tap0 && Date.now() - tap0.t < 500 && Math.hypot(e.clientX - tap0.x, e.clientY - tap0.y) < 10) {
      const ns = tap0.el.closest('[data-n]'); if (ns) { v.noteTap = Date.now(); notePopover(ns, true); }
    }
    start = null; tap0 = null;
  };
  pages.addEventListener('pointerup', end); pages.addEventListener('pointercancel', end);
  pages.addEventListener('contextmenu', (e) => e.preventDefault());
}
function repaintNotes() {
  const v = S.view; if (v?.name !== 'read') return;
  const f = document.querySelector('.rpane:not(.rref):not(.rnote) .flow') || document.querySelector('.reader .flow');
  if (f) paintNotes(f, v.bookId, v.ch);
  v.refPaint?.();
}
function paintNotes(flow, bookId, chIdx, ref) {
  for (const el of flow.querySelectorAll('.hl,.hlc')) { el.classList.remove('hl', 'hlc'); delete el.dataset.n; }
  const items = notesOf(bookId).filter((n) => n.ch === chIdx && !!n.ref === !!ref && !n.gone);
  if (!items.length) { noteBoxes(flow); return; }
  for (const pe of flow.querySelectorAll('p[data-p]')) {
    const p = +pe.dataset.p;
    for (const n of items) {
      if (p < n.p1 || p > n.p2) continue;
      for (const sp of pe.querySelectorAll('span[data-o]')) {
        const o = +sp.dataset.o, end = o + sp.textContent.length;
        const from = p === n.p1 ? n.s : 0, to = p === n.p2 ? n.e : Infinity;
        if (end > from && o < to) { sp.classList.add(n.c ? 'hlc' : 'hl'); sp.dataset.n = n.id; }
      }
    }
  }
  noteBoxes(flow);
}
// highlight fill drawn per line (one box per line, rounded only at the line's two ends) behind the text
function sentenceBoxes(flow, first, last) {
  for (const el of flow.querySelectorAll('.rabox')) el.remove();
  const fr = flow.getBoundingClientRect(); if (!fr.width) return;
  const r = new Range(); r.setStartBefore(first); r.setEndAfter(last);
  const lines = [];
  for (const q of r.getClientRects()) {
    if (q.width < 1 || q.height < 1) continue;
    const L = lines.find((x) => Math.abs(x.top - q.top) < 4 && q.left <= x.right + 24 && q.right >= x.left - 24);
    if (L) { L.left = Math.min(L.left, q.left); L.right = Math.max(L.right, q.right); L.top = Math.min(L.top, q.top); L.bottom = Math.max(L.bottom, q.bottom); }
    else lines.push({ left: q.left, right: q.right, top: q.top, bottom: q.bottom });
  }
  const frag = document.createDocumentFragment();
  for (const L of lines) frag.append(h('div', { class: 'rabox', style: `left:${(L.left - fr.left - 2).toFixed(1)}px;top:${(L.top - fr.top).toFixed(1)}px;width:${(L.right - L.left + 4).toFixed(1)}px;height:${(L.bottom - L.top).toFixed(1)}px` }));
  flow.append(frag);
}
function noteBoxes(flow) {
  for (const el of flow.querySelectorAll('.hlbox')) el.remove();
  const fr = flow.getBoundingClientRect();
  if (!fr.width) return;
  const groups = new Map();
  for (const sp of flow.querySelectorAll('span[data-n]')) { const id = sp.dataset.n; if (!groups.has(id)) groups.set(id, []); groups.get(id).push(sp); }
  const frag = document.createDocumentFragment();
  for (const [, sps] of groups) {
    const r = new Range(); r.setStartBefore(sps[0]); r.setEndAfter(sps[sps.length - 1]);
    const lines = [];
    for (const q of r.getClientRects()) {
      if (q.width < 1 || q.height < 1) continue;
      const L = lines.find((x) => Math.abs(x.top - q.top) < 4 && q.left <= x.right + 24 && q.right >= x.left - 24);
      if (L) { L.left = Math.min(L.left, q.left); L.right = Math.max(L.right, q.right); L.top = Math.min(L.top, q.top); L.bottom = Math.max(L.bottom, q.bottom); }
      else lines.push({ left: q.left, right: q.right, top: q.top, bottom: q.bottom });
    }
    for (const L of lines) frag.append(h('div', { class: 'hlbox', style: `left:${(L.left - fr.left - 2).toFixed(1)}px;top:${(L.top - fr.top).toFixed(1)}px;width:${(L.right - L.left + 4).toFixed(1)}px;height:${(L.bottom - L.top).toFixed(1)}px` }));
  }
  flow.append(frag);
}
function notePopover(sp, sticky) {
  const v = S.view;
  const id = sp.dataset.n;
  const old = document.querySelector('.notepop');
  if (old && old.dataset.id === id) { if (sticky) old.dataset.sticky = '1'; return; }
  if (old && old.dataset.sticky && !sticky) return;
  old?.remove();
  const n = notesOf(v.bookId).find((x) => x.id === id); if (!n) return;
  const r = sp.getBoundingClientRect();
  const ta = h('textarea', { rows: 6, class: 'ctext', placeholder: 'Comment' }); ta.value = n.c || '';
  const save = () => { const items = notesOf(v.bookId).map((x) => (x.id === id ? { ...x, c: ta.value.trim() } : x)); saveNotes(v.bookId, items); repaintNotes(); };
  const w = sp.closest('.w') || (sp.classList.contains('w') ? sp : null);
  const pop = h('div', { class: 'notepop', 'data-id': id, style: `left:${Math.min(innerWidth - 340, Math.max(8, r.left - 20))}px;top:${r.bottom + 8}px` },
    h('blockquote', { class: 'q' }, n.text.length > 160 ? n.text.slice(0, 159) + '…' : n.text),
    ta,
    h('div', { class: 'nprow' },
      h('button', { class: 'ghost small', onclick: () => { saveNotes(v.bookId, notesOf(v.bookId).filter((x) => x.id !== id)); pop.remove(); repaintNotes(); } }, 'Delete'),
      h('button', { class: 'primary small', onclick: () => { save(); pop.remove(); } }, 'Save')));
  if (sticky) pop.dataset.sticky = '1';
  ta.addEventListener('focus', () => { pop.dataset.sticky = '1'; });
  document.body.append(pop);
  // below the highlight when it fits, otherwise above it; stays inside what the keyboard leaves visible
  const place = () => {
    if (!pop.isConnected) { visualViewport?.removeEventListener('resize', place); return; }
    const vv = window.visualViewport, top0 = vv ? vv.offsetTop : 0, bot = top0 + (vv ? vv.height : innerHeight) - 12, H = pop.offsetHeight;
    let y = r.bottom + 8;
    if (y + H > bot) y = r.top - H - 8;
    pop.style.top = Math.max(top0 + 8, Math.min(y, bot - H)) + 'px';
  };
  place(); window.visualViewport?.addEventListener('resize', place);
  const leave = (e) => { if (pop.dataset.sticky) return; if (!pop.contains(e.relatedTarget) && !e.relatedTarget?.closest?.(`[data-n="${id}"]`)) { pop.remove(); } };
  sp.addEventListener('mouseleave', leave, { once: true });
  pop.addEventListener('mouseleave', leave);
  setTimeout(() => document.addEventListener('pointerdown', function off(e) { if (!pop.isConnected) return document.removeEventListener('pointerdown', off, true); if (!pop.contains(e.target)) { if (ta.value.trim() !== (n.c || '')) save(); pop.remove(); document.removeEventListener('pointerdown', off, true); } }, true), 0);
}
const ROMAN = (n) => { const m = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]; let r = ''; let x = n; for (const [v2, s2] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], ...m]) while (x >= v2) { r += s2; x -= v2; } return r; };
function bookNotesRow(bookId) {
  const items = notesOf(bookId);
  const nc = items.filter((n) => n.c).length;
  const row = h('div', { class: 'notesrow' },
    h('button', { class: 'nrhead', onclick: () => go({ name: 'notes', bookId, f: 'all' }) }, h('b', {}, 'Notes'), h('span', { class: 'mute nrcounts' }, (() => { const xs = notebookItems().filter((x) => x.bookId === bookId), ik = xs.filter((x) => x.kind === 'ink').length, pk = xs.length - ik; return [`${items.length} highlights`, `${nc} comments`, ik ? `${ik} handwriting` : '', pk ? `${pk} post-its` : ''].filter(Boolean).flatMap((t, i) => [i ? h('span', { class: 'nrsep' }, ' · ') : null, h('span', { class: 'nw' }, t)]).filter(Boolean); })()), h('span', { class: 'nw nrall' }, 'View all →')));
  const recent = items.slice().sort((a, b) => b.t - a.t).slice(0, 3);
  for (const n of recent) row.append(noteCard(bookId, n, true));
  return row;
}
function openNote(bookId, n) {
  const b = S.books.get(bookId); if (!b) return;
  if (!n.ref) return n.sp == null ? go({ name: 'read', bookId, ch: n.ch, sp: 0, findP: n.p1 }) : openReader(bookId, n.ch, n.sp || 0);
  if (n.gone || !b.ref) return toast('Reference book removed');
  const nr = b.ref.n || 1; let ch = 0;
  for (let i = 0; i < b.chapters.length; i++) if (refChFor(b, i, nr) === n.ch) { ch = i; break; }
  b.refOn = true; b.refSp = { ...(b.refSp || {}), [n.ch]: n.sp || 0 }; queueWrite(bookId, { refOn: true, refSp: b.refSp });
  go({ name: 'read', bookId, ch, sp: b.pos?.ch === ch ? b.pos.sp : 0 });
}
function noteWhere(b, n) {
  if (n.ref) return `${n.gone ? 'Old reference' : 'Reference'} · ${n.rct || n.ch + 1}`;
  return `${ROMAN(n.ch + 1)} · ${b?.chapters?.[n.ch]?.t || ''}`;
}
function noteCard(bookId, n, compact) {
  const b = S.books.get(bookId);
  return h('div', { class: 'ncard' + (compact ? ' compact' : '') + (n.ref ? ' isref' : '') },
    h('blockquote', { class: 'q' }, n.text.length > 280 ? n.text.slice(0, 279) + '…' : n.text),
    n.c ? h('p', { class: 'ncom' }, '✎ ' + n.c) : null,
    h('div', { class: 'nfoot' }, h('span', { class: 'small mute' }, noteWhere(b, n)),
      compact ? null : h('button', { class: 'ghost small', 'aria-label': 'Delete note', onclick: () => confirmBox('Delete this note?', () => { saveNotes(bookId, notesOf(bookId).filter((x) => x.id !== n.id)); render(); }) }, 'Delete'),
      n.ref && (n.gone || !b?.ref) ? null : h('button', { class: 'ghost small', onclick: () => openNote(bookId, n) }, 'Open →')));
}
function renderNotes() {
  const v = S.view, b = S.books.get(v.bookId);
  if (!b) return go({ name: 'home' });
  $app.append(topBar(b.title, () => go({ name: 'book', id: v.bookId })));
  const items = notesOf(v.bookId);
  const nc = items.filter((n) => n.c).length;
  const T = v.tags = { nb: true, hl: true, cm: true, ink: true, post: true, orig: true, ref: true, ...(v.tags || {}) };
  // the notebook is one thing of its own; page handwriting and post-its are listed apart from it
  const extra = notebookItems().filter((x) => x.bookId === v.bookId && !x.nb && (x.ref ? T.ref : T.orig) && (v.ch == null || (!x.ref && x.ch === v.ch)));
  const hasRef = items.some((n) => n.ref) || extra.some((x) => x.ref);
  const inCh = (n) => (n.ref ? T.ref : T.orig) && (v.ch == null || (!n.ref && n.ch === v.ch));
  const hls = items.filter((n) => !n.c && inCh(n)), cms = items.filter((n) => n.c && inCh(n));
  const inks = extra.filter((x) => x.kind === 'ink'), posts = extra.filter((x) => x.kind === 'post');
  const nbHas = nbHasContent(b);
  const chSel = h('select', { onchange: () => { v.ch = chSel.value === '' ? null : +chSel.value; render(); } }, h('option', { value: '' }, 'All chapters'), ...b.chapters.map((c, i) => { const o = h('option', { value: i }, `${ROMAN(i + 1)} · ${c.t}`); if (v.ch === i) o.selected = true; return o; }));
  const tag = (k, t) => h('button', { class: 'tag' + (T[k] ? ' on' : ''), onclick: () => { T[k] = !T[k]; render(); } }, t);
  const side = h('div', { class: 'nside' }, h('p', { class: 'small mute' }, b.title), h('h1', {}, 'Notes'), h('p', { class: 'mute' }, `${items.length} highlights / ${nc} with comments`),
    h('div', { class: 'tags2' }, nbHas ? tag('nb', 'Notebook') : null, tag('hl', 'Highlights'), tag('cm', 'Comments'), tag('ink', 'Handwriting'), tag('post', 'Post-its')),
    hasRef || b.ref ? h('div', { class: 'tags2' }, tag('orig', 'Original'), tag('ref', 'Reference')) : null,
    chSel);
  const main = h('div', { class: 'nmain' });
  const chHead = (n) => n.ref ? `${n.gone || n.old ? 'Old reference' : 'Reference'} · ${n.rct || n.ch + 1}` : `${ROMAN(n.ch + 1)} · ${b.chapters[n.ch]?.t || ''}`;
  const gkey = (n) => (n.ref ? 'r|' + (n.gone || n.old ? 1 : 0) + '|' + String(n.ch).padStart(4, '0') : 'o|' + String(n.ch).padStart(4, '0'));
  const byCh = (list) => { const g = new Map(); for (const n of list) { const k = gkey(n); if (!g.has(k)) g.set(k, []); g.get(k).push(n); } return [...g.keys()].sort().map((k) => g.get(k)); };
  const section = (title, count, body) => main.append(h('section', { class: 'nsec' }, h('h2', { class: 'nsech' }, h('span', {}, title), h('span', { class: 'mute small' }, String(count))), body));
  let any = false;
  if (T.nb && nbHas && v.ch == null) { any = true; section('Notebook', b.nb.pages.length, nbBookCard(b)); }
  for (const [k, list, title] of [['hl', hls, 'Highlights'], ['cm', cms, 'Comments']]) {
    if (!T[k] || !list.length) continue; any = true;
    const box = h('div', {});
    for (const grp of byCh(list)) { box.append(h('h3', { class: 'nchh' }, chHead(grp[0]))); for (const n of grp.sort((a, b2) => a.p1 - b2.p1 || a.s - b2.s)) box.append(noteCard(v.bookId, n, false)); }
    section(title, list.length, box);
  }
  for (const [k, list, title] of [['ink', inks, 'Handwriting'], ['post', posts, 'Post-its']]) {
    if (!T[k] || !list.length) continue; any = true;
    const box = h('div', {});
    for (const grp of byCh(list)) { box.append(h('h3', { class: 'nchh' }, chHead(grp[0]))); box.append(h('div', { class: 'nbgrid' }, ...grp.sort((a, b2) => a.sp - b2.sp).map(nbCard))); }
    section(title, list.length, box);
  }
  if (!any) main.append(h('p', { class: 'mute' }, '—'));
  $app.append(h('div', { class: 'wrap notes' }, side, main));
}
// ---------- the notebook as a book of its own: pages of NB_PAGE units, two side by side when there is room ----------
function nbHasContent(b) { const bid = nbBookId(b); return !!b?.nb?.pages?.some((p) => (p.text || '').trim() || (S.ink.get(nbKey(bid, p)) || []).length); }
function nbBookId(b) { for (const [id, x] of S.books) if (x === b) return id; return b.id; }
function nbSheets(b) {
  const out = [];
  (b.nb?.pages || []).forEach((p, pi) => { const n = Math.max(1, Math.ceil((p.h || NB_H0) / NB_PAGE - 0.02)); for (let j = 0; j < n; j++) out.push({ pi, j, p }); });
  // the last sheets of a page that hold nothing are left out (the page grew ahead of the pen)
  const bid = nbBookId(b);
  return out.filter((x) => {
    if (x.j === 0) return true;
    const y0 = x.j * NB_PAGE, y1 = y0 + NB_PAGE, st = S.ink.get(nbKey(bid, x.p)) || [];
    const lastY = Math.max(0, ...st.map((s2) => { let m = 0; for (let i = 2; i < s2.length; i += 2) m = Math.max(m, s2[i]); return m; }));
    const textLines = (x.p.text || '').split('\n').length; // rough: a typed line per row (wrapped lines are checked by the viewer)
    return lastY > y0 || (textLines + 1) * NB_LINE > y0 || (x.p.th || 0) > y0;
  });
}
function nbStrokePath(st) {
  const n = (st.length - 1) / 2, f = (x) => Math.round(x * 10) / 10;
  if (n === 1) return `M${f(st[1])} ${f(st[2])}l.1 0`;
  let d = `M${f(st[1])} ${f(st[2])}`;
  for (let i = 1; i < n - 1; i++) { const x = st[1 + 2 * i], y = st[2 + 2 * i], nx = st[3 + 2 * i], ny = st[4 + 2 * i]; d += `Q${f(x)} ${f(y)} ${f((x + nx) / 2)} ${f((y + ny) / 2)}`; }
  return d + `L${f(st[st.length - 2])} ${f(st[st.length - 1])}`;
}
// one sheet, drawn at NB_W × NB_PAGE units (scale it with a transform)
function nbSheetEl(b, sh, marked, sec) {
  const bid = nbBookId(b), y0 = sh.j * NB_PAGE;
  const el = h('div', { class: 'nbsin' });
  if (sh.p.text) el.append(h('div', { class: 'nbtext', style: `top:${-y0}px` }, sh.p.text));
  const strokes = (S.ink.get(nbKey(bid, sh.p)) || []).filter((st) => { for (let i = 2; i < st.length; i += 2) if (st[i] > y0 - 20 && st[i] < y0 + NB_PAGE + 20) return true; return false; });
  if (strokes.length) {
    const NS = 'http://www.w3.org/2000/svg', svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 ${y0} ${NB_W} ${NB_PAGE}`); svg.setAttribute('class', 'nbsvg');
    for (const st of strokes) { const pth = document.createElementNS(NS, 'path'); pth.setAttribute('d', nbStrokePath(st)); pth.setAttribute('stroke-width', inkW(st)); svg.append(pth); }
    el.append(svg);
  }
  if (marked) el.append(h('i', { class: 'nbsrib' }));
  if (sh.j === 0 && sec != null) el.append(h('div', { class: 'nbsechd' }, `§ ${sec + 1}`, nbSecTitle(b, sh.p) ? ' · ' + nbSecTitle(b, sh.p) : ''));
  return el;
}
function nbBookCard(b) {
  const nb = b.nb, sheets = nbSheets(b), bid = nbBookId(b);
  const W = 150, sc = W / NB_W;
  const pic = h('div', { class: 'nbcover', style: `width:${W}px;height:${Math.round(NB_PAGE * sc)}px` });
  const sh = nbSheetEl(b, sheets[0], nb.marks?.includes(nbMk(sheets[0].p, 0))); sh.style.transform = `scale(${sc})`; pic.append(sh);
  const open = () => go({ name: 'nbread', bookId: bid, at: 0 });
  const marks = sheets.map((x, i) => (nb.marks || []).includes(nbMk(x.p, x.j)) ? i : -1).filter((i) => i >= 0);
  return h('div', { class: 'nbbook' },
    h('button', { class: 'nbbpic', onclick: open, 'aria-label': 'Open notebook' }, h('div', { class: 'nbstack' }), pic),
    h('div', { class: 'nbbinfo' },
      h('div', { class: 'nbbt' }, 'Notebook'),
      h('div', { class: 'mute small' }, `${sheets.length} pages`),
      marks.length ? h('div', { class: 'nbbmarks' }, ...marks.map((i) => h('button', { class: 'nbbm', onclick: () => go({ name: 'nbread', bookId: bid, at: i }) }, h('i', { class: 'nbrib' }), `p. ${i + 1}`))) : null,
      h('div', { class: 'nbbbtns' }, h('button', { class: 'primary', onclick: open }, 'Open'))));
}
const ICON_TOC = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r=".9" fill="currentColor"/><circle cx="4.5" cy="12" r=".9" fill="currentColor"/><circle cx="4.5" cy="17.5" r=".9" fill="currentColor"/></svg>';
const ICON_PEN = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z"/><path d="M14.5 6.5l3 3"/></svg>';
function renderNbRead() {
  const v = S.view, b = S.books.get(v.bookId);
  if (!b || !b.nb) return go({ name: 'notes', bookId: v.bookId });
  const nb = nbState(b), sheets = nbSheets(b);
  const cur = () => sheets[Math.min(sheets.length - 1, v.at || 0)];
  const writeBtn = !isPhone() && b.kind !== 'poems' ? iconBtn(ICON_PEN, 'Write in notebook', () => { const sh = cur(); nbOpen({ nb: sh.p.id, sp: sh.pi, bookId: v.bookId }); }, { class: 'ghost icon' }) : null;
  const secBtn = iconBtn(ICON_TOC, 'Sections', () => list(), { class: 'ghost icon' });
  const bmBtn = iconBtn(ICON_BMK, 'Bookmark this page', () => { const sh = sheetAtView(); const k = nbMk(sh.p, sh.j), i = nb.marks.indexOf(k); if (i >= 0) nb.marks.splice(i, 1); else nb.marks.push(k); queueWrite(v.bookId, { nb: b.nb }); layout(); }, { class: 'ghost icon' });
  // like the book: the top bar stays hidden until you tap the top of the page
  const tb = topBar(`${b.title} · Notebook`, () => go({ name: 'notes', bookId: v.bookId }), h('span', { class: 'topx' }, bmBtn, secBtn, writeBtn));
  tb.classList.add('rtop', 'autohide');
  $app.append(tb);
  const stage = h('div', { class: `reader nbview bg-${rbg()}` });
  const flow = h('div', { class: 'flow nbflow' });
  const pages = h('div', { class: 'pages' }, flow);
  const pgLabel = h('button', { class: 'pg nbpg', onclick: () => list() });
  const foot = h('div', { class: 'rfoot' }, iconBtn(ICON_PREV, 'Previous page', () => turn(-1)), pgLabel, iconBtn(ICON_NEXT, 'Next page', () => turn(1)));
  stage.append(h('div', { class: 'rrow' }, h('div', { class: 'rpane' }, pages, foot)));
  $app.append(stage);
  { const cs = getComputedStyle(stage); tb.style.background = cs.getPropertyValue('--rbg'); tb.style.color = cs.getPropertyValue('--rfg'); }
  const barShow = (on) => {
    clearTimeout(v.barT);
    if (on && !tb.classList.contains('show')) tb._shownAt = Date.now();
    tb.classList.toggle('show', on);
    if (on) v.barT = setTimeout(function later() { if (document.querySelector('.modal') || tb.matches(':hover')) { v.barT = setTimeout(later, 1500); return; } tb.classList.remove('show'); }, 4000);
  };
  for (const ev of ['click', 'pointerdown', 'pointerup']) tb.addEventListener(ev, (e) => { if (Date.now() - (tb._shownAt || 0) < 450) { e.stopPropagation(); e.preventDefault(); } }, true);
  stage.addEventListener('mousemove', (e) => { if (e.clientY - stage.getBoundingClientRect().top < 18 && !tb.classList.contains('show')) barShow(true); });
  let two = false, step = 0, sp = 0;
  const nsp = () => (two ? Math.ceil(sheets.length / 2) : sheets.length);
  const sheetAtView = () => sheets[Math.min(sheets.length - 1, two ? sp * 2 : sp)];
  const layout = () => {
    if (S.view !== v || !pages.isConnected) return;
    { const top = Math.max(0, stage.getBoundingClientRect().top + (window.scrollY || 0)); stage.style.height = Math.max(300, Math.max(innerHeight, window.visualViewport?.height || 0) - top) + 'px'; }
    const port = isPortrait();
    pages.style.maxWidth = port ? '740px' : ''; pages.style.width = port ? 'calc(100% - 24px)' : ''; pages.style.alignSelf = port ? 'center' : ''; pages.style.marginLeft = pages.style.marginRight = port ? 'auto' : '';
    const W = pages.clientWidth, H = pages.clientHeight, gap = 64;
    if (W < 80 || H < 80) return;
    two = W >= 760;
    const cw = two ? Math.floor((W - gap) / 2) : W;
    step = W + gap;
    // a notebook page fills the book page (width first; height decides when the page is short)
    const sc = Math.min(cw / NB_W, H / NB_PAGE);
    flow.style.width = W + 'px'; flow.style.height = H + 'px';
    let sec = -1;
    flow.replaceChildren(...sheets.map((sh, i) => {
      if (sh.j === 0) sec = sh.pi;
      const spr = two ? Math.floor(i / 2) : i, col = two ? i % 2 : 0;
      const el = nbSheetEl(b, sh, nb.marks.includes(nbMk(sh.p, sh.j)), sh.j === 0 ? sh.pi : null);
      el.style.transform = `scale(${sc})`;
      el.style.left = Math.round((cw - NB_W * sc) / 2) + 'px'; el.style.top = '0px';
      return h('div', { class: 'nbsh', style: `left:${spr * step + col * (cw + gap)}px;width:${cw}px;height:${H}px` }, el);
    }));
    sp = Math.max(0, Math.min(nsp() - 1, two ? Math.floor((v.at || 0) / 2) : v.at || 0));
    place(0);
  };
  const place = (d, old) => {
    if (d && turnMode() === 'flip') turnAnim(pages, flow, old, sp, step, d);
    else flow.style.transition = d && turnMode() === 'slide' ? '' : 'none';
    flow.style.transform = `translateX(${-sp * step}px)`;
    const a = two ? sp * 2 : sp, z = two ? Math.min(sheets.length, a + 2) : a + 1;
    pgLabel.textContent = (z > a + 1 ? `${a + 1}–${z}` : `${a + 1}`) + ` / ${sheets.length}`;
    const sh = sheetAtView(); bmBtn.classList.toggle('on', !!sh && nb.marks.includes(nbMk(sh.p, sh.j)));
  };
  const turn = (d) => { const n = sp + d; if (n < 0 || n >= nsp()) return; const old = sp; sp = n; v.at = two ? sp * 2 : sp; pageSound(); place(d, old); };
  const list = () => nbSections(b, (pi, j) => { const i = sheets.findIndex((x) => x.pi === pi && x.j >= j); v.at = Math.max(0, i); layout(); }, sheetAtView()?.pi);
  // finger: tap the top to show the bar, swipe or tap the outer edges to turn; mouse: click the edges; keys ← →
  let sw = null;
  stage.addEventListener('pointerdown', (e) => { if (e.target.closest?.('button')) { sw = null; return; } sw = { x: e.clientX, y: e.clientY, t: Date.now() }; });
  stage.addEventListener('pointerup', (e) => {
    if (!sw) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y; const s0 = sw; sw = null;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2 && Date.now() - s0.t < 800) return turn(dx < 0 ? 1 : -1);
    if (Math.hypot(dx, dy) >= 8) return;
    const sr = stage.getBoundingClientRect();
    if (e.clientY - sr.top < 44 && e.pointerType !== 'pen') return barShow(!tb.classList.contains('show'));
    const r = pages.getBoundingClientRect(), x = e.clientX - r.left; if (x < r.width * 0.2) turn(-1); else if (x > r.width * 0.8) turn(1);
  });
  document.onkeydown = (ev) => {
    if (S.view !== v || ev.target.closest?.('input,textarea,select') || document.querySelector('.modal')) return;
    if (['ArrowRight', 'PageDown', ' '].includes(ev.key)) { ev.preventDefault(); turn(1); } else if (['ArrowLeft', 'PageUp'].includes(ev.key)) { ev.preventDefault(); turn(-1); }
  };
  new ResizeObserver(() => { const at = v.at; layout(); v.at = at; }).observe(pages);
  requestAnimationFrame(layout);
}
// ---------- notebook: kept handwriting pages and post-its, outside the book ----------
function inkKeyParts(key) {
  let m = key.match(/^(.*)-pn-(\d+)$/); if (m) return { bookId: m[1], ref: false, pn: true, ch: +m[2] };
  m = key.match(/^(.*)-ref-(\d+)$/); if (m) return { bookId: m[1], ref: true, ch: +m[2] };
  m = key.match(/^(.*)-nb-(n[0-9a-z]+)$/); if (m) return { bookId: m[1], ref: false, nb: m[2], ch: null };
  m = key.match(/^(.*)-one-(\d+)$/); if (m) return { bookId: m[1], ref: false, one: true, ch: +m[2] };
  m = key.match(/^(.*)-xref[0-9a-z]+-(\d+)$/); if (m) return { bookId: m[1], ref: true, old: true, ch: +m[2] };
  m = key.match(/^(.*)-(\d+)$/); return m ? { bookId: m[1], ref: false, ch: +m[2] } : null;
}
function strokeThumb(strokes, box, W) {
  // box = {x, y, w, h} in stroke coordinates; W = thumbnail width
  const sc = W / box.w, H = Math.max(40, Math.round(box.h * sc)), dpr = window.devicePixelRatio || 1;
  const cv = h('canvas', { width: Math.round(W * dpr), height: Math.round(H * dpr), style: `width:${W}px;height:${H}px;display:block` });
  const g = cv.getContext('2d');
  g.setTransform(sc * dpr, 0, 0, sc * dpr, -box.x * sc * dpr, -box.y * sc * dpr);
  g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = getComputedStyle(document.body).color || '#1A1A1A';
  for (const st of strokes) { g.lineWidth = Math.max(1.5, inkW(st)); smoothStroke(g, st); }
  return cv;
}
function bboxOf(strokes) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const st of strokes) for (let i = 1; i < st.length; i += 2) { x0 = Math.min(x0, st[i]); x1 = Math.max(x1, st[i]); y0 = Math.min(y0, st[i + 1]); y1 = Math.max(y1, st[i + 1]); }
  const pad = 16; return { x: x0 - pad, y: y0 - pad, w: Math.max(60, x1 - x0 + 2 * pad), h: Math.max(40, y1 - y0 + 2 * pad) };
}
function confirmBox(title, fn) {
  const m = modal([h('h2', {}, title), h('div', { style: 'display:flex;gap:10px;justify-content:flex-end;margin-top:16px' },
    h('button', { onclick: () => m.remove() }, 'Cancel'), h('button', { class: 'primary', onclick: () => { m.remove(); fn(); } }, 'Delete'))]);
}
function notebookItems() {
  const out = [];
  for (const [key, strokes] of S.ink) {
    if (!strokes?.length) continue;
    const P = inkKeyParts(key); if (!P) continue;
    const b = S.books.get(P.bookId);
    const m = S.inkMeta?.get(key);
    if (P.nb) { const pi = (b?.nb?.pages || []).findIndex((x) => x.id === P.nb); if (pi >= 0) out.push({ kind: 'ink', key, ...P, sp: pi, list: strokes, m: null, b, t: S.inkT?.get(key) || 0 }); continue; }
    const by = new Map();
    for (const st of strokes) { const sp = st[0] >= 1000 || m?.step ? inkPage(st, m?.step) : 0; if (!by.has(sp)) by.set(sp, []); by.get(sp).push(st); }
    for (const [sp, list] of by) out.push({ kind: 'ink', key, ...P, sp, list, m, b, t: S.inkT?.get(key) || 0 });
  }
  for (const [bookId, t] of S.pnotes || []) for (const [k, text] of Object.entries(t || {})) {
    if (!(text || '').trim()) continue;
    const [ch, sp] = k.split(':').map(Number);
    out.push({ kind: 'post', pn: true, pk: k, bookId, ch, sp, n: { text }, b: S.books.get(bookId), ref: false });
  }
  for (const [bookId, items] of S.postits || []) for (const n of items) {
    if (!(n.text || '').trim() && !(n.s || []).length) continue;
    out.push({ kind: 'post', bookId, ch: n.ch, sp: n.sp || 0, n, b: S.books.get(bookId), ref: false });
  }
  return out;
}
function nbOpen(x) {
  const b = S.books.get(x.bookId); if (!b) return toast('Book deleted');
  if (x.old) return toast('Reference book removed');
  if (x.ref) {
    const n = b.ref?.n || 1; let ch = 0;
    for (let i = 0; i < b.chapters.length; i++) if (refChFor(b, i, n) === x.ch) { ch = i; break; }
    b.refOn = true; b.refSp = { ...(b.refSp || {}), [x.ch]: x.sp }; queueWrite(x.bookId, { refOn: true, refSp: b.refSp });
    return go({ name: 'read', bookId: x.bookId, ch, sp: b.pos?.ch === ch ? b.pos.sp : 0 });
  }
  if (x.nb) { b.nbOn = true; b.refOn = false; nbState(b).cur = x.sp; queueWrite(x.bookId, { nbOn: true, refOn: false, nb: b.nb }); const ch = b.pos?.ch ?? 0; return go({ name: 'read', bookId: x.bookId, ch, sp: b.pos?.ch === ch ? b.pos.sp : 0 }); }
  go({ name: 'read', bookId: x.bookId, ch: x.ch, sp: x.sp, ...(x.one || x.n?.one ? { one: true } : {}) });
}
function nbCard(x) {
  let pic, del;
  if (x.kind === 'ink') {
    const box = x.nb || (x.one && x.list.some(inkAnch)) ? bboxOf(x.list) : x.m?.step ? { x: x.sp * x.m.step, y: 0, w: Math.min(x.m.w, x.m.step), h: x.m.h } : bboxOf(x.list);
    if (!x.one && x.m?.step && x.m.w >= 760) { const bb = bboxOf(x.list), half = (x.m.w - 64) / 2, rel = bb.x - x.sp * x.m.step; if (rel + bb.w <= half + 40) box.w = half + 16; else if (rel >= half) { box.x += half + 48; box.w = half + 16; } }
    pic = strokeThumb(x.list, box, 220);
    del = () => confirmBox('Delete this handwriting?', () => { const drop = new Set(x.list); S.ink.set(x.key, (S.ink.get(x.key) || []).filter((st) => !drop.has(st))); saveInk(x.key, true); render(); });
  } else {
    const n = x.n;
    pic = h('div', { class: 'nbpost' }, n.text ? h('p', {}, n.text.slice(0, 400)) : null, (n.s || []).length ? strokeThumb(n.s, { x: 0, y: 0, w: n.w || 240, h: Math.max(60, bboxOf(n.s).y + bboxOf(n.s).h) }, 200) : null);
    del = x.pn ? () => confirmBox('Delete this note?', () => { const t = { ...(S.pnotes.get(x.bookId) || {}) }; t[x.pk] = ''; S.pnotes.set(x.bookId, t); queueWrite('pnote-' + x.bookId, { t: { [x.pk]: '' } }); render(); })
      : () => confirmBox('Delete this post-it?', () => { S.postits.set(x.bookId, postitsOf(x.bookId).filter((y) => y !== n)); savePostits(x.bookId); render(); });
  }
  return h('div', { class: 'nbcard ' + x.kind },
    h('button', { class: 'nbpic', onclick: () => nbOpen(x) }, pic),
    h('div', { class: 'nbcap' }, h('span', { class: 'mute small' }, `${x.nb ? 'Notebook' : x.kind === 'ink' ? 'Handwriting' : x.pn ? 'Note' : 'Post-it'} · p. ${x.sp + 1}`),
      h('button', { class: 'ghost icon nbdel', 'aria-label': 'Delete', title: 'Delete', onclick: del }, '×')));
}

// ---------- names ----------
async function renderNames() {
  const v = S.view, b = S.books.get(v.bookId);
  if (!b) return go({ name: 'home' });
  $app.append(topBar(b.title, () => go({ name: 'book', id: v.bookId })));
  const wrap = h('div', { class: 'wrap notes' });
  $app.append(wrap);
  wrap.append(h('p', { class: 'mute' }, 'Loading…'));
  const chs = await Promise.all(b.chapters.map((c) => getChapter(c.asset).catch(() => ({ names: {} }))));
  if (S.view !== v) return;
  const agg = new Map();
  chs.forEach((ch, i) => { for (const [n, c] of Object.entries(ch.names || {})) { const a = agg.get(n) || { n, c: 0, first: i }; a.c += c; agg.set(n, a); } });
  for (const n of b.addNames || []) if (!agg.has(n)) agg.set(n, { n, c: 0, first: null, added: true });
  const not = new Set(b.notNames || []);
  const rows = [...agg.values()].sort((x, y) => y.c - x.c);
  const isName = (r) => (r.added ? true : !not.has(r.n));
  const count = rows.filter(isName).length;
  const addIn = h('input', { class: 'search', placeholder: 'Add a name' });
  const side = h('div', { class: 'nside' }, h('p', { class: 'small mute' }, b.title), h('h1', {}, 'Names'), h('p', { class: 'mute' }, `${count} names · skipped in word lists`),
    h('div', { style: 'display:flex;gap:8px' }, addIn, h('button', { onclick: () => { const x = addIn.value.trim(); if (!x) return; b.addNames = [...new Set([...(b.addNames || []), x])]; queueWrite(v.bookId, { addNames: b.addNames }); render(); } }, '+ Add')));
  const tb = h('table', { class: 'ntab' }, h('thead', {}, h('tr', {}, ...['Name', 'In book', 'First', 'Is a name'].map((t) => h('th', {}, t)))));
  const body = h('tbody', {});
  for (const r of rows) {
    const cb = h('input', { type: 'checkbox', onchange: () => {
      if (r.added) { b.addNames = (b.addNames || []).filter((x) => x !== r.n); queueWrite(v.bookId, { addNames: b.addNames }); }
      else { const s2 = new Set(b.notNames || []); cb.checked ? s2.delete(r.n) : s2.add(r.n); b.notNames = [...s2]; queueWrite(v.bookId, { notNames: b.notNames }); }
    } });
    cb.checked = isName(r);
    body.append(h('tr', {}, h('td', {}, h('b', {}, r.n)), h('td', { class: 'num' }, String(r.c)), h('td', {}, r.first == null ? '—' : ROMAN(r.first + 1)), h('td', {}, cb)));
  }
  tb.append(body);
  wrap.replaceChildren(side, h('div', { class: 'nmain' }, tb));
}

// ---------- word pieces shared by the study page, the word page and the word panel ----------
const WSECS = [['dict', 'Dictionary'], ['conj', 'Conjugation'], ['phr', 'Phrases'], ['sim', 'Look-alike words'], ['parts', 'Word parts'], ['rel', 'Related words'], ['ety', 'Etymology'], ['mem', 'Memory · roots']];
const wsecOn = (k) => { const st = settings(); if (k === 'mem' && st.memHints === false) return false; return (st.wsec || {})[k] !== false; };
function posNames(lx, r) {
  const out = [];
  const add = (x) => { x = String(x || '').toLowerCase().replace(/\s+\d+$/, '').replace(/\s+commun$/, '').trim(); if (x && !out.includes(x)) out.push(x); };
  if (r?.d?.length) r.d.forEach(([p]) => add(p)); else (lx?.p || []).forEach(add);
  return out;
}
// the headword always stays on one line: long words get a smaller size
function fitWord(el) {
  el.classList.add('fit');
  const fit = () => {
    if (!el.isConnected) return;
    el.style.fontSize = '';
    let fs = parseFloat(getComputedStyle(el).fontSize) || 40, n = 0;
    while (el.scrollWidth > el.clientWidth + 1 && fs > 14 && n++ < 60) { fs = Math.max(14, fs * 0.94); el.style.fontSize = fs + 'px'; }
  };
  requestAnimationFrame(fit);
  try { let w0 = -1; new ResizeObserver(() => { const w = el.clientWidth; if (w !== w0) { w0 = w; fit(); } }).observe(el); } catch (e) { /* old browser */ }
  document.fonts?.ready?.then(fit);
  return el;
}
function wordHead(lemma, lx, tags, extra, cls = '') {
  const pos = h('span', { class: 'small poss' }, posNames(lx).join(' · '));
  getWikt(lemma).then((r) => { const p = posNames(lx, r); if (p.length) pos.textContent = p.join(' · '); });
  const w = fitWord(h('div', { class: 'word say ' + cls, lang: LANG, onclick: () => speak(lemma) }, lemma));
  return [tags, w, h('div', { class: 'ipa' }, lx?.ipa ? h('span', {}, lx.ipa) : null, pos, h('button', { class: 'spk', onclick: () => speak(lemma), 'aria-label': 'Play word' }, waveIcon()), favBtn(lemma)), extra].filter(Boolean);
}
// ---------- favourite words: doc fav-<lang> { f: { lemma: { at } } } (null removes) ----------
const ICON_HEART = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>';
const isFav = (lemma) => S.favBy[LANG].has(lemma);
function setFav(lemma, on) {
  const M = S.favBy[LANG];
  if (on) M.set(lemma, { at: Date.now() }); else M.delete(lemma);
  queueWrite(`fav-${LANG}`, { f: { [lemma]: on ? M.get(lemma) : null } });
  document.querySelectorAll(`button.fav[data-l="${CSS.escape(lemma)}"]`).forEach((b) => b.classList.toggle('on', on));
}
function favBtn(lemma) {
  const b = iconBtn(ICON_HEART, 'Favourite', (e) => { e.stopPropagation(); const on = !isFav(lemma); setFav(lemma, on); if (on) { b.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.25)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' }); } }, { class: 'ghost icon fav' + (isFav(lemma) ? ' on' : '') });
  b.dataset.l = lemma;
  return b;
}
// favourites page: one card per word: word + IPA on the left; a poem line (or short example) and a one-line meaning on the right
function renderFavs() {
  const v = S.view;
  $app.append(topBar('Favourites', () => go({ name: 'home' })));
  const list = [...S.favBy[LANG].entries()].sort((a, b) => (b[1].at || 0) - (a[1].at || 0));
  const box = h('div', { class: 'favlist' });
  $app.append(h('div', { class: 'wrap' }, list.length ? box : h('div', { class: 'empty' }, h('p', {}, 'No favourites yet'))));
  for (const [lemma] of list) {
    const lx = S.lex?.[lemma] || {};
    const l1 = h('p', { class: 'favl1', lang: LANG }, '…'), l2 = h('p', { class: 'favl2' });
    const card = h('div', { class: 'favcard', role: 'button', tabindex: 0, onclick: () => go({ name: 'word', lemma, prev: v }) },
      h('div', { class: 'favl' },
        h('div', { class: 'favw', lang: LANG }, lemma),
        h('div', { class: 'favipa' }, lx.ipa ? h('span', {}, lx.ipa) : null, h('button', { class: 'spk', onclick: (e) => { e.stopPropagation(); speak(lemma); }, 'aria-label': 'Play word' }, waveIcon()))),
      h('div', { class: 'favr' }, l1, l2), favBtn(lemma));
    box.append(card);
    (async () => {
      const [items, r] = await Promise.all([exampleItems(lemma, 2).catch(() => []), getWikt(lemma).catch(() => null)]);
      const x = items.find((i) => i.poem) || items[0];
      if (x) l1.replaceChildren(...markLemma(x.t, lemma)); else l1.textContent = '';
      const def = r?.d?.[0]?.[1]?.[0] || '';
      const tr = (settings().helpLang === 'zh' ? (x?.zh || '') : '') || (x && !x.poem ? (x.en || '') : '');
      const gl = [def && def.length > 110 ? def.slice(0, 108) + '…' : def, (r?.en || []).slice(0, 2).join(', ')].filter(Boolean).join('  ·  ');
      l2.textContent = x && !x.poem && tr && !def ? tr : gl || tr;
    })();
  }
}
// word page blocks: placed left/right and ordered in Settings → Word page (settings.wlayout), each can be off (settings.wsec)
const WBLOCKS = { ex: 'Examples', phr: 'Phrases', dict: 'Dictionary', conj: 'Conjugation', sim: 'Look-alike words', parts: 'Word parts', rel: 'Related words', ety: 'Etymology', mem: 'Memory · roots' };
const DEF_LAYOUT = { L: ['ex', 'phr'], R: ['dict', 'conj', 'sim', 'parts', 'rel', 'ety', 'mem'] };
const INFO_KEYS = ['sim', 'parts', 'rel', 'ety', 'mem'];
function wordLayout() {
  const lay = settings().wlayout || {}, seen = new Set(), out = { L: [], R: [] };
  for (const side of ['L', 'R']) for (const k of lay[side] || []) if (WBLOCKS[k] && !seen.has(k)) { seen.add(k); out[side].push(k); }
  for (const side of ['L', 'R']) for (const k of DEF_LAYOUT[side]) if (!seen.has(k)) { seen.add(k); out[side].push(k); }
  return out;
}
const exN = () => Math.max(1, Math.min(5, settings().exN || 3));
function wordColumn(keys, lemma, lx, ctx, panel, inPanel) {
  const out = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!wsecOn(k)) continue;
    if (INFO_KEYS.includes(k)) {
      // consecutive small blocks share one panel
      const run = [k];
      while (i + 1 < keys.length && INFO_KEYS.includes(keys[i + 1])) { i++; if (wsecOn(keys[i])) run.push(keys[i]); }
      out.push(panel(null, infoBlock(lemma, lx, ctx, run)));
    } else if (k === 'ex') out.push(panel('Examples', exampleBlock(lemma, ctx, exN())));
    else if (k === 'phr') out.push(phrasesBlock(lemma, panel));
    else if (k === 'dict') out.push(panel(inPanel ? 'Dictionary' : null, dictBlock(lemma, lx, ctx)));
    else if (k === 'conj') out.push(conjBlock(lemma));
  }
  return out;
}
// study page / word page: headword pinned top-left, the rest of the left column and the right column scroll separately
function wordColumns(head, lemma, lx, ctx) {
  const lay = wordLayout();
  return h('div', { class: 'study' },
    h('div', { class: 'lcol' }, head, h('div', { class: 'lscroll' }, ...wordColumn(lay.L, lemma, lx, ctx, pagePanel))),
    h('div', { style: 'display:flex;flex-direction:column;gap:16px' }, ...wordColumn(lay.R, lemma, lx, ctx, pagePanel)));
}
const pagePanel = (label, body) => h('div', { class: 'panel' }, label ? h('div', { class: 'lbl' }, label) : null, body);
const lkPanel = (label, body) => h('div', { class: 'lksec' }, label ? h('div', { class: 'lbl' }, label) : null, body);

// prebuilt shards: similar-looking words (sim) and common phrases (phr)
const shardCache = new Map();
async function getShard(kind, w) {
  const k = `${LANG}/${kind}/${wiktShard(w)}`;
  if (!shardCache.has(k)) shardCache.set(k, fetch(`data/${k}.json`).then((r) => (r.ok ? r.json() : {})).catch(() => ({})));
  return (await shardCache.get(k))[w] || null;
}
function infoBlock(lemma, lx, ctx, keys = INFO_KEYS) {
  const T = LANGS[LANG].trio;
  const body = {}, rows = [];
  const label = { sim: 'Look-alike · ' + T.map(([, ab]) => ab).join(' · '), parts: 'Word parts', rel: 'Related words', ety: 'Etymology', mem: 'Memory · roots' };
  for (const k of keys) { if (!wsecOn(k)) continue; body[k] = h('div', { class: k === 'mem' ? 'ai' : '' }, k === 'mem' ? '' : '…'); rows.push(h('div', { class: 'memrow' }, h('span', { class: 'lbl' }, label[k]), body[k])); }
  const box = h('div', { class: 'mem' }, ...rows);
  if (body.mem) aiSlot(body.mem, 'mr', lemma, ctx, 'Generate');
  const set = (k, kids, empty) => { if (!body[k]) return; body[k].replaceChildren(...kids); body[k].closest('.memrow').hidden = empty; };
  if (body.sim) getShard('sim', lemma).then((r) => {
    const rs = T.map(([k, ab]) => (r?.[k]?.length ? h('div', {}, h('span', { class: 'lang' }, ab), ...r[k].map((w) => h('span', { class: 'tw' }, w))) : null)).filter(Boolean);
    set('sim', rs, !rs.length);
  });
  getWikt(lemma).then((r) => {
    const sp = affixSplit(lemma), der = (r?.der || []).slice(0, 10);
    set('parts', sp ? [h('div', { class: 'split' }, sp.join(' + '))] : [], !sp);
    set('rel', der.length ? [h('div', {}, der.join(' · '))] : [], !der.length);
    set('ety', r?.et ? [h('span', {}, r.et)] : [], !r?.et);
  });
  return box;
}
function phrasesBlock(lemma, panel) {
  const list = h('div', { class: 'phrs' });
  const el = panel('Phrases', list);
  el.hidden = true;
  getShard('phr', lemma).then((rows) => {
    if (!rows?.length) return;
    el.hidden = false;
    const st = settings();
    list.replaceChildren(...rows.slice(0, 5).map(([p, g, ex]) => h('div', { class: 'phr' },
      h('div', { class: 'phh' }, h('b', { lang: LANG, class: 'say', onclick: () => speak(p, 'sent') }, p), g ? h('span', { class: 'small mute' }, g) : null),
      ex ? h('p', { class: 'phex', lang: LANG }, h('span', { class: 'say', onclick: () => speak(ex[0], 'sent') }, markPhrase(ex[0], p))) : null,
      ex && (ex[1] || ex[2]) ? h('p', { class: 'extr small mute' }, [st.exEn !== false ? ex[1] : '', st.exZh !== false ? ex[2] : ''].filter(Boolean).join('  ·  ')) : null)));
  });
  return el;
}
function markPhrase(s, p) {
  const i = s.toLowerCase().replace(/’/g, "'").indexOf(p.toLowerCase().replace(/’/g, "'"));
  return i < 0 ? [s] : [s.slice(0, i), h('mark', {}, s.slice(i, i + p.length)), s.slice(i + p.length)];
}

// ---------- examples: poems first (if any), then short Tatoeba sentences ----------
async function exampleItems(lemma, max = 3) {
  const out = [];
  const pn = Math.min(settings().poemN ?? 2, max);
  if (pn > 0) { try { for (const x of (await poemHits(lemma)).slice(0, pn)) out.push(x); } catch (e) { /* no poems */ } }
  for (const [t, en, zh] of (await getExamples(lemma)) || []) { if (out.length >= max) break; out.push({ t, en, zh }); }
  if (!out.length) { const r = await getWikt(lemma); if (r?.ex && r.ex.length <= 140) out.push({ t: r.ex }); }
  return out;
}
const exampleTexts = (lemma) => exampleItems(lemma).then((x) => x.map((i) => i.t));
function poemRow(x, lemma) {
  return h('div', { class: 'exrow poem' },
    h('p', { class: 'sent', lang: LANG }, h('span', { class: 'say', onclick: () => speak(x.t, 'sent') }, markLemma(x.t, lemma))),
    x.at ? h('p', { class: 'extr small mute' }, h('button', { class: 'psrc', onclick: (ev) => openPoemView(x, ev) }, '— ' + x.src)) : h('p', { class: 'extr small mute' }, '— ' + x.src));
}
function exampleBlock(lemma, ctx, max = 3) {
  const box = h('div', { class: 'exbox' }, h('span', { class: 'mute' }, '…'));
  const L = LANG;
  const tatRow = (x) => {
    const row = exampleRow(x.t, x.en || '', x.zh || '', lemma);
    return row;
  };
  (async () => {
    const items = await exampleItems(lemma, max);
    if (items.length) { box.replaceChildren(...items.map((x) => (x.poem ? poemRow(x, lemma) : tatRow(x)))); return; }
    const cached = (await aiGet(lemma))?.ex;
    const fromAI = (t) => { const [fr, en] = t.split(/\n+/).map((x) => x.trim()); box.replaceChildren(exampleRow(fr || t, en || '', '', lemma)); };
    if (cached) return fromAI(cached);
    box.replaceChildren(h('button', { class: 'small', onclick: async () => { box.replaceChildren(h('span', { class: 'mute' }, '…')); try { fromAI(await askAI('ex', lemma, ctx)); } catch (e) { box.replaceChildren(h('span', { class: 'err small' }, 'AI unavailable.')); } } }, 'Generate example'));
  })();
  return box;
}

// ---------- poems: collections imported in Settings, or books marked "Use as poems" ----------
// settings.poems = [{ id (asset), title, lang }]; book.poem = true. Index per language: lemma → lines.
function poemsChanged() { S.poemIdx = {}; }
async function poemSources() {
  const out = [];
  for (const p of settings().poems || []) if ((p.lang || 'fr') === LANG) out.push({ kind: 'asset', id: p.id, title: p.title });
  for (const [id, b] of S.books) if ((b.kind === 'poems' || b.poem) && !b.deleted && (b.lang || 'fr') === LANG) out.push({ kind: 'book', id, title: b.title, b });
  return out;
}
async function poemLines(src) {
  const lines = [];
  const push = (text, where, at) => {
    const ls = String(text).split(/\n+/).map((x) => x.trim()).filter(Boolean).flatMap((x) => (x.length > 140 ? sentencesOf(x) : [x]));
    ls.forEach((l, i) => lines.push({ t: l, next: ls[i + 1] || '', src: where, at }));
  };
  if (src.kind === 'asset') {
    const d = await getChapter(src.id);
    for (const p of d.items || []) for (const para of p.paras || []) push(para, p.t && p.t !== src.title ? `${p.t} · ${src.title}` : src.title);
  } else {
    const cs = src.b.chapters || [];
    for (let ci = 0; ci < cs.length; ci++) { const c = cs[ci]; try { const ch = await getChapter(c.asset); (ch.paras || []).forEach((para, pi) => push(para, cs.length > 1 ? `${c.t} · ${src.title}` : src.title, { bookId: src.id, ch: ci, pi })); } catch (e) { /* missing chapter */ } }
  }
  return lines;
}
async function poemIndex() {
  S.poemIdx = S.poemIdx || {};
  if (S.poemIdx[LANG]) return S.poemIdx[LANG];
  const L = LANG;
  const p = (async () => {
    const idx = new Map();
    for (const src of await poemSources()) {
      let lines; try { lines = await poemLines(src); } catch (e) { continue; }
      for (const ln of lines) {
        const seen = new Set();
        for (const w of wordsOf(ln.t, L)) {
          const hit = S.forms ? lookup(w.t, S.forms) : null;
          const lem = hit?.lemma || w.t.toLowerCase().replace(/’/g, "'");
          if (seen.has(lem)) continue; seen.add(lem);
          let a = idx.get(lem); if (!a) idx.set(lem, a = []);
          if (a.length < 40) a.push(ln);
        }
      }
    }
    return idx;
  })();
  S.poemIdx[L] = p;
  return p;
}
async function poemHits(lemma) {
  if (!(settings().poems || []).length && ![...S.books.values()].some((b) => (b.kind === 'poems' || b.poem) && !b.deleted)) return [];
  if (!S.forms) await loadLexicon().catch(() => {});
  const a = (await poemIndex()).get(lemma) || [];
  const out = [], used = new Set();
  const cand = a.map((ln) => { let t = ln.t; if (t.length < 28 && ln.next) t = `${t} / ${ln.next}`; return { t, src: ln.src, at: ln.at, line: ln.t, poem: true }; })
    .filter((x) => x.t.length <= 160).sort((x, y) => Math.abs(x.t.length - 60) - Math.abs(y.t.length - 60));
  for (const x of cand) { if (used.has(x.src)) continue; used.add(x.src); out.push(x); }
  for (const x of cand) { if (out.length >= 3) break; if (!out.includes(x)) out.push(x); }
  return out;
}
// ---------- Florilège: poem collections (books with kind 'poems'; mode 'read' = slow reading + notes page, 'study' = like a book) ----------
async function parsePoemFile(file) {
  let title = file.name.replace(/\.[^.]+$/, ''), author = '', lang = '', chapters = [];
  if (/\.epub$/i.test(file.name)) {
    const zip = await window.JSZip.loadAsync(file);
    const book = await parseEpub(zip, DOMParser, { keepBr: true });
    title = book.meta?.title || title; author = book.meta?.author || ''; lang = book.meta?.lang || '';
    chapters = (book.chapters || []).map((c) => ({ title: c.title || title, paras: c.paras || [] }));
    return { title, author, lang, chapters, zip, coverHref: book.meta?.coverHref };
  }
  const txt = (await file.text()).replace(/\r/g, '');
  // poems separated by blank lines; a short line on its own before a poem is its title
  const blocks = txt.split(/\n\s*\n+/).map((x) => x.trim()).filter(Boolean);
  let cur = null;
  for (const bl of blocks) {
    const single = !bl.includes('\n') && bl.length <= 60 && !/[.,;:!?]$/.test(bl);
    if (single || !cur) { cur = { title: single ? bl : title, paras: [] }; chapters.push(cur); if (single) continue; }
    cur.paras.push(bl);
  }
  chapters = chapters.filter((c) => c.paras.length);
  if (chapters.length > 1 && chapters.every((c) => c.title === title)) chapters = [{ title, paras: chapters.flatMap((c) => c.paras) }];
  return { title, author, lang, chapters };
}
async function importPoems(files) {
  files = [...files];
  if (!files.length) return;
  const st = h('p', { class: 'mute' }, '…');
  const m = modal([h('h2', {}, 'Florilège'), st]);
  let done = 0, last = null;
  for (const f of files) {
    try {
      st.textContent = `${f.name} (${done + 1} / ${files.length})`;
      const p = await parsePoemFile(f);
      if (!p.chapters.length) { toast('No text in ' + f.name); continue; }
      const L0 = LANG;
      if (LANGS[p.lang?.slice(0, 2)] && enabledLangs().includes(p.lang.slice(0, 2))) setLang(p.lang.slice(0, 2), true);
      last = await saveBook(p.chapters, { title: p.title, author: p.author }, { kind: 'poems', mode: 'read' }, (t) => { st.textContent = `${f.name} (${done + 1} / ${files.length}) · ${t}`; },
        p.zip ? async () => { try { return await coverFromZip(p.zip, p.coverHref); } catch (e) { return null; } } : null);
      if (LANG !== L0) setLang(L0, true);
      done++;
    } catch (e) { console.error(e); toast('Could not read ' + f.name); }
  }
  poemsChanged();
  m.remove();
  toast(`${done} collection${done === 1 ? '' : 's'} added`);
  render();
  return last;
}
// poem collections imported in Settings before the Florilège shelf existed become shelf collections
async function migratePoems() {
  const old = settings().poems || [];
  if (!old.length || S.migratingPoems) return;
  S.migratingPoems = true;
  try {
    const keepL = LANG;
    for (const p of old) {
      try {
        const d = await getChapter(p.id);
        const chapters = (d.items || []).map((x) => ({ title: x.t || p.title, paras: x.paras || [] })).filter((c) => c.paras.length);
        if (!chapters.length) continue;
        if ((p.lang || 'fr') !== LANG) setLang(p.lang || 'fr', true);
        await saveBook(chapters, { title: p.title }, { kind: 'poems', mode: 'read' });
      } catch (e) { console.warn('poem migration', e); }
    }
    if (LANG !== keepL) setLang(keepL, true);
    saveSettings({ poems: [] });
    poemsChanged();
    if (S.view.name === 'home') render();
  } finally { S.migratingPoems = false; }
}
function poemShelf() {
  const fi = h('input', { type: 'file', multiple: true, accept: '.epub,.txt,.md,text/plain,application/epub+zip', style: 'display:none', onchange: (e) => { const fs = [...e.target.files]; e.target.value = ''; importPoems(fs); } });
  const list = shelfSort([...S.books.entries()].filter(([, b]) => b.kind === 'poems' && (b.lang || 'fr') === LANG), 'poems');
  return h('section', { class: 'florilege' },
    h('div', { style: 'display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-top:36px' },
      h('h2', {}, 'Florilège'),
      h('span', { class: 'shelfbtns' }, shelfToggle('poems'), h('button', { class: 'small imp', onclick: () => fi.click(), disabled: !S.db || !S.assets }, '+ Import')), fi),
    list.length ? shelfGrid('poems', 130, 18, list.map(([id, b]) => h('button', { class: 'pcard', 'data-id': id, onclick: () => openBook(id) },
      b.cover ? h('span', { class: 'pcov' }, h('img', { src: '_blob/' + b.cover, alt: '', loading: 'lazy' })) : h('span', { class: 'pcov blank' }, h('i', {}, (b.title || '?')[0])),
      h('span', { class: 'pt' }, b.title), b.author ? h('span', { class: 'small mute' }, b.author) : null)))
      : h('div', { class: 'empty' }, h('p', { class: 'mute' }, 'EPUB · TXT')));
}
const isPoemRead = (b) => b?.kind === 'poems' && (b.mode || 'read') === 'read';
function poemModeSeg(id, b) {
  const set = (mode) => { if ((b.mode || 'read') === mode) return; b.mode = mode; queueWrite(id, { mode }); render(); };
  return h('span', { class: 'seg pmode' }, h('button', { class: isPoemRead(b) ? 'on' : '', onclick: () => set('read') }, 'Read'), h('button', { class: isPoemRead(b) ? '' : 'on', onclick: () => set('study') }, 'Study'));
}
function renderPoemBook(id) {
  const b = S.books.get(id);
  const body = h('div', { class: 'wrap pbook' },
    h('div', { class: 'pbhead' },
      h('button', { class: 'pcov big' + (b.cover ? '' : ' blank'), 'aria-label': 'Cover', onclick: () => pickCover(id) }, b.cover ? h('img', { src: '_blob/' + b.cover, alt: '' }) : h('i', {}, (b.title || '?')[0])),
      h('div', {}, b.author ? h('p', { class: 'small mute', style: 'margin:0' }, b.author) : null, h('h1', {}, b.title))),
    h('div', { class: 'booktools' },
      h('div', { class: 'bkleft' }, poemModeSeg(id, b)),
      h('div', { class: 'bkright' }, moreMenu([['Rename', () => renameBook(id)], ['Cover', () => pickCover(id)], ['Chapters', () => manageChapters(id)], ['Split chapters', () => editChapters(id)], ['Move to Library', () => { b.kind = null; queueWrite(id, { kind: null }); poemsChanged(); render(); }], ['Delete', () => confirmDeleteBook(id), 'danger']]), h('button', { class: 'primary bkopen', onclick: () => openReader(id, b.pos?.ch ?? 0, b.pos?.sp || 0) }, b.pos ? 'Continue reading' : 'Read'))),
    bookmarksRow(id), bookNotesRow(id),
    h('ol', { class: 'ptoc' }, (b.chapters || []).map((c, i) => {
      S.secOpen = S.secOpen || new Map();
      const key = id + ':' + i, open = !!S.secOpen.get(key);
      return h('li', { class: hasSecs(c) ? 'hassec' + (open ? ' open' : '') : '' },
        h('div', { class: 'ptrow' },
          hasSecs(c) ? h('button', { class: 'ptchev', 'aria-expanded': String(open), 'aria-label': 'Sections', onclick: () => { S.secOpen.set(key, !open); render(); } }, '▸') : null,
          h('button', { onclick: () => openReader(id, i, 0) }, h('span', {}, c.t || `${i + 1}`), b.pos?.ch === i ? h('span', { class: 'small mute' }, '·') : null)),
        hasSecs(c) && open ? h('ol', { class: 'ptsec' }, c.secs.map((x) => h('li', {}, h('button', { onclick: () => go({ name: 'read', bookId: id, ch: i, sp: 0, findP: x.p }) }, h('span', {}, x.t))))) : null);
    })));
  liftMore(body, '.pbhead');
  $app.append(topBar(b.title, () => go({ name: 'home' })), body);
}

// ---------- bookmarks (books and poems): b.marks = [{ ch, pi, sp, t, at }] ----------
const ICON_BMK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M7 3.5h10v17l-5-4-5 4z"/></svg>';
function firstParaOnSpread(flow, v) {
  if (v.one) return flow?.querySelectorAll(':scope > .opage')[v.sp || 0]?.querySelector('p[data-p]') || null;
  const x0 = (v.sp || 0) * (v.step || 0);
  for (const p of flow.querySelectorAll('p[data-p]')) if (p.offsetLeft + p.offsetWidth > x0 + 4) return p;
  return null;
}
function bookmarkBtn(v, b, flowOf) {
  const same = (m) => m.ch === v.ch && m.sp === (v.sp || 0) && !!m.one === !!v.one;
  const toggle = () => {
    const marks = b.marks || [];
    const i = marks.findIndex(same);
    if (i >= 0) { marks.splice(i, 1); toast('Bookmark removed'); }
    else {
      const p = firstParaOnSpread(flowOf(), v);
      marks.push({ ch: v.ch, sp: v.sp || 0, ...(v.one ? { one: 1 } : {}), pi: p ? +p.dataset.p : 0, t: (p?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 90), at: Date.now() });
      toast('Bookmarked');
    }
    b.marks = marks; queueWrite(v.bookId, { marks });
    sync();
  };
  // touch screens: pull the page down to bookmark it (no button); computers keep the button
  const btn = TOUCH_DEV ? null : iconBtn(ICON_BMK, 'Bookmark this page', toggle, { class: 'ghost icon bmk' });
  const sync = () => {
    const on = (b.marks || []).some(same);
    btn?.classList.toggle('on', on);
    // a small ribbon in the page's top-right corner marks a bookmarked page
    const pages = flowOf()?.parentElement, pane = pages?.parentElement; if (!pane) return;
    let rib = pane.querySelector(':scope > .rmark');
    if (!rib) { rib = h('div', { class: 'rmark', 'aria-hidden': 'true' }); pane.append(rib); }
    rib.style.left = `${pages.offsetLeft + pages.offsetWidth - 34}px`;
    rib.classList.toggle('on', on);
  };
  v.bmkSync = sync; v.bmkToggle = toggle;
  v.bmkOn = () => (b.marks || []).some(same);
  return btn;
}
function bookmarksRow(id) {
  const b = S.books.get(id), marks = (b.marks || []).slice().sort((x, y) => x.ch - y.ch || x.sp - y.sp);
  if (!marks.length) return null;
  return h('section', { class: 'bmrow' }, h('div', { class: 'lbl' }, 'Bookmarks'),
    h('div', { class: 'bmlist' }, marks.map((m) => h('button', { class: 'bm', onclick: () => go({ name: 'read', bookId: id, ch: m.ch, sp: m.sp, findP: m.pi, ...(m.one ? { one: true } : {}) }) },
      h('span', { class: 'small mute' }, b.chapters[m.ch]?.t || ''), h('span', { class: 'bmt' }, m.t || '…')))));
}

// ---------- Read mode for poems: the right page is blank paper for the Pencil or typing ----------
function mountNotePage(v, b, row, stage) {
  const ink = h('canvas', { class: 'ink' });
  const ta = h('textarea', { class: 'pntext', 'aria-label': 'Notes', spellcheck: false });
  const paper = h('div', { class: 'pages npage' }, ta, ink);
  const pane = h('div', { class: 'rpane rnote' }, paper, h('div', { class: 'rfoot' }));
  row.append(pane);
  const key = `${v.bookId}-pn-${v.ch}`;
  v.pnKey = key;
  restoreInkDraft(key);
  const W = () => paper.clientWidth || 1;
  const step = () => W() + 64;
  const tkey = () => `${v.ch}:${v.sp || 0}`;
  const redraw = () => {
    const g = ink.getContext('2d'), dpr = window.devicePixelRatio || 1;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, ink.width, ink.height);
    g.setTransform(dpr, 0, 0, dpr, -(v.sp || 0) * step() * dpr, 0);
    g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = inkColor();
    for (const s2 of S.ink.get(key) || []) { g.lineWidth = inkW(s2); smoothStroke(g, s2); }
  };
  const show = () => {
    if (!paper.isConnected) return;
    v.pnStep = step();
    const dpr = window.devicePixelRatio || 1;
    ink.width = W() * dpr; ink.height = paper.clientHeight * dpr;
    if (document.activeElement !== ta) ta.value = (S.pnotes?.get(v.bookId) || {})[tkey()] || '';
    redraw();
  };
  let t = 0;
  ta.addEventListener('input', () => {
    const k = tkey(), val = ta.value;
    (S.pnotes = S.pnotes || new Map()).set(v.bookId, { ...(S.pnotes.get(v.bookId) || {}), [k]: val });
    clearTimeout(t); t = setTimeout(() => queueWrite('pnote-' + v.bookId, { t: { [k]: val } }), 600);
  });
  ta.addEventListener('blur', () => show());
  fingerTyping(ta, paper);
  v.noteShow = show;
  v.refRedraw = redraw;
  penInk(paper, ink, stage, v, () => key, () => (v.sp || 0) * step(), redraw);
  new ResizeObserver(show).observe(paper);
  show();
}

// iPad: the Pencil only draws, it never types (no Scribble handwriting-to-text). A text box stays read-only
// until a finger taps it; the keyboard then appears. Any Pencil touch makes it read-only again.
function fingerTyping(ta, area) {
  if (!PEN_DEV()) return;
  ta.readOnly = true;
  const zone = area || ta;
  let st = null;
  zone.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'pen') { if (document.activeElement === ta) ta.blur(); ta.readOnly = true; st = null; return; }
    if (e.pointerType === 'touch') st = { x: e.clientX, y: e.clientY, t: Date.now() };
  }, true);
  zone.addEventListener('pointerup', (e) => {
    if (e.pointerType !== 'touch' || !st) return;
    const tap = Math.hypot(e.clientX - st.x, e.clientY - st.y) < 10 && Date.now() - st.t < 500; st = null;
    if (tap && ta.readOnly) { ta.readOnly = false; ta.focus(); try { const n = ta.value.length; ta.setSelectionRange(n, n); } catch (_) { /* ignore */ } }
  }, true);
  ta.addEventListener('blur', () => { ta.readOnly = true; });
}
// any other text box: a Pencil touch never starts handwriting-to-text
document.addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'pen' || !PEN_DEV()) return;
  const el = e.target.closest?.('textarea,input:not([type=range]):not([type=checkbox]):not([type=file]),[contenteditable="true"]');
  if (!el || el.readOnly) return;
  el.readOnly = true; if (document.activeElement === el) el.blur();
  const back = () => { setTimeout(() => { el.readOnly = false; }, 400); removeEventListener('pointerup', back, true); removeEventListener('pointercancel', back, true); };
  addEventListener('pointerup', back, true); addEventListener('pointercancel', back, true);
}, true);
// ---------- tap a poem line's source on a word page: the collection opens beside it at that line ----------
function openPoemView(x, ev) {
  if (!x.at) return;
  const inPanel = !!(ev?.target?.closest?.('aside.lookup'));
  if (inPanel && LK.el?.isConnected) { const cur = LK.stack[LK.stack.length - 1]; if (cur) cur.scroll = LK.el.querySelector('.lkbody')?.scrollTop || 0; LK.stack.push({ poem: { ...x.at, line: x.line } }); }
  else { closeLookup(); LK.stack = [{ poem: { ...x.at, line: x.line } }]; LK.side = lkSide(ev?.clientX, ev?.clientY); }
  drawLookup(!inPanel);
}
function drawPoemPanel(ent, back) {
  const P = ent.poem, b = S.books.get(P.bookId);
  if (!b) { popLookup(); return; }
  const panel = LK.el?.isConnected ? LK.el : h('aside', {});
  panel.className = `lookup poemview ${LK.side}`;
  panel.dataset.l = '';
  const text = h('div', { class: 'pvtext', lang: b.lang || LANG }, h('p', { class: 'mute' }, '…'));
  const sel = h('select', { class: 'pvsel', 'aria-label': 'Poem' }, (b.chapters || []).map((c, i) => { const o = h('option', { value: i }, c.t || `${i + 1}`); if (i === P.ch) o.selected = true; return o; }));
  const prev = LK.stack.length > 1 ? LK.stack[LK.stack.length - 2] : null;
  const body = h('div', { class: 'lkbody lkable' },
    h('button', { class: 'ghost icon lkx', 'aria-label': 'Close', onclick: () => closeLookup(true) }, '×'),
    h('div', { class: 'tags' }, prev ? h('button', { class: 'ghost lkback small', onclick: popLookup }, '‹ ' + (prev.lemma || b.title)) : null, h('span', { class: 'small mute' }, b.author || '')),
    h('h2', { class: 'pvtitle' }, b.title), sel, text);
  const load = async (ci, focus) => {
    text.replaceChildren(h('p', { class: 'mute' }, '…'));
    try {
      const ch = await getChapter(b.chapters[ci].asset);
      let hit = null;
      text.replaceChildren(...(ch.paras || []).map((para, pi) => {
        const pe = h('p', { 'data-p': pi }, para);
        if (focus && pi === P.pi) { hit = pe; if (P.line && para.includes(P.line)) { const i = para.indexOf(P.line); pe.replaceChildren(para.slice(0, i), h('mark', {}, P.line), para.slice(i + P.line.length)); } else pe.classList.add('pvhit'); }
        return pe;
      }));
      if (hit) requestAnimationFrame(() => { body.scrollTop = Math.max(0, hit.offsetTop - body.clientHeight / 3); });
    } catch (e) { text.replaceChildren(h('p', { class: 'err' }, 'Not on this device yet')); }
  };
  sel.onchange = () => { P.ch = +sel.value; P.pi = -1; load(P.ch, false); body.scrollTop = 0; };
  panel.replaceChildren(lkGrip(panel), body, h('div', { class: 'actions one lkact1' }, h('button', { class: 'primary', onclick: () => { closeLookup(); go({ name: 'read', bookId: P.bookId, ch: P.ch, sp: 0, findP: P.pi >= 0 ? P.pi : null }); } }, 'Open')));
  if (!panel.isConnected) document.body.append(panel);
  LK.el = panel;
  load(P.ch, P.pi >= 0);
  if (back && ent.scroll) requestAnimationFrame(() => { body.scrollTop = ent.scroll; });
}
// ---------- word panel: opens on the side away from what you pressed; words inside it can be looked up again ----------
const LK = { stack: [], side: 'right', el: null, down: null, swallow: 0 };
function lookupWord(lemma, o = {}) {
  if (!lemma) return;
  const inPanel = !!(o.fromPanel && LK.el?.isConnected);
  const ent = { lemma, sent: o.sent || '', auto: o.auto };
  if (inPanel) {
    const cur = LK.stack[LK.stack.length - 1];
    if (cur?.lemma === lemma) return;
    if (cur) cur.scroll = LK.el.querySelector('.lkbody')?.scrollTop || 0;
    LK.stack.push(ent);
  } else {
    closeLookup();
    LK.stack = [ent];
    LK.side = lkSide(o.x, o.y);
  }
  drawLookup(!inPanel);
}
function closeLookup(anim) {
  const els = [...document.querySelectorAll('aside.lookup')]; LK.el = null; LK.stack = [];
  if (els.length && S.view?.name !== 'read') stopSound();
  for (const x of els) { if (anim && x.animate) lkOut(x); else x.remove(); }
}
function popLookup() { if (LK.stack.length > 1) { LK.stack.pop(); drawLookup(false, true); } else closeLookup(true); }
// slide the panel away toward its own edge
function lkOut(panel, from = 0) {
  const side = ['left', 'top', 'bottom'].find((k) => panel.classList.contains(k)) || 'right';
  const r = panel.getBoundingClientRect(), d = side === 'right' ? innerWidth - r.left : side === 'left' ? r.right : side === 'bottom' ? innerHeight - r.top : r.bottom;
  const tf = (v) => (side === 'right' ? `translateX(${v}px)` : side === 'left' ? `translateX(${-v}px)` : side === 'bottom' ? `translateY(${v}px)` : `translateY(${-v}px)`);
  panel.style.pointerEvents = 'none'; panel.style.animation = 'none';
  try { panel.animate([{ transform: tf(from) }, { transform: tf(d + 20) }], { duration: 220, easing: 'cubic-bezier(.4,0,.8,.6)', fill: 'forwards' }).onfinish = () => panel.remove(); } catch (e) { panel.remove(); }
  setTimeout(() => panel.remove(), 400);
}
// the handle on the panel's inner edge: drag it toward the screen edge to close
function lkGrip(panel) {
  const g = h('div', { class: 'lkgrab', 'aria-hidden': 'true' }, h('i'));
  let st = null;
  const axis = () => { const side = ['left', 'top', 'bottom'].find((k) => panel.classList.contains(k)) || 'right'; return side; };
  const dist = (e) => { const side = axis(); const dx = e.clientX - st.x, dy = e.clientY - st.y; return Math.max(0, side === 'right' ? dx : side === 'left' ? -dx : side === 'bottom' ? dy : -dy); };
  const tf = (v) => { const side = axis(); return side === 'right' ? `translateX(${v}px)` : side === 'left' ? `translateX(${-v}px)` : side === 'bottom' ? `translateY(${v}px)` : `translateY(${-v}px)`; };
  g.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); st = { x: e.clientX, y: e.clientY, t: Date.now() }; g.setPointerCapture?.(e.pointerId); panel.style.animation = 'none'; panel.style.transition = 'none'; });
  g.addEventListener('pointermove', (e) => { if (!st) return; panel.style.transform = tf(dist(e)); });
  const up = (e) => {
    if (!st) return; const d = dist(e), dt = Date.now() - st.t; st = null;
    const r = panel.getBoundingClientRect(), size = ['left', 'right'].includes(axis()) ? r.width : r.height;
    if (d > size * 0.25 || (d > 30 && dt < 250)) { LK.el = null; LK.stack = []; panel.style.transform = ''; lkOut(panel, d); }
    else { panel.style.transition = 'transform .22s cubic-bezier(.2,.9,.3,1.15)'; panel.style.transform = 'none'; }
  };
  g.addEventListener('pointerup', up); g.addEventListener('pointercancel', up);
  return g;
}
function openLookup(lemma, el) {
  const v = S.view;
  let sent = '';
  if (el && v.name === 'read' && el.closest?.('p[data-p]')) { sent = sentenceAround(el); v.lkSent = sent; }
  const r = el?.getBoundingClientRect?.();
  lookupWord(lemma, { sent, x: r ? r.left + r.width / 2 : undefined, y: r ? r.top + r.height / 2 : undefined, fromPanel: !!(el && LK.el?.contains(el)), auto: el?.dataset?.auto });
}
function drawLookup(fresh, back) {
  const ent = LK.stack[LK.stack.length - 1]; if (!ent) return;
  if (ent.poem) return drawPoemPanel(ent, back);
  const lemma = ent.lemma, v = S.view;
  const e = (v.name === 'read' && v.chData?.words?.[lemma]) || {}, lx = S.lex?.[lemma] || {}, st = S.words.get(lemma)?.s;
  const lv = e.lv || lx.lv || S.words.get(lemma)?.lv;
  const ctx = { sentence: ent.sent || '', pos: lx.p?.[0] || e.pos, level: lv, helpLang: settings().helpLang };
  const act = (s2) => {
    setStatus([lemma], s2, `${lemma} → ${s2 === 'S' ? 'Sure' : 'Studying'}`, ent.sent ? { [lemma]: ent.sent } : undefined);
    if (S.view.name === 'read') { const f = document.querySelector('.flow'); if (f) paintWords(f, lemma); }
    refreshUndo();
    popLookup();
  };
  const pe = LK.stack.length > 1 ? LK.stack[LK.stack.length - 2] : null;
  const prev = pe ? (pe.lemma || S.books.get(pe.poem?.bookId)?.title || '…') : null;
  const tags = h('div', { class: 'tags' },
    prev ? h('button', { class: 'ghost lkback small', onclick: popLookup, 'aria-label': 'Back to ' + prev }, '‹ ' + prev) : null,
    lv ? h('span', { class: `pill lv hdr lv${lv[0]}` }, lv + (lx.est ? ' EST' : '')) : h('span', { class: 'pill' }, 'Off-list'),
    h('span', { class: 'pill' }, st === 'L' ? 'Studying' : st === 'S' ? 'Sure' : 'NEW'));
  const panel = LK.el?.isConnected ? LK.el : h('aside', {});
  panel.className = `lookup ${LK.side}` + (v.name === 'read' ? ` th-${rbg()}` : '');
  panel.dataset.l = lemma;
  const body = h('div', { class: 'lkbody lkable' },
    h('button', { class: 'ghost icon lkx', 'aria-label': 'Close', onclick: () => closeLookup(true) }, '×'),
    ...wordHead(lemma, lx, tags, null, 'lkw'),
    ...(() => { const lay = wordLayout(); return wordColumn([...lay.L, ...lay.R], lemma, lx, ctx, lkPanel, true); })());
  panel.replaceChildren(lkGrip(panel), body, h('div', { class: 'actions lkact' }, h('button', { class: st === 'S' ? 'cur' : '', onclick: () => act('S') }, 'SURE'), h('button', { class: 'primary' + (st === 'L' ? ' cur' : ''), onclick: () => act('L') }, 'STUDY')));
  if (!panel.isConnected) document.body.append(panel);
  else if (!back) { panel.classList.remove('swap'); void panel.offsetWidth; panel.classList.add('swap'); }
  LK.el = panel;
  if (back) requestAnimationFrame(() => { body.scrollTop = ent.scroll || 0; });
  if (!back && !ent.auto) autoPlay(lemma);
}
// a short tap outside the panel goes back one word (or closes it); that tap does nothing else
document.addEventListener('pointerdown', (e) => {
  if (!LK.el?.isConnected || e.target.closest?.('aside.lookup,.selpop,.modal,.toast,.cshand,.top,.moremenu,.notepop')) { LK.down = null; return; }
  LK.down = { x: e.clientX, y: e.clientY, t: Date.now(), id: e.pointerId, pen: e.pointerType === 'pen', word: e.pointerType === 'mouse' && !!e.target.closest?.('.w[data-l]') };
}, true);
document.addEventListener('pointerup', (e) => {
  const d = LK.down; LK.down = null;
  if (!d || d.id !== e.pointerId || !LK.el?.isConnected || d.word || d.pen) return;
  if (Date.now() - d.t > 280 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) return;
  LK.swallow = Date.now();
  popLookup();
}, true);
document.addEventListener('click', (e) => { if (Date.now() - LK.swallow < 350 && !e.target.closest?.('aside.lookup')) { e.preventDefault(); e.stopPropagation(); } }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && LK.el?.isConnected && !document.querySelector('.modal')) closeLookup(); });

// ---------- hold 0.3 s on any word in the study page, word page, review card or panel → word panel ----------
const LP = { t: 0, start: null, ov: null };
function wordAtPoint(x, y) {
  let el = document.elementFromPoint(x, y);
  const rx = /[\p{L}\p{M}][\p{L}\p{M}'’-]*/gu;
  for (let up = 0; el && up < 2; up++, el = el.parentElement) {
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      const s = n.nodeValue; let m; rx.lastIndex = 0;
      while ((m = rx.exec(s))) {
        const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
        for (const b of r.getClientRects()) if (x >= b.left - 2 && x <= b.right + 2 && y >= b.top - 2 && y <= b.bottom + 2) return { text: m[0], rect: b, node: n };
      }
    }
  }
  return null;
}
function lemmaOf(text) {
  const toks = wordsOf(text, LANG).filter((t) => !/['’]$/.test(t.t));
  const t = toks.length ? toks[toks.length - 1].t : text;
  const hit = S.forms ? lookup(t, S.forms) : null;
  return hit?.lemma || t.toLowerCase().replace(/’/g, "'").replace(/^-+|-+$/g, '');
}
function sentenceOfNode(n) {
  const blk = n.parentElement?.closest('p,li,.sent,div');
  const t = (blk?.textContent || '').trim();
  return t.length <= 300 ? t : '';
}
document.addEventListener('pointerdown', (e) => {
  if (e.button > 0) return;
  const host = e.target.closest?.('.lkable'); if (!host) return;
  if (e.target.closest('button,input,textarea,select,a,.word,.tabs,.ctabs,[contenteditable]')) return;
  clearTimeout(LP.t); LP.ov?.remove();
  LP.start = { x: e.clientX, y: e.clientY, id: e.pointerId, fromPanel: !!e.target.closest('aside.lookup') };
  LP.t = setTimeout(() => {
    const st = LP.start; if (!st) return;
    const w = wordAtPoint(st.x, st.y); if (!w) { LP.start = null; return; }
    st.w = w; st.live = true;
    LP.ov = h('div', { class: 'lkpress', style: `left:${w.rect.left - 3}px;top:${w.rect.top - 1}px;width:${w.rect.width + 6}px;height:${w.rect.height + 2}px` });
    document.body.append(LP.ov);
  }, 300);
}, true);
document.addEventListener('pointermove', (e) => {
  const st = LP.start; if (!st || st.id !== e.pointerId) return;
  if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 10) { clearTimeout(LP.t); LP.start = null; LP.ov?.remove(); LP.ov = null; }
}, true);
const lpEnd = (e) => {
  const st = LP.start; if (!st || st.id !== e.pointerId) return;
  clearTimeout(LP.t); LP.start = null; LP.ov?.remove(); LP.ov = null;
  if (!st.live || e.type !== 'pointerup') return;
  LK.swallow = Date.now();
  lookupWord(lemmaOf(st.w.text), { x: st.x, fromPanel: st.fromPanel, sent: sentenceOfNode(st.w.node) });
};
document.addEventListener('pointerup', lpEnd, true);
document.addEventListener('pointercancel', lpEnd, true);
document.addEventListener('contextmenu', (e) => { if (TOUCH_DEV && e.target.closest?.('.lkable')) e.preventDefault(); });
document.addEventListener('dblclick', (e) => {
  if (!e.target.closest?.('.lkable') || e.target.closest('button,input,textarea,select,a,.word')) return;
  const w = wordAtPoint(e.clientX, e.clientY); if (!w) return;
  try { getSelection().removeAllRanges(); } catch (_) { /* ignore */ }
  lookupWord(lemmaOf(w.text), { x: e.clientX, fromPanel: !!e.target.closest('aside.lookup'), sent: sentenceOfNode(w.node) });
});

// ---------- look up any word (top bar) ----------
const ICON_SEARCH = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';
function searchBtn() { return iconBtn(ICON_SEARCH, 'Look up a word', openSearch, { class: 'ghost icon srch' }); }
function openSearch() {
  const inp = h('input', { class: 'search', type: 'search', placeholder: LANGS[LANG].native, autocomplete: 'off', autocapitalize: 'off', spellcheck: false, enterkeyhint: 'search' });
  const list = h('div', { class: 'srlist' });
  let first = null;
  const pick = (w) => { m.remove(); lookupWord(w, { x: 0 }); };
  if (!S.lexKeys && S.lex) S.lexKeys = Object.keys(S.lex).map((k) => [deacc(k), k]);
  const draw = () => {
    const raw = inp.value.trim(), q = deacc(raw);
    first = null; list.replaceChildren();
    if (!q) return;
    const out = [];
    const hit = S.forms ? lookup(raw, S.forms) : null;
    if (hit) out.push(hit.lemma);
    const lx = S.lex || {};
    const pre = (S.lexKeys || []).filter(([d, k]) => d.startsWith(q) && !out.includes(k)).map(([, k]) => k)
      .sort((a, b) => (deacc(a) === q ? -1 : 0) - (deacc(b) === q ? -1 : 0) || (lx[a]?.r || 1e9) - (lx[b]?.r || 1e9)).slice(0, 10);
    out.push(...pre);
    if (!out.includes(raw.toLowerCase())) out.push(raw.toLowerCase());
    first = out[0];
    list.replaceChildren(...out.slice(0, 10).map((w) => { const e = lx[w]; const st2 = S.words.get(w)?.s; return h('button', { class: 'srrow', onclick: () => pick(w) }, h('b', { lang: LANG }, w), e?.lv ? h('span', { class: `pill lv lv${e.lv[0]}` }, e.lv) : null, st2 ? h('span', { class: 'small mute' }, st2 === 'S' ? 'Sure' : 'Studying') : null, h('span', { class: 'small mute srgl' }, e?.en?.[0]?.[1] || '')); }));
  };
  inp.addEventListener('input', draw);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter' && first) { e.preventDefault(); pick(first); } });
  const m = modal([inp, list]);
  m.classList.add('srmodal');
  // focus inside the tap itself so the iPad keyboard comes up at once
  inp.focus(); setTimeout(() => { if (document.activeElement !== inp) inp.focus(); }, 30);
}

// ---------- Settings → Word page: a tiny sketch of the page; drag blocks between the columns, tap the switch to hide ----------
function layoutEditor() {
  const box = h('div', { class: 'lyed' });
  const draw = () => {
    const lay = wordLayout();
    const chip = (k) => {
      const on = wsecOn(k);
      const tg = h('input', { type: 'checkbox', class: 'sw', 'aria-label': 'Show ' + WBLOCKS[k] });
      tg.checked = on;
      tg.addEventListener('change', () => { const cur = { ...(settings().wsec || {}), [k]: tg.checked }; const patch = { wsec: cur }; if (k === 'mem') patch.memHints = tg.checked; saveSettings(patch); draw(); });
      const c = h('div', { class: 'lychip' + (on ? '' : ' off'), 'data-k': k }, h('span', { class: 'lygrip' }, '⋮⋮'), h('span', { class: 'lyname' }, WBLOCKS[k]), tg);
      c.addEventListener('pointerdown', (e) => { if (e.target === tg) return; drag(e, c, k); });
      return c;
    };
    const col = (side) => h('div', { class: 'lycol', 'data-side': side },
      side === 'L' ? h('div', { class: 'lyhead' }, h('span', {}, 'A1 · NEW'), h('b', {}, 'mot'), h('i')) : null,
      ...lay[side].map(chip));
    box.replaceChildren(h('div', { class: 'lyframe' }, col('L'), col('R')));
  };
  const drag = (e, c, k) => {
    e.preventDefault();
    const r0 = c.getBoundingClientRect(), dx = e.clientX - r0.left, dy = e.clientY - r0.top;
    const slot = h('div', { class: 'lyslot' });
    let moved = false;
    const start = () => { moved = true; c.after(slot); c.classList.add('drag'); c.style.width = r0.width + 'px'; document.body.append(c); };
    const place = (x, y) => {
      const cols = [...box.querySelectorAll('.lycol')];
      const col = cols.find((cc) => { const b = cc.getBoundingClientRect(); return x >= b.left && x <= b.right; }) || cols[x < cols[1].getBoundingClientRect().left ? 0 : 1];
      cols.forEach((cc) => cc.classList.toggle('over', cc === col));
      const chips = [...col.querySelectorAll('.lychip')];
      const before = chips.find((ch) => { const b = ch.getBoundingClientRect(); return y < b.top + b.height / 2; });
      if (before) before.before(slot); else col.append(slot);
    };
    const mv = (ev) => {
      if (!moved) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return; start(); }
      c.style.left = ev.clientX - dx + 'px'; c.style.top = ev.clientY - dy + 'px';
      place(ev.clientX, ev.clientY);
    };
    const up = () => {
      removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up);
      if (!moved) return;
      slot.replaceWith(c); c.classList.remove('drag'); c.style.cssText = '';
      const L = [...box.querySelectorAll('.lycol[data-side=L] .lychip')].map((x) => x.dataset.k);
      const R = [...box.querySelectorAll('.lycol[data-side=R] .lychip')].map((x) => x.dataset.k);
      saveSettings({ wlayout: { L, R } });
      draw();
    };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  draw();
  const reset = h('button', { class: 'small', style: 'margin-top:10px', onclick: () => { saveSettings({ wlayout: null }); draw(); } }, 'Reset layout');
  return h('div', {}, box, reset);
}
