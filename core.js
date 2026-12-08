// VocabApp core: EPUB parsing, tokenising, lemmatising, chapter analysis.
// Pure logic (no page UI) so it can be tested outside the browser.

export const LV = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
export const GROUPS = [
  { key: 'A', label: 'A1–A2', levels: ['A1', 'A2'] },
  { key: 'B', label: 'B1–B2', levels: ['B1', 'B2'] },
  { key: 'C', label: 'C1–C2', levels: ['C1', 'C2'] },
  { key: 'X', label: 'Off-list', levels: [] },
];

// ---------- EPUB ----------
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');
function resolvePath(base, rel) {
  rel = decodeURIComponent(rel.split('#')[0]);
  const parts = (dirOf(base) + rel).split('/');
  const out = [];
  for (const p of parts) {
    if (p === '..') out.pop();
    else if (p !== '.' && p !== '') out.push(p);
  }
  return out.join('/');
}
function byLocal(root, name) {
  const out = [];
  const walk = (n) => {
    for (let c = n.firstChild; c; c = c.nextSibling) {
      if (c.nodeType !== 1) continue;
      const ln = (c.localName || c.nodeName || '').replace(/^.*:/, '').toLowerCase();
      if (ln === name.toLowerCase()) out.push(c);
      walk(c);
    }
  };
  walk(root);
  return out;
}
const kids = (el, name) => Array.from(el.childNodes).filter((c) => c.nodeType === 1 && (!name || (c.localName || '').replace(/^.*:/, '').toLowerCase() === name.toLowerCase()));
const textOf = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : '');

// Block-level elements whose text we keep as paragraphs.
const BLOCKS = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'dd', 'dt', 'pre', 'td', 'th', 'figcaption', 'div', 'section']);

// Walk a body and return [{id, text, heading}] in reading order, with the ids met before each block.
function blocksOf(doc, keepBr) {
  const body = byLocal(doc, 'body')[0] || doc.documentElement;
  const out = [];
  let pendingIds = [];
  const walk = (el) => {
    for (const n of Array.from(el.childNodes)) {
      if (n.nodeType !== 1) continue;
      const name = (n.localName || '').replace(/^.*:/, '').toLowerCase();
      if (name === 'script' || name === 'style') continue;
      const id = n.getAttribute && (n.getAttribute('id') || n.getAttribute('name'));
      if (id) pendingIds.push(id);
      const hasBlockChild = kids(n).some((c) => BLOCKS.has((c.localName || '').toLowerCase()));
      if (BLOCKS.has(name) && !hasBlockChild) {
        // ids nested inside inline children (e.g. <a id> in a heading)
        for (const c of byLocal(n, 'a').concat(byLocal(n, 'span'))) {
          const cid = c.getAttribute('id') || c.getAttribute('name');
          if (cid) pendingIds.push(cid);
        }
        let t;
        if (keepBr && byLocal(n, 'br').length) {
          // poems: keep verse lines (a private-use mark survives the whitespace squeeze)
          const c = n.cloneNode(true);
          for (const br of byLocal(c, 'br')) br.parentNode.replaceChild(c.ownerDocument.createTextNode('\uE000'), br);
          t = textOf(c).replace(/\s*\uE000\s*/g, '\n').replace(/^\n+|\n+$/g, '');
        } else t = textOf(n);
        if (t) {
          out.push({ ids: pendingIds, text: t, heading: /^h[1-6]$/.test(name) });
          pendingIds = [];
        }
      } else {
        walk(n);
      }
    }
  };
  walk(body);
  if (pendingIds.length) out.push({ ids: pendingIds, text: '', heading: false });
  return out;
}

export async function parseEpub(zip, DOMParserImpl, opts = {}) {
  const parser = new DOMParserImpl();
  const xml = async (path) => {
    const f = zip.file(path);
    if (!f) return null;
    const s = await f.async('string');
    return parser.parseFromString(s, 'application/xml');
  };
  const html = async (path) => {
    const f = zip.file(path);
    if (!f) return null;
    const s = await f.async('string');
    let d = parser.parseFromString(s, 'application/xhtml+xml');
    if (byLocal(d, 'parsererror').length) d = parser.parseFromString(s, 'text/html');
    return d;
  };
  const container = await xml('META-INF/container.xml');
  if (!container) throw new Error('Not a valid EPUB: missing META-INF/container.xml');
  const opfPath = byLocal(container, 'rootfile')[0].getAttribute('full-path');
  const opf = await xml(opfPath);
  const meta = {
    title: textOf(byLocal(opf, 'title')[0]) || 'Untitled',
    author: textOf(byLocal(opf, 'creator')[0]),
    lang: (textOf(byLocal(opf, 'language')[0]) || '').slice(0, 2).toLowerCase(),
  };
  const manifest = {};
  let navHref = null;
  for (const it of byLocal(opf, 'item')) {
    const id = it.getAttribute('id');
    const href = resolvePath(opfPath, it.getAttribute('href'));
    manifest[id] = { href, type: it.getAttribute('media-type') || '', props: it.getAttribute('properties') || '' };
    if (/\bnav\b/.test(manifest[id].props)) navHref = href;
  }
  // cover image: EPUB3 properties="cover-image", EPUB2 <meta name="cover">, or an image named like a cover
  {
    const items = Object.values(manifest);
    const metaCover = byLocal(opf, 'meta').find((m) => m.getAttribute('name') === 'cover');
    const isImg = (m) => m && (/^image\//.test(m.type) || /\.(jpe?g|png|gif|webp)$/i.test(m.href));
    const byHref = (href) => items.find((m) => m.href === href);
    const cands = [items.find((m) => /\bcover-image\b/.test(m.props)), metaCover && (manifest[metaCover.getAttribute('content')] || byHref(resolvePath(opfPath, metaCover.getAttribute('content') || '')))];
    // EPUB2 guide reference / a cover page: take the first image it shows
    const guide = byLocal(opf, 'reference').find((r) => /cover/i.test(r.getAttribute('type') || ''));
    for (const pg of [guide && byHref(resolvePath(opfPath, (guide.getAttribute('href') || '').split('#')[0])), cands[1], items.find((m) => /html/.test(m.type) && /cover/i.test(m.href))]) {
      if (!pg || isImg(pg)) continue;
      try {
        const d = await xml(pg.href);
        const im = byLocal(d, 'img')[0] || byLocal(d, 'image')[0];
        const src = im && (im.getAttribute('src') || im.getAttribute('xlink:href') || im.getAttribute('href') || im.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
        if (src) cands.push(byHref(resolvePath(pg.href, src)) || { href: resolvePath(pg.href, src), type: 'image/' });
      } catch (e) { /* no cover page */ }
    }
    cands.push(items.find((m) => isImg(m) && /cover/i.test(m.href)));
    const c = cands.find(isImg);
    if (c) meta.coverHref = c.href;
  }
  const spineEl = byLocal(opf, 'spine')[0];
  const spine = byLocal(opf, 'itemref')
    .map((r) => manifest[r.getAttribute('idref')])
    .filter((m) => m && /html|xml/.test(m.type))
    .map((m) => m.href);

  // ---- table of contents: [{title, href, frag}]
  let toc = [];
  if (navHref) {
    const nav = await html(navHref);
    const navs = byLocal(nav, 'nav');
    const tocNav = navs.find((n) => /toc/.test(n.getAttribute('epub:type') || n.getAttributeNS?.('http://www.idpf.org/2007/ops', 'type') || '')) || navs[0];
    if (tocNav) {
      const ol = byLocal(tocNav, 'ol')[0];
      if (ol) {
        // top level entries plus one level below when the top level is very short
        const top = kids(ol, 'li');
        const take = (lis, depth) => {
          for (const li of lis) {
            const a = kids(li, 'a')[0];
            const sub = kids(li, 'ol')[0];
            if (a && a.getAttribute('href')) {
              const [h, frag] = a.getAttribute('href').split('#');
              toc.push({ title: textOf(a), href: resolvePath(navHref, h), frag: frag || null, depth });
            }
            if (sub && depth === 0 && top.length <= 3) take(kids(sub, 'li'), 1);
          }
        };
        take(top, 0);
      }
    }
  }
  if (!toc.length) {
    const ncxId = spineEl && spineEl.getAttribute('toc');
    const ncxItem = ncxId ? manifest[ncxId] : Object.values(manifest).find((m) => /ncx/.test(m.type));
    if (ncxItem) {
      const ncx = await xml(ncxItem.href);
      const navMap = byLocal(ncx, 'navMap')[0];
      const top = navMap ? kids(navMap, 'navPoint') : [];
      const take = (pts, depth) => {
        for (const p of pts) {
          const label = byLocal(p, 'text')[0];
          const content = kids(p, 'content')[0];
          if (content) {
            const [h, frag] = content.getAttribute('src').split('#');
            toc.push({ title: textOf(label), href: resolvePath(ncxItem.href, h), frag: frag || null, depth });
          }
          const sub = kids(p, 'navPoint');
          if (sub.length && depth === 0 && top.length <= 3) take(sub, 1);
        }
      };
      take(top, 0);
    }
  }

  // ---- read spine documents into one block stream with markers
  const stream = []; // {href, ids, text, heading}
  for (const href of spine) {
    const d = await html(href);
    if (!d) continue;
    const bl = blocksOf(d, opts.keepBr);
    stream.push({ href, ids: [], text: '', heading: false, fileStart: true });
    for (const b of bl) stream.push({ href, ...b });
  }

  // ---- map toc points to stream positions
  const pos = [];
  for (const t of toc) {
    let i = -1;
    if (t.frag) i = stream.findIndex((b) => b.href === t.href && b.ids.includes(t.frag));
    if (i < 0) i = stream.findIndex((b) => b.href === t.href && b.fileStart);
    if (i >= 0 && !pos.some((p) => p.i === i)) pos.push({ i, title: t.title || '' });
  }
  pos.sort((a, b) => a.i - b.i);
  let chapters = [];
  if (pos.length >= 2) {
    if (pos[0].i > 0) pos.unshift({ i: 0, title: 'Opening' });
    for (let k = 0; k < pos.length; k++) {
      const end = k + 1 < pos.length ? pos[k + 1].i : stream.length;
      const paras = stream.slice(pos[k].i, end).map((b) => b.text).filter(Boolean);
      chapters.push({ title: pos[k].title || `Part ${k + 1}`, paras });
    }
  } else {
    // no usable toc: one chapter per spine file, titled by its first heading
    let cur = null;
    for (const b of stream) {
      if (b.fileStart) {
        cur = { title: '', paras: [] };
        chapters.push(cur);
        continue;
      }
      if (!b.text) continue;
      if (!cur.title && b.heading) cur.title = b.text.slice(0, 80);
      cur.paras.push(b.text);
    }
    chapters.forEach((c, k) => (c.title = c.title || `Part ${k + 1}`));
  }
  chapters = chapters.filter((c) => c.paras.length);
  for (const c of chapters) c.words = c.paras.reduce((n, p) => n + p.split(/\s+/).length, 0);
  return { meta, chapters, tocSource: pos.length >= 2 ? 'toc' : 'files' };
}

// ---------- tokenising ----------
const ELISION = {
  fr: /^(l|d|j|m|t|s|n|c|qu|jusqu|lorsqu|puisqu|quoiqu)['’]/i,
  it: /^(l|un|dell|all|dall|nell|sull|coll|quell|quest|bell|sant|nessun|ciascun|qualcun|buon|senz|mezz|tutt|grand|c|d|s|m|t|v|n|anch|com|dov|cos)['’]/i,
};
const EN_CLITIC = /^(.+?)['’](s|re|ll|ve|d|m)$/i;
const LETTER = /\p{L}/u;

export function sentencesOf(text, lang = 'fr') {
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter(lang, { granularity: 'sentence' });
    return Array.from(seg.segment(text), (s) => s.segment.trim()).filter(Boolean);
  }
  return (text.match(/[^.!?…]+(?:[.!?…]+|$)/g) || []).map((x) => x.trim()).filter(Boolean);
}

// Returns [{t: token as written, start}] for word-like tokens, elisions split off.
export function wordsOf(sentence, lang = 'fr') {
  const out = [];
  const EL = ELISION[lang];
  const push = (t, start) => {
    // English: drop clitics (John's, we'll); keep n't forms whole (forms.json has don't, can't…)
    if (lang === 'en') {
      const c = !/n['’]t$/i.test(t) && t.match(EN_CLITIC);
      if (c) t = c[1];
      if (LETTER.test(t)) out.push({ t, start });
      return;
    }
    // split elisions: l'homme -> l' + homme
    let m;
    while (EL && (m = t.match(EL)) && t.length > m[0].length) {
      out.push({ t: m[0], start });
      start += m[0].length;
      t = t.slice(m[0].length);
    }
    if (LETTER.test(t)) out.push({ t, start });
  };
  if (typeof Intl !== 'undefined' && Intl.Segmenter) {
    const seg = new Intl.Segmenter(lang, { granularity: 'word' });
    for (const s of seg.segment(sentence)) if (s.isWordLike) push(s.segment, s.index);
  } else {
    const re = /[\p{L}'’-]+/gu;
    let m;
    while ((m = re.exec(sentence))) push(m[0], m.index);
  }
  return out;
}

const norm = (t) => t.toLowerCase().replace(/’/g, "'");

// Look a written token up: returns {lemma, pos} or null.
export function lookup(tok, forms) {
  const low = norm(tok);
  const hit = forms[low];
  if (hit) return { lemma: hit[0], pos: hit[1] };
  if (low.includes('-')) {
    // dit-il, lui-même, -ci: try the first part
    const first = low.split('-').filter(Boolean)[0];
    if (first && forms[first]) return { lemma: forms[first][0], pos: forms[first][1] };
  }
  return null;
}

export function levelOf(lemma, pos, lex) {
  const e = lex[lemma];
  if (!e) return null;
  let lv = (e.lvp && pos && e.lvp[pos]) || e.lv;
  if (!lv) return null;
  // FLELex sometimes tags very common words oddly (deux = NOM, B2). Cap by frequency rank.
  const cap = pos === 'NUM' && e.r <= 300 ? 'A1' : e.r <= 500 ? 'A2' : e.r <= 1500 ? 'B1' : null;
  if (cap && LV.indexOf(lv) > LV.indexOf(cap)) lv = cap;
  return lv;
}
export function groupOfLevel(lv) {
  if (!lv) return 'X';
  return lv[0];
}

// ---------- chapter analysis ----------
// Returns per chapter: {tokens, words: {lemma: {c, pos, f: {form: n}, ex: [sentence]}}, names: {name: n}}
export function analyseBook(chapters, forms, lex, namesSet, lang = 'fr') {
  // first pass: which lower-case forms appear in lower case anywhere (to tell names from words)
  const lowerSeen = new Set();
  const all = chapters.map((ch) => ch.paras.map((p) => sentencesOf(p, lang)));
  for (const ch of all) for (const para of ch) for (const s of para) for (const w of wordsOf(s, lang)) {
    if (w.t[0] === w.t[0].toLowerCase()) lowerSeen.add(norm(w.t));
  }
  const bookCount = {};
  const result = all.map((ch) => {
    const words = {};
    const names = {};
    let tokens = 0;
    for (const para of ch) for (const s of para) {
      const ws = wordsOf(s, lang);
      ws.forEach((w, idx) => {
        const t = w.t;
        const low = norm(t);
        const cap = t[0] !== t[0].toLowerCase();
        const hit = lookup(t, forms);
        // proper names: capitalised and either unknown, or a known name never written in lower case in this book
        const isName = cap && (
          (!hit && (idx > 0 || namesSet.has(low))) ||
          (hit && namesSet.has(low) && !lowerSeen.has(low)));
        if (isName) {
          names[t] = (names[t] || 0) + 1;
          return;
        }
        tokens++;
        let lemma, pos;
        if (hit) ({ lemma, pos } = hit);
        else {
          if (low.length < 3 || /\d/.test(low)) return;
          lemma = low;
          pos = '?';
        }
        const e = (words[lemma] = words[lemma] || { c: 0, pos, f: {}, ex: [] });
        e.c++;
        e.f[low] = (e.f[low] || 0) + 1;
        const good = s.length >= 25 && s.length <= 320;
        if (good && !e.ex.includes(s)) {
          if (e.short) { e.ex = [s]; delete e.short; } // replace a heading-like fallback
          else if (e.ex.length < 2) e.ex.push(s);
        } else if (!e.ex.length) { e.ex.push(s.slice(0, 320)); e.short = 1; }
        bookCount[lemma] = (bookCount[lemma] || 0) + 1;
      });
    }
    // level and group for each word
    for (const [lemma, e] of Object.entries(words)) {
      e.lv = e.pos === '?' ? null : levelOf(lemma, e.pos, lex);
      e.g = groupOfLevel(e.lv);
      delete e.short;
    }
    return { tokens, words, names };
  });
  return { chapters: result, bookCount };
}

// ---------- ids for the database ----------
// Path segments allow only [A-Za-z0-9_.~:@+-]; encode everything else as ~XX bytes.
export function encId(s) {
  const bytes = new TextEncoder().encode(s);
  let out = '';
  for (const b of bytes) {
    const c = String.fromCharCode(b);
    out += /[A-Za-z0-9_-]/.test(c) && b < 128 ? c : '~' + b.toString(16).padStart(2, '0');
  }
  return out;
}
export function shardOf(s, n = 64) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % n).toString().padStart(2, '0');
}
