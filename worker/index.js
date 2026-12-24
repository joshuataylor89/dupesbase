// DupesBase Worker: static assets are served by Cloudflare before this runs.
// This script only handles /api/* requests: it records what visitors type into the
// site's search boxes (the words only, no IP address or other identifier) and shows a
// private report to the site owner.
import { DurableObject } from 'cloudflare:workers';

const MAX_LEN = 80;
const WHERE = new Set(['home', 'database', 'compare']);
const STORES = new Set(['amazon', 'jomashop', 'perfumania', 'ecosmetics', 'fragranceoutlet']);
const clean = (s) => String(s || '').normalize('NFKC').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, MAX_LEN);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export class SearchLog extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS searches (
      term TEXT NOT NULL, place TEXT NOT NULL, day TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0, zero INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (term, place, day))`);
  }
  add(term, place, results) {
    const day = new Date().toISOString().slice(0, 10);
    this.sql.exec(`INSERT INTO searches (term, place, day, hits, zero) VALUES (?, ?, ?, 1, ?)
      ON CONFLICT (term, place, day) DO UPDATE SET hits = hits + 1, zero = zero + excluded.zero`, term, place, day, results === 0 ? 1 : 0);
  }
  event(store, path, item, ip, country, device, os, browser) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS click_events (
      ts TEXT NOT NULL, store TEXT, path TEXT, item TEXT, ip TEXT, country TEXT, device TEXT, os TEXT, browser TEXT)`);
    this.sql.exec(`INSERT INTO click_events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, new Date().toISOString(), store, path, item, ip, country, device, os, browser);
    this.sql.exec(`DELETE FROM click_events WHERE ts < ?`, new Date(Date.now() - 90 * 864e5).toISOString());
  }
  events(days) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS click_events (
      ts TEXT NOT NULL, store TEXT, path TEXT, item TEXT, ip TEXT, country TEXT, device TEXT, os TEXT, browser TEXT)`);
    const since = new Date(Date.now() - days * 864e5).toISOString();
    return this.sql.exec(`SELECT * FROM click_events WHERE ts >= ? ORDER BY ts DESC LIMIT 500`, since).toArray();
  }
  click(store, path, item) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS clicks (
      store TEXT NOT NULL, path TEXT NOT NULL, item TEXT NOT NULL, day TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (store, path, item, day))`);
    const day = new Date().toISOString().slice(0, 10);
    this.sql.exec(`INSERT INTO clicks (store, path, item, day, hits) VALUES (?, ?, ?, ?, 1)
      ON CONFLICT (store, path, item, day) DO UPDATE SET hits = hits + 1`, store, path, item, day);
  }
  clicks(days) {
    this.sql.exec(`CREATE TABLE IF NOT EXISTS clicks (
      store TEXT NOT NULL, path TEXT NOT NULL, item TEXT NOT NULL, day TEXT NOT NULL,
      hits INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (store, path, item, day))`);
    const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const top = this.sql.exec(`SELECT store, item, path, SUM(hits) AS hits, MAX(day) AS last FROM clicks WHERE day >= ?
      GROUP BY store, item, path ORDER BY hits DESC, last DESC LIMIT 500`, since).toArray();
    const daily = this.sql.exec(`SELECT day, store, SUM(hits) AS hits FROM clicks WHERE day >= ? GROUP BY day, store ORDER BY day DESC, store`, since).toArray();
    return { top, daily };
  }
  report(days) {
    const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
    const top = this.sql.exec(`SELECT term, SUM(hits) AS hits, SUM(zero) AS zero, GROUP_CONCAT(DISTINCT place) AS places, MAX(day) AS last
      FROM searches WHERE day >= ? GROUP BY term ORDER BY hits DESC, last DESC LIMIT 500`, since).toArray();
    const daily = this.sql.exec(`SELECT day, SUM(hits) AS hits, COUNT(DISTINCT term) AS terms FROM searches WHERE day >= ? GROUP BY day ORDER BY day DESC`, since).toArray();
    return { since, top, daily };
  }
}

const stub = (env) => env.SEARCH_LOG.get(env.SEARCH_LOG.idFromName('global'));

function sameKey(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function ua(u) {
  u = String(u || '');
  const device = /iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i.test(u) ? 'Tablet' : /Mobi|iPhone|iPod|Android.*Mobile|Windows Phone/i.test(u) ? 'Mobile' : u ? 'Desktop' : 'Unknown';
  const os = /iPhone|iPad|iPod/.test(u) ? 'iOS' : /Android/.test(u) ? 'Android' : /Windows/.test(u) ? 'Windows' : /Mac OS X|Macintosh/.test(u) ? 'macOS' : /CrOS/.test(u) ? 'ChromeOS' : /Linux/.test(u) ? 'Linux' : 'Other';
  const browser = /Edg\//.test(u) ? 'Edge' : /OPR\/|Opera/.test(u) ? 'Opera' : /SamsungBrowser/.test(u) ? 'Samsung Internet' : /CriOS|Chrome\//.test(u) ? 'Chrome' : /FxiOS|Firefox\//.test(u) ? 'Firefox' : /Safari\//.test(u) ? 'Safari' : 'Other';
  return { device, os, browser };
}

function page(r, days, c, ev) {
  const zeroes = r.top.filter((x) => x.zero > 0);
  const row = (x) => `<tr><td>${esc(x.term)}</td><td>${x.hits}</td><td>${x.zero}</td><td>${esc(x.places)}</td><td>${esc(x.last)}</td></tr>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Site searches | DupesBase</title>
<style>body{font:15px/1.5 system-ui,sans-serif;margin:0;padding:16px;background:#fff;color:#111;max-width:960px}h1{font-size:22px}table{border-collapse:collapse;width:100%;margin:8px 0 24px}th,td{text-align:left;padding:6px 8px;border-bottom:1px solid #e5e5e5;font-size:14px}th{background:#f6f6f6}small{color:#666}.wrap{overflow-x:auto}@media(prefers-color-scheme:dark){body{background:#111;color:#eee}th{background:#222}th,td{border-color:#333}small{color:#aaa}}</style></head><body>
<h1>Shop clicks and site searches</h1>
<p><small>Last ${days} days (since ${esc(r.since)}). Words typed into the search boxes only; no IP addresses or visitor IDs are stored. "No results" means the search box showed nothing for that term. Change the period with &amp;days=7 or &amp;days=90.</small></p>
<h2>Shop link clicks (${c.top.reduce((a, x) => a + x.hits, 0)})</h2><p><small>Clicks on the Amazon and Jomashop buttons. A click is not a sale: check Amazon Associates for orders.</small></p>
<div class="wrap"><table><tr><th>Store</th><th>Product searched</th><th>Clicked on page</th><th>Clicks</th><th>Last</th></tr>${c.top.map((x) => `<tr><td>${esc(x.store)}</td><td>${esc(x.item)}</td><td>${esc(x.path)}</td><td>${x.hits}</td><td>${esc(x.last)}</td></tr>`).join('') || '<tr><td colspan="5">None yet.</td></tr>'}</table></div>
<div class="wrap"><table><tr><th>Day</th><th>Store</th><th>Clicks</th></tr>${c.daily.map((d) => `<tr><td>${esc(d.day)}</td><td>${esc(d.store)}</td><td>${d.hits}</td></tr>`).join('') || '<tr><td colspan="3">None yet.</td></tr>'}</table></div>
<h2>Recent clicks (${ev.length})</h2><p><small>Each click with time (UTC), IP address, country and device. Kept for 90 days, then deleted automatically.</small></p>
<div class="wrap"><table><tr><th>Time</th><th>Store</th><th>Product</th><th>Page</th><th>IP</th><th>Country</th><th>Device</th><th>OS</th><th>Browser</th></tr>${ev.map((x) => `<tr><td>${esc(x.ts.slice(0, 16).replace('T', ' '))}</td><td>${esc(x.store)}</td><td>${esc(x.item)}</td><td>${esc(x.path)}</td><td>${esc(x.ip)}</td><td>${esc(x.country)}</td><td>${esc(x.device)}</td><td>${esc(x.os)}</td><td>${esc(x.browser)}</td></tr>`).join('') || '<tr><td colspan="9">None yet.</td></tr>'}</table></div>
<h2>Searches with no results (${zeroes.length})</h2><p><small>Fragrances people looked for that the site could not show. These are the best candidates to add.</small></p>
<div class="wrap"><table><tr><th>Search</th><th>Times</th><th>No results</th><th>Where</th><th>Last</th></tr>${zeroes.map(row).join('') || '<tr><td colspan="5">None yet.</td></tr>'}</table></div>
<h2>All searches (${r.top.length})</h2>
<div class="wrap"><table><tr><th>Search</th><th>Times</th><th>No results</th><th>Where</th><th>Last</th></tr>${r.top.map(row).join('') || '<tr><td colspan="5">None yet.</td></tr>'}</table></div>
<h2>By day</h2>
<div class="wrap"><table><tr><th>Day</th><th>Searches</th><th>Different terms</th></tr>${r.daily.map((d) => `<tr><td>${esc(d.day)}</td><td>${d.hits}</td><td>${d.terms}</td></tr>`).join('') || '<tr><td colspan="3">None yet.</td></tr>'}</table></div>
</body></html>`;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // One canonical address: https://dupesbase.com (no www, no http)
    if (/(^|\.)dupesbase\.com$/.test(url.hostname) && (url.hostname !== 'dupesbase.com' || url.protocol === 'http:')) {
      url.hostname = 'dupesbase.com'; url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname === '/api/search' && req.method === 'POST') {
      const origin = req.headers.get('origin') || '';
      if (origin && origin !== url.origin && !/^https:\/\/(www\.)?dupesbase\.com$/.test(origin)) return new Response(null, { status: 204 });
      let body = {};
      try { const t = await req.text(); if (t.length < 500) body = JSON.parse(t); } catch (e) {}
      const term = clean(body.q), place = WHERE.has(body.w) ? body.w : '';
      if (term.length >= 2 && place) {
        const n = Number.isFinite(body.n) ? body.n : -1;
        await stub(env).add(term, place, n);
      }
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/click' && req.method === 'POST') {
      const origin = req.headers.get('origin') || '';
      if (origin && origin !== url.origin && !/^https:\/\/(www\.)?dupesbase\.com$/.test(origin)) return new Response(null, { status: 204 });
      let body = {};
      try { const t = await req.text(); if (t.length < 1000) body = JSON.parse(t); } catch (e) {}
      const store = STORES.has(body.s) ? body.s : '';
      const path = String(body.p || '').replace(/[^a-z0-9\-\/]/gi, '').slice(0, 160);
      const item = clean(body.i).slice(0, 120);
      if (store && path.startsWith('/')) {
        const ip = req.headers.get('cf-connecting-ip') || '';
        const country = (req.cf && req.cf.country) || '';
        const d = ua(req.headers.get('user-agent'));
        await stub(env).click(store, path, item);
        await stub(env).event(store, path, item, ip, country, d.device, d.os, d.browser);
        console.log(JSON.stringify({ event: 'shop_click', store, path, item, ip, country, ...d }));
      }
      return new Response(null, { status: 204 });
    }
    if (url.pathname === '/api/searches' && req.method === 'GET') {
      const key = env.REPORT_KEY || '';
      if (!key) return new Response('The search report is not switched on yet: add a REPORT_KEY secret to this Worker in Cloudflare.', { status: 503 });
      if (!sameKey(url.searchParams.get('key') || '', key)) return new Response('Not found', { status: 404 });
      const days = Math.min(Math.max(parseInt(url.searchParams.get('days') || '30', 10) || 30, 1), 365);
      const r = await stub(env).report(days);
      const c = await stub(env).clicks(days);
      const ev = await stub(env).events(days);
      if (url.searchParams.get('format') === 'json') return Response.json({ ...r, clicks: c, clickEvents: ev }, { headers: { 'cache-control': 'no-store' } });
      return new Response(page(r, days, c, ev), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
    }
    // Recording endpoints are not pages: crawlers that open them go to the database
    if ((url.pathname === '/api/search' || url.pathname === '/api/click') && (req.method === 'GET' || req.method === 'HEAD')) {
      return Response.redirect('https://dupesbase.com/database/', 301);
    }
    return env.ASSETS.fetch(req);
  },
};
