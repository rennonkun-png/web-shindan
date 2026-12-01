// Cloudflare Pages 用のサーバー側の処理。/api/* へのアクセスがここに届きます。
// 設定（任意）は Cloudflare の「Settings → Variables and Secrets」に入れます：
//   ACCESS_CODE（合言葉） / PSI_API_KEY / GEMINI_API_KEY / PLACES_API_KEY
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const BASE_HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8' } });
const fail = e => ({ error: { message: String(e && e.message || e) } });

// 社内・ローカルのアドレスは取得しない
function assertPublic(u) {
  const url = new URL(u);
  if (!/^https?:$/.test(url.protocol)) throw new Error('http / https 以外は取得できません');
  const h = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(h);
  const priv = v4 ? (+v4[1] === 10 || +v4[1] === 127 || +v4[1] === 0 || (+v4[1] === 169 && +v4[2] === 254) || (+v4[1] === 172 && +v4[2] >= 16 && +v4[2] <= 31) || (+v4[1] === 192 && +v4[2] === 168) || (+v4[1] === 100 && +v4[2] >= 64 && +v4[2] <= 127) || +v4[1] >= 224)
    : (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.includes(':'));
  if (priv) throw new Error('社内・ローカルのアドレスは取得できません');
  return url;
}

// HP を取得して、中身をそのまま返す（文字コードの変換はブラウザ側で行う）
async function fetchRaw(target) {
  const started = Date.now();
  let url = target;
  for (let hop = 0; hop < 6; hop++) {
    assertPublic(url);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8', Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) { url = new URL(loc, url).href; continue; }
    const ct = res.headers.get('content-type') || '';
    const textual = !ct || /text|xml|json|html/i.test(ct);
    return new Response(textual ? res.body : null, { status: 200, headers: { ...BASE_HEADERS, 'Content-Type': 'application/octet-stream',
      'X-WD-Raw': '1', 'X-WD-Status': String(res.status), 'X-WD-Final-Url': encodeURIComponent(url), 'X-WD-Content-Type': encodeURIComponent(ct),
      'X-WD-Server': encodeURIComponent(res.headers.get('server') || ''), 'X-WD-Elapsed': String(Date.now() - started) } });
  }
  throw new Error('リダイレクトが多すぎます');
}

function trimPsi(j) {
  if (!j || j.error || !j.lighthouseResult) return j;
  const lh = j.lighthouseResult, audits = {}, cats = {};
  ['largest-contentful-paint', 'first-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time', 'speed-index']
    .forEach(k => { if (lh.audits && lh.audits[k]) audits[k] = { displayValue: lh.audits[k].displayValue }; });
  Object.keys(lh.categories || {}).forEach(k => { cats[k] = { score: lh.categories[k].score }; });
  return { lighthouseResult: { categories: cats, audits } };
}

async function psi(target, key, env) {
  assertPublic(target);
  const q = new URLSearchParams({ url: target, strategy: 'mobile', locale: 'ja' });
  ['performance', 'seo', 'accessibility', 'best-practices'].forEach(c => q.append('category', c));
  const k = key || env.PSI_API_KEY;
  if (k) q.set('key', k);
  const res = await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q, { signal: AbortSignal.timeout(90000) });
  return trimPsi(await res.json());
}

async function apiCall(kind, payload, key, env) {
  if (kind === 'places') {
    const k = key || env.PLACES_API_KEY;
    if (!k) return { error: { message: 'Google Places の API キーが未設定です' } };
    const r = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': k, 'X-Goog-FieldMask': String(payload.mask || '') }, body: JSON.stringify(payload.body) });
    return await r.json();
  }
  if (kind === 'gemini' || kind === 'gemini_models') {
    const k = key || env.GEMINI_API_KEY;
    if (!k) return { error: { message: 'Gemini の API キーが未設定です' } };
    if (kind === 'gemini_models') return await (await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { signal: AbortSignal.timeout(30000), headers: { 'x-goog-api-key': k } })).json();
    const model = String(payload.model || 'gemini-flash-latest').replace(/[^\w.\-]/g, '');
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { method: 'POST', signal: AbortSignal.timeout(90000),
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': k }, body: JSON.stringify(payload.body) });
    return await r.json();
  }
  return { error: { message: 'unknown kind' } };
}

export async function onRequest({ request, env, params }) {
  const url = new URL(request.url);
  const route = [].concat(params.route || []).join('/');
  try {
    // Places の月ごとの回数カウントはここでは保持できないので、Google 側の上限を必ず設定してください（README 参照）
    if (route === 'config') return json({ psi: !!env.PSI_API_KEY, places: !!env.PLACES_API_KEY, gemini: !!env.GEMINI_API_KEY, needCode: !!env.ACCESS_CODE });
    if (env.ACCESS_CODE) {
      let given = request.headers.get('x-access-code') || '';
      try { given = decodeURIComponent(given); } catch {}
      if (given !== env.ACCESS_CODE) return json({ error: { message: '合言葉が違います' }, needCode: true }, 401);
    }
    if (route === 'fetch') {
      const target = url.searchParams.get('url');
      try { return await fetchRaw(target); } catch (e) { return json({ ok: false, url: target, error: String(e && e.message || e) }); }
    }
    if (route === 'psi') { try { return json(await psi(url.searchParams.get('url'), url.searchParams.get('key'), env)); } catch (e) { return json(fail(e)); } }
    if (route === 'call' && request.method === 'POST') {
      try { const { kind, payload, key } = await request.json(); return json(await apiCall(kind, payload || {}, key, env)); } catch (e) { return json(fail(e)); }
    }
    return json({ error: { message: 'not found' } }, 404);
  } catch (e) { return json(fail(e), 500); }
}
