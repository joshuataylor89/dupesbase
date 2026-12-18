#!/usr/bin/env python3
"""Daily Perfumania price sync via the CJ Product Search API (GraphQL).

Needs repository secret CJ_API_TOKEN (a CJ personal access token from developers.cj.com).
Writes data/perfumania.json: {fragrance slug: {price, was, size, url, title, checked}}.
Only full-size sprays are matched, by product URL slug "<name>-by-<brand>-for-...".
"""
import json, os, re, sys, unicodedata, urllib.request, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CID = os.environ.get('CJ_CID', '8124651')
PERFUMANIA = '904674'
TOKEN = os.environ.get('CJ_API_TOKEN', '')

def slugify(s):
    s = unicodedata.normalize('NFD', s)
    s = ''.join(c for c in s if not unicodedata.combining(c)).lower().replace('&', 'and')
    s = re.sub(r"['’]", '', s)
    return re.sub(r'[^a-z0-9]+', '-', s).strip('-')

QUERY = '''query($cid: ID!, $pids: [ID!], $limit: Int, $offset: Int) {
  products(companyId: $cid, partnerIds: $pids, limit: $limit, offset: $offset) {
    totalCount count
    resultList { title link brand price { amount currency } salePrice { amount currency } }
  }
}'''

def fetch_all():
    out, offset = [], 0
    while True:
        body = json.dumps({'query': QUERY, 'variables': {'cid': CID, 'pids': [PERFUMANIA], 'limit': 1000, 'offset': offset}}).encode()
        req = urllib.request.Request('https://ads.api.cj.com/query', data=body, headers={'Authorization': 'Bearer ' + TOKEN, 'Content-Type': 'application/json'})
        try:
            r = json.load(urllib.request.urlopen(req, timeout=120))
        except urllib.error.HTTPError as e:
            sys.exit(f'CJ API HTTP {e.code}: {e.read()[:500]}')
        if r.get('errors'):
            sys.exit('CJ API errors: ' + json.dumps(r['errors'])[:1500])
        p = r['data']['products']
        out += p['resultList']
        print(f'fetched {len(out)} / {p["totalCount"]}')
        if not p['resultList'] or len(out) >= p['totalCount']:
            return out
        offset += len(p['resultList'])

CONC = [('eau-de-parfum', 'EDP'), ('eau-de-toilette', 'EDT'), ('eau-de-cologne', 'EDC'), ('extrait', 'Extrait'), ('parfum', 'Parfum'), ('cologne', 'EDC')]
BAD = re.compile(r'(^|-)(set|gift|tester|lotion|gel|deodorant|travel|rollerball|roll-on|mini|body|hair|shower|balm|oil|candle|refill)(-|$)')

def oz(title):
    m = re.search(r'([\d.]+)\s*oz', title, re.I)
    return float(m.group(1)) if m else None

def norm_conc(c):
    c = (c or '').lower()
    if 'extrait' in c: return 'Extrait'
    if 'toilette' in c or c == 'edt': return 'EDT'
    if 'parfum' in c and 'eau' in c or c == 'edp': return 'EDP'
    if 'cologne' in c or c == 'edc': return 'EDC'
    if 'parfum' in c or c == 'pure parfum': return 'Parfum'
    return None

def amount(m):
    try: return float((m or {}).get('amount'))
    except (TypeError, ValueError): return None

def main():
    if not TOKEN:
        print('CJ_API_TOKEN not set; skipping.'); return
    products = fetch_all()
    F = json.load(open(os.path.join(ROOT, 'data', 'fragrances.json')))
    idx = {}
    for f in F:
        idx.setdefault(slugify(f['name']), []).append(f)
    cand = {}
    for p in products:
        link = p.get('link') or ''
        m = re.search(r'/products/([a-z0-9-]+)', link)
        if not m or 'spray' not in m.group(1): continue
        s = m.group(1)
        if BAD.search(s): continue
        if p.get('availability') and 'out' in str(p['availability']).lower(): continue
        mm = re.match(r'(.+?)-by-(.+?)-for-(men|women|unisex)-(.+)$', s)
        if not mm: continue
        name, brand, sex, rest = mm.group(1), mm.group(2), mm.group(3), mm.group(4)
        title = p.get('title') or ''
        if '(' in title: continue  # editions / variants like "(Gold Edition)"
        core = slugify(re.split(r'\s+(perfume|cologne|eau|-)\b', title, flags=re.I)[0])
        conc = next((v for k, v in CONC if k in rest), None)
        for f in idx.get(name, []):
            b = slugify(f['brand'])
            if not (b == brand or brand.endswith('-' + b) or b.endswith('-' + brand) or brand.startswith(b + '-')): continue
            g = (f.get('gender') or '').lower()
            if g and not (g.startswith(sex) or (g.startswith('unisex') and sex == 'unisex') or (sex == 'unisex')): continue
            nm = slugify(f['name'])
            if core and not (core == nm or core.endswith('-' + nm) or core == nm.replace(b + '-', '')): continue
            cand.setdefault(f['slug'] if 'slug' in f else slugify(f['brand'] + ' ' + f['name']), []).append((f, p, conc))
    out = {}
    today = datetime.date.today().isoformat()
    for slug, lst in cand.items():
        f = lst[0][0]
        want = norm_conc(f.get('concentration'))
        if want:
            lst = [x for x in lst if x[2] == want]
            if not lst: continue
        size = oz(f.get('size') or '')
        def score(x):
            o = oz(x[1].get('title') or '') or 0
            return (0 if size and abs(o - size) < 0.15 else 1, abs(o - 3.4), -o)
        f, p, conc = sorted(lst, key=score)[0]
        price, was = amount(p.get('salePrice')) or amount(p.get('price')), amount(p.get('price'))
        if not price: continue
        out[slug] = {'price': round(price, 2), 'was': round(was, 2) if was and was > price else None, 'size': (f"{oz(p.get('title') or ''):g} oz" if oz(p.get('title') or '') else None), 'url': p['link'].split('?')[0] + ('?' + p['link'].split('?')[1] if 'variant=' in p['link'] else ''), 'title': p.get('title'), 'checked': today}
    json.dump(out, open(os.path.join(ROOT, 'data', 'perfumania.json'), 'w'), indent=1, ensure_ascii=False, sort_keys=True)
    print(f'matched {len(out)} fragrances')

if __name__ == '__main__':
    main()
