# Build per-language look-alike words (data/L/sim/NN.json) and common phrases (data/L/phr/NN.json).
# Look-alike = a word in the other language that LOOKS similar (spelling) and is either a translation
# (Wiktionary translation tables) or shares an etymological root (Latin root / borrowed-from).
# Phrases = multi-word Wiktionary derived terms containing the lemma, ranked by how often they occur
# in Tatoeba, with an English gloss and one short Tatoeba example [s, en, zh].
# Inputs (local): kaikki en-wiktionary French (fr-en.jsonl), extracted it_en/en_en jsonl, our wikt shards,
# Tatoeba sentences + links. Usage: python3 -I similar_phrases.py
import json, re, os, sys, unicodedata
from collections import defaultdict
APP = '/home/user/vocabpwa/data'
LANGS = ('fr', 'it', 'en')
TRIO = {'fr': ('en', 'it'), 'it': ('en', 'fr'), 'en': ('fr', 'it')}
TATO = {'fr': 'fra', 'it': 'ita', 'en': 'eng'}

def fnv(s, n=64):
    h = 0x811c9dc5
    for b in s.encode('utf-8'):
        h ^= b; h = (h * 0x01000193) & 0xffffffff
    return h % n
def deacc(s): return ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn').lower()
LEX = {l: json.load(open(f'{APP}/{l}/lex.json')) for l in LANGS}
WIKT = {}
for l in LANGS:
    d = {}
    for i in range(64):
        p = f'{APP}/{l}/wikt/{i:02d}.json'
        if os.path.exists(p): d.update(json.load(open(p)))
    WIKT[l] = d
print('loaded', {l: len(WIKT[l]) for l in LANGS}, file=sys.stderr)

LAT = re.compile(r'\b(?:Latin|latin|latino|Latino)\s+(?:(?:classique|tardif|populaire|médiéval|vulgaire|volgare|tardo|medievale|ecclésiastique)\s+)?\*?([^\s,.;:()«»“”"\[\]]+)')
BOR = {
    'fr': re.compile(r'\b(?:French|francese|Old French|Middle French)\s+\*?([^\s,.;:()«»“”"\[\]]+)'),
    'it': re.compile(r'\b(?:Italian|italien|italiano)\s+\*?([^\s,.;:()«»“”"\[\]]+)'),
    'en': re.compile(r'\b(?:English|anglais|inglese)\s+\*?([^\s,.;:()«»“”"\[\]]+)'),
}
def rkeys(et, lang):
    ks = set()
    if not et: return ks
    for m in LAT.findall(et):
        r = deacc(m).strip('*-')
        if len(r) >= 4: ks.add('la:' + r[:5])
    for src, rx in BOR.items():
        if src == lang: continue
        for m in rx.findall(et):
            r = deacc(m)
            if len(r) >= 3: ks.add(src + ':' + r)
    return ks

# roots per (lang, word)
ROOTS = {l: defaultdict(set) for l in LANGS}
for l in LANGS:
    for w, r in WIKT[l].items(): ROOTS[l][w] |= rkeys(r.get('et'), l)
def scan(path, key_w, key_et, lang, lang_code=None):
    with open(path) as f:
        for line in f:
            try: e = json.loads(line)
            except Exception: continue
            if lang_code and e.get('lang_code') != lang_code: continue
            w = e.get(key_w)
            if not w or w not in LEX[lang]: continue
            ROOTS[lang][w] |= rkeys(e.get(key_et), lang)
            for d in e.get('descendants') or []:
                if d.get('lang_code') in ('en', 'it') and d.get('word'): BORROWED[(lang, w)].add((d['lang_code'], d['word']))
BORROWED = defaultdict(set)
scan('/tmp/dl/kaikki/fr-en.jsonl', 'word', 'etymology_text', 'fr', 'fr')
scan('/tmp/ml/it_en.jsonl', 'w', 'et', 'it')
scan('/tmp/ml/en_en.jsonl', 'w', 'et', 'en')
# a word's own spelling is a key for words borrowed from it
for l in LANGS:
    for w in LEX[l]: ROOTS[l][w].add(l + ':' + deacc(w))
INDEX = {l: defaultdict(set) for l in LANGS}
for l in LANGS:
    for w, ks in ROOTS[l].items():
        if (LEX[l][w].get('r') or 1e9) > 40000: continue
        for k in ks: INDEX[l][k].add(w)
print('roots built', file=sys.stderr)

def lev(a, b):
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1): cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]
def sim(a, b):
    a, b = deacc(a), deacc(b)
    if a == b: return 0.0
    if min(len(a), len(b)) < 4: return 1.0
    return lev(a, b) / max(len(a), len(b))

def similar(l, w):
    out = {}
    myk = ROOTS[l].get(w, set())
    for t in TRIO[l]:
        cands = {}
        for x in WIKT[l].get(w, {}).get(t, []) or []:
            if ' ' in x: continue
            cands[x] = cands.get(x, 0) | 1
        for k in myk:
            for x in INDEX[t].get(k, ()):  cands[x] = cands.get(x, 0) | 2
        for lc, x in BORROWED.get((l, w), ()):  # descendants listed under the source word
            if lc == t: cands[x] = cands.get(x, 0) | 2
        # target words whose translation tables point back to w
        scored = []
        for x, how in cands.items():
            s = sim(w, x)
            if how & 1: ok = s <= 0.45            # a translation that looks alike
            else: ok = s <= 0.34 and abs(len(x) - len(w)) <= 2 and (LEX[t].get(x, {}).get('r') or 1e9) <= 12000  # same root: close spelling, common word
            if not ok: continue
            scored.append((s - (0.15 if how & 1 else 0), x, how))
        scored.sort()
        pick, roots_only = [], 0
        for _, x, how in scored:
            if not how & 1:
                if roots_only >= 2: continue
                roots_only += 1
            pick.append(x)
            if len(pick) == 3: break
        if pick: out[t] = pick
    return out

for l in LANGS:
    shards = [dict() for _ in range(64)]
    n = 0
    for w in LEX[l]:
        r = similar(l, w)
        if r: shards[fnv(w)][w] = r; n += 1
    os.makedirs(f'{APP}/{l}/sim', exist_ok=True)
    tot = 0
    for i, s in enumerate(shards):
        j = json.dumps(s, ensure_ascii=False, separators=(',', ':')); tot += len(j)
        open(f'{APP}/{l}/sim/{i:02d}.json', 'w').write(j)
    print('sim', l, n, 'bytes', tot, file=sys.stderr)

# ---------------- phrases (fr from kaikki derived, en from en_en der) ----------------
TOK = re.compile(r"[\w'’-]+")
def toks(s): return [t.replace('’', "'") for t in TOK.findall(s.lower())]
PH = {'fr': defaultdict(list), 'en': defaultdict(list)}
GLOSS = {'fr': {}, 'en': {}}
with open('/tmp/dl/kaikki/fr-en.jsonl') as f:
    for line in f:
        try: e = json.loads(line)
        except Exception: continue
        if e.get('lang_code') != 'fr': continue
        w = e.get('word') or ''
        if ' ' in w and w not in GLOSS['fr']:
            for s in e.get('senses') or []:
                g = (s.get('glosses') or [None])[0]
                if g: GLOSS['fr'][w] = g[:120]; break
        if w in LEX['fr']:
            for d in (e.get('derived') or []) + (e.get('related') or []):
                p = d.get('word') or ''
                if ' ' in p and 2 <= len(p.split()) <= 6 and p not in PH['fr'][w]: PH['fr'][w].append(p)
with open('/tmp/ml/en_en.jsonl') as f:
    for line in f:
        try: e = json.loads(line)
        except Exception: continue
        w = e.get('w') or ''
        if ' ' in w and w not in GLOSS['en'] and e.get('gl'): GLOSS['en'][w] = e['gl'][0][:120]
        if w in LEX['en']:
            for p in e.get('der') or []:
                if ' ' in p and 2 <= len(p.split()) <= 6 and p not in PH['en'][w]: PH['en'][w].append(p)
print('phrase candidates', {l: sum(len(v) for v in PH[l].values()) for l in PH}, file=sys.stderr)

# Tatoeba counts + best example
for l in PH:
    want = {}
    for w, ps in PH[l].items():
        for p in ps: want[' '.join(toks(p))] = p
    cnt = defaultdict(int); best = {}
    sents = {}
    with open(f'/tmp/tato/{TATO[l]}_sentences.tsv') as f:
        for line in f:
            parts = line.rstrip('\n').split('\t')
            if len(parts) < 3: continue
            sid, txt = int(parts[0]), parts[2].strip()
            tk = toks(txt)
            hit = set()
            for n in range(2, 7):
                for i in range(len(tk) - n + 1):
                    k = ' '.join(tk[i:i + n])
                    if k in want: hit.add(k)
            for k in hit:
                cnt[k] += 1
                if 12 <= len(txt) <= 100:
                    sc = abs(len(txt) - 45)
                    if k not in best or sc < best[k][0]: best[k] = (sc, sid, txt)
    need = {b[1] for b in best.values()}
    # translations of the chosen sentences
    eng, cmn = {}, {}
    tr_en, tr_zh = {}, {}
    links = defaultdict(list)
    with open('/tmp/tato/links.csv') as f:
        for line in f:
            a, _, b = line.partition('\t')
            a = int(a)
            if a in need: links[a].append(int(b))
    targets = {x for v in links.values() for x in v}
    for fn, dst in (('eng_sentences.tsv', eng), ('cmn_sentences.tsv', cmn)):
        if fn.startswith('eng') and l == 'en': continue
        with open('/tmp/tato/' + fn) as f:
            for line in f:
                parts = line.rstrip('\n').split('\t')
                if len(parts) >= 3 and int(parts[0]) in targets: dst[int(parts[0])] = parts[2].strip()
    shards = [dict() for _ in range(64)]
    nn = 0
    for w, ps in PH[l].items():
        rows = []
        for p in ps:
            k = ' '.join(toks(p)); c = cnt.get(k, 0); g = GLOSS[l].get(p, '')
            if c == 0 and not g: continue
            if re.match(r"^(?:un|une|le|la|les|l'|des|du|de|a|an|the|il|lo|gli|uno)\s", p.lower()) and len(p.split()) == 2: continue
            g = re.split(r'\s*[(;]', g)[0].strip()
            ex = None
            if k in best:
                sid, txt = best[k][1], best[k][2]
                e1 = next((eng[x] for x in links[sid] if x in eng), '')
                z1 = next((cmn[x] for x in links[sid] if x in cmn), '')
                ex = [txt, e1, z1]
            rows.append((-c, 0 if g else 1, p, g, ex))
        rows.sort(key=lambda r: (r[0], r[1]))
        out = [[p, g] + ([ex] if ex else []) for _, _, p, g, ex in rows[:6]]
        if out: shards[fnv(w)][w] = out; nn += 1
    os.makedirs(f'{APP}/{l}/phr', exist_ok=True)
    tot = 0
    for i, s in enumerate(shards):
        j = json.dumps(s, ensure_ascii=False, separators=(',', ':')); tot += len(j)
        open(f'{APP}/{l}/phr/{i:02d}.json', 'w').write(j)
    print('phr', l, nn, 'bytes', tot, file=sys.stderr)
