#!/usr/bin/env python3
"""Daily retailer price sync via the CJ Product Search API (GraphQL).

Needs repository secret CJ_API_TOKEN (a CJ personal access token from developers.cj.com).
For each store writes data/<store>.json: {fragrance slug: {price, was, size, url, title, checked}}.
Only full-size sprays are matched; name, brand, concentration and (when known) gender must agree.
"""
import json, os, re, sys, unicodedata, urllib.request, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CID = os.environ.get('CJ_CID', '8124651')
TOKEN = os.environ.get('CJ_API_TOKEN', '')

def slugify(s):
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c)).lower().replace('&', 'and')
    s = re.sub(r"['’]", '', s)
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

QUERY = '''query($cid: ID!, $pids: [ID!], $limit: Int, $offset: Int, $kw: [String!]) {
  products(companyId: $cid, partnerIds: $pids, limit: $limit, offset: $offset, keywords: $kw) {
    totalCount count
    resultList { title link brand price { amount currency } salePrice { amount currency } }
  }
}'''

def fetch_all(pid, kw=None):
    if kw:  # CJ caps paging at 10,000 records per query, so big feeds are read one keyword at a time
        seen, out = set(), []
        for k in kw:
            for p in _fetch(pid, [k]):
                if p['link'] not in seen:
                    seen.add(p['link']); out.append(p)
        return out
    return _fetch(pid, None)

def _fetch(pid, kw):
    out, offset = [], 0
    while True:
        v = {'cid': CID, 'pids': [pid], 'limit': 1000, 'offset': offset}
        if kw: v['kw'] = kw
        body = json.dumps({'query': QUERY, 'variables': v}).encode()
        req = urllib.request.Request('https://ads.api.cj.com/query', data=body, headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
        try:
            r = json.load(urllib.request.urlopen(req, timeout=180))
        except urllib.error.HTTPError as e:
            sys.exit(f'CJ API HTTP {e.code}: {e.read()[:500]}')
        if r.get('errors'):
            sys.exit('CJ API errors: ' + json.dumps(r['errors'])[:1500])
        p = r['data']['products']
        out += p['resultList']
        if not p['resultList'] or len(out) >= p['totalCount'] or offset + 2 * 1000 > 10000:
            print(f'  fetched {len(out)} / {p["totalCount"]}' + (f' for {kw}' if kw else ''))
            return out
        offset += len(p['resultList'])

def amount(m):
    try: return float((m or {}).get('amount'))
    except (TypeError, ValueError): return None

def oz(t):
    m = re.search(r'([\d.]+)\s*oz', t or '', re.I)
    try: return float(m.group(1)) if m else None
    except ValueError: return None

def norm_conc(c):
    c = (c or '').lower()
    if 'extrait' in c: return 'Extrait'
    if 'toilette' in c or c == 'edt': return 'EDT'
    if ('parfum' in c and 'eau' in c) or c == 'edp': return 'EDP'
    if 'cologne' in c or c == 'edc': return 'EDC'
    if 'parfum' in c: return 'Parfum'
    return None

BAD = re.compile(r'(^|[-\s])(set|gift|tester|lotion|gel|deodorant|travel|rollerball|roll-on|mini|body|hair|shower|balm|oil|candle|refill|sample|vial|coffret|kit|discovery)([-\s]|$)', re.I)

# --- per-store parsers: product -> (name_slug, brand_slug, gender or None, concentration) or None ---
CONC_SLUG = [('eau-de-parfum', 'EDP'), ('eau-de-toilette', 'EDT'), ('eau-de-cologne', 'EDC'), ('extrait', 'Extrait'), ('parfum', 'Parfum'), ('cologne', 'EDC')]

def parse_perfumania(p):
    m = re.search(r'/products/([a-z0-9-]+)', p.get('link') or '')
    if not m or 'spray' not in m.group(1) or BAD.search(m.group(1)): return None
    mm = re.match(r'(.+?)-by-(.+?)-for-(men|women|unisex)-(.+)$', m.group(1))
    if not mm: return None
    title = p.get('title') or ''
    if '(' in title: return None
    core = slugify(re.split(r'\s+(perfume|cologne|eau|-)\b', title, flags=re.I)[0])
    conc = next((v for k, v in CONC_SLUG if k in mm.group(4)), None)
    return mm.group(1), mm.group(2), mm.group(3), conc, core

TITLE_CONC = r'(Eau De Parfum|Eau De Toilette|Eau De Cologne|Extrait De Parfum|Parfum|Cologne)'
def parse_ecosmetics(p):
    title = (p.get('title') or '').strip()
    if BAD.search(title) or '|' in title or '(' in title: return None
    m = re.match(r'^(.*?)\s+' + TITLE_CONC + r'(?:\s+Spray)?\s*-\s*[\d.]+\s*oz\.?$', title, re.I)
    if not m: return None
    head, conc = m.group(1), norm_conc(m.group(2))
    brand = (p.get('brand') or '').strip()
    if brand and head.lower().startswith(brand.lower() + ' '):
        name = head[len(brand) + 1:]
    else:
        return None
    return slugify(name), slugify(brand), None, conc, None

def parse_fragranceoutlet(p):
    title, link, brand = (p.get('title') or '').strip(), (p.get('link') or ''), (p.get('brand') or '').strip()
    m = re.search(r'/products/([a-z0-9-]+)', link)
    if not m or not brand or BAD.search(title) or BAD.search(m.group(1)) or re.search(r'tester|gift|set\b|travel|mini', title, re.I): return None
    ls = m.group(1)
    mm = re.match(r'^(.*?)(?:\s+(?:Perfume|Cologne))?\s+-\s+[\d.]+\s*oz\.?$', title, re.I)
    if not mm: return None
    name = mm.group(1).strip()
    if name.lower().startswith(brand.lower() + ' '): name = name[len(brand) + 1:]
    conc = ('EDP' if re.search(r'eau-de-parfum|-edp(-|$)', ls) else 'EDT' if re.search(r'eau-de-toilette|-edt(-|$)', ls) else 'EDC' if 'eau-de-cologne' in ls
            else 'Extrait' if 'extrait' in ls else 'Parfum' if re.search(r'(^|-)parfum(-|$)', ls) else None)
    sex = 'women' if re.search(r'(for-)?women|womens', ls) else 'men' if re.search(r'for-men|-mens-|^mens-|-men-', ls) else 'unisex' if 'unisex' in ls else None
    return slugify(name), slugify(brand), sex, conc, None

STORES = {
    'perfumania': ('904674', parse_perfumania, None),
    'ecosmetics': ('5384937', parse_ecosmetics, ['Eau De Parfum', 'Eau De Toilette', 'Eau De Cologne', 'Extrait', 'Parfum', 'Cologne']),
    'fragranceoutlet': ('8022845', parse_fragranceoutlet, None),
}

def brand_ok(b, brand):
    return b == brand or brand.endswith('-' + b) or b.endswith('-' + brand) or brand.startswith(b + '-') or b.startswith(brand + '-')

def sync(store, pid, parse, kw, F, idx):
    print(store)
    products = fetch_all(pid, kw)
    print(f'  {len(products)} products')
    cand = {}
    for p in products:
        r = parse(p)
        if not r: continue
        name, brand, sex, conc, core = r
        for f in idx.get(name, []):
            b = slugify(f['brand'])
            if not brand_ok(b, brand): continue
            g = (f.get('gender') or '').lower()
            if sex and g and not (g.startswith(sex) or g.startswith('unisex') or sex == 'unisex'): continue
            nm = slugify(f['name'])
            if core and not (core == nm or core.endswith('-' + nm)): continue
            cand.setdefault(slugify(f['brand'] + ' ' + f['name']), []).append((f, p, conc))
    out, today = {}, datetime.date.today().isoformat()
    for slug, lst in cand.items():
        f = lst[0][0]
        want = norm_conc(f.get('concentration'))
        if want:
            exact = [x for x in lst if x[2] == want]
            lst = exact or [x for x in lst if x[2] is None and store == 'fragranceoutlet']
            if not lst: continue
        lst = [x for x in lst if (oz(x[1].get('title')) or 1) >= 1]  # skip minis and travel sizes
        if not lst: continue
        size = oz(f.get('size'))
        def score(x):
            o = oz(x[1].get('title')) or 0
            return (0 if size and abs(o - size) < 0.15 else 1, abs(o - 3.4), -o)
        f, p, conc = sorted(lst, key=score)[0]
        price, was = amount(p.get('salePrice')) or amount(p.get('price')), amount(p.get('price'))
        if was is not None and was <= 0: was = None
        if not price: continue
        o = oz(p.get('title'))
        out[slug] = {'price': round(price, 2), 'was': round(was, 2) if was and was > price else None, 'size': f'{o:g} oz' if o else None, 'url': p['link'], 'title': p.get('title'), 'checked': today}
    json.dump(out, open(os.path.join(ROOT, 'data', store + '.json'), 'w'), indent=1, ensure_ascii=False, sort_keys=True)
    print(f'  matched {len(out)} fragrances')

def main():
    if not TOKEN:
        print('CJ_API_TOKEN not set; skipping.'); return
    F = json.load(open(os.path.join(ROOT, 'data', 'fragrances.json')))
    idx = {}
    for f in F:
        idx.setdefault(slugify(f['name']), []).append(f)
    if sys.argv[1:2] == ['--sample']:  # print a sample of a store's feed to design its parser
        v = {'cid': CID, 'pids': [sys.argv[2]], 'limit': 120, 'offset': 0}
        req = urllib.request.Request('https://ads.api.cj.com/query', data=json.dumps({'query': QUERY, 'variables': v}).encode(), headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
        r = json.load(urllib.request.urlopen(req, timeout=180))
        if r.get('errors'): sys.exit(json.dumps(r['errors'])[:1500])
        print('totalCount', r['data']['products']['totalCount'])
        for x in r['data']['products']['resultList']: print(json.dumps(x, ensure_ascii=False))
        return
    only = sys.argv[1:] or list(STORES)
    for s in only:
        sync(s, *STORES[s], F, idx)

if __name__ == '__main__':
    main()
