// Standalone platform for VocabApp (PWA build).
// Provides window.claude.use(name) with the same shape the app used inside Claude:
//   db     – documents kept in IndexedDB on this device, synced to Supabase when signed in
//   user   – a fixed local id ("me"); the cloud account is separate (see VA.sync)
//   assets – chapter files and covers kept in IndexedDB, uploaded to Supabase Storage; served at /_blob/<id> by sw.js
//   sample – Claude via the person's own API key (stored only on this device)
//   tts    – not available (the app falls back to the device voice)
(function () {
  'use strict';
  const CFG = window.VA_CONFIG || {};
  const DB_NAME = 'vocabapp', DB_VER = 1;
  const ROOT = 'data/users/me';

  // ---------- IndexedDB ----------
  let idbP = null;
  function idb() {
    if (idbP) return idbP;
    idbP = new Promise((res, rej) => {
      const r = indexedDB.open(DB_NAME, DB_VER);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs');          // path -> data
        if (!d.objectStoreNames.contains('outbox')) d.createObjectStore('outbox', { autoIncrement: true }); // {path, op, data}
        if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');        // id -> Blob
        if (!d.objectStoreNames.contains('blobout')) d.createObjectStore('blobout');    // id -> 1 (waiting for upload)
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta');          // key -> value
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return idbP;
  }
  async function tx(stores, mode, fn) {
    const d = await idb();
    return new Promise((res, rej) => {
      const t = d.transaction(stores, mode);
      let out;
      Promise.resolve(fn(...(Array.isArray(stores) ? stores : [stores]).map((s) => t.objectStore(s)))).then((v) => { out = v; });
      t.oncomplete = () => res(out);
      t.onerror = () => rej(t.error);
      t.onabort = () => rej(t.error || new Error('aborted'));
    });
  }
  const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const getAll = async (store) => tx(store, 'readonly', async (s) => {
    const keys = await req(s.getAllKeys()), vals = await req(s.getAll());
    return keys.map((k, i) => [k, vals[i]]);
  });
  const metaGet = (k) => tx('meta', 'readonly', (s) => req(s.get(k)));
  const metaSet = (k, v) => tx('meta', 'readwrite', (s) => { s.put(v, k); });

  // ---------- helpers ----------
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  function deepMerge(a, b) {
    const out = isObj(a) ? { ...a } : {};
    for (const [k, v] of Object.entries(b || {})) out[k] = isObj(v) && isObj(out[k]) ? deepMerge(out[k], v) : v;
    return out;
  }
  const clone = (v) => (v == null ? v : structuredClone(v));
  const applyOp = (cur, op, data) => (op === 'set' ? clone(data) : deepMerge(cur || {}, data));
  const err = (code, message) => Object.assign(new Error(message || code), { code });

  // ---------- local documents ----------
  const docs = new Map();          // path -> data (in memory mirror of the "docs" store)
  let loaded = null;
  function loadDocs() {
    if (!loaded) loaded = getAll('docs').then((rows) => { for (const [k, v] of rows) docs.set(k, v); });
    return loaded;
  }
  const listeners = new Set();     // {col, cb}
  const childId = (col, path) => (path.startsWith(col + '/') && !path.slice(col.length + 1).includes('/') ? path.slice(col.length + 1) : null);
  function emit(col, changed, removed = []) {
    const snapDocs = [], changes = [];
    for (const [p, v] of docs) { const id = childId(col, p); if (id != null && v != null) snapDocs.push(mkSnap(id, v)); }
    for (const p of changed) { const id = childId(col, p); if (id != null) changes.push({ type: docs.get(p) == null ? 'removed' : 'modified', doc: mkSnap(id, docs.get(p)) }); }
    for (const p of removed) { const id = childId(col, p); if (id != null) changes.push({ type: 'removed', doc: mkSnap(id, null) }); }
    return { docs: snapDocs, docChanges: () => changes, metadata: { fromCache: false, hasPendingWrites: false }, size: snapDocs.length, empty: !snapDocs.length };
  }
  function mkSnap(id, v) { return { id, exists: v != null, data: () => clone(v) }; }
  function notify(paths) {
    if (!paths.length) return;
    for (const L of listeners) {
      const mine = paths.filter((p) => childId(L.col, p) != null);
      if (mine.length) { try { L.cb(emit(L.col, mine)); } catch (e) { console.error(e); } }
    }
  }
  async function writeLocal(path, op, data) {
    await loadDocs();
    const next = applyOp(docs.get(path), op, data);
    docs.set(path, next);
    await tx(['docs', 'outbox'], 'readwrite', (d, o) => { d.put(next, path); o.add({ path, op, data: clone(data), t: Date.now() }); });
    Sync.soon();
  }

  class DocRef {
    constructor(path) { this.path = path; this.id = path.split('/').pop(); }
    collection(name) { return new ColRef(this.path + '/' + name); }
    async get() { await loadDocs(); const v = docs.get(this.path); return mkSnap(this.id, v); }
    async set(data) { await writeLocal(this.path, 'set', data); }
    // a missing document is created by merging, never by a whole-document set: the other device may already
    // have created it in the cloud, and a set would wipe its entries (e.g. words in the same shard)
    async update(patch) { await writeLocal(this.path, 'merge', patch); }
  }
  class ColRef {
    constructor(path) { this.path = path; }
    doc(id) { return new DocRef(this.path + '/' + id); }
    onSnapshot(cb, onErr) {
      const L = { col: this.path, cb };
      listeners.add(L);
      (async () => {
        await loadDocs();
        // first start on a new device: wait briefly for the cloud copy so the app doesn't open empty
        if (!docs.size && Sync.signedIn()) await Promise.race([Sync.pull().catch(() => {}), new Promise((r) => setTimeout(r, 12000))]);
        cb(emit(this.path, []));
      })().catch((e) => onErr?.(e));
      return () => listeners.delete(L);
    }
  }
  const db = { collection: (p) => new ColRef(p), doc: (p) => new DocRef(p) };

  // ---------- assets ----------
  const rid = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  const assets = {
    async upload(blob) {
      const id = rid();
      await tx(['blobs', 'blobout'], 'readwrite', (b, o) => { b.put(blob, id); o.put(1, id); });
      Sync.soon();
      return { id, url: '/_blob/' + id };
    },
    async put(id, blob) { await tx(['blobs', 'blobout'], 'readwrite', (b, o) => { b.put(blob, id); o.put(1, id); }); Sync.soon(); },
  };

  // ---------- AI (own API key: Claude, OpenAI, or any OpenAI-compatible service) ----------
  const LS = { get: (k, d = '') => { try { return localStorage.getItem(k) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { if (v) localStorage.setItem(k, String(v).trim()); else localStorage.removeItem(k); } catch (e) { /* ignore */ } } };
  const PROVIDERS = {
    anthropic: { label: 'Claude', key: 'anthropicKey', model: 'anthropicModel', def: CFG.model || 'claude-haiku-5-5', hint: 'sk-ant-…' },
    openai: { label: 'OpenAI', key: 'openaiKey', model: 'openaiModel', def: 'gpt-6-luna', hint: 'sk-…', base: 'https://api.openai.com/v1' },
    compat: { label: 'Other (OpenAI-compatible)', key: 'compatKey', model: 'compatModel', def: '', hint: 'API key' },
  };
  const AI = {
    providers: PROVIDERS,
    provider: () => { const p = LS.get('aiProvider', 'anthropic'); return PROVIDERS[p] ? p : 'anthropic'; },
    setProvider: (p) => LS.set('aiProvider', PROVIDERS[p] ? p : 'anthropic'),
    key: (p = AI.provider()) => LS.get(PROVIDERS[p].key),
    setKey: (p, k) => LS.set(PROVIDERS[p].key, k),
    model: (p = AI.provider()) => LS.get(PROVIDERS[p].model) || PROVIDERS[p].def,
    setModel: (p, m) => LS.set(PROVIDERS[p].model, m),
    base: (p = AI.provider()) => (p === 'compat' ? LS.get('compatBase') : PROVIDERS[p].base || '').replace(/\/+$/, ''),
    setBase: (b) => LS.set('compatBase', b),
    // models the key can use (OpenAI-style providers only)
    async listModels(p = AI.provider()) {
      if (p === 'anthropic') return ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'];
      if (!AI.key(p)) throw err('no_key', 'Save your API key first');
      const r = await fetch(AI.base(p) + '/models', { headers: { authorization: 'Bearer ' + AI.key(p) } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw err('models', `Could not list models (${r.status}): ${j.error?.message || ''}`.trim());
      let ids = (j.data || []).map((m) => m.id).filter(Boolean);
      if (p === 'openai') ids = ids.filter((id) => /^(gpt|o\d)/.test(id) && !/(audio|realtime|image|tts|transcribe|search|embedding|instruct)/.test(id));
      return ids.sort();
    },
  };
  let sdkP = null;
  const getKey = () => AI.key();
  async function sampleClaude(prompt) {
    const apiKey = AI.key('anthropic');
    if (!apiKey) throw err('no_key', 'Add your API key in Settings → AI');
    sdkP = sdkP || import('./lib/anthropic.mjs');
    const { Anthropic } = await sdkP;
    const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
    const msg = await client.messages.create({
      model: AI.model('anthropic'),
      max_tokens: 2048,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: String(prompt) }],
    });
    if (msg.stop_reason === 'refusal') throw err('refusal', 'Claude declined this request');
    return { text: msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim() };
  }
  async function sampleChat(p, prompt) {
    const apiKey = AI.key(p), base = AI.base(p), model = AI.model(p);
    if (!apiKey) throw err('no_key', 'Add your API key in Settings → AI');
    if (!base || !model) throw err('no_key', 'Set the service address and model in Settings → AI');
    const call = async (extra) => {
      const r = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: String(prompt) }], ...extra }),
      });
      const j = await r.json().catch(() => ({}));
      return { ok: r.ok, status: r.status, j };
    };
    // OpenAI reasoning models: keep reasoning short; drop options a model doesn't accept
    let opts = p === 'openai' ? { max_completion_tokens: 4096, reasoning_effort: 'low' } : { max_tokens: 2048 };
    let res = await call(opts);
    for (let i = 0; i < 2 && !res.ok && res.status === 400; i++) {
      const m = String(res.j?.error?.message || '');
      const bad = Object.keys(opts).find((k) => m.includes(k));
      if (!bad) break;
      opts = { ...opts }; delete opts[bad];
      if (bad === 'max_completion_tokens') opts.max_tokens = 2048;
      res = await call(opts);
    }
    if (!res.ok) throw err('ai', res.j?.error?.message || `AI request failed (${res.status})`);
    const c = res.j.choices?.[0];
    if (c?.message?.refusal) throw err('refusal', 'The model declined this request');
    const t = c?.message?.content;
    return { text: (Array.isArray(t) ? t.map((x) => x.text || '').join('') : String(t || '')).trim() };
  }
  async function sample(prompt) {
    const p = AI.provider();
    return p === 'anthropic' ? sampleClaude(prompt) : sampleChat(p, prompt);
  }

  // ---------- AI voice (OpenAI speech with the person's own OpenAI key) ----------
  // voice clips cache (Cache Storage 'va-tts'): index in localStorage {key: [bytes, lastUsed]}; past 300 MB the least recently heard clips go
  const ttsIdx = (() => {
    const CAP = 300 * 1024 * 1024, LOW = 260 * 1024 * 1024;
    let m = null, saveT = 0;
    const load = () => { if (!m) { try { m = JSON.parse(localStorage.getItem('ttsIdx') || '{}') || {}; } catch (e) { m = {}; } } return m; };
    const save = () => { clearTimeout(saveT); saveT = setTimeout(() => { try { localStorage.setItem('ttsIdx', JSON.stringify(m)); } catch (e) { /* full */ } }, 800); };
    const total = () => Object.values(load()).reduce((a, x) => a + (x[0] || 0), 0);
    async function trim() {
      if (total() <= CAP) return;
      const c = await caches.open('va-tts').catch(() => null); if (!c) return;
      const old = Object.entries(m).sort((a, b) => a[1][1] - b[1][1]);
      let t = total();
      for (const [k, x] of old) { if (t <= LOW) break; await c.delete(k).catch(() => {}); delete m[k]; t -= x[0] || 0; }
      save();
    }
    return {
      add(k, bytes) { load()[k] = [bytes, Date.now()]; save(); trim(); },
      touch(k) { const x = load()[k]; if (x) { x[1] = Date.now(); save(); } else { m[k] = [50000, Date.now()]; save(); } },
      total,
      async clear() { await caches.delete('va-tts').catch(() => {}); m = {}; try { localStorage.removeItem('ttsIdx'); } catch (e) { /* ignore */ } },
    };
  })();
  // Same shape as the artifact's tts capability: speak(text | [{text,id}], opts) resolves when done; add, stop, pause, resume, onState, onLine.
  // Every clip is cached on this device, so a word or sentence is only paid for once.
  const TTS_VOICES = ['marin', 'cedar', 'coral', 'sage', 'nova', 'shimmer', 'alloy', 'ash', 'ballad', 'echo', 'fable', 'onyx', 'verse'];
  const LANG_NAME = { fr: 'French', it: 'Italian', en: 'English' };
  const tts = (() => {
    const el = new Audio(); el.setAttribute('playsinline', ''); el.preload = 'auto';
    let unlocked = false;
    document.addEventListener('pointerdown', () => {
      if (unlocked) return; unlocked = true;
      try { el.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='; const p = el.play(); p && p.then(() => el.pause()).catch(() => {}); } catch (e) { /* ignore */ }
    }, true);
    const stateSubs = new Set(), lineSubs = new Set();
    const emit = (set, x) => { for (const f of set) { try { f(x); } catch (e) { /* ignore */ } } };
    let queue = [], gen = 0, playing = false, paused = false, done = null, opts = {};
    const model = () => LS.get('ttsModel') || 'gpt-4o-mini-tts';
    const style = (lang) => {
      const L = LANG_NAME[lang] || 'French';
      const must = `The text is ${L}. Always pronounce it as a native ${L} speaker would, with ${L} pronunciation, even for a single word or a word that also exists in English. Read exactly the given text, nothing else.`;
      return must + ' ' + (LS.get('ttsStyle') || `Clear, natural, standard ${L}, like a calm language teacher pronouncing for a learner. Neutral and warm, not theatrical.`);
    };
    async function hash(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return [...new Uint8Array(b)].slice(0, 16).map((x) => x.toString(16).padStart(2, '0')).join(''); }
    async function clip(item) {
      const voice = item.voice && TTS_VOICES.includes(item.voice) ? item.voice : 'marin';
      const lang = item.language || opts.language || 'fr';
      const instructions = style(lang);
      const k = 'https://tts.local/' + await hash([model(), voice, instructions, item.text].join('\u0001'));
      const c = await caches.open('va-tts').catch(() => null);
      const hit = c && await c.match(k);
      if (hit) { ttsIdx.touch(k); return hit.blob(); }
      const key = AI.key('openai');
      if (!key) throw err('not_granted', 'Add an OpenAI key in Settings → AI');
      const r = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
        body: JSON.stringify({ model: model(), voice, input: item.text, instructions, response_format: 'mp3' }),
      });
      if (!r.ok) { const j = await r.json().catch(() => ({})); throw err('tts_' + r.status, j.error?.message || `Voice failed (${r.status})`); }
      const b = await r.blob();
      if (c) c.put(k, new Response(b, { headers: { 'content-type': 'audio/mpeg' } })).then(() => ttsIdx.add(k, b.size)).catch(() => {});
      return b;
    }
    const norm = (x) => (Array.isArray(x) ? x : [x]).filter(Boolean).map((it) => (typeof it === 'string' ? { text: it } : it)).filter((it) => it.text && String(it.text).trim());
    async function run(g) {
      playing = true; emit(stateSubs, { state: 'speaking' });
      let next = queue.length ? clip({ ...opts, ...queue[0] }) : null;
      while (g === gen && queue.length) {
        const item = queue.shift();
        let blob;
        try { blob = await (next || clip({ ...opts, ...item })); } catch (e) { if (g === gen) { finish(g, 'error', e); } return; }
        next = queue.length ? clip({ ...opts, ...queue[0] }) : null; next && next.catch(() => {});
        if (g !== gen) return;
        if (item.id != null) emit(lineSubs, { id: item.id });
        const url = URL.createObjectURL(blob);
        try {
          await new Promise((res, rej) => {
            el.onended = res; el.onerror = () => rej(err('play', 'Could not play audio'));
            el.src = url; el.playbackRate = opts.rate || 1; el.defaultPlaybackRate = opts.rate || 1;
            const p = el.play(); if (p) p.catch(rej);
            el._stop = res;
          });
        } catch (e) { URL.revokeObjectURL(url); if (g === gen) finish(g, 'error', e); return; }
        URL.revokeObjectURL(url);
      }
      if (g === gen) finish(g, 'completed');
    }
    function finish(g, reason, e) {
      playing = false; paused = false;
      emit(stateSubs, { state: 'idle', reason });
      const d = done; done = null;
      if (d) { if (e) d.rej(e); else d.res(); }
    }
    function halt(reason) {
      gen++; queue = [];
      try { el.pause(); el._stop && el._stop(); } catch (e) { /* ignore */ }
      if (playing || done) { const d = done; done = null; playing = false; paused = false; emit(stateSubs, { state: 'idle', reason }); d && d.rej(err(reason, reason)); }
    }
    return {
      provider: 'openai',
      voices: TTS_VOICES,
      speak(text, o = {}) {
        halt('replaced');
        opts = { ...o }; queue = norm(text);
        const g = gen;
        return new Promise((res, rej) => { done = { res, rej }; if (!queue.length) { finish(g, 'completed'); return; } run(g); });
      },
      add(text) { const g = gen; queue.push(...norm(text)); if (!playing && queue.length) run(g); return Promise.resolve(); },
      stop() { halt('aborted'); },
      // move inside the clip being played; 'before' / 'after' when that would leave it
      seek(dt) {
        if (!playing || !el.src) return 'none';
        const t = el.currentTime + dt;
        if (t < 0) { if (el.currentTime < 0.6) return 'before'; el.currentTime = 0; return 'ok'; }
        if (isFinite(el.duration) && t >= el.duration - 0.05) return 'after';
        el.currentTime = t; return 'ok';
      },
      pause() { paused = true; try { el.pause(); } catch (e) { /* ignore */ } emit(stateSubs, { state: 'paused' }); },
      resume() { paused = false; try { el.play(); } catch (e) { /* ignore */ } emit(stateSubs, { state: 'speaking' }); },
      onState(f) { stateSubs.add(f); return () => stateSubs.delete(f); },
      onLine(f) { lineSubs.add(f); return () => lineSubs.delete(f); },
    };
  })();

  // ---------- cloud sync (Supabase REST) ----------
  const Sync = (() => {
    const url = (CFG.supabaseUrl || '').replace(/\/$/, ''), key = CFG.supabaseKey || '';
    const SKEY = 'va.session';
    let session = null, timer = null, running = null, status = { state: 'off', at: 0, error: '' };
    const subs = new Set();
    try { session = JSON.parse(localStorage.getItem(SKEY) || 'null'); } catch (e) { session = null; }
    const setStatus = (s) => { status = { ...status, ...s }; for (const f of subs) { try { f(status); } catch (e) { /* ignore */ } } };
    const configured = () => !!(url && key);
    const signedIn = () => configured() && !!session?.refresh_token;
    async function saveSession(s) {
      session = s;
      try { if (s) localStorage.setItem(SKEY, JSON.stringify(s)); else localStorage.removeItem(SKEY); } catch (e) { /* ignore */ }
      // the service worker reads this to fetch chapter files that aren't on this device yet
      await metaSet('cloud', s ? { url, key, token: s.access_token, uid: s.user?.id } : null).catch(() => {});
    }
    async function auth(body, grant) {
      const r = await fetch(`${url}/auth/v1/token?grant_type=${grant}`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw err('auth', j.error_description || j.msg || j.message || `Sign-in failed (${r.status})`);
      return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000, user: { id: j.user?.id, email: j.user?.email } };
    }
    async function token() {
      if (!signedIn()) throw err('signed_out', 'Not signed in');
      if (Date.now() > session.expires_at - 120000) {
        try { await saveSession(await auth({ refresh_token: session.refresh_token }, 'refresh_token')); }
        catch (e) { if (e.code === 'auth') { await saveSession(null); setStatus({ state: 'signed_out', error: 'Signed out. Sign in again.' }); } throw e; }
      }
      return session.access_token;
    }
    async function api(path, opt = {}) {
      const t = await token();
      const r = await fetch(url + path, { ...opt, headers: { apikey: key, authorization: 'Bearer ' + t, ...(opt.headers || {}) } });
      if (!r.ok) { const txt = await r.text().catch(() => ''); throw err('http_' + r.status, `${r.status} ${txt.slice(0, 200)}`); }
      return r;
    }
    const q = (s) => '"' + String(s).replace(/"/g, '\\"') + '"';

    async function pushDocs() {
      const rows = await getAll('outbox');
      if (!rows.length) return 0;
      const byPath = new Map();
      for (const [k, v] of rows) { if (!byPath.has(v.path)) byPath.set(v.path, []); byPath.get(v.path).push({ k, ...v }); }
      const paths = [...byPath.keys()];
      for (let i = 0; i < paths.length; i += 40) {
        const chunk = paths.slice(i, i + 40);
        const r = await api(`/rest/v1/docs?select=path,data&path=in.(${chunk.map((p) => encodeURIComponent(q(p))).join(',')})`);
        const remote = new Map((await r.json()).map((x) => [x.path, x.data]));
        const body = chunk.map((p) => {
          let cur = remote.has(p) ? remote.get(p) : null;
          for (const e of byPath.get(p)) cur = applyOp(cur, e.op, e.data);
          return { user_id: session.user.id, path: p, data: cur, deleted: false };
        });
        await api('/rest/v1/docs?on_conflict=user_id,path', { method: 'POST', headers: { 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(body) });
        // keep what the cloud now holds (it may include changes from the other device)
        const keys = chunk.flatMap((p) => byPath.get(p).map((e) => e.k));
        const changed = [];
        await tx(['docs', 'outbox'], 'readwrite', async (d, o) => {
          for (const k of keys) o.delete(k);
          const left = await req(o.getAll());
          for (const b of body) {
            let v = b.data;
            for (const e of left) if (e.path === b.path) v = applyOp(v, e.op, e.data);
            if (JSON.stringify(v) !== JSON.stringify(docs.get(b.path))) { docs.set(b.path, v); d.put(v, b.path); changed.push(b.path); }
          }
        });
        notify(changed);
      }
      return rows.length;
    }
    async function pushBlobs() {
      const ids = (await getAll('blobout')).map(([k]) => k);
      for (const id of ids) {
        const blob = await tx('blobs', 'readonly', (s) => req(s.get(id)));
        if (blob) await api(`/storage/v1/object/assets/${session.user.id}/${id}`, { method: 'POST', headers: { 'content-type': blob.type || 'application/octet-stream', 'x-upsert': 'true' }, body: blob });
        await tx('blobout', 'readwrite', (s) => { s.delete(id); });
      }
      return ids.length;
    }
    async function pull() {
      await loadDocs();
      let cursor = (await metaGet('cursor')) || '1970-01-01T00:00:00Z';
      const changed = [];
      for (let page = 0; page < 50; page++) {
        const r = await api(`/rest/v1/docs?select=path,data,deleted,updated_at&updated_at=gt.${encodeURIComponent(cursor)}&order=updated_at.asc&limit=500`);
        const rows = await r.json();
        if (!rows.length) break;
        await tx(['docs', 'outbox'], 'readwrite', async (d, o) => {
          const pend = await req(o.getAll());
          for (const x of rows) {
            let v = x.deleted ? null : x.data;
            for (const e of pend) if (e.path === x.path) v = applyOp(v, e.op, e.data);
            if (JSON.stringify(v) !== JSON.stringify(docs.get(x.path) ?? null)) {
              if (v == null) { docs.delete(x.path); d.delete(x.path); } else { docs.set(x.path, v); d.put(v, x.path); }
              changed.push(x.path);
            }
          }
        });
        cursor = rows[rows.length - 1].updated_at;
        if (rows.length < 500) break;
      }
      await metaSet('cursor', cursor);
      notify(changed);
      return changed.length;
    }
    // download chapter files and covers that books on this device refer to, so reading works offline
    async function fetchMissingFiles() {
      const want = new Set();
      for (const [p, v] of docs) {
        if (!/\/book-[^/]+$/.test(p) || !v) continue;
        for (const c of v.chapters || []) if (c.asset) want.add(c.asset);
        if (v.counts) want.add(v.counts);
        if (v.cover) want.add(v.cover);
      }
      if (!want.size) return 0;
      const have = new Set(await tx('blobs', 'readonly', (s) => req(s.getAllKeys())));
      let n = 0;
      for (const id of want) {
        if (have.has(id)) continue;
        try {
          const r = await api(`/storage/v1/object/authenticated/assets/${session.user.id}/${id}`);
          const b = await r.blob();
          await tx('blobs', 'readwrite', (s) => { s.put(b, id); });
          n++;
        } catch (e) { if (!/^http_4/.test(e.code)) throw e; /* not uploaded yet from the other device */ }
      }
      return n;
    }
    async function run() {
      if (!signedIn() || !navigator.onLine) { setStatus({ state: signedIn() ? 'offline' : (configured() ? 'signed_out' : 'off') }); return; }
      if (running) return running;
      running = (async () => {
        setStatus({ state: 'syncing' });
        try {
          await pushBlobs();
          await pushDocs();
          await pull();
          await fetchMissingFiles();
          setStatus({ state: 'ok', at: Date.now(), error: '' });
        } catch (e) {
          console.warn('sync', e);
          setStatus({ state: 'error', error: e.message || String(e) });
        } finally { running = null; }
      })();
      return running;
    }
    function soon() { clearTimeout(timer); timer = setTimeout(run, 1500); }
    setInterval(() => { if (document.visibilityState === 'visible') run(); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') run(); });
    addEventListener('online', run);
    if (signedIn()) metaSet('cloud', { url, key, token: session.access_token, uid: session.user?.id }).catch(() => {});

    return {
      configured, signedIn,
      email: () => session?.user?.email || '',
      status: () => status,
      onStatus: (f) => { subs.add(f); return () => subs.delete(f); },
      async signIn(email, password) {
        await saveSession(await auth({ email, password }, 'password'));
        await metaSet('cursor', null);
        // everything already on this device goes up once
        const all = [...docs.entries()];
        await tx(['outbox', 'blobs', 'blobout'], 'readwrite', async (o, b, bo) => {
          for (const [p, v] of all) o.add({ path: p, op: 'merge', data: v, t: Date.now() });
          for (const id of await req(b.getAllKeys())) bo.put(1, id);
        });
        await run();
      },
      async signOut() { await saveSession(null); setStatus({ state: 'signed_out' }); },
      run, soon, pull,
      pending: async () => ({ docs: (await getAll('outbox')).length, files: (await getAll('blobout')).length }),
    };
  })();

  // ---------- full backup (everything on this device, files included) ----------
  async function exportAll() {
    await loadDocs();
    const blobs = await getAll('blobs');
    const files = {};
    for (const [id, b] of blobs) files[id] = { type: b.type, data: await blobToB64(b) };
    return { app: 'vocabapp', kind: 'full', v: 3, at: new Date().toISOString(), docs: Object.fromEntries([...docs].map(([p, v]) => [p.replace(ROOT + '/', ''), v])), files };
  }
  async function importAll(json) {
    if (!json || json.kind !== 'full' || !json.docs) throw err('bad_file', 'Not a full VocabApp backup');
    await loadDocs();
    const changed = [];
    await tx(['docs', 'outbox', 'blobs', 'blobout'], 'readwrite', (d, o, b, bo) => {
      for (const [rel, v] of Object.entries(json.docs)) {
        const p = rel.includes('/') && rel.startsWith('data/') ? rel : ROOT + '/' + rel;
        const cur = docs.get(p);
        // word shards merge per word (newest change wins); everything else is taken from the backup unless it already exists here
        let next = v;
        if (/\/w(fr|it|en)-\d+$/.test(p) && cur?.w) {
          const w = { ...cur.w };
          for (const [lemma, e] of Object.entries(v.w || {})) if (!w[lemma] || (e?.u || 0) >= (w[lemma]?.u || 0)) w[lemma] = e;
          next = { ...cur, w };
        } else if (p.endsWith('/profile') && cur) next = deepMerge(v, cur);
        else if (/\/book-[^/]+$/.test(p) && cur) next = { ...cur, ...v };
        docs.set(p, next); d.put(next, p); o.add({ path: p, op: 'set', data: next, t: Date.now() }); changed.push(p);
      }
      for (const [id, f] of Object.entries(json.files || {})) { b.put(b64ToBlob(f.data, f.type), id); bo.put(1, id); }
    });
    notify(changed);
    Sync.soon();
    return { docs: changed.length, files: Object.keys(json.files || {}).length };
  }
  function blobToB64(b) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1] || ''); r.onerror = () => rej(r.error); r.readAsDataURL(b); }); }
  function b64ToBlob(s, type) { const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: type || 'application/octet-stream' }); }

  // ---------- window.claude shim ----------
  const caps = {
    db, assets, sample,
    user: { id: async () => 'me' },
  };
  // the AI voice is offered whenever an OpenAI key is saved, whichever service writes the text
  window.claude = { use: (name) => Promise.resolve(name === 'tts' ? (AI.key('openai') ? tts : null) : name in caps ? caps[name] : null) };
  window.VA = {
    standalone: true,
    ttsCache: { size: () => ttsIdx.total(), clear: () => ttsIdx.clear() },
    sync: Sync,
    exportAll, importAll,
    ai: AI,
    key: { get: getKey },
    persist: async () => { try { return await navigator.storage?.persist?.(); } catch (e) { return false; } },
  };
  // ask the browser not to evict this app's storage
  window.VA.persist();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('sw', e));
  }
  Sync.run();
})();
