// Static site generator for DupesBase.com
// Usage: node build.mjs   -> writes the finished site to ./public
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
const out = path.join(root, 'public');
if (/^YOURTAG/i.test(cfg.amazonTag)) console.warn('WARNING: config.json still has the placeholder Amazon tag. Set amazonTag before publishing.');

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FZ_SRC = fs.readFileSync(path.join(root, 'tools', 'fz.js'), 'utf8');
const slugify = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const DISCLOSURE = 'As an Amazon Associate I earn from qualifying purchases.';
const disclosureBox = '';
const TIER_ORDER = ['Under $50', '$50 to $150', '$150 and up'];

// One place for credits: strip per-section disclaimers, move source credits to the footer under the affiliate line.
const DISCLAIM = [
  /\s*We have not (?:lab |yet )?tested[^.<]*\./g,
  /\s*We have not smelled or tested[^.<]*\./g,
  /,? and we have not (?:lab )?tested[^.<]*/g,
  /\s*The similarity figure was supplied to us and is not our own testing\./g,
  /\s*The reported similarity is a community-style rating[^.<]*\./g,
  /\s*\((?:reported match; )?not our testing\)/g,
  /;\s*not our testing\)/g,
  /,? not (?:our testing|lab test(?:ing|s)?|lab measurements|a test result)/g,
  /\s*Figures and pairings come from the sources named on each page\./g,
  /\s*Note lists differ between sources\./g,
];
const DROP = /(we have not|not lab|not our|not a measure|is not a test|will change (?:them|both)|change them\.|differ between sources|rough comparison|check the listing|won't smell identical)/i;
const stripDisclaim = (t) => DISCLAIM.reduce((x, r) => x.replace(r, ''), String(t)).replace(/ {2,}/g, ' ');
const noteCredit = (t) => String(t).split(/(?<=\.)\s+(?=[A-Z<])/).filter((x) => !DROP.test(x)).map(stripDisclaim).join(' ').trim();
function tidyNotes(body, faq, sources) {
  const src = [...(sources || [])];
  body = String(body).replace(/<div class="disclosure">[\s\S]*?<\/div>/g, '');
  body = body.replace(/<p class="hh-note">([\s\S]*?)<\/p>/g, (m, t) => {
    const k = noteCredit(t).replace(/^(?:\.\s*)+/, '');
    if (!k || /^[\s.]*$/.test(k.replace(/<[^>]+>/g, ''))) return '';
    if (/^<a [^>]*>[^<]*<\/a>\.?$/.test(k)) return `<p>${k}</p>`;
    const links = k.match(/<a [^>]*>Compare[^<]*<\/a>\.?/g);
    const rest = k.replace(/<a [^>]*>Compare[^<]*<\/a>\.?/g, '').trim();
    if (rest && !src.some((x) => x.includes(rest.replace(/^Source: /, '').replace(/\.$/, '')))) src.push(rest);
    return links ? `<p>${links.join(' ')}</p>` : '';
  });
  body = body.split(/(<script[\s\S]*?<\/script>)/).map((part, i) => (i % 2 ? part : stripDisclaim(part))).join('');
  faq = faq ? faq.map(([q, a]) => [q, stripDisclaim(a).trim()]) : faq;
  return { body, faq, sources: [...new Set(src)] };
}

// ---------- Data ----------
const F = JSON.parse(fs.readFileSync(path.join(root, 'data/fragrances.json'), 'utf8'));
const PRICES_RAW = fs.existsSync(path.join(root, 'data/prices.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data/prices.json'), 'utf8')) : {};
// Each entry: { size: "3.4 oz / 100 ml", quotes: [{ amount, source, date }] }. The site shows the average of the quotes.
const PRICES = {};
const AMZ = fs.existsSync(path.join(root, 'data/amazon.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data/amazon.json'), 'utf8')) : {};
for (const [k, v] of Object.entries(PRICES_RAW)) {
  const qs = (v.quotes || []).filter((q) => q.amount > 0);
  if (!qs.length) continue;
  PRICES[k] = { amount: Math.round((qs.reduce((t, q) => t + q.amount, 0) / qs.length) * 100) / 100, size: v.size, n: qs.length, sources: [...new Set(qs.map((q) => q.source))], date: qs.map((q) => q.date).sort().pop() };
}
const priceTxt = (p) => p ? `$${p.amount.toFixed(2)}` : '';
const priceDate = (p) => new Date(p.date + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const priceNote = (p) => p ? (p.sources.length === 1 && p.sources[0] === 'owner' ? `${p.size}, price as of ${priceDate(p)}` : p.n > 1 ? `Average of ${p.n} retailers (${p.sources.join(', ')}), ${p.size}, ${priceDate(p)}` : `${p.size ? p.size + ' ' : ''}at ${p.sources[0]}, ${priceDate(p)}`) : '';
const SYN = { cassis: 'blackcurrant', 'black currant': 'blackcurrant', 'green apple': 'apple', 'pineapple leaf': 'pineapple', 'moroccan jasmine': 'jasmine', 'jasminum grandiflorum': 'jasmine', 'bitter almond': 'almond', 'candied almond': 'almond', cedar: 'cedarwood', 'woody notes': 'woods', 'dry woods': 'woods', 'wild lavender': 'lavender', 'tonka bean': 'tonka' };
const norm = (n) => { const k = n.toLowerCase().trim(); return SYN[k] || k; };
{
  const seen = {};
  for (const f of F) {
    let s = slugify(`${f.brand} ${f.name}`), n = 2;
    while (seen[s]) s = `${slugify(`${f.brand} ${f.name}`)}-${n++}`;
    seen[s] = 1; f.slug = s;
    f.full = `${f.brand} ${f.name}`;
    if (PRICES[f.full]) { f.price = PRICES[f.full]; f.tier = f.price.amount < 50 ? 'Under $50' : f.price.amount <= 150 ? '$50 to $150' : '$150 and up'; }
    f.top = f.top || []; f.heart = f.heart || []; f.base = f.base || []; f.flat = f.flat || [];
    f.allNotes = [...f.top, ...f.heart, ...f.base, ...f.flat];
    f.nk = [...new Set(f.allNotes.map(norm))];
    f.accords = f.accords || []; f.season = f.season || [];
    const az = AMZ[f.full];
    if (az && az.asin && !f.asin && !f.link) f.asin = az.asin;
    if (az && az.img && az.at && Date.now() - Date.parse(az.at) < 36 * 3600e3 && !f.imageUrl) f.imageUrl = az.img; // Amazon images must stay fresh: daily refresh, ignored after 36h
    const dir = path.join(root, 'static', 'img', 'f', f.slug);
    if (fs.existsSync(path.join(dir, 'icon.webp'))) f.img = 1;
    if (fs.existsSync(dir)) f.n = fs.readdirSync(dir).filter((x) => /^\d+\.webp$/.test(x)).length;
  }
}
const BY = Object.fromEntries(F.map((f) => [f.slug, f]));
const byName = (n) => F.find((f) => f.name === n);
function overlap(a, b) {
  const A = new Set(a.nk), B = new Set(b.nk), common = [...A].filter((x) => B.has(x));
  const union = new Set([...A, ...B]).size;
  return { common, pct: union ? Math.round((common.length / union) * 100) : 0 };
}
const PAIRS = [];
const byFull = Object.fromEntries(F.map((f) => [f.full, f]));
const PAIR_SRC = { name: 'Reported similarity figure as supplied to Dupes Base (not our testing)', url: '/about/#similarity' };
const specs = new Map();
for (const f of F) {
  if (!f.similarTo) continue;
  const o = byName(f.similarTo);
  if (!o) throw new Error('similarTo not found: ' + f.similarTo);
  specs.set(o.slug + '|' + f.slug, { o, c: f, rep: typeof f.reported === 'number' ? f.reported : null, source: f.pairSource });
}
{
  const pj = path.join(root, 'data', 'pairs.json');
  const list = fs.existsSync(pj) ? JSON.parse(fs.readFileSync(pj, 'utf8')) : [];
  for (const p of list) {
    const o = byFull[p.original], c = byFull[p.clone];
    if (!o || !c) throw new Error('pairs.json: unknown fragrance ' + (o ? p.clone : p.original));
    const k = o.slug + '|' + c.slug, prev = specs.get(k);
    specs.set(k, { o, c, rep: p.pct, source: (prev && prev.source) || p.source || PAIR_SRC });
  }
}
for (const { o, c: f, rep, source } of specs.values()) {
  const ov = overlap(o, f);
  const hasNotes = !!(o.nk.length && f.nk.length);
  const main = rep != null ? rep : hasNotes ? ov.pct : null;
  const lab = rep != null ? 'reported similarity' : 'notes overlap';
  const extra = { rep, hasNotes, main, lab };
  PAIRS.push({ a: o.slug, b: f.slug, pct: ov.pct, common: ov.common, source, ...extra });
  (o.pairs = o.pairs || []).push({ with: f.slug, ...ov, source, ...extra });
  (f.origs = f.origs || []).push({ with: o.slug, ...ov, source, ...extra });
}
const byMain = (x, y) => (y.main ?? -1) - (x.main ?? -1);
PAIRS.sort(byMain);
for (const f of F) { if (f.pairs) f.pairs.sort(byMain); if (f.origs) { f.origs.sort(byMain); f.pair = f.origs[0]; } }
const mainTxt = (p) => (p.main == null ? '' : `${p.rep != null ? '~' : ''}${p.main}% ${p.lab}`);
const pairOf = (f) => (f.pair ? { ...f.pair, asClone: true } : f.pairs ? f.pairs[0] : null);

// ---------- Amazon ----------
const withTag = (u) => (/^https?:\/\/(www\.)?amazon\.com\//i.test(u) && !/[?&]tag=/.test(u) ? u + (u.includes('?') ? '&' : '?') + 'tag=' + cfg.amazonTag : u);
const amazonLink = (f) =>
  f.link ? withTag(f.link) : f.asin ? `https://www.amazon.com/dp/${f.asin}?smid=ATVPDKIKX0DER&tag=${cfg.amazonTag}` : `https://www.amazon.com/s?k=${encodeURIComponent(f.full + ' perfume')}&tag=${cfg.amazonTag}`;
// Jomashop is hidden until the CJ application is approved (set "jomashop": true in config.json).
const readPrices = (n) => fs.existsSync(path.join(root, 'data', n + '.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data', n + '.json'), 'utf8')) : {};
const PM = readPrices('perfumania'), EC = readPrices('ecosmetics'), FO = readPrices('fragranceoutlet');
const priced = (store, x) => [store, x.url, `${store} ${pmMoney(x.price)}${x.size ? ` <small class="pm-size">${esc(x.size)}</small>` : ''}`, `${store} price checked ${x.checked}; prices can change`];
const pmMoney = (n) => '$' + (Number.isInteger(n) ? n : n.toFixed(2));
const storeLinks = (f) => [
  ...(cfg.jomashop ? [['Jomashop', `https://www.jomashop.com/search?q=${encodeURIComponent(f.full)}${cfg.jomashopParams || ''}`]] : []),
  PM[f.slug] ? priced('Perfumania', PM[f.slug]) : ['Perfumania', `https://perfumania.com/search?q=${encodeURIComponent(f.full)}`],
  ...(EC[f.slug] ? [priced('eCosmetics', EC[f.slug])] : []),
  ...(FO[f.slug] ? [priced('Fragrance Outlet', FO[f.slug])] : []),
];
const buyBtn = (f, cls = '') => `<span class="buy">${storeLinks(f).map(([n, u, label, title]) => `<a class="btn btn2 ${cls}" href="${esc(u)}"${title ? ` title="${esc(title)}"` : ''} target="_blank" rel="sponsored nofollow noopener">${label || `Find on ${n}`} <small>→</small></a>`).join('')}<a class="btn ${cls}" href="${esc(amazonLink(f))}" target="_blank" rel="sponsored nofollow noopener">${f.asin || f.link ? 'View on Amazon' : 'Check price on Amazon'} <small>→</small></a></span>`;

// ---------- Placeholder bottle art ----------
const bottle = (f) => {
  const s = '#253949', orig = f && f.role === 'original';
  return `<svg viewBox="0 0 120 150" role="img" aria-hidden="true"><rect x="46" y="6" width="28" height="22" rx="4" fill="${s}" stroke="currentColor" stroke-width="3"/><rect x="52" y="28" width="16" height="10" fill="currentColor"/><rect x="22" y="38" width="76" height="104" rx="${orig ? 8 : 20}" fill="currentColor"/><rect x="34" y="62" width="52" height="46" rx="4" fill="${s}"/><rect x="42" y="74" width="36" height="4" fill="currentColor" opacity=".7"/><rect x="42" y="84" width="26" height="4" fill="currentColor" opacity=".7"/></svg>`;
};
const pic = (f, extra = 'loading="lazy"') => (f.img ? `<img src="/img/f/${f.slug}/icon.webp" alt="${esc(f.full)} bottle" width="480" height="360" ${extra}>` : f.imageUrl ? `<img referrerpolicy="no-referrer" src="${esc(f.imageUrl)}" alt="${esc(f.full)} bottle" ${extra}>` : bottle(f));
const thumb = (f) => `<div class="thumb">${pic(f)}</div>`;

// ---------- Components ----------
const fq = (k, v) => `/database/?${k}=${encodeURIComponent(v)}`;
const tagA = (k, v) => `<a class="hh-tag" href="${esc(fq(k, v))}" rel="nofollow" title="Show all ${esc(v)}">${esc(v)}</a>`;
const roleLabel = (f) => (f.role === 'original' ? 'Original' : 'Alternative');
const noteLine = (f) =>
  f.flat.length ? `<b>Published notes:</b> ${esc(f.flat.join(', '))}` : [['Top', f.top], ['Heart', f.heart], ['Base', f.base]].filter(([, a]) => a.length).map(([k, a]) => `<b>${k}:</b> ${esc(a.join(', '))}`).join(' · ');
const metaLine = (f) => [f.brand, f.concentration, f.gender].filter(Boolean).map(esc).join(' · ');
const tierLine = (f) => `<div class="price">Approx. price tier: ${esc(f.tier)} <small>(check Amazon for the live price)</small></div>`;
function productCard(f, rank) {
  const p = pairOf(f);
  const other = p ? BY[p.with] : null;
  return `<section class="product" id="${f.slug}">
  ${thumb(f)}
  <div>
    ${rank ? `<div class="rank">#${rank}</div>` : ''}
    <h3>${esc(f.full)}<span class="badge">${roleLabel(f)}</span></h3>
    <div class="meta">${metaLine(f)}${f.year ? ' · ' + f.year : ''}${f.size ? ' · ' + esc(f.size) : ''}</div>
    ${tierLine(f)}
    <p class="notes">${noteLine(f)}</p>
    ${f.accords.length ? `<p class="notes"><b>Main accords (as listed):</b> ${f.accords.map((t) => tagA('accord', t)).join(' ')}</p>` : ''}
    ${other ? `<p class="notes"><b>${p.asClone ? 'Commonly compared to' : 'Commonly compared with'}:</b> <a href="/fragrance/${other.slug}/">${esc(other.full)}</a>.${p.main != null ? ' ' + mainTxt(p).replace(/^./, (c) => c.toUpperCase()) + (p.rep == null ? ` (${p.common.length} shared notes)` : '') + '.' : ''} <a href="/compare/${pairSlug(p.asClone ? other : f, p.asClone ? f : other)}/">Compare side by side</a>.</p>` : ''}
    <p>${buyBtn(f)} <a class="btn btn2" href="/fragrance/${f.slug}/">Full notes</a></p>
  </div>
</section>`;
}
const faqBlock = (items) => `<h2>Quick answers</h2><div class="faq">${items.map(([q, a]) => `<details><summary>${esc(q)}</summary><p>${a}</p></details>`).join('')}</div>`;
const sourcesFor = (list) => {
  const seen = new Map();
  for (const f of list) { if (f.source) seen.set(f.source.url, f.source.name); const p = pairOf(f); if (p && p.source) seen.set(p.source.url, p.source.name); }
  return `<h2>Where this guide comes from</h2>
<p>We have not tested these fragrances ourselves. Notes, release years and "commonly compared to" links come from the published sources below, and notes lists differ between sources, so treat them as a guide. The overlap percentage is a rough comparison of two published note lists. It is not a measure of how similar the two smell. Fragrances can smell different on different people and from batch to batch. Price tiers are approximate. Check the Amazon listing for the live price, size and seller.</p>
<ul>${[...seen].map(([u, n]) => u ? `<li><a href="${esc(u)}" rel="noopener nofollow" target="_blank">${esc(n)}</a></li>` : `<li>${esc(n)}</li>`).join('')}</ul>`;
};
const pairSlug = (a, b) => `${a.slug}-vs-${b.slug}`;
function pairTable(ps) {
  return `<div class="tablewrap"><table>
<tr><th>Original</th><th>Alternative</th><th>Match</th><th>Gender</th><th>Alt. price tier</th></tr>
${ps.map((p) => { const a = BY[p.a], b = BY[p.b]; return `<tr><td><a href="#${a.slug}">${esc(a.full)}</a></td><td><a href="#${b.slug}">${esc(b.full)}</a></td><td>${esc(mainTxt(p) || '—')}</td><td>${esc(a.gender)}</td><td>${esc(b.tier)}</td></tr>`; }).join('\n')}
</table></div>`;
}
function listTable(ids) {
  return `<div class="tablewrap"><table>
<tr><th>Fragrance</th><th>Concentration</th><th>Gender</th><th>Price tier</th><th>Commonly compared to</th></tr>
${ids.map((f) => { const p = pairOf(f); return `<tr><td><a href="#${f.slug}">${esc(f.full)}</a></td><td>${esc(f.concentration || 'Not listed')}</td><td>${esc(f.gender)}</td><td>${esc(f.tier)}</td><td>${p ? esc(BY[p.with].full) : '—'}</td></tr>`; }).join('\n')}
</table></div>`;
}

// ---------- Page shell ----------
const NAV = [['/', 'Database'], ['/compare/', 'Compare'], ['/guides/', 'Latest'], ['/about/', 'About']];
const CF_TOKEN = (process.env.CF_BEACON_TOKEN || cfg.cfBeaconToken || '').trim();
function page({ title, desc, url, body, type = 'website', datePublished, wide = false, scripts = '', crumbs = null, product = null, image = null, faq = null, sources = [] }) {
  ({ body, faq, sources } = tidyNotes(body, faq, sources));
  const full = cfg.domain + url;
  const graph = [];
  if (faq && faq.length) graph.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
  if (type === 'article') {
    graph.push({ '@context': 'https://schema.org', '@type': 'Article', headline: title, description: desc, image: image ? cfg.domain + image : `${cfg.domain}/og-card.jpg`, datePublished, dateModified: datePublished, mainEntityOfPage: full, author: { '@type': 'Organization', name: cfg.siteName, url: cfg.domain }, publisher: { '@type': 'Organization', name: cfg.siteName, url: cfg.domain } });
    const faqs = [...String(body).matchAll(/<details><summary>([\s\S]*?)<\/summary><p>([\s\S]*?)<\/p><\/details>/g)].map((m) => ({ '@type': 'Question', name: m[1].replace(/<[^>]+>/g, ''), acceptedAnswer: { '@type': 'Answer', text: m[2].replace(/<[^>]+>/g, '') } }));
    if (faqs.length) graph.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faqs });
  }
  if (url === '/about/') graph.push({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: aboutFaq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) });
  if (url === '/') graph.push({ '@context': 'https://schema.org', '@type': 'Organization', name: cfg.siteName, url: cfg.domain + '/', logo: cfg.domain + '/apple-touch-icon.png' });
  if (url === '/') graph.push({ '@context': 'https://schema.org', '@type': 'WebSite', name: cfg.siteName, url: cfg.domain + '/', potentialAction: { '@type': 'SearchAction', target: `${cfg.domain}/database/?q={search_term_string}`, 'query-input': 'required name=search_term_string' } });
  if (crumbs) graph.push({ '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: crumbs.map(([n, u], k) => ({ '@type': 'ListItem', position: k + 1, name: n, item: cfg.domain + u })) });
  if (product) graph.push({ '@context': 'https://schema.org', '@type': 'Product', ...product, url: full });
  const ld = graph.map((g) => `<script type="application/ld+json">${JSON.stringify(g)}</script>`).join('\n');
  const og = image ? cfg.domain + image : cfg.domain + '/og-card.jpg';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#14222c">
<meta name="msvalidate.01" content="17C3F5AF0D4EA3C4416E544B33DB5272">
${cfg.googleVerification ? `<meta name="google-site-verification" content="${esc(cfg.googleVerification)}">` : ''}
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${full}">
<link rel="icon" href="/favicon.ico?v=9" sizes="48x48"><link rel="icon" href="/favicon.svg?v=9" type="image/svg+xml">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:type" content="${type}">
<meta property="og:url" content="${full}">
<meta property="og:site_name" content="${esc(cfg.siteName)}">
<meta property="og:image" content="${og}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${image ? esc(title) : esc(cfg.siteName) + " logo"}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(desc)}">
<meta name="twitter:image" content="${og}">
<link rel="apple-touch-icon" href="/apple-touch-icon.png?v=9">
<link rel="preload" href="/fonts/bodoni-moda-700.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/style.css">
${ld}
</head>
<body>
<header class="site"><div class="wrap">
  <a class="logo" href="/" aria-label="${esc(cfg.siteName)} home"><img class="logo-ico" src="/logo-icon.svg?v=1" alt="" width="52" height="52"><span class="logo-t">DUPES<span>BASE</span></span></a>
  <nav aria-label="Main">${NAV.map(([h, t]) => `<a href="${h}"${(h === '/' ? url === '/' : url.startsWith(h)) ? ' class="active" aria-current="page"' : ''}>${t}</a>`).join('')}</nav>
</div></header>
<main class="wrap${wide ? ' wide' : ''}">
${body}
</main>
<footer class="site"><div class="wrap">
  <p>${DISCLOSURE} Links to Perfumania, eCosmetics and Fragrance Outlet may also earn us a commission. Every purchase through our links helps keep the site running smoothly.</p>
  <p><a href="/affiliate-disclosure/">Affiliate Disclosure</a> · <a href="/privacy/">Privacy</a> · <a href="/about/">About</a> · <a href="mailto:${esc(cfg.contactEmail)}?subject=Suggest%20a%20dupe">Suggest a dupe</a> · <a href="mailto:${esc(cfg.contactEmail)}?subject=Report%20an%20issue">Report an issue</a> · © ${new Date().getFullYear()} ${esc(cfg.siteName)}</p>
  <p>Brand names and trademarks belong to their owners and are used only to identify products.</p>
</div></footer>
${scripts}
<script>(function(){var P={tq:'home','hh-q':'database','cmp-a':'compare','cmp-b':'compare'},T={},L={};function cnt(id){if(id==='tq')return document.querySelectorAll('#tiles .tile:not([hidden])').length;if(id==='hh-q'){var c=document.getElementById('hh-count'),m=c&&c.textContent.replace(/,/g,'').match(/\\d+/);return m?+m[0]:-1}var l=document.getElementById(id+'-list');return l?l.querySelectorAll('li').length:-1}function send(el){var v=(el.value||'').trim();if(v.length<2||L[el.id]===v.toLowerCase())return;L[el.id]=v.toLowerCase();var b=JSON.stringify({q:v,w:P[el.id],n:cnt(el.id)});try{navigator.sendBeacon('/api/search',new Blob([b],{type:'application/json'}))}catch(e){}}document.addEventListener('input',function(e){var el=e.target;if(!el||!P[el.id])return;clearTimeout(T[el.id]);T[el.id]=setTimeout(function(){send(el)},1500)});document.addEventListener('keydown',function(e){var el=e.target;if(e.key==='Enter'&&el&&P[el.id]){clearTimeout(T[el.id]);setTimeout(function(){send(el)},300)}})})();</script>
<script>(function(){function go(e){var a=e.target&&e.target.closest&&e.target.closest('a[href]');if(!a)return;var h=a.href,s=/(^|\\.)amazon\\.com\\/|link\\.amazon\\/|amzn\\.to\\//.test(h)?'amazon':/perfumania\\.com/.test(h)?'perfumania':/ecosmetics\\.com/.test(h)?'ecosmetics':/fragranceoutlet\\.com/.test(h)?'fragranceoutlet':/jomashop\\.com|anrdoezrs\\.net|jdoqocy\\.com|tkqlhce\\.com|dpbolvw\\.net|kqzyfj\\.com/.test(h)?'jomashop':'';if(!s)return;var i='';try{var u=new URL(h);i=u.searchParams.get('k')||u.searchParams.get('q')||decodeURIComponent(u.pathname.split('/').pop()||'')}catch(x){}if(!i)i=(a.getAttribute('aria-label')||a.textContent||'').trim();try{navigator.sendBeacon('/api/click',new Blob([JSON.stringify({s:s,p:location.pathname,i:i})],{type:'application/json'}))}catch(x){}}document.addEventListener('click',go,true);document.addEventListener('auxclick',function(e){if(e.button===1)go(e)},true)})();</script>
<script src="https://www.anrdoezrs.net/am/101926594/include/allCj/am.js"></script>
${CF_TOKEN ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${CF_TOKEN}"}'></script>` : ''}
</body>
</html>
`;
}

// ---------- Guides (posts) ----------
const posts = [];
const O = (n) => byName(n);
const alts = F.filter((f) => f.role === 'alternative');
const bestRep = (f) => Math.max(0, ...PAIRS.filter((p) => p.b === f.slug).map((p) => p.rep || 0));
const topAlts = (list, n) => list.filter((f) => bestRep(f) > 0).sort((x, y) => bestRep(y) - bestRep(x) || x.full.localeCompare(y.full)).slice(0, n);

// POST 1: pairs hub
{
  const slug = 'best-designer-fragrance-dupes-2026';
  const byOrig = {}; for (const p of PAIRS.filter((p) => p.hasNotes)) (byOrig[p.a] = byOrig[p.a] || []).push(p);
  const TOP4 = Object.values(byOrig).sort((x, y) => y.length - x.length).slice(0, 4).map((l) => l.sort((x, y) => (y.main || 0) - (x.main || 0))[0]);
  const title = 'Designer and Niche Fragrance Dupes: 4 Popular Pairs (2026)';
  const desc = 'Four well-known designer and niche fragrances and the alternatives people most often compare them to, with published notes, a notes-overlap score for each pair and Amazon links.';
  const body = `<article>
<span class="pill">DUPES · POPULAR PAIRS</span>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
<p class="lead">A "dupe" is a cheaper fragrance that people commonly compare to a pricier one. It is not the same perfume, and it will not smell identical on your skin. Here are four widely discussed pairs, each shown with published notes, a rough notes-overlap score and an Amazon link for both sides.</p>
<p>Short on time? Browse every pair in the <a href="/database/">Dupes Database</a> or run any two through <a href="/compare/">Compare</a>.</p>
<h2>The four pairs at a glance</h2>
${pairTable(TOP4)}
<h2>Pair by pair</h2>
${TOP4.map((p) => { const a = BY[p.a], b = BY[p.b]; return `<h3 class="pairh">${esc(a.full)} vs ${esc(b.full)}</h3>${productCard(a)}${productCard(b)}`; }).join('\n')}
<h2>How to shop for a dupe</h2>
<ul>
<li><b>Treat the notes as a starting point.</b> Two fragrances can share many notes and still smell different, because of the ratio of notes and the base materials.</li>
<li><b>Check the concentration and size.</b> EDT, EDP and parfum differ in strength, and sizes vary by listing.</li>
<li><b>Buy from Amazon or an authorized seller.</b> Counterfeits exist for popular originals, so a very low price on a designer bottle is a warning sign.</li>
<li><b>Start small if you can.</b> A sample or small size is a cheap way to find out whether it suits you.</li>
</ul>
${faqBlock([
  ['What is a fragrance dupe?', 'A dupe is a fragrance that people commonly compare to a more expensive one because they share some notes or a similar style. It is a different product from a different brand, not a copy of the original bottle.'],
  ['What does the notes overlap percentage mean?', 'It compares the published note lists of two fragrances and shows how much they share. It is a rough guide only and does not measure how similar the two smell.'],
  ['Are dupes the same as counterfeits?', 'No. A counterfeit pretends to be the original brand. The alternatives listed here are sold under their own brand names. Our buttons go to Amazon, and you should check the seller and the listing.'],
  ['Will a dupe smell exactly like the original?', 'Probably not exactly. Fragrances change from person to person and from batch to batch. Use our notes and the community comparisons as a guide.']
])}
${sourcesFor(TOP4.flatMap((p) => [BY[p.a], BY[p.b]]))}
${disclosureBox}
</article>`;
  posts.push({ slug, title, desc, body, blurb: 'Four popular designer and niche fragrances next to the alternatives people compare them to, with published notes and links.', kicker: 'POPULAR PAIRS', hero: F.find((f) => f.slug.includes('armaf')) });
}

// POST 2: under $50
{
  const list = topAlts(F.filter((f) => f.role === 'alternative' && f.tier === 'Under $50'), 25);
  const slug = 'best-fragrance-dupes-under-50-2026';
  const title = `Best Fragrance Dupes Under $50: ${list.length} Picks for 2026`;
  const desc = 'Affordable fragrance alternatives to popular designer and niche scents, typically priced under $50, with published notes and Amazon links.';
  const body = `<article>
<span class="pill">UNDER $50 · BUDGET</span>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
<p class="lead">You do not need to spend $300 to wear something that smells rich. These ${list.length} fragrances are typically priced under $50, and each button goes to Amazon. For each one we show the published notes and, where one exists, the pricier original it is commonly compared to.</p>
<h2>The ${list.length} at a glance</h2>
${listTable(list)}
<h2>The picks</h2>
${list.map((f, i) => productCard(f, i + 1)).join('\n')}
<h2>Before you buy</h2>
<ul>
<li><b>Prices move.</b> The tier shown is approximate and based on typical pricing, so use the Amazon button for the live price.</li>
<li><b>Check the size.</b> Listings vary between sizes and sellers.</li>
<li><b>Look at the seller.</b> Buy from the brand's own storefront or Amazon itself where possible.</li>
</ul>
${faqBlock([
  ['What is the best cheap fragrance?', 'It depends on the style you like. Browse by gender and notes in the <a href="/database/">Dupes Database</a> and compare two picks in <a href="/compare/">Compare</a>.'],
  ['Are cheap fragrances worse?', 'Not necessarily. Price reflects brand, marketing and ingredients, but how a fragrance smells and lasts on you is personal. We have not tested these ourselves.'],
  ['Which of these are for women?', 'In this list, Lattafa Yara is the one listed for women. Others are listed for men or as unisex. Gender labels are marketing, so wear what you like.']
])}
${sourcesFor(list)}
${disclosureBox}
</article>`;
  posts.push({ slug, title, desc, body, blurb: 'Affordable alternatives with Amazon links, published notes and the originals they are compared to.', kicker: 'UNDER $50' });
}

// POST 3: winter
{
  const list = topAlts(F.filter((f) => f.season.includes('Winter') && f.role === 'alternative'), 20);
  const slug = 'best-winter-fragrance-dupes-2026';
  const title = 'Best Warm Winter Fragrance Dupes for 2026';
  const desc = 'Warm, sweet and spicy fragrances for fall and winter, with affordable alternatives to popular niche scents, published notes and Amazon links.';
  const body = `<article>
<span class="pill">WINTER · WARM SCENTS</span>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
<p class="lead">Cold weather suits warm, sweet and spicy fragrances. These picks list accords such as vanilla, amber, cinnamon and spice, which is why we file them under fall and winter. That season label is our own editorial read of the published accords, not a test result.</p>
<h2>At a glance</h2>
${listTable(list)}
<h2>The picks</h2>
${list.map((f, i) => productCard(f, i + 1)).join('\n')}
<h2>Want the original too?</h2>
<p>Where a pick is commonly compared to a pricier fragrance, the original is shown in the notes above and in the <a href="/database/?role=Original" rel="nofollow">database</a>. You can also use <a href="/compare/">Compare</a> to line the two up.</p>
${faqBlock([
  ['What makes a fragrance a winter fragrance?', 'Warm notes such as vanilla, amber, cinnamon and spice are usually described as cold-weather scents. This is a general rule of thumb, not a hard line.'],
  ['Can I wear these in summer?', 'You can wear any fragrance any time, but heavy sweet and spicy scents can feel strong in heat. Use fewer sprays.'],
  ['Where do the seasons come from?', 'The season label is our editorial read of each fragrance\'s published accords. We have not tested these fragrances.']
])}
${sourcesFor(list)}
${disclosureBox}
</article>`;
  posts.push({ slug, title, desc, body, blurb: 'Warm vanilla, amber and spice fragrances for fall and winter, with published notes and Amazon links.', kicker: 'WINTER' });
}

// POST: 10 winter clones for men (owner's own picks, written in his voice)
{
  const slug = 'best-winter-fragrance-dupes-for-men-2026';
  const title = '10 Best Winter Fragrance Dupes for Men (2026): The Clones I Wear When It Gets Cold';
  const desc = 'My 10 favorite winter clones and dupes for men, ranked, with what each one smells like, what it is inspired by, my score and how long it lasts on me. Khamrah Qahwa, Liam Grey, Amber Empire, Muharib and more.';
  const O = (n) => F.find((f) => f.full === n);
  const L = (name, label) => { const f = O(name); return f ? `<a href="/fragrance/${f.slug}/">${esc(label || f.full)}</a>` : esc(label || name); };
  const C = (orig, clone, label) => { const o = O(orig), a = O(clone); return o && a && (a.origs || []).some((x) => x.with === o.slug) ? `<a href="/compare/${pairSlug(o, a)}/">${esc(label || 'See the side-by-side comparison')}</a>` : ''; };
  const px = (name) => { const f = O(name); return f && f.price ? ` Price on our site: about ${priceTxt(f.price)}${f.price.size ? ` (${esc(f.price.size)})` : ""}.` : ''; };
  const picks = [
    { n: 10, h: 'Lattafa Khamrah Qahwa', db: 'Lattafa Khamrah Qahwa', short: 'Kilian Angels\u2019 Share (75% similar)', insp: 'Kilian Angels’ Share', origName: 'Kilian Angels\' Share', score: '7.5/10', last: '8 hours', tag: 'Warm gourmand dupe',
      text: 'Warm cinnamon, sweet dates, praline and vanilla, with a roasted coffee accord that gives it a darker character than the original Khamrah. It’s rich, cozy and sweet, but the coffee adds a bitterness that balances all that sugar. This is my pick for cold evenings.' },
    { n: 9, h: 'French Avenue After Effect', db: 'French Avenue After Effect', insp: 'Initio Side Effect', origName: 'Initio Side Effect', score: '7.5/10', last: '7 hours', tag: 'Sweet boozy tobacco',
      text: 'Sweet, spicy and sensual without smelling juvenile. After Effect has a warm, boozy feel with tobacco, vanilla and resinous depth. It’s rich, seductive and bold. The sweetness is big, but there’s enough spice and darkness to keep it interesting. For me this is an evening fragrance, really good for dates and nights out.' },
    { n: 8, h: 'French Avenue Spectre Ghost', db: 'French Avenue Spectre Ghost', insp: 'Nishane Ani', origName: 'Nishane Ani', score: '8/10', last: '10 hours', tag: 'Spicy vanilla',
      text: 'A great mix of bright spices and a rich, creamy vanilla base. The opening has plenty of ginger and cardamom, so it almost sparkles before the warmer woods and vanilla take over. I love that it isn’t just another straight sweet vanilla. It has character and enough freshness to make it more versatile than you’d expect.' },
    { n: 7, h: 'French Avenue Royal Blend Vintage', db: 'French Avenue Royal Blend Vintage', insp: 'By Kilian Old Fashioned', origName: 'Kilian Old Fashioned', score: '8/10', last: '6 hours', tag: 'Boozy whiskey cocktail',
      text: 'A hidden gem in my opinion. Rich, boozy, fruity and perfect for cold weather. To me it’s a photorealistic Old Fashioned, and as a whiskey lover this one has my heart. It has a dark sweetness with warm woods, spice and a tobacco-like depth. It’s indulgent without turning into a straight-up dessert. Think a drink by the fireplace on a cold night.' },
    { n: 6, h: 'Lattafa Musamam Black Intense', db: 'Lattafa Musamam Black Intense', short: 'Bvlgari Le Gemme Tygar (85% similar)', insp: 'Bvlgari Le Gemme Tygar', origName: 'Bvlgari Le Gemme Tygar', score: '8.2/10', last: '9 hours', tag: 'Dark spicy woods',
      text: 'This one can be challenging, but to me it’s a masterpiece. It’s unusual: dark, spicy woods with a creamy undertone and a subtle cocoa-like warmth. There’s a contrast between freshness and darkness that makes it hard to put in a box. Modern, mysterious and smells a lot more expensive than it costs. A great alternative if you’re tired of vanilla-heavy winter scents. It’s not higher on my list because it’s just not as wearable as the others.' },
    { n: 5, h: 'Lattafa Liam Grey', db: 'Lattafa Liam Grey', insp: 'BDK Gris Charnel', origName: 'BDK Parfums Gris Charnel', score: '8.5/10', last: '12 hours', tag: 'Tea, iris and creamy woods',
      text: 'This one should get more love. It’s one of my favorite profiles for everyday wear, comforting and elegant. Aromatic tea, warm cardamom, soft iris and creamy woods make something really smooth and inviting. Lightly sweet, a little powdery and well balanced. Sophisticated enough for the office, relaxed enough for the weekend, and lovely on a cool autumn day.' },
    { n: 4, h: 'Armaf Rugir', db: 'Armaf Rugir', insp: 'Parfums de Marly Layton', origName: 'Parfums de Marly Layton', score: '8.5/10', last: '10 hours', tag: 'Compliment magnet',
      text: 'The most complimented fragrance on this whole list. I get compliments almost every time I wear it. Rugir mixes fresh aromatic spices with a warm, creamy, woody sweetness. The opening is slightly cooling, then it dries down to a smooth vanilla and woods. It captures that unmistakable Layton character and stays easy to wear. If you want warmth and personality without going too dark or heavy, start here. It’s a daily wear, and office-safe in my opinion.' },
    { n: 3, h: 'Rayhaan Terra', db: 'Rayhaan Terra', insp: 'Amouage Outlands', origName: 'Amouage Outlands', score: '9.5/10', last: '12 hours', tag: 'Bold and resinous',
      text: 'One of the more complex and adventurous ones here. Terra opens with strong spices, incense and aromatic freshness, then gets warmer, smoother and a little sweet. There’s a dark, resinous quality that gives it real depth. It’s definitely not a typical crowd-pleasing vanilla, and probably not a safe blind buy. But if you like bold, sophisticated scents, there’s a lot to enjoy.' },
    { n: 2, h: 'French Avenue Amber Empire', db: 'French Avenue Amber Empire', insp: 'Clive Christian Blonde Amber', origName: 'Clive Christian Blonde Amber', score: '10/10', last: '10 hours', tag: 'Deep luxurious amber',
      text: 'This one is for lovers of deep, luxurious amber. Warm, resinous, creamy and a little boozy, with dried-fruit sweetness and lots of spice. It feels opulent but refined, not overly sweet. It really shines in the cold, especially when you want something rich and sophisticated. For me it’s an impressive take on a ridiculously expensive fragrance.' },
    { n: 1, h: 'Maison Asrar Muharib', db: 'Maison Asrar Muharib', insp: 'Xerjoff Naxos', origName: 'Xerjoff Naxos', score: '10/10', last: '10 hours', tag: 'Honeyed tobacco',
      text: 'My current favorite winter clone, although my top 3 swap places a lot. It’s a beautiful take on the Naxos DNA: honeyed tobacco, warm spices and aromatic freshness. What I like most about Muharib is the darker, tobacco-forward character. Rich and comforting without getting too sweet, with an elegant, mature feel that works for a winter evening or a smart office day. If you’re into tobacco, get this.' }
  ];
  const card = (p) => {
    const f = p.db ? O(p.db) : null;
    const hl = f ? L(p.db, p.h) : esc(p.h);
    const cmp = p.db && p.origName ? C(p.origName, p.db) : '';
    const orig = p.origName && O(p.origName) ? L(p.origName, p.insp) : esc(p.insp);
    return `<section class="dv-panel" id="pick-${p.n}"><h2>${p.n}. ${esc(p.h)} <small>(${esc(p.tag)})</small></h2>
<div class="pick-photos">${f ? pic(f) : ''}${O(p.origName) ? pic(O(p.origName)) : ''}</div>
<p><b>Inspired by:</b> ${orig}</p>
<p>${esc(p.text)}</p>
<p><b>My score:</b> ${esc(p.score)} &nbsp;|&nbsp; <b>How long it lasts on me:</b> ${esc(p.last)}</p>
${f ? `<p>${hl} is in the database.${px(p.db)} ${cmp}</p>` : ''}
</section>`;
  };
  const rows = picks.slice().reverse().map((p) => `<tr><td>${p.n}</td><td>${esc(p.h)}</td><td>${esc(p.short || p.insp)}</td><td>${esc(p.score)}</td><td>${esc(p.last)}</td></tr>`).join('');
  const body = `<article>
<span class="pill">WINTER · FOR MEN</span>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
<p class="lead">Winter is when fragrance gets fun for me. Cold air asks for something warm: spice, amber, tobacco, vanilla, a little booze. You don’t need to spend $300 to get there. These are my 10 favorite winter fragrance dupes and clones for men, ranked from 10 down to 1, with what each one smells like and which expensive fragrance it’s inspired by.</p>
<p>A quick note before the list. Everything below is my own opinion. The scores and the longevity numbers are how each one wears on me, and your skin, your climate and the number of sprays will change that. A clone is also its own fragrance. It’s inspired by the original, and it won’t smell identical.</p>
<h2>The 10 best winter clones for men at a glance</h2>
<div class="tbl-wrap"><table class="cmp-table"><caption>My winter clone ranking</caption><thead><tr><th>#</th><th>Clone</th><th>Inspired by</th><th>My score</th><th>Lasts on me</th></tr></thead><tbody>${rows}</tbody></table></div>
<p>Short on time? My top three are <a href="#pick-1">Maison Asrar Muharib</a> if you like tobacco, <a href="#pick-2">French Avenue Amber Empire</a> if you like deep amber, and <a href="#pick-3">Rayhaan Terra</a> if you like bold, resinous scents. For an easy everyday choice, go with <a href="#pick-4">Armaf Rugir</a> or <a href="#pick-5">Lattafa Liam Grey</a>.</p>
<h2>My top 10 winter fragrance dupes, from 10 to 1</h2>
${picks.map(card).join('\n')}
<h2>How to wear winter clones</h2>
<p>Cold air mutes fragrance, so these can take a little more than you’d use in summer. Start with 3 to 4 sprays and go up from there, and spray on clothes as well as skin if you want it to last. For the sweetest picks, like After Effect and Khamrah Qahwa, I stick to evenings. For Liam Grey, Rugir and Muharib, the office is fine.</p>
<p>Want to look up an original and its clones? Use the <a href="/database/?role=Original" rel="nofollow">database</a>, or line two fragrances up in <a href="/compare/">Compare</a>. If you’re after more, see our <a href="/best-winter-fragrance-dupes-2026/">warm winter dupes guide</a> and the <a href="/best-fragrance-dupes-under-50-2026/">best dupes under $50</a>.</p>
${faqBlock([
  ['What are the best winter fragrance dupes for men?', 'My top picks are Maison Asrar Muharib (a Xerjoff Naxos take), French Avenue Amber Empire (inspired by Clive Christian Blonde Amber), Rayhaan Terra (inspired by Amouage Outlands), Armaf Rugir (inspired by Parfums de Marly Layton) and Lattafa Liam Grey (inspired by BDK Gris Charnel).'],
  ['What is the best Xerjoff Naxos dupe?', 'For me it is Maison Asrar Muharib. It’s honeyed tobacco, warm spices and aromatic freshness. It is a different fragrance from Naxos, so treat this as my personal pick.'],
  ['Is Armaf Rugir a good Layton alternative?', 'In my opinion yes. It has the same kind of fresh spice and creamy, woody vanilla, and I get more compliments in Rugir than in any other fragrance on this list.'],
  ['Are clones as good as the originals?', 'They are not the same fragrance, and they usually don’t smell identical. For a fraction of the price they can come close in feel which is why I wear them.'],
  ['Which winter clone is safest for the office?', 'Lattafa Liam Grey and Armaf Rugir. Both are easy, comforting and not too loud.'],
  ['Which one is the best for a date night?', 'French Avenue After Effect. It’s sweet, boozy and sensual, and it works best in the evening.']
])}
${disclosureBox}
</article>`;
  posts.push({ slug, title, desc, body, blurb: 'My 10 favorite winter clones for men, ranked, with the original each one is inspired by, my score and how long it lasts on me.', kicker: 'WINTER · MEN' });
}

// SERIES: Attack of the Clones (deathmatch rankings, worst to best of the top clones)
const AOTC = [];
const aotcPost = ({ slug, title, orig, short, n = 10, intro, at, perf: perf0 = {}, perfNote = '', only = null }) => {
  if (at && Date.parse(at) > (process.env.BUILD_NOW ? Date.parse(process.env.BUILD_NOW) : Date.now())) return;
  const o0 = F.find((f) => f.full === orig); if (!o0) throw new Error('aotc: unknown ' + orig);
  const o = short ? { ...o0, name: short } : o0;
  const list = (o.pairs || []).filter((p) => p.rep != null && (!only || only.includes(BY[p.with].full))).slice(0, n).map((p) => ({ p, f: BY[p.with] }));
  const N = list.length;
  const perf = { ...perf0 };
  for (const { f } of list) if (!perf[f.full] && (f.projection || f.longevity)) perf[f.full] = [f.projection || 'Not rated yet', f.longevity || 'Not rated yet', f.perfSource || ''];
  const oNotes = new Set(o.nk);
  const entry = ({ p, f }, i) => {
    const rank = i + 1;
    const shared = [...new Set(f.allNotes)].filter((x) => oNotes.has(norm(x)));
    const lead = (f.top.length ? f.top : f.flat).slice(0, 3);
    const notesLine = lead.length ? `Opens with ${esc(lead.join(', ').replace(/, ([^,]*)$/, ' and $1'))}.` : 'Notes not listed yet.';
    const sharedLine = shared.length ? ` Shares ${shared.length} of ${esc(o.name)}'s published notes: ${esc(shared.slice(0, 5).join(', '))}${shared.length > 5 ? ' and more' : ''}.` : '';
    const tag = rank === 1 ? 'WINNER' : rank <= 3 ? 'PODIUM' : rank === N ? 'FIRST OUT' : '';
    return `<section class="dv-panel aotc-card" id="rank-${rank}"><div class="aotc-rank">#${rank}${tag ? `<small>${tag}</small>` : ''}</div><div class="aotc-img">${pic(f)}</div><div class="aotc-main"><h2><a href="/fragrance/${f.slug}/">${esc(f.full)}</a></h2><div class="aotc-bar"><span style="width:${p.main}%"></span></div><p class="aotc-pct"><b>${p.main}%</b> closeness to ${esc(o.name)}</p><p>${notesLine}${sharedLine} ${f.tier && f.tier !== 'Not rated' ? `Price tier: ${esc(f.tier)}.` : ''}</p>${perf[f.full] ? `<div class="aotc-perf"><span><small>Projection</small>${esc(perf[f.full][0])}</span><span><small>Longevity (how long it lasts)</small>${esc(perf[f.full][1])}</span></div>${perf[f.full][2] ? `<p class="hh-note">Wear figures as described by ${esc(perf[f.full][2])}.</p>` : ''}` : ''}<p class="aotc-links"><a href="/fragrance/${f.slug}/">Full notes</a> · <a href="/compare/${pairSlug(o, f)}/">Compare with ${esc(o.name)}</a></p></div></section>`;
  };
  list.forEach(({ p, f }, i) => { (f.aotc = f.aotc || []).push({ rank: i + 1, N, slug, title, orig: o, pct: p.main }); });
  (o0.aotcOrig = o0.aotcOrig || []).push({ N, slug, title });
  const cards = list.map(entry).reverse().join('\n');
  const desc = `Attack of the Clones: the top ${N} ${o.full} dupes ranked from worst to best, from #${N} down to the #1 closest clone, with closeness percentages and links.`;
  const body = `<article class="aotc">
<a class="pill pill-link" href="/attack-of-the-clones/" title="See every Attack of the Clones deathmatch">ATTACK OF THE CLONES</a>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
${intro}
<div class="aotc-hero"><div>${pic(o)}</div><div><b>The original</b><br><a href="/fragrance/${o.slug}/">${esc(o.full)}</a>${o.tier ? `<br><span class="meta">${esc(o.tier)}</span>` : ''}</div></div>
<h2 class="aotc-h">The deathmatch: #${N} to #1</h2>
${cards}
<h2>The final standings</h2>
<div class="tbl-wrap"><table class="cmp-table"><thead><tr><th>Rank</th><th>Clone</th><th>Closeness</th>${Object.keys(perf).length ? '<th>Projection</th><th>Longevity</th>' : ''}</tr></thead><tbody>${list.map(({ p, f }, i) => `<tr><td>#${i + 1}</td><td><a href="/fragrance/${f.slug}/">${esc(f.full)}</a></td><td>${p.main}%</td>${Object.keys(perf).length ? `<td>${esc((perf[f.full] || ['Not rated yet'])[0].replace(/ \(.*$/, ''))}</td><td>${esc((perf[f.full] || ['', 'Not rated yet'])[1])}</td>` : ''}</tr>`).join('')}</tbody></table></div>
${perfNote}<p class="hh-note">Closeness percentages are the match scores listed on DupesBase, from supplied rankings and clone lists. We have not lab tested these fragrances, and every clone is its own fragrance, so it won't smell identical to the original on your skin.</p>
<p class="aotc-more"><a class="btn" href="/attack-of-the-clones/">See other Attack of the Clones here →</a></p>
${disclosureBox}
</article>`;
  const post = { slug, title, desc, body, blurb: `The top ${N} ${o.name} clones fight it out, ranked worst to best with closeness percentages.`, kicker: 'ATTACK OF THE CLONES', hero: o, at, series: 'aotc' };
  AOTC.push(post); posts.push(post);
};
aotcPost({
  slug: 'attack-of-the-clones-louis-vuitton-imagination-dupe-deathmatch',
  title: 'Attack of the Clones: Louis Vuitton Imagination Dupe Deathmatch',
  orig: 'Louis Vuitton Imagination',
  n: 13,
  only: ["Arabiyat Prestige Marwa", "Mykonos Inception", "Ibraheem Al Qurashi French Tobacco", "Arabiyat Prestige Marwa Extrait", "Rasasi Hawas Kobra", "Jo Milano Game of Spades Full House", "Zimaya Mazaaj Infused", "Khadlaj Karus Blu Spice", "Paris Corner North Stag Expressions III Trois", "Ard Al Zaafaran Saheb Intense", "Junaid Perfumes Sanaya", "Bujairami Hectic", "Zara Sunrise on the Red Sand Dunes"],
  at: '2026-12-16T17:00:00Z',
  perf: {
    "Arabiyat Prestige Marwa": ["Moderate (arms-length for 1.5\u20132 hrs)", "7\u20138.5 hours"],
    "Mykonos Inception": ["Moderate-Strong (2\u20132.5 hrs)", "8.5\u201310 hours"],
    "Ibraheem Al Qurashi French Tobacco": ["Strong (2.5\u20133 hrs)", "9\u201311 hours"],
    "Arabiyat Prestige Marwa Extrait": ["Strong (2.5\u20133 hrs)", "9\u201310.5 hours"],
    "Rasasi Hawas Kobra": ["Strong / Loud (2.5\u20133 hrs)", "9\u201311 hours"],
    "Jo Milano Game of Spades Full House": ["Light-Moderate (1\u20131.5 hrs)", "5.5\u20137 hours"],
    "Zimaya Mazaaj Infused": ["Moderate (1.5\u20132 hrs)", "6.5\u20138 hours"],
    "Khadlaj Karus Blu Spice": ["Moderate (1.5\u20132 hrs)", "6\u20138 hours"],
    "Paris Corner North Stag Expressions III Trois": ["Moderate (1.5\u20132 hrs)", "6.5\u20138 hours"],
    "Ard Al Zaafaran Saheb Intense": ["Light-Moderate (1\u20131.5 hrs)", "6\u20137.5 hours"],
    "Junaid Perfumes Sanaya": ["Moderate-Strong (2\u20132.5 hrs)", "8\u20139.5 hours"],
    "Bujairami Hectic": ["Moderate-Strong (2\u20132.5 hrs)", "8\u20139.5 hours"],
    "Zara Sunrise on the Red Sand Dunes": ["Light-Moderate (1\u20131.5 hrs)", "4.5\u20136 hours"]
  },
  perfNote: `<p class="hh-note">Projection and longevity are wear estimates supplied to DupesBase by the site owner, not lab measurements. Projection is how far the scent reaches and for how long; longevity is how many hours it lasts on skin. Your skin, climate and how many sprays you use will change both.</p>`,
  intro: `<p class="lead">Welcome to Attack of the Clones, where the cheap copies of famous fragrances fight it out and only one walks away with the crown. First up is Louis Vuitton Imagination, the bright citrus, tea and ginger scent with a luxury price tag and more clones chasing it than almost anything else right now.</p>
<p>We took the 13 closest Imagination clones in our database and ranked them from worst to best. It starts at #13, the first one knocked out, and counts down to the #1 clone that gets closest to the real thing. Every name links to its full page with notes, and every entry shows its closeness percentage so you can see how tight the fight really was.</p>`
});
{
  const ap = path.join(root, 'data', 'aotc.json');
  const AOTC_PLAN = fs.existsSync(ap) ? JSON.parse(fs.readFileSync(ap, 'utf8')) : [];
  const PN = '<p class="hh-note">Projection and longevity are wear estimates supplied to DupesBase by the site owner unless a card names another source. They are not lab measurements, and your skin, climate and number of sprays will change them.</p>';
  for (const a of AOTC_PLAN) aotcPost({ ...a, intro: a.intro.map((x, i) => `<p${i ? '' : ' class="lead"'}>${x}</p>`).join('\n'), perfNote: PN });
}
// POST: 10 winter clones for women (owner's own picks, written in his voice)
{
  const slug = 'best-winter-fragrance-dupes-for-women-2026';
  const title = '10 Best Winter Fragrance Dupes for Women (2026): Accurate Clones to Buy Right Now';
  const desc = 'My 10 favorite winter clones and dupes for women, ranked, with the main notes, when to wear each one, how long it lasts and the designer fragrance it is inspired by. Libre, Delina, Good Girl, Bianco Latte and more.';
  const O = (n) => F.find((f) => f.full === n);
  const L = (name, label) => { const f = O(name); return f ? `<a href="/fragrance/${f.slug}/">${esc(label || f.full)}</a>` : esc(label || name); };
  const C = (orig, clone, label) => { const o = O(orig), a = O(clone); return o && a && (a.origs || []).some((x) => x.with === o.slug) ? `<a href="/compare/${pairSlug(o, a)}/">${esc(label || 'See the side-by-side comparison')}</a>` : ''; };
  const px = (name) => { const f = O(name); return f && f.price ? ` Price on our site: about ${priceTxt(f.price)}${f.price.size ? ` (${esc(f.price.size)})` : ""}.` : ''; };
  const picks = [
    { n: 10, h: 'Khadlaj Panache Angel Dust', db: 'Khadlaj Panache Angel Dust', insp: 'Yves Saint Laurent Libre Vanille Couture', origName: 'Yves Saint Laurent Libre Vanille Couture', hrs: 8, tag: 'Lavender and vanilla', when: 'cozy evenings',
      text: 'Fresh lavender on top of warm vanilla. It’s sweet and elegant, and it’s exactly what I want for a cozy evening in the cold. If you like the Libre Vanille Couture style, this is a cheap way to get there.' },
    { n: 9, h: 'Dulzura by Paris Corner', db: 'Paris Corner Dulzura', insp: 'Serge Lutens L’Eau', origName: 'Serge Lutens L\'Eau', hrs: 8, tag: 'Cotton candy and caramel', when: 'fall days',
      text: 'Sweet cotton candy with warm caramel. It’s playful and delicious, and it’s the one on this list that smells the most like a treat. Great for fall days and the first cold weeks.' },
    { n: 8, h: 'Armaf Mystique', db: 'Armaf Mystique', insp: 'Lancôme La Nuit Trésor', origName: 'Lancôme La Nuit Trésor', hrs: 9, tag: 'Dark berries and praline', when: 'romantic evenings',
      text: 'Dark berries and sweet praline. Deep and seductive, the kind of scent I’d pick for a romantic evening. It’s a take on La Nuit Trésor at a fraction of the price.' },
    { n: 7, h: 'Lattafa Her Confession', db: 'Lattafa Her Confession', insp: 'Liquides Imaginaires Blanche Bête', origName: 'Liquides Imaginaires Blanche Bête', hrs: 10, tag: 'Creamy coconut and vanilla', when: 'date nights',
      text: 'Creamy coconut and warm vanilla. Soft, milky and easy to love, and it’s a good date night pick. If you want a cozy skin-scent feel in winter, start here.' },
    { n: 6, h: 'Armaf Club de Nuit Lionheart Woman', db: 'Armaf Club De Nuit Lionheart Woman', insp: 'Burberry Goddess', origName: 'Burberry Goddess', hrs: 8, tag: 'Vanilla and lavender', when: 'everyday wear',
      text: 'Sweet vanilla with fresh lavender. Warm and comforting, and it’s the one I’d call the easiest for everyday wear. It’s a take on Burberry Goddess.' },
    { n: 5, h: 'Lattafa Yara Elixir', db: 'Lattafa Yara Elixir', insp: 'Kayali Yum Boujee Marshmallow 81', origName: 'Kayali Yum Boujee Marshmallow 81', hrs: 8, tag: 'Marshmallow and strawberry', when: 'cozy nights',
      text: 'Fluffy marshmallow and sweet strawberry. Sweet and fluffy is the whole point here. It’s a cozy night fragrance inspired by Kayali’s Yum Boujee Marshmallow 81.' },
    { n: 4, h: 'Lattafa Khamrah (for women)', db: 'Lattafa Khamrah', insp: 'Carolina Herrera Good Girl', origName: 'Carolina Herrera Good Girl', hrs: 9, tag: 'Almond and coffee', when: 'evening wear',
      text: 'Sweet almond and warm coffee. Rich and seductive, and it’s built for evenings. I’m comparing it to Good Girl here, so treat that as my take on the vibe rather than a one to one match.' },
    { n: 3, h: 'Armaf Club de Nuit White Imperiale', db: 'Armaf Club De Nuit White Imperiale', insp: 'Parfums de Marly Delina Exclusif', origName: 'Parfums de Marly Delina Exclusif', hrs: 10, tag: 'Vanilla and Turkish rose', when: 'special occasions',
      text: 'Creamy vanilla and sweet Turkish rose. Sweet and royal, and it’s my pick for special occasions. If you’ve wanted Delina Exclusif but not the price, look here.' },
    { n: 2, h: 'Lattafa Tharwah Gold', db: 'Lattafa Tharwah Gold', insp: 'Yves Saint Laurent Libre Intense', origName: 'Yves Saint Laurent Libre Intense', hrs: 10, tag: 'Vanilla and lavender', when: 'cold evenings',
      text: 'Warm vanilla and sweet lavender. Rich and elegant, and a really good cold evening scent. It’s inspired by Libre Intense.' },
    { n: 1, h: 'Lattafa Eclair', db: 'Lattafa Eclair', insp: 'Giardini di Toscana Bianco Latte', origName: 'Giardini di Toscana Bianco Latte', hrs: 12, tag: 'Caramel and vanilla', when: 'cozy winter days',
      text: 'Rich caramel and warm vanilla. Delicious, creamy and made for cozy winter days, and it has the longest wear time on this list. It’s inspired by Bianco Latte.' }
  ];
  const card = (p) => {
    const f = O(p.db);
    const cmp = C(p.origName, p.db);
    const orig = O(p.origName) ? L(p.origName, p.insp) : esc(p.insp);
    return `<section class="dv-panel" id="pick-${p.n}"><h2>${p.n}. ${esc(p.h)} <small>(${esc(p.tag)})</small></h2>
<div class="pick-photos">${f ? pic(f) : ''}${O(p.origName) ? pic(O(p.origName)) : ''}</div>
<p><b>Inspired by:</b> ${orig}</p>
<p>${esc(p.text)}</p>
<p><b>Best for:</b> ${esc(p.when)} &nbsp;|&nbsp; <b>Lasts about:</b> ${p.hrs} hours</p>
${f ? `<p>${L(p.db, p.h)} is in the database.${px(p.db)} ${cmp}</p>` : ''}
</section>`;
  };
  const rows = picks.slice().reverse().map((p) => `<tr><td>${p.n}</td><td>${esc(p.h)}</td><td>${esc(p.insp)}</td><td>${esc(p.when)}</td><td>${p.hrs} hrs</td></tr>`).join('');
  const body = `<article>
<span class="pill">WINTER · FOR WOMEN</span>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
<p class="lead">Winter is made for sweet, warm, cozy fragrances: vanilla, caramel, coconut, almond, a little coffee. You don’t need to spend $200 or more on the designer versions. These are my 10 favorite winter fragrance clones and dupes for women, ranked from 10 down to 1, with the main notes, when I’d wear each one and which designer or niche fragrance it’s inspired by.</p>
<p>A quick note first. These are my picks, and the longevity numbers are rough, so your skin, your climate and the number of sprays will change them. A clone is also its own fragrance. It’s inspired by the original, and it won’t smell identical. We haven’t lab tested any of them.</p>
<h2>The 10 best winter clones for women at a glance</h2>
<div class="tbl-wrap"><table class="cmp-table"><caption>My winter clone ranking for women</caption><thead><tr><th>#</th><th>Clone</th><th>Inspired by</th><th>Best for</th><th>Lasts about</th></tr></thead><tbody>${rows}</tbody></table></div>
<p>Short on time? Start with <a href="#pick-1">Lattafa Eclair</a> if you want caramel and vanilla that lasts, <a href="#pick-3">Club de Nuit White Imperiale</a> if you want a Delina Exclusif style, and <a href="#pick-6">Club de Nuit Lionheart Woman</a> if you want something easy for every day.</p>
<h2>My top 10 winter fragrance dupes for women, from 10 to 1</h2>
${picks.map(card).join('\n')}
<h2>How to wear sweet winter clones</h2>
<p>Cold air mutes fragrance, so you can use a little more than in summer. Start with 3 to 4 sprays, and spray on clothes as well as skin if you want it to last. The sweetest ones, like Dulzura and Yara Elixir, are best in the evening or on cozy days. Lionheart Woman and Tharwah Gold are the easier picks for work.</p>
<p>Want to look up an original and its clones? Use the <a href="/database/?role=Original" rel="nofollow">database</a>, or line two fragrances up in <a href="/compare/">Compare</a>. For more, see our <a href="/best-winter-fragrance-dupes-for-men-2026/">winter clones for men</a>, the <a href="/best-winter-fragrance-dupes-2026/">warm winter dupes guide</a> and the <a href="/best-fragrance-dupes-under-50-2026/">best dupes under $50</a>.</p>
${faqBlock([
  ['What are the best winter fragrance dupes for women?', 'My top picks are Lattafa Eclair (inspired by Bianco Latte), Lattafa Tharwah Gold (inspired by Libre Intense), Armaf Club de Nuit White Imperiale (inspired by Delina Exclusif), Lattafa Khamrah (compared here to Good Girl) and Armaf Club de Nuit Lionheart Woman (inspired by Burberry Goddess).'],
  ['What is the best Delina Exclusif dupe?', 'In my picks it is Armaf Club de Nuit White Imperiale, with creamy vanilla and sweet Turkish rose. It is its own fragrance, so treat it as a similar style rather than an exact copy.'],
  ['What is a good Libre Intense dupe?', 'Lattafa Tharwah Gold. It has warm vanilla and sweet lavender and it works well on cold evenings.'],
  ['Which winter clone lasts the longest?', 'Lattafa Eclair, at about 12 hours in my estimate. Longevity depends on your skin and how many sprays you use.'],
  ['Are clones as good as the originals?', 'They are not the same fragrance and usually don’t smell identical. For a fraction of the price they can get close in feel, which is why I like them.'],
  ['Which one is best for a date night?', 'Lattafa Her Confession. It’s creamy coconut and warm vanilla, soft and milky, and it lasts about 10 hours.']
])}
${disclosureBox}
</article>`;
  posts.push({ slug, title, desc, body, blurb: 'My 10 favorite winter clones for women, ranked, with the main notes, when to wear each one and the designer fragrance it is inspired by.', kicker: 'WINTER · WOMEN' });
}

// POST 4: Aventus vs CDNIM
function vsPost(origName, altName, extra) {
  const o = O(origName), a = O(altName);
  const p = a.pair;
  const slug = `${a.slug}-vs-${o.slug}`;
  const title = `${a.full} vs ${o.full}: Notes Compared`;
  const desc = `${a.full} compared with ${o.full}: published notes side by side, ${p.pct}% notes overlap, price tiers, and what each is described as.`;
  const rows = [['Concentration', (f) => f.concentration || 'Not listed'], ['Gender', (f) => f.gender], ['Released', (f) => f.year || 'Not listed'], ['Size', (f) => f.size || 'Check the listing'], ['Approx. price tier', (f) => f.tier], ['Top notes', (f) => f.top.join(', ') || (f.flat.length ? 'See notes below' : 'Not listed')], ['Heart notes', (f) => f.heart.join(', ') || '—'], ['Base notes', (f) => f.base.join(', ') || '—']];
  const body = `<article>
<span class="pill">COMPARISON</span>
<h1>${esc(title)}</h1>
<p class="meta">Updated ${esc(cfg.updated)}</p>
<p class="lead">${esc(a.full)} is commonly compared to ${esc(o.full)}. Here are the published notes side by side. The published notes overlap is <b>${p.pct}%</b> (${p.common.length} shared notes). That is a rough comparison of two lists, and it is not a measure of how alike they smell.</p>
<p><b>Short answer:</b> ${extra.short}</p>
<h2>${esc(a.name)} vs ${esc(o.name)} at a glance</h2>
<div class="tablewrap"><table>
<tr><th></th><th>${esc(o.full)}</th><th>${esc(a.full)}</th></tr>
${rows.map(([k, fn]) => `<tr><td>${esc(k)}</td><td>${esc(fn(o))}</td><td>${esc(fn(a))}</td></tr>`).join('\n')}
<tr><td>Notes in common</td><td colspan="2">${esc(p.common.join(', ') || 'None found')}</td></tr>
</table></div>
${productCard(o)}
${productCard(a)}
<p>Want to line them up interactively? <a href="/compare/${pairSlug(o, a)}/">Open the Compare tool for this pair</a>.</p>
<h2>How to choose</h2>
<ul>${extra.choose.map((c) => `<li>${c}</li>`).join('')}</ul>
${faqBlock(extra.faq)}
${sourcesFor([o, a])}
${disclosureBox}
</article>`;
  posts.push({ slug, title, desc, body, blurb: `Published notes side by side, a ${p.pct}% notes overlap and the price tiers.`, kicker: 'COMPARISON', hero: a });
}
vsPost('Aventus', 'Club de Nuit Intense Man', {
  short: 'if you want to try the style at a much lower price, the Armaf is the one people reach for. If you want the exact Creed, only the Creed is the Creed. The notes lists share fruit and birch, but they are not identical.',
  choose: ['<b>Choose the Armaf</b> if you want to explore a fruity, smoky style without a large spend.', '<b>Choose the Creed</b> if you want the original and its own character, and the budget is not a concern.', '<b>Either way,</b> check the concentration and size on the Amazon listing. The Armaf is listed here as an EDT.'],
  faq: [['Is Armaf Club de Nuit Intense Man a Creed Aventus dupe?', 'It is commonly compared to Aventus by reviewers, but it is a different fragrance from a different brand. Their published note lists overlap on fruit, jasmine, birch and patchouli, and they differ elsewhere.'], ['Does it smell exactly like Aventus?', 'We have not tested either, and fragrances vary by person and batch. Treat the comparison as a guide.'], ['Which is cheaper?', 'The Armaf, which sits in our "Under $50" tier, compared with "$150 and up" for the Creed. Check Amazon for live prices.']]
});

// POST 5: Khamrah vs Angels' Share
vsPost("Angels' Share", 'Khamrah', {
  short: 'Khamrah is the budget option people compare to Angels\' Share. Both are warm, sweet and spiced, and both list cinnamon, tonka bean, praline and vanilla.',
  choose: ['<b>Choose Khamrah</b> if you like warm, sweet, spicy scents and want to spend far less.', '<b>Choose Angels\' Share</b> if you want the Kilian original, with its cognac and oak notes.', '<b>Either way,</b> use fewer sprays at first. Both are described as sweet and rich.'],
  faq: [["Is Lattafa Khamrah a Kilian Angels' Share dupe?", "It is commonly compared to Angels' Share by reviewers and retailers. It is a different fragrance from Lattafa, and its notes list adds dates, nutmeg and tuberose."], ['Is Khamrah for men or women?', 'It is listed as unisex.'], ['Which is better for winter?', 'Both list warm, sweet accords that are usually described as fall and winter scents. We have not tested either.']]
});

// ---------- Armaf Odyssey line guide ----------
{
  const groups = [
    ['Fresh and citrus', [['Odyssey Limoni', 'Lemon and grapefruit-style citrus with marine and musk notes'], ['Odyssey Aqua', 'Orange, mint and lavender over woods, in an aquatic style'], ['Odyssey Mega', 'Ginger, mint and pineapple over cedar and musk'], ['Odyssey Tryant', 'Grapefruit and pepper with lavender and vetiver'], ['Odyssey Wild One', 'Bergamot, mint and ginger over sandalwood and musk'], ['Odyssey Homme White Edition', 'Pink pepper, yuzu and sea notes over amber and guaiac wood']]],
    ['Warm, spicy and woody', [['Odyssey Homme', 'Vanilla, spices and iris over leather and jasmine'], ['Odyssey Aoud', 'Lavender and saffron with oud over patchouli and musk'], ['Odyssey Revolution', 'Blackcurrant and pineapple over praline, plum and tonka']]],
    ['Sweet and gourmand', [['Odyssey Mandarin Sky', 'Mandarin with caramel and tonka'], ['Odyssey Mandarin Sky Elixir', 'Mandarin and spice with caramel, incense and vanilla'], ['Odyssey Candee', 'Strawberry, raspberry and peach over caramel and musk'], ['Odyssey Toffee Coffee', 'Coffee and caramel with chocolate and tonka'], ['Odyssey Black Forest', 'Cherry, coffee and chocolate with praline and tonka'], ['Odyssey Marshmallow', 'Strawberry and a marshmallow accord over vanilla'], ['Odyssey Spectra Rainbow Edition', 'Apple and cinnamon over vanilla, tobacco and tonka'], ['Odyssey Eau de Montagne', 'Lactonic and citrus top over tonka and sandalwood']]],
    ['Tropical', [['Odyssey Go Mango', 'Mango and tonka over guaiac wood, vanilla and nuts'], ['Odyssey Bahamas', 'Tropical fruit and a salty accord over woods and musk']]],
  ];
  const get = (n) => F.find((f) => f.brand === 'Armaf' && f.name === n);
  const all = groups.flatMap(([, l]) => l.map(([n]) => get(n))).filter(Boolean);
  if (all.length) {
    const closest = (f) => { const o = (f.origs || []).filter((x) => !BY[x.with].full.includes('Body')); return o; };
    const title = 'Armaf Odyssey Line Guide: Every Fragrance and What It Is Closest To';
    const desc = `All ${all.length} Armaf Odyssey fragrances with published notes, the original each is described as inspired by, and a notes-overlap or reported figure where we have one.`;
    const rowsHtml = all.map((f) => {
      const o = closest(f);
      const txt = o.length ? o.map((x) => `<a href="/fragrance/${x.with}/">${esc(BY[x.with].full)}</a>${x.main != null ? ` <small>(${esc(mainTxt(x))})</small>` : ''}`).join('<br>') : 'Original creation, as listed';
      return `<tr><td><a href="/fragrance/${f.slug}/">${esc(f.name.replace(/^Odyssey /, ''))}</a></td><td>${txt}</td><td>${esc([...f.top, ...f.heart, ...f.base].slice(0, 6).join(', '))}</td></tr>`;
    }).join('\n');
    const cards = groups.map(([g, l]) => `<h2>${esc(g)}</h2><div class="cards">${l.map(([n, d]) => { const f = get(n); return f ? `<a class="postcard ody-card" href="/fragrance/${f.slug}/"><span class="ody-img">${pic(f)}</span><b>${esc(f.name)}</b><p>${esc(d)}.</p></a>` : ''; }).join('')}</div>`).join('\n');
    const body = `<article>
<span class="pill">GUIDE</span>
<h1>${esc(title)}</h1>
<p class="meta">Published ${esc(((ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }))(Date.parse('2026-11-11T22:00:00Z')))} · Updated ${esc(cfg.updated)}</p>
<p class="lead">Armaf's Odyssey range keeps growing, and most bottles are described as inspired by a better-known fragrance. This guide puts ${all.length} of them in one place with their published notes, the original each one is described as inspired by, and a figure where we have one.</p>
<p><b>How to read the numbers.</b> Where a figure starts with a ~ it is a reported similarity that was supplied to us. Where a figure says "notes" it is an overlap we calculate between two published note lists, and only when both lists are in our database. Neither is a measure of how alike two fragrances smell, and we have not tested any of them.</p>
<h2>Odyssey at a glance: what each one is closest to</h2>
<div class="tablewrap"><table>
<tr><th>Odyssey</th><th>Described as inspired by</th><th>Main notes</th></tr>
${rowsHtml}
</table></div>
<p>The "inspired by" names come from a line-up of the Odyssey range supplied to us and from the pairings already on this site. Armaf's own bottle copy is the best place to confirm what each one is meant to evoke.</p>
${cards}
<h2>Which Odyssey should you start with?</h2>
<ul>
<li><b>Fresh daily wear:</b> Limoni, Aqua, Mega and Homme White Edition are the citrus and aquatic picks.</li>
<li><b>Warm evening wear:</b> Homme, Aoud and Revolution lean spicy, woody or fruity-smoky.</li>
<li><b>Sweet and dessert styles:</b> Mandarin Sky, Candee, Toffee Coffee, Black Forest and Marshmallow cover the gourmand side.</li>
<li><b>Something different:</b> Go Mango and Bahamas are listed as original creations rather than inspired by a named fragrance.</li>
</ul>
${faqBlock([
  ['What is the Armaf Odyssey line?', 'Odyssey is a range of Armaf eau de parfum fragrances, most listed at 100 ml, covering citrus, woody, sweet and tropical styles.'],
  ['Which Armaf Odyssey is closest to a designer fragrance?', 'On the figures we hold, Odyssey Mandarin Sky (~99%) and Odyssey Aqua (~98%) carry the highest reported similarity figures. Those are reported figures supplied to us, not our measurements.'],
  ['Are Armaf Odyssey fragrances for men or women?', 'It varies by bottle. Several are described as masculine, others as unisex or sweet and playful. Check each listing, and note that gender labels are only a guide.'],
  ['Are these official dupes of the originals?', 'They are separate fragrances from Armaf that are described as inspired by the named originals. They are not copies, and fragrances smell different on different people.'],
])}
<h2>Where this guide comes from</h2>
<p>Notes and the "inspired by" names come from a line-up of the Odyssey range supplied to Dupes Base. Note lists differ between sources, so treat them as a guide. Reported similarity figures were supplied to us and are not our own measurements. Price tiers are approximate, so check the Amazon listing for the live price, size and seller.</p>
${disclosureBox}
</article>`;
    posts.push({ slug: 'armaf-odyssey-line-guide', title, desc, body, blurb: `Every Armaf Odyssey fragrance with published notes and the original each is described as inspired by.`, kicker: 'GUIDE', hero: get('Odyssey Mandarin Sky') || all[0] });
  }
}

// ---------- Scheduled 1v1 articles (original vs best clone) ----------
{
  const planPath = path.join(root, 'data', 'article-plan.json');
  const PLAN = fs.existsSync(planPath) ? JSON.parse(fs.readFileSync(planPath, 'utf8')) : [];
  const nowMs = process.env.BUILD_NOW ? Date.parse(process.env.BUILD_NOW) : Date.now();
  const hash = (s) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
  const tc = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
  const lc = (a) => a.map((x) => x.toLowerCase());
  const list = (a) => (a.length <= 1 ? a.join('') : a.length === 2 ? a.join(' and ') : a.slice(0, -1).join(', ') + ', and ' + a[a.length - 1]);
  const fmtDate = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  const noteSet = (f) => (f.flat.length ? f.flat : [...f.top, ...f.heart, ...f.base]);
  const genderWord = (g) => (g === 'Men' ? "men's" : g === 'Women' ? "women's" : 'unisex');
  const slugsTaken = new Set(posts.map((p) => p.slug));
  const live = [];
  for (const [idx, item] of PLAN.entries()) {
    const at = Date.parse(item.at);
    if (at > nowMs) continue;
    const o = F.find((f) => f.full === item.o), a = F.find((f) => f.full === item.c);
    if (!o || !a) throw new Error('article-plan: unknown ' + (o ? item.c : item.o));
    const p = o.pairs.find((x) => x.with === a.slug);
    if (!p) throw new Error('article-plan: no pair ' + item.o + ' / ' + item.c);
    let slug = `${a.slug}-vs-${o.slug}`; if (slugsTaken.has(slug)) slug += '-dupe'; slugsTaken.add(slug);
    const h = hash(slug);
    const title = [`${a.full} vs ${o.full}: Is It a Good Dupe?`, `${o.full} Dupe: ${a.full} Compared`, `${a.full} vs ${o.full}: Notes, Price and Similarity`][h % 3];
    const reported = p.rep != null;
    const mt = p.main != null ? `${reported ? '~' : ''}${p.main}% ${p.lab}` : '';
    const desc = (`${a.full} vs ${o.full}: ${mt ? mt + ', ' : ''}published notes, accords and price compared side by side with links.`).slice(0, 158);
    const tier = p.main == null ? '' : p.main >= 95 ? 'one of the closest matches we list' : p.main >= 90 ? 'a very close match on paper' : p.main >= 85 ? 'a close match on paper' : 'a looser match on paper';
    const gw = genderWord(o.gender);
    const oA = new Set(lc(o.accords)), aA = new Set(lc(a.accords));
    const sharedAcc = o.accords.filter((x) => aA.has(x.toLowerCase())), onlyO = o.accords.filter((x) => !aA.has(x.toLowerCase())), onlyA = a.accords.filter((x) => !oA.has(x.toLowerCase()));
    const bothNotes = o.nk.length && a.nk.length;
    const nOnlyO = noteSet(o).filter((n) => !a.nk.includes(norm(n))).slice(0, 6), nOnlyA = noteSet(a).filter((n) => !o.nk.includes(norm(n))).slice(0, 6);
    const po = o.price && o.price.amount, pa = a.price && a.price.amount;
    const save = po && pa && po > pa ? Math.round((1 - pa / po) * 100) : null;
    const rows = [['Concentration', (f) => f.concentration || 'Not listed'], ['Gender', (f) => f.gender || 'Not listed'], ['Released', (f) => f.year || 'Not listed'], ['Approx. price tier', (f) => f.tier], ['Price on our site', (f) => (f.price ? `${priceTxt(f.price)} (${f.price.size})` : 'See Amazon listing')], ['Top notes', (f) => f.top.join(', ') || (f.flat.length ? 'See notes below' : 'Not added yet')], ['Heart notes', (f) => f.heart.join(', ') || '—'], ['Base notes', (f) => f.base.join(', ') || '—'], ['Main accords', (f) => f.accords.join(', ') || 'Not added yet']];
    const intro = [
      `${a.full} is one of the alternatives people most often compare with ${o.full}, the ${gw} fragrance from ${o.brand}.`,
      `If you like ${o.full} but not the price, ${a.full} is a name that comes up a lot. This page lines the two up on the facts we hold.`,
      `Is ${a.full} a real stand-in for ${o.full}? Here is what the published notes, accords and price data say, side by side.`,
    ][h % 3];
    const simLine = mt ? `The ${reported ? 'reported similarity figure supplied to us' : 'notes overlap we calculate from the two published lists'} is <b>${reported ? '~' : ''}${p.main}%</b>, which puts it at ${tier}. ${reported ? 'That figure is not our own measurement.' : `That compares two lists and is not a measure of how alike they smell.`}` : `We do not yet hold enough published notes to show a similarity figure for this pair.`;
    const verdict = `<b>Short answer:</b> ${a.name} is the alternative to try if you want the ${o.name} style${save ? ` and want to spend roughly ${save}% less than the original's price on our site` : pa || po ? '' : ''}. ${mt ? `On paper it is ${tier}.` : ''} It is a different fragrance from a different brand, so expect similarities rather than a copy. We have not tested either one.`;
    const noteBlock = bothNotes
      ? `<p>Both fragrances have published notes in our database. They share <b>${p.common.length}</b> note${p.common.length === 1 ? '' : 's'}${p.common.length ? `: ${esc(list(p.common.map(tc)))}` : ''}.</p>
<ul>${nOnlyO.length ? `<li><b>Listed for ${esc(o.name)} but not ${esc(a.name)}:</b> ${esc(list(nOnlyO))}.</li>` : ''}${nOnlyA.length ? `<li><b>Listed for ${esc(a.name)} but not ${esc(o.name)}:</b> ${esc(list(nOnlyA))}.</li>` : ''}</ul>
<p>Different sources list notes differently, so a missing note does not always mean it is absent from the bottle.</p>`
      : `<p>${o.nk.length ? '' : `We have not added published notes for ${esc(o.full)} yet. `}${a.nk.length ? '' : `We have not added published notes for ${esc(a.full)} yet. `}Until both lists are in our database we can only compare what is available. See the cards below for what we hold, and use <a href="/compare/${pairSlug(o, a)}/">the Compare tool</a> for the current side-by-side.</p>`;
    const accBlock = o.accords.length && a.accords.length
      ? `<p>Fragrantica-style main accords are listed for both. They share ${sharedAcc.length ? `<b>${esc(list(sharedAcc.map((x) => x.toLowerCase())))}</b>` : 'none of the top accords'}.${onlyO.length ? ` ${esc(o.name)} also lists ${esc(list(onlyO.slice(0, 4).map((x) => x.toLowerCase())))}.` : ''}${onlyA.length ? ` ${esc(a.name)} also lists ${esc(list(onlyA.slice(0, 4).map((x) => x.toLowerCase())))}.` : ''}</p>`
      : `<p>Main accords are not yet listed for ${[!o.accords.length && o.full, !a.accords.length && a.full].filter(Boolean).map(esc).join(' or ')} in our database.</p>`;
    const priceBlock = `<p>${esc(o.full)} sits in the <b>${esc(o.tier)}</b> tier and ${esc(a.full)} in the <b>${esc(a.tier)}</b> tier${po && pa ? `. On our site the prices are ${priceTxt(o.price)} (${esc(o.price.size)}) and ${priceTxt(a.price)} (${esc(a.price.size)})${save ? `, a difference of about ${save}%` : ''}` : ''}. Sizes and sellers vary, so check the live Amazon listing before you buy and compare the price per ml.</p>`;
    const others = o.pairs.filter((x) => x.with !== a.slug).slice(0, 4).map((x) => BY[x.with]);
    const origs = (a.origs || []).filter((x) => x.with !== o.slug).slice(0, 3).map((x) => BY[x.with]);
    const choose = [
      `<b>Choose ${esc(a.name)}</b> if you want the ${esc(o.name)} direction at a lower price${a.accords.length ? ` and like ${esc(list(a.accords.slice(0, 3).map((x) => x.toLowerCase())))} scents` : ''}.`,
      `<b>Choose ${esc(o.name)}</b> if you want the original ${esc(o.brand)} fragrance itself, including its own character and bottle.`,
      `<b>Either way,</b> sample first if you can. Fragrances smell different on different people, and batches vary.`,
    ];
    const faq = [
      [`Is ${a.full} a dupe of ${o.full}?`, `It is commonly compared to ${esc(o.full)}, and we list it as an alternative${mt ? ` with a ${reported ? 'reported similarity of ~' : 'notes overlap of '}${p.main}%` : ''}. It is a different fragrance from ${esc(a.brand)}, not a copy, and we have not tested either one.`],
      [`How close is ${a.name} to ${o.name}?`, mt ? `${reported ? 'A reported figure supplied to us puts it at about ' : 'The published notes overlap by '}${p.main}%. ${reported ? 'That is not our measurement.' : 'That compares two lists and does not measure how alike they smell.'}` : `We do not yet have enough published notes to give a figure.`],
      [`Which is cheaper, ${a.name} or ${o.name}?`, po && pa ? `On our site ${esc(a.full)} is listed at ${priceTxt(a.price)} (${esc(a.price.size)}) and ${esc(o.full)} at ${priceTxt(o.price)} (${esc(o.price.size)}). Prices change, so check the live Amazon listing.` : `${esc(a.full)} is in the ${esc(a.tier)} tier and ${esc(o.full)} in the ${esc(o.tier)} tier. Prices change, so check the live Amazon listing.`],
      [`Is ${a.name} for men or women?`, `${esc(a.full)} is listed as ${esc(a.gender || 'not specified')}. ${esc(o.full)} is listed as ${esc(o.gender || 'not specified')}.`],
    ];
    const body = `<article>
<span class="pill">ORIGINAL VS CLONE</span>
<h1>${esc(title)}</h1>
<p class="meta">Published ${esc(fmtDate(at))} · Updated ${esc(fmtDate(Math.max(at, Date.parse(cfg.updated) || at)))}</p>
<div class="vs-hero"><figure><a href="/fragrance/${o.slug}/">${pic(o, 'loading="eager"')}</a><figcaption>${esc(o.full)}<small>Original</small></figcaption></figure><span class="vs-x">vs</span><figure><a href="/fragrance/${a.slug}/">${pic(a, 'loading="eager"')}</a><figcaption>${esc(a.full)}<small>Alternative</small></figcaption></figure></div>
<p class="lead">${intro} ${simLine}</p>
<p>${verdict}</p>
<h2>${esc(a.name)} vs ${esc(o.name)} at a glance</h2>
<div class="tablewrap"><table>
<tr><th></th><th>${esc(o.full)}</th><th>${esc(a.full)}</th></tr>
${rows.map(([k, fn]) => `<tr><td>${esc(k)}</td><td>${esc(fn(o))}</td><td>${esc(fn(a))}</td></tr>`).join('\n')}
<tr><td>${esc(p.lab.replace(/^./, (c) => c.toUpperCase()))}</td><td colspan="2">${mt ? esc(mt.replace(/^./, (c) => c)) : '—'}</td></tr>
</table></div>
<h2>Notes compared</h2>
${noteBlock}
<h2>Accords compared</h2>
${accBlock}
<h2>Price and value</h2>
${priceBlock}
<h2>Which should you choose?</h2>
<ul>${choose.map((c) => `<li>${c}</li>`).join('')}</ul>
${productCard(o)}
${productCard(a)}
<p>Want to line them up interactively? <a href="/compare/${pairSlug(o, a)}/">Open the Compare tool for this pair</a>.</p>
${others.length ? `<h2>Other alternatives to ${esc(o.name)}</h2><ul>${others.map((x) => `<li><a href="/fragrance/${x.slug}/">${esc(x.full)}</a>${(() => { const q = o.pairs.find((y) => y.with === x.slug); return q && q.main != null ? ` · ${esc(mainTxt(q))}` : ''; })()} · <a href="/compare/${pairSlug(o, x)}/">compare</a></li>`).join('')}</ul>` : ''}
${origs.length ? `<h2>Other originals ${esc(a.name)} is compared to</h2><ul>${origs.map((x) => `<li><a href="/fragrance/${x.slug}/">${esc(x.full)}</a> · <a href="/compare/${pairSlug(x, a)}/">compare</a></li>`).join('')}</ul>` : ''}
<!--MORE-->
${faqBlock(faq)}
${sourcesFor([o, a])}
${disclosureBox}
</article>`;
    posts.push({ slug, title, desc, body, blurb: `${a.full} next to ${o.full}: published notes, accords, price and ${mt || 'similarity'}.`, kicker: 'ORIGINAL VS CLONE', hero: a, at: item.at, noStrip: true, gender: o.gender });
    live.push(posts[posts.length - 1]);
  }
  // cross-links to other live articles of the same audience
  for (const p of live) {
    const more = live.filter((q) => q !== p && q.gender === p.gender).slice(-4).reverse();
    p.body = p.body.replace('<!--MORE-->', more.length ? `<h2>More ${genderWord(p.gender)} comparisons</h2><ul>${more.map((q) => `<li><a href="/${q.slug}/">${esc(q.title)}</a></li>`).join('')}</ul>` : '');
  }
  console.log(`Scheduled articles live: ${live.length} of ${PLAN.length}`);
}


// ---------- Guide: Baccarat Rouge 540 dupes ----------
{
  const o = byFull['Maison Francis Kurkdjian Baccarat Rouge 540'];
  const why = {
    'Armaf Club de Nuit Untold': 'Its published note list names the same six notes as Baccarat Rouge 540: saffron, jasmine, ambergris, amberwood, cedar and fir resin. On paper it is the closest match in our database, and it is listed for men although the original is unisex.',
    'Zimaya Itqan Noir': 'It carries one of the highest reported similarity figures we hold for Baccarat Rouge 540, yet its published notes read differently: bergamot, orange blossom, Ambrofix and patchouli. It is also the lowest-priced pick here on the prices we have recorded.',
    'Al Haramain Amber Oud Rouge': 'Saffron, jasmine and ambergris all appear in its published notes, with musk and white cedar in the base. It is listed as unisex, like the original.',
    'Ariana Grande Cloud': 'This is the best-known mainstream comparison. Its notes are much sweeter on paper (pear, whipped cream, coconut and praline over musk and woods), and its reported figure is the lowest of the picks here, so read it as a sweeter relative, not a copy.',
  };
  const picks = o ? (o.pairs || []).map((p) => ({ p, f: BY[p.with] })).filter((x) => why[x.f.full]) : [];
  if (o && picks.length >= 3) {
    const at = '2026-11-12T19:15:00Z';
    const usd = (n) => '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '');
    const priced = picks.filter((x) => x.f.price);
    const min = priced.length ? Math.min(...priced.map((x) => x.f.price.amount)) : null;
    const slug = 'baccarat-rouge-540-dupes';
    const title = `Best Baccarat Rouge 540 Dupes (2026): ${picks.length} Cheaper Alternatives${min ? ` From ${usd(Math.round(min))}` : ''}`;
    const desc = `The ${picks.length} Baccarat Rouge 540 dupes in our database compared: published notes, reported similarity figures and recorded prices${min ? ` from ${usd(min)}` : ''}, next to the original.`;
    const sim = (p) => (p.rep != null ? `~${p.rep}% reported` : p.hasNotes && p.pct > 0 ? `${p.pct}% notes overlap` : 'No figure held');
    const save = (f) => (o.price && f.price ? `${usd(o.price.amount - f.price.amount)} (${Math.round((1 - f.price.amount / o.price.amount) * 100)}%)` : '—');
    const rows = picks.map(({ p, f }) => `<tr><td><a href="#${f.slug}">${esc(f.full)}</a></td><td>${f.price ? esc(priceTxt(f.price)) + (f.price.size ? ` <small>${esc(f.price.size)}</small>` : '') : 'Check Amazon'}</td><td>${save(f)}</td><td>${sim(p)}</td><td>${p.common && p.common.length ? esc(p.common.join(', ')) : 'None listed in common'}</td></tr>`).join('\n');
    const noteStr = (f) => [...f.top, ...f.heart, ...f.base, ...(f.flat || [])].join(', ');
    const body = `<article>
<span class="pill">GUIDE · BACCARAT ROUGE 540</span>
<h1>${esc(title)}</h1>
<p class="meta">Published ${esc(new Date(Date.parse(at)).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }))} · Updated ${esc(cfg.updated)}</p>
<p class="lead">Baccarat Rouge 540 by Maison Francis Kurkdjian has more alternatives in our database than almost any other fragrance${o.price ? `, and at ${esc(priceTxt(o.price))} for ${esc(o.price.size || 'a full bottle')} it is easy to see why people look for alternatives` : ''}. These are the ${picks.length} fragrances in our database that are compared to it, with their published notes, the similarity figures reported to us and the prices we have recorded.</p>
<p><b>How to read this guide.</b> We have not smelled or tested any of these. A figure with a ~ is a reported similarity that was supplied to us. A "notes overlap" figure is our own count of how many published notes two fragrances share. Neither tells you how alike two fragrances smell on skin, so use them to build a shortlist, then sample before you commit.</p>
<h2>Baccarat Rouge 540 dupes at a glance</h2>
<div class="tablewrap"><table>
<tr><th>Alternative</th><th>Recorded price</th><th>Saving vs the original</th><th>Similarity figure</th><th>Notes shared with the original</th></tr>
${rows}
</table></div>
<p><small>Prices are the figures we recorded on the dates shown on each fragrance page${o.price ? `, compared with ${esc(priceTxt(o.price))} for the original` : ''}. They change often, so use the buttons below for the live price and size.</small></p>
<h2>What does Baccarat Rouge 540 smell like on paper?</h2>
<p>The original launched in ${o.year} and is listed as ${esc((o.gender || 'unisex').toLowerCase())}. Its published notes are short: ${esc(noteStr(o))}. The accords listed for it are ${esc(o.accords.join(', ').toLowerCase())}. That mix of saffron, amber woods and sweetness is what the alternatives below are compared against. See the full <a href="/fragrance/${o.slug}/">Baccarat Rouge 540 page</a> for the details.</p>
<h2>The ${picks.length} alternatives</h2>
${picks.map(({ p, f }, i) => `${productCard(f, i + 1)}
<p><b>Why it is on this list:</b> ${esc(why[f.full])} <a href="/compare/${pairSlug(o, f)}/">Compare it with Baccarat Rouge 540 side by side</a>.</p>`).join('\n')}
<h2>How to choose between them</h2>
<ul>
<li><b>Closest on paper:</b> Armaf Club de Nuit Untold lists the same six notes as the original.</li>
<li><b>Lowest recorded price:</b> ${priced.length ? esc(priced.slice().sort((a, b) => a.f.price.amount - b.f.price.amount)[0].f.full) + ' at ' + esc(priceTxt(priced.slice().sort((a, b) => a.f.price.amount - b.f.price.amount)[0].f.price)) : 'check the live Amazon prices'}.</li>
<li><b>Best-known name:</b> Ariana Grande Cloud, but its published notes are much sweeter.</li>
<li><b>Listed as unisex, like the original:</b> ${esc(picks.filter((x) => x.f.gender === 'Unisex').map((x) => x.f.full).join(' and ') || 'check each listing')}.</li>
</ul>
<p>Whichever you pick, buy from the brand's own Amazon storefront or Amazon itself where you can, check the bottle size, and remember that batches and skin chemistry change how a fragrance comes across.</p>
${faqBlock([
  ['What is the closest dupe for Baccarat Rouge 540?', `On published notes, Armaf Club de Nuit Untold is the closest in our database because it lists the same six notes. On reported similarity, Club de Nuit Untold and Zimaya Itqan Noir carry the highest figures we hold. Those figures were supplied to us and are not our own testing.`],
  ['Is Ariana Grande Cloud a dupe for Baccarat Rouge 540?', 'It is the most common mainstream comparison, but its published notes are different and much sweeter: pear, whipped cream, coconut and praline. The reported similarity figure we hold for it is lower than for the other picks here.'],
  ['How much cheaper are Baccarat Rouge 540 dupes?', o.price && min ? `On the prices we have recorded, the alternatives here start at ${esc(usd(min))}, against ${esc(priceTxt(o.price))} for ${esc(o.price.size || 'the original')}. Prices move, so check the live listing.` : 'Most are a fraction of the price of the original. Check the live listings for current prices.'],
  ['Do the dupes last as long as Baccarat Rouge 540?', 'We have not tested them, so we do not publish longevity claims. Performance varies by batch, by skin and by how you apply it.'],
  ['Are these official copies of Baccarat Rouge 540?', 'No. They are separate fragrances from other brands that are compared to it or described as inspired by it. None is made by Maison Francis Kurkdjian.'],
])}
${sourcesFor([o, ...picks.map((x) => x.f)])}
${disclosureBox}
</article>`;
    const post = { slug, title, desc, body, blurb: `${picks.length} cheaper alternatives to Baccarat Rouge 540 with published notes, reported similarity figures and recorded prices.`, kicker: 'GUIDE', hero: o, at };
    let idx = -1; posts.forEach((q, i) => { if (q.at && q.at <= at) idx = i; });
    if (idx >= 0) posts.splice(idx + 1, 0, post); else posts.push(post);
  }
}

// ---------- Ranked guides (data/guides.json) ----------
{
  const gPath = path.join(root, 'data', 'guides.json');
  const GUIDES = fs.existsSync(gPath) ? JSON.parse(fs.readFileSync(gPath, 'utf8')) : [];
  const nowG = process.env.BUILD_NOW ? Date.parse(process.env.BUILD_NOW) : Date.now();
  const fmtD = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  for (const g of GUIDES) {
    if (Date.parse(g.at) > nowG) continue;
    const items = g.items.map((it) => { const f = byFull[it.full]; if (!f) throw new Error('guides.json: unknown ' + it.full); return { ...it, f }; });
    const ref = (it) => { if (it.vs) { if (!byFull[it.vs]) throw new Error('guides.json: unknown vs ' + it.vs); return byFull[it.vs]; } if (it.ref) return null; const p = pairOf(it.f); return p && p.asClone ? BY[p.with] : null; };
    const tiered = items.some((it) => it.tier);
    const rows = items.map((it, i) => { const o = ref(it); return `<tr><td>${tiered ? `<b>${esc(it.tier)}</b>` : i + 1}</td><td><a href="#${it.f.slug}">${esc(it.f.full)}</a></td><td>${esc(it.f.concentration || '—')}</td><td>${it.f.year || '—'}</td><td>${o ? `<a href="/fragrance/${o.slug}/">${esc(o.full)}</a>` : esc(it.ref || '—')}</td></tr>`; }).join('\n');
    const body = `<article>
<span class="pill">${esc(g.kicker)}</span>
<h1>${esc(g.h1 || g.title)}</h1>
<p class="meta">Published ${esc(fmtD(Date.parse(g.at)))} · Updated ${esc(fmtD(Math.max(Date.parse(g.at), Date.parse(cfg.updated) || 0)))}</p>
${g.intro.map((x, i) => `<p${i ? '' : ' class="lead"'}>${x}</p>`).join('\n')}
<p><b>How this list works.</b> ${g.how || 'This is an editorial ranking. We have not tested these fragrances ourselves, so the notes come from the published sources linked on each fragrance page, and every "compared to" link is named with its source. Use the list to build a shortlist, then sample before you buy a full bottle.'}</p>
<h2>${esc(g.tableHead || 'The list at a glance')}</h2>
<div class="tablewrap"><table>
<tr><th>${tiered ? 'Tier' : '#'}</th><th>Fragrance</th><th>Concentration</th><th>Released</th><th>${esc(g.refHead || 'Commonly compared to')}</th></tr>
${rows}
</table></div>
<h2>${esc(g.listHead || 'The picks')}</h2>
${items.map((it, i) => `${tiered && it.tier !== (items[i - 1] || {}).tier ? `<h2 id="tier-${esc(it.tier.toLowerCase())}">${esc((g.tiers || {})[it.tier] || it.tier + '-Tier')}</h2>\n` : ''}${productCard(it.f, tiered ? null : i + 1)}
<p><b>${esc(it.whyLabel || g.whyLabel || 'Why it made the list:')}</b> ${it.why}${ref(it) ? ` <a href="/compare/${pairSlug(ref(it), it.f)}/">Compare it with ${esc(ref(it).full)}</a>.` : ''}</p>`).join('\n')}
${g.outro ? `<h2>${esc(g.outroHead || 'How to choose')}</h2>\n${g.outro}` : ''}
${faqBlock(g.faq)}
${sourcesFor(items.map((x) => x.f))}
${disclosureBox}
</article>`;
    const post = { slug: g.slug, title: g.title, desc: g.desc, body, blurb: g.blurb, kicker: g.kicker, hero: items[0].f, at: g.at, photoFr: items.map((x) => x.f) };
    let idx = -1; posts.forEach((q, i) => { if (q.at && q.at <= g.at) idx = i; });
    if (idx >= 0) posts.splice(idx + 1, 0, post); else posts.push(post);
  }
}

// ---------- Spotlight: French Avenue Dusk Till Dawn gift set ----------
{
  const at = '2026-12-17T21:20:00Z';
  const slug = 'french-avenue-dusk-till-dawn-gift-set';
  const SHOP = 'https://link.amazon/B07MQ4ANb';
  const IMG = '/img/posts/dusk-till-dawn/';
  const vf = byFull['French Avenue Vulcan Feu'], lb = byFull['French Avenue Liquid Brun'];
  const gof = byFull['Stéphane Humbert Lucas 777 God of Fire'], alt = byFull['Parfums de Marly Althair'];
  if (!vf || !lb || !gof || !alt) throw new Error('dusk-till-dawn: missing fragrance');
  const low = (a) => a.map((x) => x.toLowerCase().replace(/wood$/, '').replace(/ bean$/, '').trim());
  const shared = (a, b) => { const B = new Set(low(b.allNotes)); return a.allNotes.filter((n, i) => B.has(low([n])[0])); };
  const sVF = shared(vf, gof), sLB = shared(lb, alt);
  const PAIRS_RAW = JSON.parse(fs.readFileSync(path.join(root, 'data', 'pairs.json'), 'utf8'));
  const rated = PAIRS_RAW.filter((p) => p.pct), top99 = rated.filter((p) => p.pct >= 99).length;
  const vfA = (vf.aotc || []).find((a) => a.orig.slug === gof.slug);
  const pct = (o, c) => (PAIRS_RAW.find((p) => p.original === o.full && p.clone === c.full) || {}).pct;
  const pVF = pct(gof, vf), pLB = pct(alt, lb);
  const fmtD = (ms) => new Date(ms).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' });
  const pyr = (f) => `<dl class="sp-pyr">${[['Top', f.top], ['Heart', f.heart], ['Base', f.base]].filter(([, v]) => v && v.length).map(([k, v]) => `<div><dt>${k}</dt><dd>${v.map(esc).join(' · ')}</dd></div>`).join('')}</dl>`;
  const look = (f, o, p, mode, color, blurb, extra) => `<section class="sp-look sp-${color}" id="${f.slug}">
<div class="sp-look-img">${pic(f)}</div>
<div class="sp-look-txt"><p class="sp-eyebrow">${mode}</p><h2>${esc(f.name)}</h2>
<p class="sp-match"><span class="sp-pct">${p}%</span> closeness to <a href="/fragrance/${o.slug}/">${esc(o.full)}</a></p>
${blurb}
${pyr(f)}
<div class="aotc-perf"><span><small>Projection</small>${esc(f.projection || '—')}</span><span><small>Longevity</small>${esc(f.longevity || '—')}</span></div>
${extra}
<p class="sp-links"><a href="/compare/${pairSlug(o, f)}/">${esc(f.name)} vs ${esc(o.name)}, side by side →</a></p></div></section>`;
  const faq = [
    ['What is in the French Avenue Dusk Till Dawn gift set?', 'Two 100 ml bottles: French Avenue Vulcan Feu and French Avenue Liquid Brun, packed in a printed gift box with a sunset on one side and a full moon on the other.'],
    ['What is Liquid Brun a dupe of?', `Liquid Brun is a clone of Parfums de Marly Althaïr. It carries a ${pLB}% closeness rating on DupesBase, one of only ${top99} pairings rated 99% or higher out of ${rated.length.toLocaleString('en-US')} rated pairs.`],
    ['What is Vulcan Feu a dupe of?', `Vulcan Feu is a clone of Stéphane Humbert Lucas 777 God of Fire, with a ${pVF}% closeness rating on DupesBase.`],
    ['Which one should I wear during the day, and which at night?', 'Vulcan Feu is the daytime bottle: mango, lemon and ginger make it bright and juicy. Liquid Brun is the night bottle: cinnamon, bourbon vanilla and praline make it warm and cozy.'],
    ['Is the Dusk Till Dawn set a good holiday gift?', 'Yes. It comes ready to give in a gift box, includes two full-size bottles and covers both day and night, so it works as a present for someone else or as a treat for yourself.'],
  ];
  const body = `<article class="sp">
<header class="sp-hero">
<div class="sp-hero-txt"><span class="pill">HOLIDAY GIFT EDIT</span>
<h1>French Avenue Dusk Till Dawn Gift Set: Vulcan Feu by Day, Liquid Brun by Night</h1>
<p class="sp-dek">Two French Avenue favorites in one box. One is a ${pVF}% match for Stéphane Humbert Lucas God of Fire. The other is a ${pLB}% match for Parfums de Marly Althaïr, one of the closest clones on DupesBase.</p>
<p class="meta">By Joshua, founder of DupesBase · ${esc(fmtD(Date.parse(at)))}</p>
<a class="btn sp-cta" href="${SHOP}" target="_blank" rel="sponsored nofollow noopener">Shop the set on Amazon →</a></div>
<figure class="sp-hero-img"><img src="${IMG}hero.webp" width="447" height="447" alt="French Avenue Dusk Till Dawn gift set with Vulcan Feu and Liquid Brun bottles in front of the sunset gift box" fetchpriority="high"></figure>
</header>

<p class="lead sp-drop">The holidays are the one time of year a fragrance box is never the wrong gift. French Avenue’s <b>Dusk Till Dawn</b> set puts two 100 ml bottles side by side: <a href="/fragrance/${vf.slug}/">Vulcan Feu</a> and <a href="/fragrance/${lb.slug}/">Liquid Brun</a>. The box tells the story before you open it. A tropical sunset with mangoes on one side, a full moon with white flowers on the other. One bottle for the day, one for the night.</p>

<nav class="sp-toc" aria-label="In this article"><a href="#${vf.slug}">Vulcan Feu</a><a href="#${lb.slug}">Liquid Brun</a><a href="#day-night">Day vs night</a><a href="#gift">Why it’s the gift</a><a href="#faq">FAQ</a></nav>

<div class="sp-gallery">
<figure><img src="${IMG}set-front.webp" width="900" height="852" loading="lazy" alt="Vulcan Feu and Liquid Brun bottles standing in front of the Dusk Till Dawn box"><figcaption>The pair: teal Vulcan Feu with its gold snake, and the brown Liquid Brun.</figcaption></figure>
<figure><img src="${IMG}box-open.webp" width="896" height="900" loading="lazy" alt="Dusk Till Dawn gift box open with both bottles inside"><figcaption>Ready to give, no wrapping skills needed.</figcaption></figure>
</div>

${look(vf, gof, pVF, 'Dusk · Your daytime bottle', 'teal', `<p>Vulcan Feu is the sunny half of the set. It opens with <b>mango, lemon and ginger</b>, then pink pepper, jasmine and violet, and dries down to tonka, cedar and ambergris. It’s juicy and bright, which is why it’s the one to reach for in daylight: at the office, at brunch, on a weekend out.</p>
<p>It’s modeled on <a href="/fragrance/${gof.slug}/">Stéphane Humbert Lucas 777 God of Fire</a>, a niche mango fragrance that costs many times more. The two share ${sVF.length} published notes, including ${sVF.slice(0, 4).map((n) => n.toLowerCase()).join(', ')}.</p>`, vfA ? `<p class="hh-note">Vulcan Feu ranks <b>#${vfA.rank} of ${vfA.N}</b> in our <a href="/${vfA.slug}/">God of Fire Attack of the Clones deathmatch</a>.</p>` : '')}

<blockquote class="sp-quote">“${pLB}% is about as close as a clone gets. Liquid Brun is one of only ${top99} pairings in the whole database rated that high.”</blockquote>

${look(lb, alt, pLB, 'Till Dawn · Your night bottle', 'brun', `<p>If Vulcan Feu is golden hour, Liquid Brun is the night after. It opens with <b>cinnamon, cardamom, orange blossom and bergamot</b>, moves into bourbon vanilla and elemi, and settles on praline, ambroxan, musk and guaiac wood. Warm, sweet and spicy, made for cold nights, dinners and holiday parties.</p>
<p>This is the headline of the set. Liquid Brun is a clone of <a href="/fragrance/${alt.slug}/">Parfums de Marly Althaïr</a> and carries a <b>${pLB}% closeness rating</b>. Its top and heart notes match Althaïr’s published notes one for one, and ${sLB.length} notes are shared in total. Out of ${rated.length.toLocaleString('en-US')} rated pairings on DupesBase, only ${top99} reach 99%.</p>`, `<aside class="sp-own"><b>I own it.</b> Liquid Brun is in my own collection, and it’s one of my go-to bottles for winter.<span>Joshua, founder of DupesBase</span></aside>`)}

<section class="sp-dn" id="day-night"><h2>Day vs night, at a glance</h2>
<div class="tablewrap"><table>
<tr><th></th><th>Vulcan Feu</th><th>Liquid Brun</th></tr>
<tr><td>Best time</td><td>Daytime</td><td>Night</td></tr>
<tr><td>Inspired by</td><td><a href="/fragrance/${gof.slug}/">${esc(gof.full)}</a></td><td><a href="/fragrance/${alt.slug}/">${esc(alt.full)}</a></td></tr>
<tr><td>Closeness</td><td>${pVF}%</td><td>${pLB}%</td></tr>
<tr><td>Mood</td><td>Juicy, tropical, bright</td><td>Warm, sweet, spicy</td></tr>
<tr><td>Key notes</td><td>Mango, lemon, ginger, jasmine</td><td>Cinnamon, cardamom, bourbon vanilla, praline</td></tr>
<tr><td>Size in the set</td><td>100 ml</td><td>100 ml</td></tr>
<tr><td>Projection</td><td>${esc(vf.projection || '—')}</td><td>${esc(lb.projection || '—')}</td></tr>
<tr><td>Longevity</td><td>${esc(vf.longevity || '—')}</td><td>${esc(lb.longevity || '—')}</td></tr>
</table></div>
<p class="hh-note">Projection and longevity are estimates supplied to DupesBase by the site owner, not lab measurements. Skin, weather and number of sprays all change them.</p></section>

<section class="sp-gift" id="gift"><figure><img src="${IMG}box.webp" width="900" height="895" loading="lazy" alt="Front of the French Avenue Dusk Till Dawn gift box with a sunset and a full moon"></figure>
<div><p class="sp-eyebrow">Gift it, or keep it</p><h2>Why it’s the holiday gift to get</h2>
<ul class="sp-list">
<li><b>Two full bottles.</b> 100 ml of each, not minis.</li>
<li><b>Day and night covered.</b> A bright scent and a cozy scent in one box.</li>
<li><b>Niche-inspired.</b> The profiles of God of Fire and Althaïr, without niche prices.</li>
<li><b>Already gift-ready.</b> The printed box does the wrapping for you.</li>
</ul>
<p>Buying for someone who loves fragrance? This is an easy win. Buying for yourself? Also fair. Winter is Liquid Brun’s season, and Vulcan Feu will carry you into spring.</p>
<a class="btn sp-cta" href="${SHOP}" target="_blank" rel="sponsored nofollow noopener">Check today’s price on Amazon →</a></div></section>

<div id="faq">${faqBlock(faq)}</div>
<p class="hh-note">Closeness percentages are the ratings listed on DupesBase, not lab tests. Notes are as listed by Fragrantica. The concentration on the gift set listing may differ from the bottles sold alone, so check the listing before you buy. Gift set photos: French Avenue product images.</p>
<h2>Sources</h2>
<ul>${[...new Map([vf, lb, gof, alt].filter((f) => f.source).map((f) => [f.source.name, f.source.url])).entries()].map(([n, u]) => `<li>${u ? `<a href="${esc(u)}" rel="noopener nofollow" target="_blank">${esc(n)}</a>` : esc(n)}</li>`).join('')}<li>Product facts: <a href="https://www.myperfumeshop.com/" rel="noopener nofollow" target="_blank">MyPerfumeShop</a></li><li>Gift set photos: French Avenue product images</li></ul>
${disclosureBox}
</article>`;
  const post = { slug, title: 'French Avenue Dusk Till Dawn Gift Set: Vulcan Feu and Liquid Brun Dupes', desc: `French Avenue Dusk Till Dawn gift set: Vulcan Feu (${pVF}% God of Fire dupe) for day and Liquid Brun (${pLB}% Althaïr dupe) for night. Notes, wear and why it makes a great holiday gift.`, body, blurb: `Vulcan Feu for day, Liquid Brun for night. Liquid Brun is a ${pLB}% Althaïr clone, one of the closest on the site.`, kicker: 'HOLIDAY GIFT EDIT', hero: lb, at, noStrip: true, cover: IMG + 'hero.webp', og: IMG + 'og.jpg', photoFr: [vf, lb], faq };
  if (Date.parse(at) <= (process.env.BUILD_NOW ? Date.parse(process.env.BUILD_NOW) : Date.now())) posts.push(post);
}

// ---------- Static pages ----------
const aboutFaq = [
  ['What is a fragrance clone, and how is it different from a fake perfume?', 'A fragrance clone, also called a perfume dupe or cologne alternative, is a fragrance made and sold under its own name by a real perfume house, inspired by the scent profile of a popular designer or niche original. A fake perfume copies the original brand’s name and packaging. Clones are sold openly by retailers worldwide.'],
  ['How does the database work?', 'Dupes Base is a searchable database that connects expensive designer and niche fragrances with the closest affordable alternatives people compare them to. Type the name of the original and it shows the matched fragrance clones, a similarity rating, the price on our site, and how much you save versus the original.'],
  ['What does the similarity percentage mean?', 'Each pairing shows a percentage. Figures marked with a ~ are reported similarity figures supplied to us, not our own measurements. As a rough guide, 90% and above is described as very close to the original, and 95% to 99% as nearly identical in overall scent character. Where no reported figure exists we show a notes overlap, marked “notes”.'],
  ['Are fragrance clones good quality?', 'Many of the clones listed come from well-known clone houses such as Armaf, Lattafa, Al Haramain and Maison Alhambra, and people often praise their longevity and projection. We have not tested these fragrances ourselves, and fragrances smell different on different people.']
];
const aboutBody = `<article><h1>About ${esc(cfg.siteName)}</h1>
<p class="lead">${esc(cfg.siteName)} is a searchable fragrance dupe database. Find the best perfume dupes, cologne clones and cheaper alternatives to expensive designer and niche scents.</p>
<h2>How to find the best perfume dupes</h2>
<p>Search the database for the original you love and compare it with affordable fragrance clones. Perfume dupes let you get a similar scent profile without overspending, and a database like this makes the discovery quick.</p>
<p>We list published notes, release years, concentrations and prices. We have not smelled or tested these fragrances, and we say where each note list comes from. Our buttons go to Amazon, so please confirm the seller, size and price on the listing before you buy.</p>
${aboutFaq.map(([q, a]) => `<h3>${esc(q)}</h3><p>${esc(a)}</p>`).join('\n')}
<p>The site is supported by Amazon affiliate commissions. See our <a href="/affiliate-disclosure/">affiliate disclosure</a>. Know a dupe we should add, or spotted a mistake? Email <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>.</p>
<p><a class="btn" href="mailto:${esc(cfg.contactEmail)}?subject=Suggest%20a%20dupe">Suggest a dupe</a> <a class="btn btn2" href="mailto:${esc(cfg.contactEmail)}?subject=Report%20an%20issue">Report an issue</a></p>
<span id="similarity"></span>
${disclosureBox}</article>`;
const disclosureBody = `<article><h1>Affiliate Disclosure</h1>
<p><b>${DISCLOSURE}</b></p>
<p>${esc(cfg.siteName)} is a participant in the Amazon Services LLC Associates Program, an affiliate advertising program designed to provide a means for sites to earn advertising fees by advertising and linking to Amazon.com. When you click a link to Amazon on this site and make a qualifying purchase, we may earn a commission at no extra cost to you.</p>
<p>Commissions do not change what we list or how we describe it. Prices and availability on Amazon change at any time, so please check the Amazon listing for current information.</p><p>Our Perfumania, eCosmetics and Fragrance Outlet buttons link to those stores' product pages or search results. Where we show a store price, it comes from that store's product feed, is checked daily and can change at any time. We take part in the CJ Affiliate programs for Perfumania, eCosmetics and Fragrance Outlet, so when you click one of these links and make a qualifying purchase, we may earn a commission at no extra cost to you. Each store sets its own prices and stock, so check the listing before you buy.</p></article>`;
const privacyBody = `<article><h1>Privacy Policy</h1>
<p>Last updated ${esc(cfg.updated)}.</p>
<p>${esc(cfg.siteName)} is a static website. We do not ask you to create an account, and we do not collect personal information through forms. If you email us, we use your address only to reply.</p>
<p><b>Hosting and analytics.</b> The site is delivered through Cloudflare, which may process technical data such as IP addresses to deliver pages and protect the site. We use Cloudflare Web Analytics, which counts page views without cookies and without storing your IP address.</p>
<p><b>Shop link clicks.</b> When you click a link to Amazon, Perfumania, eCosmetics or Fragrance Outlet, we record the store, the page you clicked on, the product search the link leads to and the date. With each click we also record your IP address, your approximate country (worked out by Cloudflare from the IP address) and your device type, operating system and browser (read from the information your browser sends with every request). We use this only to understand which fragrances interest visitors and how they reach the shops, and to spot fake or automated clicks. We do not sell it or share it with anyone, and each click record is deleted automatically after 90 days. To ask about or delete data about you, email us.</p>
<p><b>Third-party links.</b> Links to Amazon and other sites are governed by those sites' own privacy policies. Amazon may use cookies to attribute purchases to our affiliate account. We also load a script from CJ Affiliate (anrdoezrs.net) that can tag links to Jomashop when you click them, and CJ and Jomashop may set cookies to attribute purchases to our account. We do not send CJ anything you type into the site.</p>
<p><b>Your searches.</b> The database search and filters run in your browser. We do not send what you type to a server.</p>
<p><b>Site search.</b> When you type in one of our search boxes, we record the words you searched for, the page you searched on, the date and whether anything was found. We do not store your IP address or any identifier with it, so a search cannot be linked to you. We use this only to see which fragrances people are looking for.</p>
<p><b>Fonts.</b> The site's fonts are served from our own domain, so no font provider receives your visit.</p>
<p>Contact: <a href="mailto:${esc(cfg.contactEmail)}">${esc(cfg.contactEmail)}</a>.</p></article>`;

// ---------- Home ----------
const ordered = [...posts].reverse().map((p, i) => [p, i]).sort((a, b) => (Date.parse(b[0].at || '2026-11-10T00:00:00Z') - Date.parse(a[0].at || '2026-11-10T00:00:00Z')) || a[1] - b[1]).map((x) => x[0]); // newest first by publish time
const entryCard = (p, i) => `<article class="entry${i === 0 ? ' lead-entry' : ''}"><a class="entry-img ph" href="/${p.slug}/" aria-label="${esc(p.title)}">${p.hero ? pic(p.hero) : bottle(p.hero)}</a><div class="entry-body"><span class="pill">${esc(p.kicker)}</span><h2><a href="/${p.slug}/">${esc(p.title)}</a></h2><p>${esc(p.blurb)}</p><a class="more" href="/${p.slug}/">Read the guide →</a></div></article>`;
const topClones = (o) => (o.pairs || []).slice(0, 3);
const featuredCfg = fs.existsSync(path.join(root, 'data', 'featured.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data', 'featured.json'), 'utf8')) : {};
const featIdx = new Map(); // slug -> { Men: 0, ... } position in each tab's pinned list
for (const [g, names] of Object.entries(featuredCfg)) {
  let n = 0;
  for (const nm of names) {
    const f = byFull[nm];
    if (!f || !(f.pairs || []).length) { console.warn(`featured.json (${g}): "${nm}" is not in the database yet, skipped`); continue; }
    if (!featIdx.has(f.slug)) featIdx.set(f.slug, {});
    featIdx.get(f.slug)[g] = n++;
  }
}
const tile = (o) => {
  const ps = topClones(o);
  const fi = featIdx.get(o.slug) || {};
  const gs = [o.gender || 'Unisex', ...Object.keys(fi).filter((g) => g !== o.gender)].join(' ');
  const hay = [o.full, ...(o.aliases || []), ...(o.pairs || []).flatMap((q) => [BY[q.with].full, ...(BY[q.with].aliases || [])])].join(' ').toLowerCase();
  return `<a class="tile" data-g="${esc(gs)}" data-f='${JSON.stringify(fi)}' data-s="${esc(hay)}" href="/compare/${pairSlug(o, BY[o.pairs[0].with])}/" aria-label="Clones of ${esc(o.full)}"><span class="tile-head"><span class="tile-hd"><span class="tile-k">Clones of</span><b class="tile-t">${esc(o.full)}</b></span><span class="tile-img">${pic(o, 'loading="lazy" decoding="async"')}</span></span><ol class="tile-l">${ps.map((q) => `<li><span class="tile-n">${esc(BY[q.with].full)}</span><span class="tile-p${q.rep == null ? ' nt' : ''}">${q.main == null ? '—' : (q.rep != null ? '~' : '') + q.main + '%'}${q.rep == null && q.main != null ? '<small>notes</small>' : ''}</span></li>`).join('')}</ol><span class="tile-go">See all ${o.pairs.length} ${o.pairs.length === 1 ? 'clone' : 'clones'} →</span></a>`;
};
const featRank = (f, g) => { const v = (featIdx.get(f.slug) || {})[g]; return v == null ? 9999 : v; };
const tileList = F.filter((f) => f.role === 'original' && (f.pairs || []).length).sort((x, y) => (y.pairs[0].main ?? -1) - (x.pairs[0].main ?? -1));
// pinned originals first, in the order given, for the tab they are pinned in (client re-sorts per tab using data-f)
const homeBody = `<section class="hero hero-modern hero-slim">
<h1 id="hl">Find the dupe. Skip the markup.</h1><script>(function(){var h=['Shop the dupes. Skip the markup.','Great dupes. Fraction of the price.','Love the original? Meet the dupes.','Dupes worth comparing, without the price tag.','Find your dupes. Keep your money.','Every dupe, side by side with the original.','The smart way to shop fragrance dupes.','Skip the $300 bottle. Find the dupes.','Find the dupe. Skip the markup.'];try{document.getElementById('hl').textContent=h[Math.floor(Math.random()*h.length)]}catch(e){}})()</script>
<form class="hero-search" id="tq-form" action="/" method="get" role="search"><input type="search" id="tq" name="q" placeholder="Search an original or a clone, e.g. Aventus or Khamrah" aria-label="Search the database" autocomplete="off"><button class="btn" type="submit">Search</button></form>
</section>
<div class="gtabs" role="tablist" aria-label="Show originals for"><button type="button" role="tab" class="on" aria-selected="true" data-g="Men">Men</button><button type="button" role="tab" aria-selected="false" data-g="Women">Women</button><button type="button" role="tab" aria-selected="false" data-g="Unisex">Unisex</button></div>
<div class="tiles" id="tiles">${tileList.map((o, i) => tile(o).replace('<a class="tile"', `<a class="tile" data-i="${i}"`)).join('')}</div>
<p class="hh-note tiles-more" id="tiles-empty" hidden></p>
<script>${FZ_SRC}
(function(){var g='Men',lim=1e9,tabs=document.querySelectorAll('.gtabs button'),ts=document.querySelectorAll('#tiles .tile'),q=document.getElementById('tq'),em=document.getElementById('tiles-empty');
function ord(){var arr=Array.prototype.slice.call(ts),c=document.getElementById('tiles');arr.sort(function(a,b){var x=JSON.parse(a.getAttribute('data-f'))[g],y=JSON.parse(b.getAttribute('data-f'))[g];x=x==null?9999:x;y=y==null?9999:y;return x-y||a.getAttribute('data-i')-b.getAttribute('data-i');});arr.forEach(function(t){c.appendChild(t);});}
function run(){ord();var v=fzQ(q.value),w=v?v.split(' '):[],n=0,shown=0;Array.prototype.forEach.call(document.querySelectorAll('#tiles .tile'),function(t){var s=t._z||(t._z=fzN(t.getAttribute('data-s'))),ok=w.length?fzM(s,v):(' '+t.getAttribute('data-g')+' ').indexOf(' '+g+' ')>-1;if(ok)n++;var vis=ok&&shown<lim;if(vis)shown++;t.hidden=!vis;});
em.hidden=n>0;em.textContent=n?'':(w.length?'No match yet. Try the advanced filters, or send us the pair with the Suggest a dupe link below.':'More originals are being added.');}
Array.prototype.forEach.call(tabs,function(b){b.addEventListener('click',function(){g=b.getAttribute('data-g');Array.prototype.forEach.call(tabs,function(x){var on=x===b;x.classList.toggle('on',on);x.setAttribute('aria-selected',on);});run();});});
q.addEventListener('input',function(){run();});document.getElementById('tq-form').addEventListener('submit',function(e){e.preventDefault();run();});
try{var p=new URLSearchParams(location.search).get('q');if(p)q.value=p;}catch(e){}run();})();</script>
${disclosureBox}`;

// ---------- Write ----------
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
fs.cpSync(path.join(root, 'static'), out, { recursive: true });
const assetV = (f) => createHash('md5').update(fs.readFileSync(path.join(root, 'static', f))).digest('hex').slice(0, 8);
const ASSET_VER = Object.fromEntries(['style.css', 'compare.js', 'dupes.js', 'car.js'].filter((f) => fs.existsSync(path.join(root, 'static', f))).map((f) => [f, assetV(f)]));
const versioned = (html) => html.replace(/(href|src)="\/(style\.css|compare\.js|dupes\.js|car\.js)"/g, (m, a, f) => `${a}="/${f}?v=${ASSET_VER[f]}"`);
const write = (rel, html) => { const dir = path.join(out, rel); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'index.html'), versioned(html)); };
const published = '2026-11-10';

write('', page({ title: `${cfg.siteName}: Fragrance Dupes Database`, desc: 'A searchable database of fragrance dupes: designer and niche originals next to the alternatives people compare them to, with published notes and Amazon links.', url: '/', body: homeBody }));
const postPhotos = (p) => { const seen = []; for (const m of p.body.matchAll(/\/fragrance\/([a-z0-9-]+)\//g)) { const f = BY[m[1]]; if (f && !seen.includes(f)) seen.push(f); } p.photoFr = seen; return seen; };
const photoStrip = (p) => { const fr = postPhotos(p).slice(0, 10); return fr.length ? `<div class="post-photos" aria-label="Bottles featured in this post">${fr.map((f) => `<a class="pp" href="/fragrance/${f.slug}/" title="${esc(f.full)}">${pic(f)}<span>${esc(f.full)}</span></a>`).join('')}</div>` : ''; };
for (const p of posts) { if (p.noStrip) continue; const ps = photoStrip(p); if (ps) p.body = p.body.replace(/(<p class="meta">[^<]*<\/p>)/, `$1\n${ps}`); }
for (const p of posts) write(p.slug, page({ title: `${p.title} | ${cfg.siteName}`, desc: p.desc, url: `/${p.slug}/`, body: p.body, type: 'article', image: p.og || null, wide: !!p.cover, datePublished: p.at ? p.at.slice(0, 10) : published, crumbs: [['Home', '/'], ['Latest', '/guides/'], [p.title, `/${p.slug}/`]] }));
write('guides', page({ title: `Latest Fragrance Dupe News and Guides | ${cfg.siteName}`, desc: 'The latest fragrance dupe news and guides: popular pairs, budget picks, winter scents and side-by-side comparisons.', url: '/guides/', body: `<section class="hero"><span class="pill">LATEST</span><h1>Latest fragrance dupe news</h1><p>New dupe picks, season guides, budget lists and side-by-side comparisons.</p></section><div class="cards">${ordered.map((p) => `<a class="postcard" href="/${p.slug}/">${p.cover ? `<span class="pc-cover"><img src="${p.cover}" alt="" loading="lazy"></span>` : ''}${!p.cover && (p.photoFr || []).filter((f) => f.img || f.imageUrl).slice(0, 3).map((f) => `<span class="pc-img">${pic(f)}</span>`).join('') ? `<span class="pc-photos">${(p.photoFr || []).filter((f) => f.img || f.imageUrl).slice(0, 3).map((f) => `<span class="pc-img">${pic(f)}</span>`).join('')}</span>` : ''}<span class="pill">${esc(p.kicker)}</span><h2>${esc(p.title)}</h2><p>${esc(p.blurb)}</p></a>`).join('\n')}</div>${disclosureBox}` }));
write('about', page({ title: `About | ${cfg.siteName}`, desc: 'Dupes Base is a searchable fragrance dupe database. Find perfume dupes, cologne clones and cheaper alternatives to designer and niche fragrances.', url: '/about/', body: aboutBody }));
write('affiliate-disclosure', page({ title: `Affiliate Disclosure | ${cfg.siteName}`, desc: 'Amazon Associates affiliate disclosure.', url: '/affiliate-disclosure/', body: disclosureBody }));
write('privacy', page({ title: `Privacy Policy | ${cfg.siteName}`, desc: 'Privacy policy for Dupes Base.', url: '/privacy/', body: privacyBody }));

// ---- data for client scripts ----
const clientItems = F.map((f) => ({ slug: f.slug, name: f.name, aliases: f.aliases && f.aliases.length ? f.aliases : undefined, brand: f.brand, full: f.full, role: f.role, year: f.year || 0, conc: f.concentration, gender: f.gender, size: f.size, tier: f.tier, top: f.top, heart: f.heart, base: f.base, flat: f.flat, accords: f.accords, season: f.season, nk: f.nk, img: f.img ? 1 : 0, imageUrl: f.imageUrl || '', asin: f.asin || '', link: f.link || '', price: f.price ? { t: priceTxt(f.price), n: priceNote(f.price) } : null }));
const dataJs = 'window.HH_DATA=' + JSON.stringify({ tag: cfg.amazonTag, items: clientItems, pairs: PAIRS.map((p) => ({ a: p.a, b: p.b, pct: p.pct, common: p.common, rep: p.rep, main: p.main, lab: p.lab, hasNotes: p.hasNotes })) }).replace(/</g, '\\u003c') + ';';
const dataHash = createHash('md5').update(dataJs).digest('hex').slice(0, 8);
const dataScript = `<script src="/data.js?v=${dataHash}"></script>`;
fs.writeFileSync(path.join(out, 'data.js'), dataJs);

// ---- database page ----
const dbBody = `<div class="hh-head"><div><span class="pill">DATABASE</span><h1>Fragrance Dupes Database</h1></div></div>
<p class="meta" style="margin:0 0 8px">Search ${F.length} fragrances and ${PAIRS.length} dupe pairs. Notes are as published by the sources named on each page, and we have not tested these fragrances. Buttons go to Amazon.</p>
<div class="hh-bar">
<input type="search" id="hh-q" placeholder="Search a fragrance, house or note…" aria-label="Search fragrances" autocomplete="off">
<div class="hh-views" role="group" aria-label="Layout"><button type="button" class="hh-btn" data-view="pairs" aria-pressed="true">Pairs</button><button type="button" class="hh-btn" data-view="full" aria-pressed="false">Full</button><button type="button" class="hh-btn" data-view="recap" aria-pressed="false">Recap</button><button type="button" class="hh-btn" data-view="preview" aria-pressed="false">Preview</button></div>
<select id="hh-sort" aria-label="Sort"></select>
<button type="button" class="hh-btn" id="hh-filter-btn">Filter</button>
</div>
<div class="hh-meta"><span id="hh-count"></span><span id="hh-active"></span><button type="button" class="hh-clear" id="hh-reset">Reset</button><a class="hh-clear" href="mailto:${esc(cfg.contactEmail)}?subject=Suggest%20a%20dupe">Suggest a dupe</a></div>
<div id="hh-list" class="hh-list hh-pairs"></div>
<button type="button" class="hh-more" id="hh-more">Show more</button>
<p class="hh-note">Notes overlap compares two published note lists. It is not a measure of how similar two fragrances smell. Price tiers are approximate, so check Amazon for the live price. Not every listing is guaranteed, so confirm the seller and size.</p>
${disclosureBox}
<button type="button" id="hh-scrim" aria-label="Close filters"></button>
<aside id="hh-panel" aria-label="Filters"><div class="hh-ph"><b>Filters</b><button type="button" id="hh-close" aria-label="Close">×</button></div><div id="hh-panel-body"></div></aside>`;
write('database', page({ title: `Fragrance Dupes Database: Search and Filter | ${cfg.siteName}`, desc: `Search and filter ${F.length} fragrances and ${PAIRS.length} dupe pairs by gender, price tier, concentration, notes and house.`, url: '/database/', wide: true, body: dbBody, scripts: `${dataScript}<script src="/dupes.js" defer></script>`, crumbs: [['Home', '/'], ['Database', '/database/']] }));

// ---- detail pages ----
const houseCount = {}; for (const f of F) houseCount[f.brand] = (houseCount[f.brand] || 0) + 1;
const houseHref = (b) => (houseCount[b] > 1 ? `/house/${slugify(b)}/` : `/database/?brand=${encodeURIComponent(b)}`);
const kv = (rows) => `<dl class="hh-kv">${rows.filter((r) => r[1] && r[1] !== '?').map((r) => `<div><dt>${esc(r[0])}</dt><dd>${r[2] === 'html' ? r[1] : esc(r[1])}</dd></div>`).join('')}</dl>`;
// ---- perfumers ----
const NOT_PERSON = /in-house|^(banana republic|al-rehab|clean beauty collective|gold star fragrances.*)$/i;
const perfumerNames = (f) => (!f.perfumer || NOT_PERSON.test(f.perfumer)) ? [] : f.perfumer.replace(/\(([^)]+)\)/g, ', $1').split(/\s*(?:,|&|\band\b)\s*/).map((x) => x.trim()).filter((x) => x && !NOT_PERSON.test(x));
const PERFUMERS = {}; for (const f of F) for (const n of perfumerNames(f)) (PERFUMERS[n] = PERFUMERS[n] || []).push(f);
const perfumerHtml = (f) => { const ns = perfumerNames(f); if (!ns.length) return f.perfumer ? esc(f.perfumer) : ''; return ns.map((n) => `<a href="/perfumer/${slugify(n)}/">${esc(n)}</a>`).join(', '); };
const carousel = (f) => {
  if (!f.n) return `<div class="hh-img dv-img">${pic(f, 'fetchpriority="high" decoding="async"')}</div>`;
  const slides = [`<div class="car-s on"><img src="/img/f/${f.slug}/icon.webp" alt="${esc(f.full)} bottle" width="480" height="360" fetchpriority="high" decoding="async"></div>`, ...Array.from({ length: f.n }, (_, i) => `<div class="car-s"><img src="/img/f/${f.slug}/${i + 1}.webp" alt="${esc(f.full)} photo ${i + 1}" width="640" height="640" loading="lazy" decoding="async"></div>`)];
  return `<div class="hh-img dv-img car" data-car role="region" aria-roledescription="carousel" aria-label="${esc(f.full)} photos">
  <div class="car-view">${slides.join('')}</div>
  <button type="button" class="car-b car-prev" aria-label="Previous photo">&#8249;</button><button type="button" class="car-b car-next" aria-label="Next photo">&#8250;</button>
  <div class="car-dots">${slides.map((_, i) => `<button type="button" class="car-d${i ? '' : ' on'}" aria-label="Show photo ${i + 1}"></button>`).join('')}</div></div>`;
};
const nameLink = (f) => `<a class="hh-brand" href="${esc(houseHref(f.brand))}"${houseCount[f.brand] > 1 ? '' : ' rel="nofollow"'} title="See all ${esc(f.brand)} fragrances">${esc(f.brand)}</a> ${esc(f.name)}`;
const similarList = (f) => {
  const rel = new Map();
  const p = pairOf(f);
  (f.origs || []).forEach((q) => rel.set(q.with, q));
  (f.pairs || []).forEach((q) => rel.set(q.with, q));
  return [...rel].map(([s, q]) => `<a class="hh-row" href="/fragrance/${s}/"><span class="hh-rimg">${pic(BY[s])}</span><span class="hh-rmain"><b>${esc(BY[s].full)}</b><span class="hh-rtags"><span class="hh-tag">${roleLabel(BY[s])}</span></span></span><span class="hh-rside"><b>${q.main == null ? '—' : (q.rep != null ? '~' : '') + q.main + '%'}</b><span>${q.main == null ? 'not rated' : q.lab}</span></span></a>`).join('');
};
// Direct answers to "what is X a dupe/clone of" and "best X dupe/clone" searches.
const GENERIC_NAME = /^(eau de (parfum|toilette)|extrait de parfum|parfum|cologne|pour homme|original|man|homme|edp|edt)$/i;
const plainList = (a) => (a.length <= 1 ? a.join('') : a.length === 2 ? a.join(' and ') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1]);
const votesOf = (q) => { const m = /"reminds me of" votes \((\d+) yes/.exec((q.source && q.source.name) || ''); return m ? +m[1] : 0; };
const figTxt = (q) => (q.rep != null ? ` (reported ~${q.main}% match)` : votesOf(q) ? ` (${votesOf(q)} Fragrantica "reminds me of" votes)` : q.main == null ? '' : ` (${q.main}% published notes overlap)`);
const qScore = (q) => (q.rep != null ? 3e6 + q.main : votesOf(q) ? 2e6 + votesOf(q) : q.main != null ? 1e6 + q.main : 0);
const byBest = (arr) => arr.slice().sort((x, y) => qScore(y) - qScore(x));
const quickAnswer = (f) => {
  const A = qaDupeOf(f), B = qaBest(f);
  if (A && B) return { html: A.html + B.html, faq: [...A.faq, ...B.faq], lead: f.role === 'original' ? B.lead + ' ' + A.lead : A.lead + ' ' + B.lead };
  return A || B;
};
const qaDupeOf = (f) => {
  const short = !GENERIC_NAME.test(f.name) && f.name.length > 3 && f.name.toLowerCase() !== f.brand.toLowerCase();
  if ((f.origs || []).length) {
    const os = byBest(f.origs).slice(0, 3), o = BY[os[0].with], more = os.slice(1).map((q) => BY[q.with].full);
    const sn = os[0].source ? os[0].source.name : '';
    const src = /^Reported/i.test(sn) ? ' The similarity figure was supplied to us and is not our own testing.' : sn ? ` Source: ${sn.replace(/ \(.*$/, '')}. We have not tested either.` : ' We have not tested either.';
    const ans = `${f.full} is a dupe (clone) of ${o.full}${figTxt(os[0])}.${more.length ? ` It is also compared to ${plainList(more)}.` : ''}`;
    const faq = [[`What is ${f.full} a dupe of?`, ans + src], [`What is ${f.full} a clone of?`, `${f.full} is a clone of ${o.full}.${more.length ? ` It is also compared to ${plainList(more)}.` : ''}`]];
    if (short) faq.push([`What is ${f.name} a dupe of?`, `${f.name} by ${f.brand} is a dupe of ${o.name} by ${o.brand}.`], [`Is ${f.name} a clone of ${o.name}?`, `Yes. ${f.full} is commonly listed as a clone of ${o.full}${figTxt(os[0])}.`]);
    const html = `<section class="dv-panel qa"><h2>What is ${esc(f.full)} a dupe of?</h2><p class="qa-a"><b>${esc(f.full)}</b> is a dupe (clone) of <a href="/fragrance/${o.slug}/"><b>${esc(o.full)}</b></a>${esc(figTxt(os[0]))}.${more.length ? ` It is also compared to ${os.slice(1).map((q) => `<a href="/fragrance/${BY[q.with].slug}/">${esc(BY[q.with].full)}</a>`).join(' and ')}.` : ''}</p><p class="hh-note">${esc(src.trim())} <a href="/compare/${pairSlug(o, f)}/">Compare ${esc(f.name)} vs ${esc(o.name)}</a>.</p></section>`;
    return { html, faq, lead: `${f.full} is a dupe (clone) of ${o.full}.` };
  }
  return null;
};
const qaBest = (f) => {
  const short = !GENERIC_NAME.test(f.name) && f.name.length > 3 && f.name.toLowerCase() !== f.brand.toLowerCase();
  if ((f.pairs || []).length) {
    const cs = byBest(f.pairs).slice(0, 3), c = BY[cs[0].with], more = cs.slice(1).map((q) => BY[q.with].full);
    const basis = cs[0].rep != null ? 'the closest reported match we list' : votesOf(cs[0]) ? 'the most-voted comparison we list' : cs[0].main != null ? 'the closest match on published notes' : 'the most compared alternative we list';
    const ans = `The best ${f.full} dupe is ${c.full}${figTxt(cs[0])}, ${basis}.${more.length ? ` Other ${f.name} clones: ${plainList(more)}.` : ''}`;
    const faq = [[`What is the best ${f.full} dupe?`, ans + ' We have not tested these fragrances.'], [`What is the best ${f.full} clone?`, `The best ${f.name} clone in our database is ${c.full}${figTxt(cs[0])}.${more.length ? ` Others: ${plainList(more)}.` : ''}`]];
    if (short) faq.push([`What is the best ${f.name} dupe?`, `${c.full}${figTxt(cs[0])}.`], [`What is a cheaper alternative to ${f.full}?`, `${c.full} is the alternative most closely compared to ${f.full}${figTxt(cs[0])}.`]);
    const html = `<section class="dv-panel qa"><h2>What is the best ${esc(f.full)} dupe?</h2><p class="qa-a">The best ${esc(f.name)} dupe (clone) is <a href="/fragrance/${c.slug}/"><b>${esc(c.full)}</b></a>${esc(figTxt(cs[0]))}, ${basis}.${more.length ? ` Other ${esc(f.name)} clones: ${cs.slice(1).map((q) => `<a href="/fragrance/${BY[q.with].slug}/">${esc(BY[q.with].full)}</a>`).join(' and ')}.` : ''}</p><p class="hh-note">We have not tested these fragrances. Figures and pairings come from the sources named on each page. <a href="/compare/${pairSlug(f, c)}/">Compare ${esc(f.name)} vs ${esc(c.name)}</a>.</p></section>`;
    return { html, faq, lead: `Best ${f.full} dupe: ${c.full}.` };
  }
  return null;
};
const topThree = (f) => {
  const asOrig = (f.pairs || []).length > 0;
  const arr = (asOrig ? f.pairs : (f.origs || [])).filter((q) => q.main != null).slice().sort((x, y) => y.main - x.main).slice(0, 3);
  if (!arr.length) return '';
  return `<section class="dv-panel top3"><h2>${asOrig ? 'Commonly compared alternatives' : 'Commonly compared to'}</h2><div class="top3-g">${arr.map((q) => { const o = BY[q.with]; const href = asOrig ? pairSlug(f, o) : pairSlug(o, f); return `<a class="top3-c" href="/compare/${href}/"><span class="top3-i">${pic(o, 'loading="lazy" decoding="async"')}</span><span class="top3-n">${esc(o.full)}</span><b class="top3-p">${q.rep != null ? '~' : ''}${q.main}%</b></a>`; }).join('')}</div></section>`;
};
const TAKE_TITLES = ['The Budget Flex', 'Smart Money Pick', 'The Pocket Original', 'Same Vibe, Smaller Bill', 'The Value Play'];
const money = (n) => `$${Math.round(n)}`;
const lc = (a) => a.map((s) => s.toLowerCase());
const joinL = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0]);
// Quick take written from data we hold only: both prices, the reported similarity and the published notes.
const autoTake = (f) => {
  if (f.role !== 'alternative' || !f.pair) return null;
  const o = BY[f.pair.with];
  if (!o) return null;
  const rep = f.pair.rep;
  const cheaper = o.price && f.price && o.price.amount >= f.price.amount * 1.5;
  let t = cheaper
    ? `Want ${o.full} vibes without the ${money(o.price.amount)} price tag? ${f.full} runs about ${money(f.price.amount)}${rep != null ? ` and is reported at ~${rep}% similar` : ''}.`
    : `${f.full} is commonly compared to ${o.full}${rep != null ? ` and is reported at ~${rep}% similar` : ''}.`;
  const bits = [];
  if (f.top.length) bits.push(`${joinL(lc(f.top.slice(0, 2)))} up top`);
  if (f.heart.length) bits.push(`${joinL(lc(f.heart.slice(0, 2)))} in the heart`);
  if (f.base.length) bits.push(`${joinL(lc(f.base.slice(0, 2)))} at the base`);
  if (bits.length) t += ` Published notes include ${joinL(bits)}.`;
  else if (f.flat.length) t += ` Published notes include ${joinL(lc(f.flat.slice(0, 4)))}.`;
  let h = 0; for (const ch of f.slug) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return { title: TAKE_TITLES[h % TAKE_TITLES.length], text: t };
};
const reviewBox = (f) => { const r = f.review || autoTake(f); return r ? `<section class="dv-panel take"><h2><span class="take-k">Quick take</span> ${esc(r.title)}</h2><p class="take-t">${esc(r.text)}</p></section>` : ''; };
// ---------- Note icons + note pages ----------
const NOTE_ICONS = [
  [/bergamot|lemon|citron|lime|yuzu|citrus|grapefruit|verbena|lemongrass|calamansi|kumquat/, '🍋'], [/orange|mandarin|tangerine|clementine|neroli|petitgrain|blossom of orange/, '🍊'],
  [/apple/, '🍏'], [/pear/, '🍐'], [/peach|apricot|nectarine/, '🍑'], [/cherry/, '🍒'], [/strawberr|raspberr|berr|cassis|blackcurrant|currant/, '🍓'], [/pineapple/, '🍍'], [/coconut/, '🥥'], [/melon|watermelon/, '🍈'], [/grape|wine|cognac|rum|whisk|bourbon|liquor|champagne|gin\b/, '🍷'], [/plum|fig|date|prune|fruit|lychee|mango|passion|guava|pomegranate|banana|quince/, '🍇'],
  [/rosemary/, '🌿'], [/rosewood/, '🌲'], [/rose/, '🌹'], [/jasmine|tuberose|gardenia|orange blossom|ylang|frangipani|magnolia|lily|honeysuckle|white flower/, '🌼'], [/lavender|lavandin|violet|iris|orris|lilac|heliotrope|wisteria/, '💜'], [/peony|freesia|geranium|orchid|carnation|mimosa|osmanthus|hibiscus|flower|floral|cyclamen|lotus|narcissus|daffodil|tulip|sakura|cherry blossom|marigold|chamomile/, '🌸'],
  [/vanilla|tonka|benzoin/, '🍦'], [/caramel|praline|toffee|sugar|honey|candy|marshmallow|cotton candy|meringue|dulce|syrup|maple/, '🍯'], [/chocolate|cacao|cocoa/, '🍫'], [/coffee|espresso/, '☕'], [/tea\b|matcha|mate/, '🍵'], [/almond|pistachio|hazelnut|nut|chestnut|walnut|coconut/, '🌰'], [/milk|cream|butter|rice|bread|biscuit|cake|cookie|pastry|croissant|lactonic/, '🥛'],
  [/cinnamon|cardamom|clove|nutmeg|ginger|pepper|saffron|spice|cumin|anise|star anise|coriander|chili|pimento|caraway|juniper/, '🌶️'],
  [/oud|agarwood/, '🪵'], [/cedar|sandalwood|wood|guaiac|vetiver|birch|cypress|pine|fir|cashmeran|akigalawood|ebony|teak|oak|papyrus|haitian|cypriol|rosewood|palo santo|hinoki/, '🌲'],
  [/patchouli|moss|oakmoss|mint|basil|sage|rosemary|thyme|herb|green|leaf|leaves|grass|tea leaf|galbanum|fern|tobacco leaf|violet leaf|artemisia|davana|clary|tarragon|bamboo|ivy|fig leaf/, '🌿'], [/tobacco/, '🍂'],
  [/incense|olibanum|frankincense|myrrh|smoke|smoky|resin|labdanum|elemi|copal|styrax|opoponax|birch tar|cade/, '🔥'],
  [/amber|ambergris|ambroxan|ambrette|ambrox/, '🟠'], [/musk|musc|cashmere|skin|powder|aldehyde|soap|clean|cotton|linen|iso e|cetalox|lorenox|ozonic/, '☁️'],
  [/leather|suede|saddle/, '👜'], [/sea|marine|aquatic|water|salt|ozone|calone|rain|ocean|algae/, '🌊'], [/mineral|metal|flint|stone|ink|gun/, '💎'],
];
const noteIcon = (n) => { const k = n.toLowerCase(); for (const [re, ic] of NOTE_ICONS) if (re.test(k)) return ic; return null; };
const NOTE_MAP = new Map();
for (const f of F) for (const n of new Set(f.allNotes)) { const k = norm(n); if (!NOTE_MAP.has(k)) NOTE_MAP.set(k, { label: n, list: new Set() }); NOTE_MAP.get(k).list.add(f); }
const noteSlug = (k) => slugify(k);
const NOTE_PAGES = [...NOTE_MAP.entries()].filter(([k, v]) => v.list.size >= 3 && noteSlug(k));
const NOTE_PAGE_SET = new Set(NOTE_PAGES.map(([k]) => k));
const noteHref = (n) => { const k = norm(n); return NOTE_PAGE_SET.has(k) ? `/note/${noteSlug(k)}/` : fq('note', k.charAt(0).toUpperCase() + k.slice(1)); };
const noteTile = (n) => { const ic = noteIcon(n); const label = n.replace(/^./, (c) => c.toUpperCase()); return `<a class="nt" href="${esc(noteHref(n))}"${NOTE_PAGE_SET.has(norm(n)) ? '' : ' rel="nofollow"'} title="Fragrances with ${esc(label)}"><span class="nt-i${ic ? '' : ' nt-x'}" aria-hidden="true">${ic || esc(label.charAt(0).toUpperCase())}</span><span class="nt-l">${esc(label)}</span></a>`; };
const noteTag = noteTile;
const pyramid = (f) =>
  f.flat.length
    ? `<div class="nt-grid">${f.flat.map((n) => noteTile(n)).join('')}</div>`
    : [['Top notes', f.top], ['Heart notes', f.heart], ['Base notes', f.base]].filter(([, a]) => a.length).map(([k, a]) => `<h3 class="nl">${k}</h3><div class="nt-grid">${a.map((n) => noteTile(n)).join('')}</div>`).join('');
// ---------- Share cards (1200x630) ----------
const OG_SPECS = [];
const ogSpec = (f) => {
  let p = pairOf(f);
  if (!p) return { slug: f.slug, solo: { name: f.name, brand: f.brand, slug: f.slug }, price: f.price ? Math.round(f.price.amount) : null };
  if (!p.asClone && f.pairs && f.pairs.length) p = f.pairs.filter((q) => q.main != null).sort((a, b) => b.main - a.main)[0] || f.pairs[0];
  const other = BY[p.with];
  const asClone = !!p.asClone || f.role === 'alternative';
  const o = asClone ? other : f, c = asClone ? f : other;
  return { slug: f.slug, orig: { name: o.name, brand: o.brand, slug: o.slug }, clone: { name: c.name, brand: c.brand, slug: c.slug, full: c.full }, origFull: o.full, pct: p.main == null ? null : p.main, rep: p.rep != null, price: c.price ? Math.round(c.price.amount) : null };
};
const ogDesc = (sp, f) => {
  if (sp.solo) return null;
  const rel = sp.pct == null ? 'commonly compared to' : sp.rep ? `~${sp.pct}% similar to` : `${sp.pct}% notes overlap with`;
  const pr = sp.price ? `, about $${sp.price}` : '';
  const tail = ' Published notes, similar fragrances and where to find it on Amazon.';
  return f.role === 'alternative' ? `${f.full}, ${rel} ${sp.origFull}${pr}.${tail}` : `${f.full} alternative: ${sp.clone.full}, ${rel.replace('similar to', 'similar').replace('notes overlap with', 'notes overlap')}${pr}.${tail}`;
};
const withSite = (t) => (t.length + cfg.siteName.length + 3 <= 70 ? `${t} | ${cfg.siteName}` : t);
const fragTitle = (f) => {
  if (f.role === 'alternative' && f.pair && BY[f.pair.with]) {
    const o = BY[f.pair.with]; let t = `${f.full}: Dupe of ${o.full}`;
    if (t.length > 66 && !f.full.includes(o.brand)) { const t2 = `${f.full}: Dupe of ${o.name}`; if (o.name.length > 3) t = t2; }
    return withSite(t);
  }
  const n = (f.pairs || []).length;
  if (f.role === 'original' && n) return withSite(`${f.full} Dupes: ${n} Cheaper Alternative${n === 1 ? '' : 's'}`);
  return `${f.full}: Notes, Dupes and Alternatives | ${cfg.siteName}`;
};

// ---- Fragrance page extras (rolled out page by page) ----
const EXTRAS = new Set(['arabiyat-prestige-marwa']);
const mlOf = (s) => { const m = String(s || '').match(/(\d+(?:\.\d+)?)\s*ml/i); return m ? parseFloat(m[1]) : null; };
const perMl = (f) => { if (!f || !f.price) return null; const ml = mlOf(f.price.size) || mlOf(f.size); return ml ? f.price.amount / ml : null; };
const usdMl = (v) => `$${v < 1 ? v.toFixed(2) : v.toFixed(2)}/ml`;
const extrasBlock = (f) => {
  if (!EXTRAS.has(f.slug)) return { html: '', faq: [] };
  const o = (f.origs || []).length ? BY[byBest(f.origs)[0].with] : null, op = o ? byBest(f.origs)[0] : null;
  const tiles = [];
  if (o) tiles.push(['Closest original', `<a href="/fragrance/${o.slug}/">${esc(o.full)}</a>`, op.main != null ? `${op.main}% closeness` : 'Commonly compared']);
  for (const a of f.aotc || []) tiles.push(['Attack of the Clones', `<a href="/${a.slug}/">Ranked #${a.rank} of ${a.N}</a>`, `${esc(a.orig.name)} Deathmatch${a.rank === 1 ? ' · Winner' : ''}`]);
  const my = perMl(f), om = perMl(o);
  tiles.push(['Price per ml', my ? usdMl(my) : 'Not yet', my ? `${esc(f.price.size || f.size)} bottle` : (om ? `Original: about ${usdMl(om)}` : 'Shows once we have an Amazon price')]);
  if (f.projection || f.longevity) tiles.push(['How long it lasts', esc(f.longevity || 'Not rated yet'), `Projection: ${esc((f.projection || 'not rated').replace(/ \(.*$/, ''))}`]);
  const fs_ = f.factsSource ? `Concentration, size, perfumer and status (in the details box) as listed by ${f.factsSource.url ? `<a href="${esc(f.factsSource.url)}" rel="noopener nofollow" target="_blank">${esc(f.factsSource.name)}</a>` : esc(f.factsSource.name)}.` : '';
  const html = `<section class="dv-panel fx"><h2>At a glance</h2><div class="fx-grid">${tiles.map(([k, v, s]) => `<div class="fx-t"><small>${k}</small><b>${v}</b><span>${s}</span></div>`).join('')}</div>
${fs_ ? `<p class="hh-note">${fs_}</p>` : ''}</section>`;
  const notesTxt = f.allNotes.length ? `Its published notes include ${plainList(f.allNotes.slice(0, 6))}.` : '';
  const acc = f.accords.length ? ` Listed accords: ${plainList(f.accords.slice(0, 4).map((x) => x.toLowerCase()))}.` : '';
  const faq = [];
  if (notesTxt) faq.push([`What does ${f.full} smell like?`, `${notesTxt}${acc} This comes from published note lists, not our own testing.`]);
  if (f.longevity) faq.push([`How long does ${f.full} last?`, `About ${f.longevity.replace(/^about /, '')} on skin, ${f.perfSource ? `as described by ${f.perfSource}` : 'based on wear estimates supplied to DupesBase'}. Skin, climate and number of sprays change this.`]);
  if (f.projection) faq.push([`How strong is ${f.full}'s projection?`, `${f.projection}, ${f.perfSource ? `as described by ${f.perfSource}` : 'based on wear estimates supplied to DupesBase'}.`]);
  for (const a of f.aotc || []) faq.push([`Where does ${f.full} rank among ${a.orig.name} clones?`, `It ranks #${a.rank} of ${a.N} in our ${a.title.replace(/^Attack of the Clones: /, '')}, at ${a.pct}% closeness.`]);
  if (om && my) faq.push([`How much cheaper is ${f.full} than ${o.full}?`, `About ${usdMl(my)} versus ${usdMl(om)} for the original, on the prices listed on DupesBase.`]);
  else if (om) faq.push([`How much does ${o.full} cost per ml?`, `About ${usdMl(om)} on the price listed on DupesBase. Check Amazon for the current price of ${f.full}.`]);
  if (f.concentration || f.size) faq.push([`What size and concentration is ${f.full}?`, `${[f.concentration === 'EDP' ? 'Eau de Parfum' : f.concentration, f.size].filter(Boolean).join(', ')}.`]);
  faq.push([`Is ${f.full} discontinued?`, f.status ? `${f.status}${f.factsSource ? `, according to ${f.factsSource.name.replace(/:.*$/, '')}` : ''}.` : 'We have no report of it being discontinued.']);
  const faqHtml = faqBlock(faq);
  return { html, faq, faqHtml };
};
const ogFile = (slug) => (fs.existsSync(path.join(root, 'static', 'og', slug + '.png')) ? `/og/${slug}.png` : null);
for (const f of F) {
  const p = pairOf(f);
  const other = p ? BY[p.with] : null;
  const sp = ogSpec(f); OG_SPECS.push(sp);
  const qa = quickAnswer(f);
  const fx = extrasBlock(f);
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/database/">Database</a> / <a href="${esc(houseHref(f.brand))}"${houseCount[f.brand] > 1 ? '' : ' rel="nofollow"'}>${esc(f.brand)}</a> / ${esc(f.name)}</nav>
<div class="dv">
<aside class="dv-side">
  <h1 class="hh-title">${nameLink(f)}</h1>
  ${carousel(f)}
  <div class="buy-top">${buyBtn(f, 'hh-buy dv-buy')}</div>
  <a class="btn dv-cmp" href="/compare/?a=${f.slug}" rel="nofollow">Compare with another fragrance</a>
  <div class="dv-box">${kv([['Type', roleLabel(f)], ['Released', f.year ? String(f.year) : ''], ['Concentration', f.concentration], ['Gender', f.gender], ['Size', f.size], ...((f.perfumer || EXTRAS.has(f.slug)) ? [f.perfumer ? ['Perfumer', perfumerHtml(f), 'html'] : ['Perfumer', 'Not listed']] : []), ...(EXTRAS.has(f.slug) ? [['Status', f.status || 'No discontinuation reported']] : []), ['Price tier', f.tier + ' (approx.)'], ...(f.price ? [['Price', priceTxt(f.price) + ' (' + priceNote(f.price) + ')']] : [])])}</div>
  ${similarList(f) ? `<h2 class="dv-sim">${f.role === 'original' ? 'Commonly compared alternatives' : 'Commonly compared to'}</h2>${similarList(f)}` : ''}
  <div class="buy-m">${buyBtn(f, 'hh-buy dv-buy')}</div>
</aside>
<div class="dv-main">
  ${fx.html}
  ${qa ? qa.html : ''}
  ${topThree(f)}
  ${reviewBox(f)}
  ${f.projection || f.longevity ? `<section class="dv-panel"><h2>Projection and longevity</h2><div class="aotc-perf"><span><small>Projection</small>${esc(f.projection || 'Not rated yet')}</span><span><small>Longevity (how long it lasts)</small>${esc(f.longevity || 'Not rated yet')}</span></div></section>` : ''}
  <section class="dv-panel"><h2>Published notes</h2>${f.allNotes.length ? pyramid(f) : '<p class="meta">Not added yet.</p>'}</section>
  ${f.accords.length ? `<section class="dv-panel"><h2>Main accords (as listed)</h2><div class="hh-tags">${f.accords.map((t) => tagA('accord', t)).join('')}</div></section>` : ''}
  ${f.season.length ? `<section class="dv-panel"><h2>Season</h2><div class="hh-tags">${f.season.map((t) => tagA('season', t)).join('')}</div></section>` : ''}
  ${other ? `<section class="dv-panel"><h2>${p.asClone ? 'The original it is compared to' : 'Alternative people compare it to'}</h2><p><a href="/fragrance/${other.slug}/">${esc(other.full)}</a> ${p.main != null ? `· ${esc(mainTxt(p))}${p.rep == null && p.common.length ? ` (${esc(p.common.join(', '))})` : ''}` : ''}. <a href="/compare/${pairSlug(p.asClone ? other : f, p.asClone ? f : other)}/">Compare side by side</a>.</p></section>` : ''}
  ${fx.faqHtml ? `<section class="dv-panel">${fx.faqHtml}</section>` : ''}
  <section class="dv-panel"><h2>Tags</h2><div class="hh-tags">${[tagA('brand', f.brand), f.gender && tagA('gender', f.gender), f.concentration && tagA('conc', f.concentration), tagA('tier', f.tier), tagA('role', roleLabel(f))].filter(Boolean).join('')}</div></section>
  ${disclosureBox}
</div>
</div>`;
  const product = { '@type': 'Product', name: f.full, brand: { '@type': 'Brand', name: f.brand }, description: `${f.full}${f.concentration ? ' ' + f.concentration : ''} for ${f.gender || 'everyone'}. Published notes: ${f.allNotes.join(', ')}.`, ...(f.img ? { image: `${cfg.domain}/img/f/${f.slug}/icon.webp` } : f.imageUrl ? { image: f.imageUrl } : {}) };
  delete product['@type']; const productLd = { ...product };
  const srcName = (x) => { const n = esc(String(x.name).split(' (')[0]); return x.url ? '<a href="' + esc(x.url) + '" rel="noopener nofollow" target="_blank">' + n + '</a>' : n; };
  const sources = [
    f.source && `${f.allNotes.length ? 'Notes' : 'Brand page'}: ${srcName(f.source)}`,
    f.accordsSource && `Accords: ${esc(f.accordsSource)}`,
    f.season.length && `Season: ${f.seasonSource ? esc(f.seasonSource) : 'DupesBase editorial'}`,
    (f.projection || f.longevity) && `Wear: ${f.perfSource ? esc(f.perfSource) : 'DupesBase owner estimates'}`,
    other && `Pairing: ${srcName(p.source)}${p.rep != null ? ' (reported match)' : ' (note overlap)'}`,
  ].filter(Boolean);
  write(`fragrance/${f.slug}`, page({ sources, faq: qa || fx.faq.length ? [...(qa ? qa.faq : []), ...fx.faq] : null, title: fragTitle(f), desc: (qa && (qa.lead + ' Published notes, similar fragrances and where to find it on Amazon.').length <= 160 ? qa.lead + ' Published notes, similar fragrances and where to find it on Amazon.' : qa ? qa.lead : null) || ogDesc(sp, f) || `${f.full}${f.concentration ? ' ' + f.concentration : ''}: published notes (${f.allNotes.slice(0, 5).join(', ')}), ${other ? `commonly compared to ${other.full}, ` : ''}and where to find it on Amazon.`, url: `/fragrance/${f.slug}/`, body, product: null, image: ogFile(f.slug) || (f.img ? `/img/f/${f.slug}/icon.webp` : null), crumbs: [['Home', '/'], ['Database', '/database/'], [f.full, `/fragrance/${f.slug}/`]] }));
}

// ---- house pages ----
const BRANDS = fs.existsSync(path.join(root, 'data', 'brands.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data', 'brands.json'), 'utf8')) : {};
const brandBio = (b) => {
  const x = BRANDS[b]; if (!x) return '';
  return `<section class="brand-bio">${x.logo ? `<img class="brand-logo" src="${esc(x.logo)}" width="120" height="120" alt="${esc(x.name || b)} logo">` : ''}<div class="brand-bio-txt">${x.tagline ? `<p class="brand-tag">${esc(x.tagline)}</p>` : ''}${(x.facts || []).length ? `<ul class="brand-facts">${x.facts.map(([k, v]) => `<li><b>${esc(v)}</b><span>${esc(k)}</span></li>`).join('')}</ul>` : ''}${(x.bio || []).map((p) => `<p>${esc(p)}</p>`).join('')}${x.url ? `<p><a href="${esc(x.url)}" rel="noopener" target="_blank">Visit the official ${esc(x.name || b)} site →</a></p>` : ''}</div></section>`;
};
const houses = Object.keys(houseCount).filter((b) => houseCount[b] > 1).sort();
const houseRow = (f) => `<a class="hh-row" href="/fragrance/${f.slug}/"><span class="hh-rimg">${pic(f)}</span><span class="hh-rmain"><b>${esc(f.full)}</b><span class="hh-rtags">${[roleLabel(f), f.gender, f.concentration].filter(Boolean).map((t) => `<span class="hh-tag">${esc(t)}</span>`).join('')}</span></span><span class="hh-rside"><b>${esc(f.tier)}</b><span>${f.year || ''}</span></span></a>`;
for (const b of houses) {
  const list = F.filter((f) => f.brand === b);
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/database/">Database</a> / ${esc(b)}</nav>
<span class="pill">HOUSE</span><h1>${esc(b)} Fragrances</h1>
${brandBio(b)}
<p class="lead">${esc(b)} has ${list.length} fragrances in our database. Notes are as published by the sources named on each page, and we have not tested them.</p>
<p><a class="btn" href="/database/?brand=${encodeURIComponent(b)}" rel="nofollow">Filter ${esc(b)} in the database</a></p>
<div class="hh-list hh-preview brand-list">${list.map(houseRow).join('\n')}</div>
${disclosureBox}`;
  write(`house/${slugify(b)}`, page({ title: `${b} Fragrances: Notes and Dupes | ${cfg.siteName}`, desc: `Every ${b} fragrance in our dupes database, with published notes and Amazon links.`, url: `/house/${slugify(b)}/`, body, crumbs: [['Home', '/'], ['Database', '/database/'], [b, `/house/${slugify(b)}/`]] }));
}

const PBIO = fs.existsSync(path.join(root, 'data', 'perfumers.json')) ? JSON.parse(fs.readFileSync(path.join(root, 'data', 'perfumers.json'), 'utf8')) : {};
const perfumerBio = (n) => { const x = PBIO[n]; if (!x) return ''; return `<section class="brand-bio"><div class="brand-bio-txt">${(x.facts || []).length ? `<ul class="brand-facts">${x.facts.map(([k, v]) => `<li><b>${esc(v)}</b><span>${esc(k)}</span></li>`).join('')}</ul>` : ''}${(x.bio || []).map((t) => `<p>${esc(t)}</p>`).join('')}</div></section>`; };
const perfumerList = Object.keys(PERFUMERS).sort((a, b) => a.localeCompare(b));
for (const n of perfumerList) {
  const list = PERFUMERS[n].slice().sort((a, b) => (b.year || 0) - (a.year || 0) || a.full.localeCompare(b.full));
  const houses_ = [...new Set(list.map((f) => f.brand))];
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/perfumers/">Perfumers</a> / ${esc(n)}</nav>
<span class="pill">PERFUMER</span><h1>${esc(n)}</h1>
${perfumerBio(n)}
<p class="lead">${list.length} fragrance${list.length > 1 ? 's' : ''} by ${esc(n)} in our database, for ${houses_.map(esc).join(', ')}.</p>
<div class="hh-list hh-preview brand-list">${list.map(houseRow).join('\n')}</div>
${disclosureBox}`;
  write(`perfumer/${slugify(n)}`, page({ title: `${n}: Perfumer, Fragrances and Dupes | ${cfg.siteName}`, desc: `Fragrances created by perfumer ${n} in the DupesBase dupes database, with notes and clones.`, url: `/perfumer/${slugify(n)}/`, body, crumbs: [['Home', '/'], ['Perfumers', '/perfumers/'], [n, `/perfumer/${slugify(n)}/`]] }));
}
{
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / Perfumers</nav>
<span class="pill">PERFUMERS</span><h1>Perfumers</h1>
<p class="lead">The noses behind the fragrances in our database. Pick a perfumer to see everything they made.</p>
<ul class="perf-index">${perfumerList.map((n) => `<li><a href="/perfumer/${slugify(n)}/">${esc(n)}</a> <span>${PERFUMERS[n].length}</span></li>`).join('')}</ul>
${disclosureBox}`;
  write('perfumers', page({ title: `Perfumers | ${cfg.siteName}`, desc: 'Browse fragrances by the perfumer who created them.', url: '/perfumers/', body, crumbs: [['Home', '/'], ['Perfumers', '/perfumers/']] }));
}

// ---- compare pages ----
const cmpShell = (h1, extra, tabs = '') => `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/database/">Database</a> / Comparison Tool</nav>
${tabs}<h1 id="cmp-h1" class="cmp-h1">${esc(h1)}</h1>
<div class="cmp-pickers">
<div class="cmp-pk"><label for="cmp-a">Compare</label><div class="cmp-sb"><input id="cmp-a" type="search" placeholder="Search" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="cmp-a-list"><ul id="cmp-a-list" class="cmp-list" role="listbox" hidden></ul></div></div>
<button type="button" id="cmp-swap" class="cmp-swap" aria-label="Swap fragrances">&#8646;</button>
<div class="cmp-pk"><label for="cmp-b">With</label><div class="cmp-sb"><input id="cmp-b" type="search" placeholder="Search" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="cmp-b-list"><ul id="cmp-b-list" class="cmp-list" role="listbox" hidden></ul></div></div>
</div>
${extra || ''}
<div id="cmp-out"></div>
<section id="cmp-sugg"><h2 class="cmp-sh">Suggestions<span></span></h2><div class="cmp-sgrid">${PAIRS.slice(0, 12).map((p) => `<a href="/compare/${pairSlug(BY[p.a], BY[p.b])}/" data-pair="${p.a},${p.b}"><span class="cmp-sicon">${bottle(BY[p.a])}</span><b>${esc(BY[p.a].full)} <i>vs.</i> ${esc(BY[p.b].full)}</b><span class="cmp-sicon">${bottle(BY[p.b])}</span></a>`).join('')}</div></section>
<p class="hh-note">Notes are as published by the sources named on each fragrance page, and we have not tested these fragrances. Notes overlap compares two published lists and is not a measure of how alike they smell.</p>
${disclosureBox}`;
const itemBySlug = Object.fromEntries(clientItems.map((d) => [d.slug, d]));
const pairData = (p) => ({ a: p.a, b: p.b, pct: p.pct, common: p.common, rep: p.rep, main: p.main, lab: p.lab, hasNotes: p.hasNotes });
const inlineData = (sa, sb) => `<script>window.HH_DATA=${JSON.stringify({ tag: cfg.amazonTag, full: `/data.js?v=${dataHash}`, items: [itemBySlug[sa], itemBySlug[sb]], pairs: PAIRS.filter((p) => [sa, sb].includes(p.a) && [sa, sb].includes(p.b)).map(pairData) }).replace(/</g, '\\u003c')};</script>`;
const cmpScripts = (init) => `${init.a ? inlineData(init.a, init.b) : dataScript}<script id="cmp-init" type="application/json">${JSON.stringify(init)}</script><script src="/compare.js" defer></script>`;
const cloneTabs = (a, b) => {
  const ps = (a.pairs || []);
  if (ps.length < 2) return '';
  return `<nav class="ctabs" aria-label="Other clones of ${esc(a.full)}"><span class="ctabs-k">${ps.length} clones of ${esc(a.full)}</span><div class="ctabs-row">${ps.map((q) => `<a href="/compare/${pairSlug(a, BY[q.with])}/" title="${esc(BY[q.with].full)}"${q.with === b.slug ? ' class="on" aria-current="page"' : ''}>${esc(BY[q.with].name)}<small>${q.main == null ? '' : (q.rep != null ? '~' : '') + q.main + '%'}</small></a>`).join('')}</div></nav><script>(function(){var e=document.querySelector('.ctabs a.on'),r=document.querySelector('.ctabs-row');if(e&&r){var x=e.offsetLeft-r.offsetLeft;if(x+e.offsetWidth>r.clientWidth)r.scrollLeft=x-r.clientWidth/2+e.offsetWidth/2;}})();</script>`;
};
const staticTable = (a, b) => {
  const ov = overlap(a, b), pr = PAIRS.find((q) => q.a === a.slug && q.b === b.slug);
  const rows = [['Type', (f) => roleLabel(f)], ['Concentration', (f) => f.concentration || 'Not listed'], ['Gender', (f) => f.gender || 'Not listed'], ['Released', (f) => f.year || 'Not listed'], ['Approx. price tier', (f) => f.tier], ['Notes', (f) => f.allNotes.join(', ')]];
  return `<div id="cmp-static"><table class="cmp-table"><caption>${esc(a.full)} vs ${esc(b.full)} key facts</caption><thead><tr><th></th><th>${esc(a.full)}</th><th>${esc(b.full)}</th></tr></thead><tbody>${rows.map(([k, fn]) => `<tr><td>${esc(k)}</td><td>${esc(fn(a))}</td><td>${esc(fn(b))}</td></tr>`).join('')}${pr && pr.rep != null ? `<tr><td>Reported similarity</td><td colspan="2">~${pr.rep}% (as supplied to us, not our testing)</td></tr>` : ''}${a.nk.length && b.nk.length ? `<tr><td>Published notes in common</td><td colspan="2">${esc(ov.common.join(', ') || 'None found')} (${ov.pct}% overlap)</td></tr>` : ''}</tbody></table><p><a class="btn" href="${esc(amazonLink(a))}" target="_blank" rel="sponsored nofollow noopener">${esc(a.name)} on Amazon →</a> <a class="btn" href="${esc(amazonLink(b))}" target="_blank" rel="sponsored nofollow noopener">${esc(b.name)} on Amazon →</a></p></div>`;
};
write('compare', page({ title: `Compare Fragrances Side by Side | ${cfg.siteName}`, desc: `Pick any two of ${F.length} fragrances and compare published notes, concentration, gender, price tier and notes overlap side by side.`, url: '/compare/', wide: true, scripts: cmpScripts({}), body: cmpShell('Compare Fragrances'), crumbs: [['Home', '/'], ['Compare', '/compare/']] }));
for (const p of PAIRS) {
  const a = BY[p.a], b = BY[p.b];
  write(`compare/${pairSlug(a, b)}`, page({ title: `${a.full} vs ${b.full}: Notes Comparison | ${cfg.siteName}`, desc: `${a.full} vs ${b.full} compared side by side: ${p.main != null ? mainTxt(p) + ', ' : ''}concentration, gender and price tier.`, url: `/compare/${pairSlug(a, b)}/`, wide: true, scripts: cmpScripts({ a: a.slug, b: b.slug }), body: cmpShell(`${a.full} vs. ${b.full} Comparison`, staticTable(a, b), cloneTabs(a, b)), crumbs: [['Home', '/'], ['Compare', '/compare/'], [`${a.name} vs ${b.name}`, `/compare/${pairSlug(a, b)}/`]] }));
}

for (const [k, v] of NOTE_PAGES) {
  const label = v.label.replace(/^./, (c) => c.toUpperCase());
  const list = [...v.list].sort((a, b) => (b.pairs || []).length + (b.origs || []).length - (a.pairs || []).length - (a.origs || []).length || a.full.localeCompare(b.full));
  const nO = list.filter((f) => f.role === 'original').length;
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/notes/">Notes</a> / ${esc(label)}</nav>
<span class="pill">NOTE</span><h1><span class="nt-h" aria-hidden="true">${noteIcon(label) || ''}</span> Fragrances with ${esc(label)}</h1>
<p class="lead">${list.length} fragrances in our database list ${esc(label.toLowerCase())} as a note: ${nO} originals and ${list.length - nO} dupes or alternatives. Notes are as published by the sources named on each page. We have not tested them.</p>
<p><a class="btn" href="${esc(fq('note', k.charAt(0).toUpperCase() + k.slice(1)))}" rel="nofollow">Filter by ${esc(label)} in the database</a></p>
<div class="hh-list hh-preview brand-list">${list.map(houseRow).join('\n')}</div>
${disclosureBox}`;
  write(`note/${noteSlug(k)}`, page({ title: `Fragrances with ${label}: Originals and Dupes | ${cfg.siteName}`, desc: `${list.length} perfumes and colognes with ${label.toLowerCase()} in their published notes, including designer originals and affordable dupes.`, url: `/note/${noteSlug(k)}/`, body, crumbs: [['Home', '/'], ['Notes', '/notes/'], [label, `/note/${noteSlug(k)}/`]] }));
}
{
  const sorted = [...NOTE_PAGES].sort((a, b) => b[1].list.size - a[1].list.size);
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / Notes</nav>
<span class="pill">NOTES</span><h1>Browse Fragrances by Note</h1>
<p class="lead">Pick a note to see every original and dupe in our database that lists it. Numbers show how many fragrances list each note.</p>
<div class="nt-grid nt-big">${sorted.map(([k, v]) => noteTile(v.label).replace('</span></a>', ` <small>${v.list.size}</small></span></a>`)).join('')}</div>
${disclosureBox}`;
  write('notes', page({ title: `Fragrance Notes: Browse Perfumes and Dupes by Note | ${cfg.siteName}`, desc: `Browse ${sorted.length} fragrance notes, from bergamot to vanilla, and see the originals and dupes that list each one.`, url: '/notes/', body, crumbs: [['Home', '/'], ['Notes', '/notes/']] }));
}
{
  const list = [...AOTC].reverse();
  const body = `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a> / <a href="/guides/">Latest</a> / Attack of the Clones</nav>
<span class="pill">SERIES</span><h1>Attack of the Clones</h1>
<p class="lead">Our deathmatch series. In each one, the top clones of a famous fragrance are ranked from worst to best, with closeness percentages and links to every bottle.</p>
<div class="cards">${list.map((p) => `<a class="postcard" href="/${p.slug}/"><span class="pc-photos"><span class="pc-img">${pic(p.hero)}</span></span><span class="pill">${esc(p.kicker)}</span><h2>${esc(p.title)}</h2><p>${esc(p.blurb)}</p></a>`).join('\n')}</div>
${disclosureBox}`;
  write('attack-of-the-clones', page({ title: `Attack of the Clones: Fragrance Dupe Deathmatches | ${cfg.siteName}`, desc: 'Attack of the Clones: famous fragrances and their top clones, ranked from worst to best with closeness percentages.', url: '/attack-of-the-clones/', body, crumbs: [['Home', '/'], ['Latest', '/guides/'], ['Attack of the Clones', '/attack-of-the-clones/']] }));
}
// ---- sitemap, robots, headers ----
const urls = ['/', ...posts.map((p) => `/${p.slug}/`), '/guides/', '/attack-of-the-clones/', '/database/', ...F.map((f) => `/fragrance/${f.slug}/`), ...houses.map((b) => `/house/${slugify(b)}/`), '/perfumers/', ...perfumerList.map((n) => `/perfumer/${slugify(n)}/`), '/notes/', ...NOTE_PAGES.map(([k]) => `/note/${noteSlug(k)}/`), '/compare/', ...PAIRS.map((p) => `/compare/${pairSlug(BY[p.a], BY[p.b])}/`), '/about/', '/affiliate-disclosure/', '/privacy/'];
fs.writeFileSync(path.join(root, 'tools', 'og-cards.json'), JSON.stringify(OG_SPECS));
fs.writeFileSync(path.join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url><loc>${cfg.domain}${u}</loc><lastmod>${published}</lastmod></url>`).join('\n')}\n</urlset>\n`);
fs.writeFileSync(path.join(out, 'robots.txt'), `User-agent: *\nAllow: /\n# Filtered and pre-filled tool views are the same page as /database/ and /compare/\nDisallow: /database/?\nDisallow: /compare/?\nSitemap: ${cfg.domain}/sitemap.xml\n`);
const longCache = ['/style.css', '/compare.js', '/dupes.js', '/data.js', '/fonts/*'].map((u) => `${u}\n  Cache-Control: public, max-age=31536000, immutable\n`).join('');
const imgCache = ['/img/*', '/og/*', '/og-card.jpg', '/favicon.svg', '/apple-touch-icon.png'].map((u) => `${u}\n  Cache-Control: public, max-age=604800\n`).join('');
fs.writeFileSync(path.join(out, '_headers'), `/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: strict-origin-when-cross-origin\n  X-Frame-Options: DENY\n${longCache}${imgCache}`);
console.log(`Built ${urls.length} pages into ${out} (affiliate tag: ${cfg.amazonTag})`);
