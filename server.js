// 医院WEB診断 — ローカル / 社内サーバー用（依存パッケージなし・Node.js 18 以上）
//   起動: node server.js   → http://localhost:3000
//   PageSpeed Insights の API キーは環境変数 PSI_API_KEY で渡せます（無料）。
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const dns = require('dns').promises;
const net = require('net');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MAX_BYTES = 3 * 1024 * 1024;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
}

async function assertPublicUrl(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('http / https 以外は取得できません');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (process.env.WD_SKIP_DNS_CHECK === '1' && !net.isIP(host)) return url;   // プロキシ経由でしか名前解決できない環境の検証用
  const addrs = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) throw new Error('社内・ローカルのアドレスは取得できません');
  return url;
}

function detectCharset(contentType, bytes) {
  const m = /charset=([\w-]+)/i.exec(contentType || '');
  if (m) return m[1];
  const head = Buffer.from(bytes.slice(0, 4096)).toString('latin1');
  const mm = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head);
  return mm ? mm[1] : 'utf-8';
}

function decode(bytes, charset) {
  let cs = (charset || 'utf-8').toLowerCase();
  if (cs === 'shift-jis' || cs === 'sjis' || cs === 'x-sjis' || cs === 'windows-31j' || cs === 'cp932') cs = 'shift_jis';
  try { return new TextDecoder(cs).decode(bytes); } catch { return new TextDecoder('utf-8').decode(bytes); }
}

async function fetchPage(target) {
  const started = Date.now();
  let url = target;
  for (let hop = 0; hop < 6; hop++) {
    await assertPublicUrl(url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 20000);
    let res;
    try {
      res = await fetch(url, { redirect: 'manual', signal: ctrl.signal, headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8', Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
    } finally { clearTimeout(timer); }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location'), url).href;
      continue;
    }
    const reader = res.body ? res.body.getReader() : null;
    const chunks = []; let size = 0;
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value); size += value.length;
        if (size > MAX_BYTES) { try { await reader.cancel(); } catch {} break; }
      }
    }
    const bytes = new Uint8Array(size > MAX_BYTES ? MAX_BYTES : size);
    let off = 0;
    for (const c of chunks) { const take = Math.min(c.length, bytes.length - off); if (take <= 0) break; bytes.set(c.subarray(0, take), off); off += take; }
    const ct = res.headers.get('content-type') || '';
    return {
      ok: res.status < 400, status: res.status, url: target, finalUrl: url, contentType: ct,
      server: res.headers.get('server') || '', poweredBy: res.headers.get('x-powered-by') || '',
      bytes: size, elapsedMs: Date.now() - started,
      html: /text|xml|json|html/i.test(ct) || !ct ? decode(bytes, detectCharset(ct, bytes)) : ''
    };
  }
  throw new Error('リダイレクトが多すぎます');
}

// PageSpeed Insights の応答は大きいので必要な部分だけ返す
function trimPsi(j) {
  if (!j || j.error || !j.lighthouseResult) return j;
  const lh = j.lighthouseResult, pick = {};
  ['largest-contentful-paint', 'first-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time', 'speed-index', 'interactive']
    .forEach(k => { if (lh.audits && lh.audits[k]) pick[k] = { displayValue: lh.audits[k].displayValue, numericValue: lh.audits[k].numericValue }; });
  const cats = {};
  Object.keys(lh.categories || {}).forEach(k => { cats[k] = { score: lh.categories[k].score }; });
  return { lighthouseResult: { categories: cats, audits: pick, fetchTime: lh.fetchTime } };
}

async function psi(target, key) {
  await assertPublicUrl(target);
  const q = new URLSearchParams({ url: target, strategy: 'mobile', locale: 'ja' });
  ['performance', 'seo', 'accessibility', 'best-practices'].forEach(c => q.append('category', c));
  const k = key || process.env.PSI_API_KEY;
  if (k) q.set('key', k);
  const res = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q, { signal: AbortSignal.timeout(90000) });
  return trimPsi(await res.json());
}

// Google Places の呼び出し回数を月ごとに数え、上限（既定 900 回。無料枠 1,000 回の手前）で止めます
const USAGE_FILE = path.join(__dirname, 'places-usage.json');
const PLACES_LIMIT = Number(process.env.PLACES_MONTHLY_LIMIT || 900);
const placesMonth = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit' }).format(new Date());
function placesUsage() { try { return JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8')); } catch { return {}; } }
function placesCount(sku) {
  const u = placesUsage(), key = sku + '_' + placesMonth();
  if ((u[key] || 0) >= PLACES_LIMIT) return `今月の Google マップ自動取得は上限（${PLACES_LIMIT} 回）に達したため止めています。手入力してください`;
  u[key] = (u[key] || 0) + 1;
  fs.writeFileSync(USAGE_FILE, JSON.stringify(u));
  return '';
}

// Google Places（MEO）と Gemini（AI の回答確認）。キーは画面の設定か環境変数 PLACES_API_KEY / GEMINI_API_KEY
async function apiCall(kind, payload, key) {
  if (kind === 'places') {
    const k = key || process.env.PLACES_API_KEY;
    if (!k) return { error: { message: 'Google Places の API キーが未設定です' } };
    const over = placesCount(String(payload.mask || '').includes('reviews') ? 'A' : 'B');
    if (over) return { error: { message: over } };
    const r = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': k, 'X-Goog-FieldMask': String(payload.mask || '') }, body: JSON.stringify(payload.body) });
    return await r.json();
  }
  if (kind === 'gemini') {
    const k = key || process.env.GEMINI_API_KEY;
    if (!k) return { error: { message: 'Gemini の API キーが未設定です' } };
    const model = String(payload.model || 'gemini-flash-latest').replace(/[^\w.\-]/g, '');
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify(payload.body) });
    return await r.json();
  }
  if (kind === 'gemini_models') {
    const k = key || process.env.GEMINI_API_KEY;
    if (!k) return { error: { message: 'Gemini の API キーが未設定です' } };
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { signal: AbortSignal.timeout(30000), headers: { 'x-goog-api-key': k } });
    return await r.json();
  }
  return { error: { message: 'unknown kind' } };
}

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/fetch') {
      const target = u.searchParams.get('url');
      try { return send(res, 200, await fetchPage(target)); }
      catch (e) { return send(res, 200, { ok: false, url: target, error: String(e && e.message || e) }); }
    }
    if (u.pathname === '/api/psi') {
      try { return send(res, 200, await psi(u.searchParams.get('url'), u.searchParams.get('key'))); }
      catch (e) { return send(res, 200, { error: { message: String(e && e.message || e) } }); }
    }
    if (u.pathname === '/api/config') return send(res, 200, { psi: !!process.env.PSI_API_KEY, places: !!process.env.PLACES_API_KEY, gemini: !!process.env.GEMINI_API_KEY,
      placesUsed: Math.max(0, ...['A', 'B'].map(k => placesUsage()[k + '_' + placesMonth()] || 0)), placesLimit: PLACES_LIMIT });
    if (u.pathname === '/api/call' && req.method === 'POST') {
      let raw = '';
      for await (const ch of req) { raw += ch; if (raw.length > 200000) break; }
      try { const { kind, payload, key } = JSON.parse(raw); return send(res, 200, await apiCall(kind, payload, key)); }
      catch (e) { return send(res, 200, { error: { message: String(e && e.message || e) } }); }
    }
    let p = path.normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, '');
    if (!p) p = 'index.html';
    const file = path.join(PUBLIC, p);
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'forbidden', 'text/plain');
    fs.readFile(file, (err, data) => err ? send(res, 404, 'not found', 'text/plain') : send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream'));
  } catch (e) { send(res, 500, { error: String(e) }); }
}).listen(PORT, () => console.log(`医院WEB診断: http://localhost:${PORT}`));
