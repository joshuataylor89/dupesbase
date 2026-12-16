// Amazon Creators API sync for DupesBase.
// Finds the Amazon product (ASIN) for each fragrance and keeps its official product image fresh.
//
//   node tools/amazon.mjs search [--max N]   look up fragrances that have no ASIN yet
//   node tools/amazon.mjs refresh            re-fetch title + image for every known ASIN
//   node tools/amazon.mjs test "Lattafa Asad" one search, prints candidates, writes nothing
//
// Needs env: AMZ_CREDENTIAL_ID, AMZ_CREDENTIAL_SECRET (Associates Central > Tools > Creators API),
//            AMZ_PARTNER_TAG (defaults to config.json amazonTag).
// Writes:   data/amazon.json        { "Brand Name": { asin, title, img, at, score } }  (matches)
//           data/amazon-review.json { "Brand Name": [ {asin,title,score}, ... ] }     (unsure, for a human)
//           data/amazon-miss.json   { "Brand Name": isoDate }                          (nothing found; retried after 14 days)
// Rules followed: official API only (no scraping); 1 request/second (the starting limit);
// product details and images are refreshed daily and the build ignores images older than 36 hours.
import fs from 'fs';

const ROOT = new URL('..', import.meta.url).pathname;
const D = ROOT + 'data/';
const cfg = JSON.parse(fs.readFileSync(ROOT + 'config.json', 'utf8'));
const ID = process.env.AMZ_CREDENTIAL_ID, SECRET = process.env.AMZ_CREDENTIAL_SECRET;
const TAG = process.env.AMZ_PARTNER_TAG || cfg.amazonTag;
const MARKET = 'www.amazon.com';
const API = 'https://creatorsapi.amazon/catalog/v1/';
const TOKEN_URL = 'https://api.amazon.com/auth/o2/token';
const RES = ['itemInfo.title', 'itemInfo.byLineInfo', 'images.primary.large'];

const load = (f, d) => (fs.existsSync(D + f) ? JSON.parse(fs.readFileSync(D + f, 'utf8')) : d);
const save = (f, v) => fs.writeFileSync(D + f, JSON.stringify(v, null, 1) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let token = null, tokenExp = 0;
async function getToken() {
  if (token && Date.now() < tokenExp - 60000) return token;
  if (!ID || !SECRET) throw new Error('Missing AMZ_CREDENTIAL_ID / AMZ_CREDENTIAL_SECRET');
  const r = await fetch(TOKEN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ grant_type: 'client_credentials', client_id: ID, client_secret: SECRET, scope: 'creatorsapi::default' }) });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error('Token request failed: ' + r.status + ' ' + JSON.stringify(j).slice(0, 300));
  token = j.access_token; tokenExp = Date.now() + (j.expires_in || 3600) * 1000;
  return token;
}
let last = 0;
async function call(op, body, tries = 0) {
  const wait = 1100 - (Date.now() - last); if (wait > 0) await sleep(wait);
  last = Date.now();
  const r = await fetch(API + op, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (await getToken()), 'x-marketplace': MARKET }, body: JSON.stringify({ partnerTag: TAG, marketplace: MARKET, ...body }) });
  if (r.status === 429 && tries < 5) { await sleep(5000 * (tries + 1)); return call(op, body, tries + 1); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && tries < 1) { token = null; return call(op, body, tries + 1); }
  if (!r.ok) { const e = new Error(op + ' ' + r.status + ' ' + JSON.stringify(j).slice(0, 300)); e.status = r.status; throw e; }
  return j;
}

// ---------- matching ----------
const fold = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const STOP = new Set(['eau', 'de', 'du', 'la', 'le', 'the', 'for', 'by', 'and', 'of', 'parfum', 'perfume', 'edp', 'edt', 'toilette', 'spray', 'men', 'man', 'women', 'woman', 'him', 'her', 'pour', 'homme', 'femme', 'unisex', 'oz', 'ml', 'fl']);
const toks = (s) => fold(s).split(' ').filter((w) => w && !STOP.has(w));
const BRAND_ALIAS = { 'The Dua Brand': ['dua'], 'Dolce&Gabbana': ['dolce', 'gabbana'], 'Yves Saint Laurent': ['saint laurent', 'ysl'], 'Giorgio Armani': ['armani'], 'Maison Francis Kurkdjian': ['kurkdjian'], 'Paco Rabanne': ['rabanne'], 'Jean Paul Gaultier': ['gaultier'], 'Al Haramain': ['haramain'], 'Ard Al Zaafaran': ['zaafaran'], 'Parfums de Marly': ['marly'], 'Viktor & Rolf': ['viktor'], 'ALT Fragrances': ['alt'], 'Maison Alhambra': ['alhambra'], 'Hugo Boss': ['boss'], 'Kilian': ['kilian'] };
const CLONE_WORDS = /\b(inspired by|impression of|our version|type perfume|dupe|alternative to|smells like|compatible with)\b/i;
const NOT_PERFUME = /\b(deodorant|body (wash|lotion|spray|mist)|shower gel|candle|hair (mist|perfume)|after ?shave|gift set|sample|vial|decant|tester|refill|travel spray|body oil|lotion|cream|soap|shampoo)\b/i;
function brandHit(f, title, byline) {
  const t = ' ' + fold(title + ' ' + byline) + ' ';
  const keys = [fold(f.brand), ...(BRAND_ALIAS[f.brand] || [])];
  return keys.some((k) => k && t.includes(' ' + k + ' '));
}
function score(f, it) {
  const title = it.itemInfo?.title?.displayValue || '';
  const by = it.itemInfo?.byLineInfo || {};
  const byline = [by.brand?.displayValue, by.manufacturer?.displayValue].filter(Boolean).join(' ');
  if (!title) return { s: 0, why: 'no title' };
  if (NOT_PERFUME.test(title) && !NOT_PERFUME.test(f.name)) return { s: 0, why: 'not a perfume bottle' };
  if (!brandHit(f, title, byline)) return { s: 0, why: 'brand missing' };
  if (f.role === 'original' && CLONE_WORDS.test(title)) return { s: 0, why: 'clone listing for an original' };
  const nt = toks(f.name), tt = new Set(toks(title));
  if (!nt.length) return { s: 0, why: 'no name tokens' };
  const hit = nt.filter((w) => tt.has(w)).length;
  if (hit < nt.length) return { s: hit / nt.length * 0.6, why: 'name words missing' };
  let s = 0.9;
  const c = (f.concentration || '').toLowerCase(), T = title.toLowerCase();
  if (/edp|eau de parfum/.test(c) && /eau de toilette|\bedt\b/.test(T)) s -= 0.3;
  if (/edt|toilette/.test(c) && /eau de parfum|\bedp\b/.test(T)) s -= 0.3;
  // extra flanker words in the title that are not in our name (e.g. "Intense", "Elixir", "Absolu") lower confidence
  const FLANK = ['intense', 'elixir', 'absolu', 'absolute', 'extreme', 'night', 'noir', 'sport', 'gold', 'silver', 'black', 'blue', 'red', 'white', 'prive', 'extrait', 'cologne', 'parfum', 'le'];
  const ours = new Set(fold(f.name).split(' '));
  const extra = FLANK.filter((w) => w !== 'parfum' && w !== 'le' && tt.has(w) && !ours.has(w));
  s -= 0.2 * extra.length;
  return { s: Math.max(0, Math.min(1, s)), why: extra.length ? 'extra words: ' + extra.join(',') : 'ok' };
}

const frags = () => JSON.parse(fs.readFileSync(D + 'fragrances.json', 'utf8')).map((f) => ({ ...f, full: f.brand + ' ' + f.name }));

async function searchOne(f, write = true) {
  const q = (f.brand === 'The Dua Brand' ? 'Dua' : f.brand) + ' ' + f.name.replace(/[*]+/g, '') + ' perfume';
  let j;
  try { j = await call('searchItems', { keywords: q, searchIndex: 'Beauty', itemCount: 10, resources: RES }); }
  catch (e) { if (e.status === 400) j = await call('searchItems', { keywords: q, itemCount: 10, resources: RES }); else throw e; }
  const items = j.searchResult?.items || [];
  const scored = items.map((it) => ({ asin: it.asin, title: it.itemInfo?.title?.displayValue || '', img: it.images?.primary?.large?.url || it.images?.primary?.medium?.url || '', ...score(f, it) })).sort((a, b) => b.s - a.s);
  return { q, scored };
}

async function cmdSearch(max) {
  const A = load('amazon.json', {}), R = load('amazon-review.json', {}), M = load('amazon-miss.json', {});
  const now = Date.now();
  const todo = frags().filter((f) => !f.asin && !f.link && !A[f.full] && !R[f.full] && !(M[f.full] && now - Date.parse(M[f.full]) < 14 * 864e5));
  console.log('to look up:', todo.length, 'this run max:', max);
  let ok = 0, rev = 0, miss = 0, n = 0;
  for (const f of todo.slice(0, max)) {
    n++;
    try {
      const { scored } = await searchOne(f);
      const top = scored[0];
      if (top && top.s >= 0.75) {
        A[f.full] = { asin: top.asin, title: top.title, img: top.img, at: new Date().toISOString(), score: +top.s.toFixed(2) }; ok++;
      } else if (top && top.s >= 0.4) {
        R[f.full] = scored.filter((x) => x.s >= 0.3).slice(0, 4).map(({ asin, title, s, why }) => ({ asin, title, score: +s.toFixed(2), why })); rev++;
      } else { M[f.full] = new Date().toISOString(); miss++; }
    } catch (e) {
      console.error(f.full, e.message);
      if (e.status === 401 || e.status === 403) break; // credentials or access problem: stop, don't burn quota
    }
    if (n % 50 === 0) { save('amazon.json', A); save('amazon-review.json', R); save('amazon-miss.json', M); console.log(n, 'done', { ok, rev, miss }); }
  }
  save('amazon.json', A); save('amazon-review.json', R); save('amazon-miss.json', M);
  console.log('search finished', { looked: n, matched: ok, review: rev, notFound: miss });
}

async function cmdRefresh() {
  const A = load('amazon.json', {});
  const keys = Object.keys(A).filter((k) => A[k].asin);
  const byAsin = {}; for (const k of keys) (byAsin[A[k].asin] ||= []).push(k);
  const asins = Object.keys(byAsin);
  let upd = 0, gone = 0;
  for (let i = 0; i < asins.length; i += 10) {
    const ids = asins.slice(i, i + 10);
    try {
      const j = await call('getItems', { itemIds: ids, itemIdType: 'ASIN', resources: RES });
      const got = new Set();
      for (const it of j.itemsResult?.items || []) {
        got.add(it.asin);
        for (const k of byAsin[it.asin] || []) { A[k].title = it.itemInfo?.title?.displayValue || A[k].title; A[k].img = it.images?.primary?.large?.url || it.images?.primary?.medium?.url || ''; A[k].at = new Date().toISOString(); upd++; }
      }
      for (const id of ids) if (!got.has(id)) for (const k of byAsin[id]) { A[k].img = ''; A[k].gone = new Date().toISOString(); gone++; }
    } catch (e) { console.error('getItems', e.message); if (e.status === 401 || e.status === 403) break; }
  }
  save('amazon.json', A);
  console.log('refresh finished', { asins: asins.length, updated: upd, unavailable: gone });
}

const [cmd, ...rest] = process.argv.slice(2);
const maxArg = rest.indexOf('--max') >= 0 ? +rest[rest.indexOf('--max') + 1] : 8000;
if (cmd === 'search') await cmdSearch(maxArg);
else if (cmd === 'refresh') await cmdRefresh();
else if (cmd === 'test') {
  const name = rest.join(' ');
  const f = frags().find((x) => x.full.toLowerCase() === name.toLowerCase()) || { brand: name.split(' ')[0], name: name.split(' ').slice(1).join(' '), role: 'alternative', full: name };
  const r = await searchOne(f, false);
  console.log(JSON.stringify(r, null, 1));
} else console.log('usage: node tools/amazon.mjs search [--max N] | refresh | test "Brand Name"');
