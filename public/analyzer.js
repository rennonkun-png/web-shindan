// HP の取得と項目チェック
(function () {
  const WD = window.WD;

  const isGAS = () => !!(window.google && google.script && google.script.run);
  const gasCall = (fn, ...args) => new Promise((res, rej) => google.script.run.withSuccessHandler(res).withFailureHandler(rej)[fn](...args));

  // サーバーへの呼び出し。合言葉が設定されているサーバーでは、最初に 1 回だけ聞いてブラウザに保存します
  const getCode = () => { try { return localStorage.getItem('wd_code') || ''; } catch { return ''; } };
  async function server(path, opt) {
    for (let t = 0; t < 3; t++) {
      const o = Object.assign({}, opt, { headers: Object.assign({}, opt && opt.headers, { 'X-Access-Code': encodeURIComponent(getCode()) }) });
      const r = await fetch(path, o);
      if (r.status !== 401) return r.headers.get('X-WD-Raw') ? await rawPage(r) : await r.json();
      const c = prompt(t ? '合言葉が違います。もう一度入れてください' : 'このツールの合言葉を入れてください');
      if (c == null) return { ok: false, error: '合言葉が必要です' };
      try { localStorage.setItem('wd_code', c.trim()); } catch {}
    }
    return { ok: false, error: '合言葉が違います' };
  }
  // サーバーが中身をそのまま返してきたとき（Cloudflare）。文字コードの変換はここで行う
  async function rawPage(r) {
    const hd = k => { try { return decodeURIComponent(r.headers.get(k) || ''); } catch { return ''; } };
    let bytes = new Uint8Array(await r.arrayBuffer());
    const size = bytes.length;
    if (size > 3 * 1024 * 1024) bytes = bytes.subarray(0, 3 * 1024 * 1024);
    const ct = hd('X-WD-Content-Type'), status = +r.headers.get('X-WD-Status') || 0;
    let cs = (/charset=([\w-]+)/i.exec(ct) || [])[1];
    if (!cs) { const head = new TextDecoder('latin1').decode(bytes.subarray(0, 4096)); cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1] || 'utf-8'; }
    if (/^(sjis|x-sjis|shift-jis|windows-31j|cp932)$/i.test(cs)) cs = 'shift_jis';
    let html = '';
    try { html = new TextDecoder(cs).decode(bytes); } catch { html = new TextDecoder('utf-8').decode(bytes); }
    return { ok: status < 400, status, finalUrl: hd('X-WD-Final-Url'), contentType: ct, server: hd('X-WD-Server'), poweredBy: '', bytes: size, elapsedMs: +r.headers.get('X-WD-Elapsed') || 0, html };
  }
  WD.fetchPage = async function (url) {
    try {
      if (isGAS()) return await gasCall('fetchPage', url);
      const r = await server('api/fetch?url=' + encodeURIComponent(url));
      if (r && !r.url) r.url = url;
      return r;
    } catch (e) { return { ok: false, url, error: String(e && e.message || e) }; }
  };

  WD.runPSI = async function (url, key) {
    try {
      let j;
      if (key) {
        const q = new URLSearchParams({ url, strategy: 'mobile', locale: 'ja', key });
        ['performance', 'seo', 'accessibility', 'best-practices'].forEach(c => q.append('category', c));
        j = await (await fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q)).json();
      } else if (isGAS()) j = await gasCall('psi', url);
      else j = await server('api/psi?url=' + encodeURIComponent(url));
      if (!j || j.error || !j.lighthouseResult) {
        const msg = j && j.error ? (j.error.message || String(j.error)) : '応答なし';
        return { error: /quota|Quota|429/.test(msg) ? 'PageSpeed の無料枠を使い切りました（設定で自分の API キーを入れてください）' : msg };
      }
      const lh = j.lighthouseResult, c = lh.categories, a = lh.audits || {};
      const sc = k => c[k] && c[k].score != null ? Math.round(c[k].score * 100) : null;
      const dv = k => a[k] ? a[k].displayValue : '';
      return { perf: sc('performance'), seo: sc('seo'), a11y: sc('accessibility'), bp: sc('best-practices'),
        lcp: dv('largest-contentful-paint'), fcp: dv('first-contentful-paint'), cls: dv('cumulative-layout-shift'), tbt: dv('total-blocking-time'), si: dv('speed-index') };
    } catch (e) { return { error: String(e && e.message || e) }; }
  };

  async function pool(items, n, fn) {
    const out = new Array(items.length); let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
    return out;
  }

  function parsePage(res) {
    const html = res && res.html || '';
    const doc = new DOMParser().parseFromString(html, 'text/html');
    let text = '';
    if (doc.body) {
      const b = doc.body.cloneNode(true);
      b.querySelectorAll('script,style,noscript,template,svg').forEach(e => e.remove());
      text = (b.textContent || '').replace(/\s+/g, ' ').trim();
    }
    return { url: res.url, finalUrl: res.finalUrl || res.url, ok: !!res.ok, status: res.status, error: res.error, html, doc, text,
      title: (doc.title || '').trim(), bytes: res.bytes, elapsedMs: res.elapsedMs, server: res.server, poweredBy: res.poweredBy };
  }

  const sameSite = (a, b) => a.replace(/^www\./, '') === b.replace(/^www\./, '');

  function linksOf(page) {
    const out = [];
    page.doc.querySelectorAll('a[href]').forEach(a => {
      const href = a.getAttribute('href') || '';
      if (/^(javascript:|#)/i.test(href)) return;
      let abs = href;
      try { if (!/^(tel:|mailto:)/i.test(href)) abs = new URL(href, page.finalUrl).href; } catch { return; }
      out.push({ href: abs, raw: href, text: ((a.textContent || '') + ' ' + (a.getAttribute('title') || '') + ' ' + [...a.querySelectorAll('img[alt]')].map(i => i.alt).join(' ')).replace(/\s+/g, ' ').trim(), el: a });
    });
    return out;
  }

  const KEY_PAGES = [
    ['first', /初診|はじめて|初めて|first/i], ['access', /アクセス|access|地図|交通/i], ['price', /料金|費用|price|fee|自費|自由診療/i],
    ['doctor', /院長|医師|ドクター|doctor|staff|スタッフ|紹介/i], ['faq', /よくある|faq|q&a|質問/i], ['news', /お知らせ|ニュース|news|ブログ|blog|コラム|column|topics|info/i],
    ['recruit', /採用|求人|recruit/i], ['guide', /診療案内|診療内容|treatment|medical|menu|診療科目|治療/i], ['reserve', /予約|reserve/i], ['contact', /問い合わせ|問合せ|contact|inquiry/i],
    ['monshin', /問診/i], ['facility', /院内|設備|facility/i]
  ];

  function extractDates(text, now) {
    const out = [];
    const re = /(20\d{2})\s*[.\/年\-]\s*(\d{1,2})\s*[.\/月\-]\s*(\d{1,2})/g; let m;
    while ((m = re.exec(text))) {
      const d = new Date(+m[1], +m[2] - 1, +m[3]);
      if (d.getMonth() === +m[2] - 1 && d <= new Date(now.getTime() + 86400000) && d.getFullYear() >= 2005) out.push(d);
    }
    return out;
  }

  function extractPhones(text, links) {
    const set = new Set();
    links.filter(l => /^tel:/i.test(l.raw)).forEach(l => set.add(l.raw.replace(/\D/g, '')));
    const re = /0\d{1,4}[-‐－ー―\s(（)）]{0,2}\d{1,4}[-‐－ー―\s)）]{0,2}\d{3,4}/g; let m;
    while ((m = re.exec(text))) { const d = m[0].replace(/\D/g, ''); if (d.length >= 10 && d.length <= 11) set.add(d); }
    return [...set];
  }

  function detectServices(blob) {
    const found = {};
    Object.keys(WD.SERVICES).forEach(k => {
      found[k] = [...new Set(WD.SERVICES[k].items.filter(([pat]) => blob.includes(pat.toLowerCase())).map(x => x[1]))];
    });
    return found;
  }

  async function readSitemap(origin, robotsTxt) {
    const cands = [];
    (robotsTxt || '').split(/\r?\n/).forEach(l => { const m = /^\s*sitemap:\s*(\S+)/i.exec(l); if (m) cands.push(m[1]); });
    if (!cands.length) cands.push(origin + '/sitemap.xml', origin + '/wp-sitemap.xml', origin + '/sitemap_index.xml');
    for (const u of cands.slice(0, 3)) {
      const r = await WD.fetchPage(u);
      if (!r.ok || !/<(urlset|sitemapindex)/i.test(r.html || '')) continue;
      let xml = r.html;
      let urls = (xml.match(/<loc>/gi) || []).length;
      let lastmods = [...xml.matchAll(/<lastmod>\s*([^<]+)<\/lastmod>/gi)].map(m => new Date(m[1])).filter(d => !isNaN(d));
      if (/<sitemapindex/i.test(xml)) {
        const kids = [...xml.matchAll(/<loc>\s*([^<]+)<\/loc>/gi)].map(m => m[1].trim()).slice(0, 2);
        urls = 0;
        for (const k of kids) {
          const kr = await WD.fetchPage(k);
          if (kr.ok) { urls += (kr.html.match(/<loc>/gi) || []).length; lastmods = lastmods.concat([...kr.html.matchAll(/<lastmod>\s*([^<]+)<\/lastmod>/gi)].map(m => new Date(m[1])).filter(d => !isNaN(d))); }
        }
      }
      return { url: u, urls, lastmod: lastmods.length ? new Date(Math.max(...lastmods)) : null };
    }
    return null;
  }

  // 診療内容の語がどれだけ書かれているか
  function countTerms(okPages) {
    const out = {};
    const all = WD.TERMS.dental.concat(WD.TERMS.medical);
    const heads = okPages.map(p => p.title + ' ' + [...p.doc.querySelectorAll('h1')].map(h => h.textContent).join(' '));
    const text = okPages.map(p => p.text).join(' ');
    all.forEach(t => {
      const n = text.split(t).length - 1;
      if (!n) return;
      out[t] = { n, top: heads[0].includes(t), page: heads.slice(1).some(h => h.includes(t)) };
    });
    return out;
  }
  const isDental = site => /歯科|歯医者|デンタル/.test((site.top && site.top.title || '') + (site.allText || '').slice(0, 3000));

  // エリア（市区町村）を HP の住所から推定
  WD.detectArea = function (site) {
    const t = site.allText || '', cnt = {};
    const add = (k, w) => { cnt[k] = (cnt[k] || 0) + w; };
    let m;
    const re = /(〒?\s*\d{3}[-‐－]\d{4})?\s*(北海道|東京都|京都府|大阪府|[一-龥]{2,3}県)?\s*([一-龥ぁ-んァ-ヶー]{1,6}?[市])([一-龥]{1,4}区)?/g;
    while ((m = re.exec(t))) { if (/[のにをはがでとや]/.test(m[3])) continue; add(m[3] + (m[4] || ''), m[1] ? 5 : m[2] ? 3 : 1); }
    const re2 = /東京都([一-龥]{1,4}区)/g;
    while ((m = re2.exec(t))) add(m[1], 5);
    const best = Object.keys(cnt).sort((x, y) => cnt[y] - cnt[x])[0];
    return best || '';
  };
  // 診療科・キーワードを HP の記載から推定（基本の 1 語＋多く書かれている診療 2 つ）
  WD.detectKeywords = function (site) {
    const dental = isDental(site);
    const terms = site.terms || {};
    const pool = dental ? WD.TERMS.dental : WD.TERMS.medical;
    const ranked = pool.filter(t => terms[t]).sort((x, y) => (terms[y].page ? 1000 : 0) + terms[y].n - ((terms[x].page ? 1000 : 0) + terms[x].n));
    if (dental) return ['歯医者'].concat(ranked.slice(0, 2));
    return ranked.slice(0, 3).length ? ranked.slice(0, 3) : ['クリニック'];
  };
  // 医院名を HP から推定。タイトル・サイト名・著作権表記・ロゴの説明・大見出しから医院名らしい語を拾い、いちばん多くの場所に出てくるものを選ぶ
  WD.detectName = function (site) {
    if (!site.top) return '';
    const d = site.top.doc;
    const og = d.querySelector('meta[property="og:site_name"]');
    const foot = (d.querySelector('footer') ? d.querySelector('footer').textContent : site.top.text.slice(-600));
    const copy = (/(?:©|&copy;|copyright)\s*(?:\d{4}\s*)?[-–]?\s*(?:\d{4}\s*)?([^\n]{2,40})/i.exec(foot) || [])[1] || '';
    const srcs = [og && og.content, site.top.title, copy, [...d.querySelectorAll('header img[alt], .logo img[alt], h1 img[alt], a[href="/"] img[alt]')].map(x => x.alt).join(' / '), [...d.querySelectorAll('h1')].map(x => x.textContent).join(' / ')].map(s => (s || '').replace(/\s+/g, ' '));
    const re = /[^\s　|｜、。,「」『』（）()【】\[\]:：\/\-–―~〜]{1,18}?(?:歯科口腔外科クリニック|歯科医院|歯科クリニック|デンタルクリニック|デンタルオフィス|歯科室|歯科|クリニック|医院|病院|診療所)/g;
    const generic = new Set(WD.TERMS.dental.concat(WD.TERMS.medical, ['歯科', '歯科医院', '歯科クリニック', 'クリニック', '医院', '病院', '診療所', '一般歯科', '小児歯科', '矯正歯科', '審美歯科', '予防歯科', '訪問歯科', '当院', '当クリニック']));
    const clean = t => t.replace(/^.*(?:なら|といえば|お探しの方は|お探しなら)/, '').replace(/^(?:医療法人(?:社団|財団)?\S*?会)/, '').replace(/^[はがをにでのへと]/, '');
    const score = {};
    srcs.forEach((s, n) => (s.match(re) || []).map(clean).forEach(t => {
      if (t.length < 3 || generic.has(t) || /[市区町村]の歯科$|の歯医者|歯医者/.test(t) && !/歯科|クリニック|医院/.test(t.replace(/歯医者/g, ''))) return;
      if (/^.{0,6}[市区町村](?:の|で)/.test(t)) t = t.replace(/^.*?[市区町村](?:の|で)(?:優しい|評判の)?/, '');
      if (t.length < 3 || generic.has(t)) return;
      score[t] = score[t] || 0; }));
    const toks = Object.keys(score);
    toks.forEach(t => { score[t] = srcs.filter(s => s.includes(t)).length * 10 + (srcs[0].includes(t) ? 5 : 0) + (srcs[2].includes(t) ? 3 : 0) - (/[をはが]|なら|です/.test(t) ? 8 : 0) - t.length * 0.1; });
    return toks.sort((x, y) => score[y] - score[x])[0] || '';
  };

  // 検索結果（Yahoo! JAPAN の検索結果ページを読みます。順位は Google とほぼ同じ並び）
  WD.webSearch = async function (q, pages) {
    const out = { q, organic: [], local: [], ok: false };
    for (let pg = 0; pg < (pages || 1); pg++) {
      const r = await WD.fetchPage('https://search.yahoo.co.jp/search?p=' + encodeURIComponent(q) + (pg ? '&b=' + (pg * 10 + 1) : ''));
      if (!r.ok || !r.html) { out.error = r.error || ('HTTP ' + r.status); break; }
      const doc = new DOMParser().parseFromString(r.html, 'text/html');
      const og = [...doc.querySelectorAll('a.sw-Card__titleInner[href^="http"]')].filter(x => /_cl_vmodule:sr/.test(x.getAttribute('data-cl-params') || ''));
      if (!og.length && pg === 0) { out.error = '検索結果を読み取れませんでした'; break; }
      out.ok = true;
      og.forEach(x => { try { const u = new URL(x.href); if (!out.organic.some(o => o.url === u.href)) out.organic.push({ url: u.href, host: u.hostname, title: (x.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80) }); } catch {} });
      if (pg === 0) doc.querySelectorAll('a[data-cl-params*="_cl_link:ofcl"][href^="http"]').forEach(x => { try { const u = new URL(x.href); if (!out.local.some(o => o.host === u.hostname)) out.local.push({ url: u.origin + '/', host: u.hostname }); } catch {} });
      if (og.length < 8) break;
    }
    return out;
  };
  WD.isClinicSite = function (o) {
    const h = o.host.toLowerCase();
    if (WD.NOT_CLINIC.some(x => h.includes(x))) return false;
    if (/おすすめ|オススメ|ランキング|\d+\s*選|比較|まとめ|口コミ|評判|一覧/.test(o.title || '')) return false;
    if (/recommend|ranking|osusume|matome/i.test(o.url || '')) return false;
    return true;
  };

  // 外部 API（Google Places・Gemini）。キーは設定画面か、サーバー側の設定を使います
  WD.api = async function (kind, payload, key) {
    try {
      if (isGAS()) return await gasCall('apiCall', kind, payload, key || '');
      // Gemini は応答に時間がかかることがあるので、キーが画面の設定にあるときはブラウザから直接呼ぶ
      if (key && kind === 'gemini') return await (await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(payload.model)}:generateContent`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify(payload.body) })).json();
      if (key && kind === 'gemini_models') return await (await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': key } })).json();
      return await server('api/call', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind, payload, key: key || '' }) });
    } catch (e) { return { error: { message: String(e && e.message || e) } }; }
  };
  WD.serverConfig = async function () {
    try { return isGAS() ? await gasCall('getConfig') : await server('api/config'); } catch { return {}; }
  };

  // ── 1 サイト分を調べる ──────────────────────────────
  WD.analyzeSite = async function (url, opt) {
    const log = opt.log || (() => {});
    const now = new Date();
    if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
    log(`${opt.label}：トップページを取得中…`);
    const psiP = opt.psi ? WD.runPSI(url, opt.psiKey) : Promise.resolve(null);
    const topRes = await WD.fetchPage(url);
    if (!topRes.ok && !topRes.html) {
      const psi = await psiP;
      return { url, error: topRes.error || ('HTTP ' + topRes.status), psi, fetchedAt: now.toISOString() };
    }
    const top = parsePage(topRes);
    const finalUrl = new URL(top.finalUrl);
    const origin = finalUrl.origin;
    const topLinks = linksOf(top);
    const internal = []; const seen = new Set([top.finalUrl.replace(/#.*$/, '')]);
    topLinks.forEach(l => {
      if (!/^https?:/i.test(l.href)) return;
      const u = new URL(l.href);
      if (!sameSite(u.hostname, finalUrl.hostname)) return;
      if (/\.(pdf|jpe?g|png|gif|webp|zip|docx?|xlsx?|mp4)$/i.test(u.pathname)) return;
      const k = u.href.replace(/#.*$/, '');
      if (seen.has(k)) return; seen.add(k);
      internal.push({ href: k, text: l.text });
    });
    // 主要ページを優先して選ぶ
    const picked = []; const keyMap = {};
    KEY_PAGES.forEach(([key, re]) => {
      const hit = internal.find(l => !picked.includes(l) && (re.test(l.text) || re.test(decodeURIComponent(l.href))));
      if (hit) { picked.push(hit); keyMap[key] = hit.href; }
    });
    (opt.keywords || []).forEach(kw => {
      const hit = internal.find(l => !picked.includes(l) && l.text.includes(kw));
      if (hit) { picked.push(hit); keyMap['kw:' + kw] = hit.href; }
    });
    internal.forEach(l => { if (picked.length < opt.maxPages - 1 && !picked.includes(l)) picked.push(l); });
    const toFetch = picked.slice(0, Math.max(0, opt.maxPages - 1));
    log(`${opt.label}：下層ページ ${toFetch.length} 件を取得中…`);
    const [subs, robots] = await Promise.all([
      pool(toFetch, 4, async l => parsePage(await WD.fetchPage(l.href))),
      WD.fetchPage(origin + '/robots.txt')
    ]);
    const sitemap = await readSitemap(origin, robots.ok ? robots.html : '');
    log(`${opt.label}：PageSpeed Insights の結果を待っています…`);
    const psi = await psiP;

    const pages = [top].concat(subs);
    const okPages = pages.filter(p => p.ok);
    const allText = okPages.map(p => p.text).join(' \n ');
    const allLinks = okPages.flatMap(linksOf);
    const htmlBlob = okPages.map(p => p.html).join('\n').toLowerCase();
    const extBlob = allLinks.map(l => l.href).join(' ').toLowerCase() + ' ' +
      okPages.flatMap(p => [...p.doc.querySelectorAll('script[src],iframe[src],link[href]')].map(e => e.getAttribute('src') || e.getAttribute('href'))).join(' ').toLowerCase();
    const newsPage = keyMap.news ? pages.find(p => p.url === keyMap.news) : null;

    const dates = extractDates((newsPage && newsPage.ok ? newsPage.text : '') + ' ' + top.text, now);
    top.doc.querySelectorAll('time[datetime],meta[property="article:modified_time"],meta[property="article:published_time"]').forEach(e => {
      const d = new Date(e.getAttribute('datetime') || e.getAttribute('content')); if (!isNaN(d) && d <= now) dates.push(d);
    });
    const latestText = dates.length ? new Date(Math.max(...dates)) : null;

    return {
      url, finalUrl: top.finalUrl, origin, host: finalUrl.hostname, fetchedAt: now.toISOString(),
      top, pages, okPages, keyMap, internalCount: internal.length, allText, allLinks, htmlBlob, extBlob,
      services: detectServices(extBlob + ' ' + htmlBlob.slice(0, 400000)),
      terms: countTerms(okPages),
      phones: extractPhones(allText, allLinks),
      latestText, latestSitemap: sitemap && sitemap.lastmod, sitemap, robotsOk: robots.ok && !/<html/i.test(robots.html || ''), robotsTxt: robots.ok && !/<html/i.test(robots.html || '') ? robots.html : '', psi
    };
  };

  // ── チェック項目 ─────────────────────────────────────
  const R = (s, v, d) => ({ s, v, d: d || '' });
  const has = (ctx, re) => re.test(ctx.allText);
  const days = d => Math.floor((Date.now() - d.getTime()) / 86400000);
  const fmtDate = d => `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  const topDoc = ctx => ctx.top.doc;
  const linkHit = (ctx, re) => ctx.allLinks.filter(l => re.test(l.text) || re.test(l.raw));

  // products: この項目が「粗」だったときに刺せる商材
  // deep: 関連商材を重点にしたとき（または「すべて詳しく」）だけ調べる項目
  // fix: レポートに載せる改善のヒント（お客様向け）／ talk: 営業メモに出すトーク
  WD.CHECKS = [
    // SEO・表示速度
    { id: 'psi_seo', cat: 'seo', label: 'SEO（PageSpeed Insights の SEO 監査）', products: ['hp'],
      fix: '検索エンジンが内容を読み取りやすいよう、タイトル・説明文・リンクなどの基本設定を見直しましょう。',
      talk: 'Google 公式ツールの SEO 点数が {v} です。基本設定から直す余地があります。',
      run: c => !c.psi || c.psi.error || c.psi.seo == null ? R('na', '測定できず', c.psi && c.psi.error) : R(c.psi.seo >= 90 ? 'good' : c.psi.seo >= 70 ? 'warn' : 'bad', `${c.psi.seo} / 100`, 'Google PageSpeed Insights（スマホ）の測定値') },
    { id: 'psi_perf', cat: 'seo', label: 'スマホでの表示速度', products: ['hp'],
      fix: '画像の圧縮や不要な読み込みの削減で、スマホでの表示を速くできます。表示が遅いと途中で離脱されやすくなります。',
      talk: 'スマホの表示速度が {v}（{d}）。待たされて離脱している患者さんがいる可能性があります。',
      run: c => !c.psi || c.psi.error || c.psi.perf == null ? R('na', '測定できず', c.psi && c.psi.error) : R(c.psi.perf >= 80 ? 'good' : c.psi.perf >= 50 ? 'warn' : 'bad', `${c.psi.perf} / 100`, `表示まで ${c.psi.lcp || '-'}（最大の要素の表示）・速度指数 ${c.psi.si || '-'}`) },
    { id: 'https', cat: 'seo', label: 'HTTPS（鍵マーク）', products: ['hp'],
      fix: '通信を暗号化（HTTPS）すると、ブラウザに「保護されていない通信」と表示されなくなります。',
      talk: 'HTTPS 化されておらず、ブラウザで「保護されていない通信」と出ます。',
      run: c => {
        if (!/^https:/.test(c.finalUrl)) return R('bad', 'なし', 'http:// のまま表示されています');
        const mixed = [...topDoc(c).querySelectorAll('img[src^="http:"],script[src^="http:"],link[href^="http:"][rel="stylesheet"],iframe[src^="http:"]')].length;
        return mixed ? R('warn', 'あり（一部 http）', `http の読み込みが ${mixed} 件混ざっています`) : R('good', 'あり');
      } },
    { id: 'viewport', cat: 'seo', label: 'スマホ表示の設定', products: ['hp'],
      fix: 'スマホ向けの表示設定（viewport）を入れ、スマホでも読みやすい画面にしましょう。',
      talk: 'スマホ向けの表示設定がありません。今は患者さんの大半がスマホで見ています。',
      run: c => { const v = topDoc(c).querySelector('meta[name="viewport"]'); return v && /width=device-width/i.test(v.content) ? R('good', 'あり') : R('bad', 'なし', 'PC 用の画面を縮小して表示している可能性があります'); } },
    { id: 'viewport_sub', cat: 'seo', label: '下層ページのスマホ対応', products: ['hp'], deep: true,
      fix: 'トップ以外のページもスマホ表示に対応させましょう。',
      talk: '下層ページ {v} がスマホ非対応です。古いページが残っています。',
      run: c => { const subs = c.okPages.slice(1); if (!subs.length) return R('na', '-'); const ng = subs.filter(p => !/width=device-width/i.test((p.doc.querySelector('meta[name="viewport"]') || {}).content || '')); return R(ng.length === 0 ? 'good' : ng.length <= 1 ? 'warn' : 'bad', `${subs.length - ng.length} / ${subs.length} ページ対応`, ng.slice(0, 3).map(p => p.title || p.url).join('、')); } },
    { id: 'title', cat: 'seo', label: 'ページタイトル', products: ['hp'],
      fix: 'ページタイトルに地域名と診療内容を入れると、「地域名＋診療科」で探す人に見つけてもらいやすくなります。',
      talk: 'タイトルに {d}。「{area} {kw1}」で探す人に見つかりにくい状態です。',
      run: (c, i) => { const t = c.top.title; if (!t) return R('bad', 'なし'); const area = (i.area || '').replace(/[都道府県市区町村]$/, ''); const hasArea = area && t.includes(area.slice(-3)); const hasKw = (i.keywords || []).some(k => t.includes(k)); const miss = [!hasArea && area ? '地域名' : '', !hasKw && i.keywords.length ? '診療キーワード' : ''].filter(Boolean); return R(miss.length ? 'warn' : 'good', t.length > 40 ? t.slice(0, 40) + '…' : t, miss.length ? miss.join('・') + 'が入っていません' : `${t.length} 文字`); } },
    { id: 'meta_desc', cat: 'seo', label: '検索結果の説明文', products: ['hp'],
      fix: '検索結果に表示される説明文（meta description）を、医院の特徴が伝わる 70〜120 文字程度で設定しましょう。',
      talk: '検索結果に出る説明文が{v}です。',
      run: c => { const d = topDoc(c).querySelector('meta[name="description"]'); const t = d && (d.content || '').trim(); if (!t) return R('bad', 'なし'); return R(t.length >= 40 && t.length <= 160 ? 'good' : 'warn', `${t.length} 文字`, t.slice(0, 60) + (t.length > 60 ? '…' : '')); } },
    { id: 'h1', cat: 'seo', label: '大見出し（h1）', products: ['hp'],
      fix: 'ページの主題を表す大見出し（h1）を 1 つ設定しましょう。',
      run: c => { const n = topDoc(c).querySelectorAll('h1').length; return n === 1 ? R('good', '1 個') : n === 0 ? R('bad', 'なし') : R('warn', `${n} 個`, '複数あると主題が伝わりにくくなります'); } },
    { id: 'indexable', cat: 'seo', label: '検索エンジンへの公開設定', products: ['hp'],
      fix: '検索エンジンに表示させない設定（noindex）が入っています。至急ご確認ください。',
      talk: 'トップに noindex が入っていて検索に出ない設定です。至急の対応が必要です。',
      run: c => { const r = topDoc(c).querySelector('meta[name="robots"]'); return r && /noindex/i.test(r.content) ? R('bad', '検索に出ない設定', 'noindex') : R('good', '公開'); } },
    { id: 'schema', cat: 'seo', label: '検索エンジン向けの構造化データ（医療機関）', products: ['hp', 'mdoc'],
      fix: '医療機関であること・住所・診療時間などを検索エンジンに正しく伝える構造化データを入れましょう。AI 検索での参照にも役立ちます。',
      talk: '構造化データ（医療機関）がなく、Google や AI に医院情報が正しく伝わりにくい状態です。',
      run: c => { const types = []; topDoc(c).querySelectorAll('script[type="application/ld+json"]').forEach(s => { (s.textContent.match(/"@type"\s*:\s*"([^"]+)"/g) || []).forEach(m => types.push(m.split('"')[3])); }); const med = types.filter(t => /Dentist|MedicalClinic|MedicalOrganization|Physician|Hospital|MedicalBusiness/.test(t)); return med.length ? R('good', 'あり', med.join(', ')) : types.length ? R('warn', '一般のみ', types.slice(0, 4).join(', ')) : R('bad', 'なし'); } },
    { id: 'ogp', cat: 'seo', label: 'SNS 共有時の表示（OGP）', products: ['hp'],
      fix: 'LINE や SNS で共有されたときに画像とタイトルが出るよう OGP を設定しましょう。',
      run: c => { const d = topDoc(c); const t = d.querySelector('meta[property="og:title"]'), im = d.querySelector('meta[property="og:image"]'); return t && im ? R('good', 'あり') : t || im ? R('warn', '一部のみ') : R('bad', 'なし'); } },
    { id: 'sitemap', cat: 'seo', label: 'サイトマップ（sitemap.xml）', products: ['hp'],
      fix: 'サイトマップを用意すると、新しいページが検索エンジンに早く見つけてもらえます。',
      run: c => c.sitemap ? R('good', `あり（${c.sitemap.urls} URL）`) : R('warn', '見つからず') },
    { id: 'alt', cat: 'seo', label: '画像の説明（alt）', products: ['hp'],
      fix: '画像に説明（alt）を付けると、検索エンジンや読み上げ機能に内容が伝わります。',
      run: c => { const imgs = [...topDoc(c).querySelectorAll('img')]; if (!imgs.length) return R('na', '画像なし'); const ok = imgs.filter(i => (i.getAttribute('alt') || '').trim()).length; const p = Math.round(ok / imgs.length * 100); return R(p >= 80 ? 'good' : p >= 50 ? 'warn' : 'bad', `${p}%`, `${imgs.length} 枚中 ${ok} 枚`); } },
    { id: 'title_dup', cat: 'seo', label: '下層ページのタイトルの重複', products: ['hp'], deep: true,
      fix: 'ページごとに内容に合ったタイトルを付けましょう。同じタイトルが並ぶと検索で評価されにくくなります。',
      talk: '下層ページのタイトルが {v}。ページごとの SEO ができていません。',
      run: c => { const ts = c.okPages.map(p => p.title).filter(Boolean); if (ts.length < 3) return R('na', '-'); const dup = ts.length - new Set(ts).size; return R(dup === 0 ? 'good' : dup <= 2 ? 'warn' : 'bad', dup ? `${dup} 件重複` : '重複なし', `${ts.length} ページを確認`); } },
    { id: 'broken', cat: 'seo', label: 'リンク切れ（調べたページ内）', products: ['hp'], deep: true,
      fix: '開けないページへのリンクを修正しましょう。',
      talk: 'リンク切れが {v} あります。管理が行き届いていない印象を与えます。',
      run: c => { const ng = c.pages.slice(1).filter(p => !p.ok && p.status >= 400); return R(ng.length ? 'bad' : 'good', ng.length ? `${ng.length} 件` : 'なし', ng.slice(0, 3).map(p => p.url).join(' ')); } },

    // HP の案内
    { id: 'kw_pages', cat: 'content', label: '診療キーワードのページ', products: ['hp', 'mdoc'],
      fix: '力を入れている診療ごとに、専用ページ（治療の流れ・費用・よくある質問）を用意すると、その診療で探す人に見つけてもらいやすくなります。',
      talk: '「{kw1}」などの専用ページが{v}。力を入れている診療が検索で伝わっていません。',
      run: (c, i) => { const kws = i.keywords || []; if (!kws.length) return R('na', 'キーワード未入力'); const res = kws.map(k => c.okPages.some(p => p.title.includes(k) || [...p.doc.querySelectorAll('h1,h2')].some(h => h.textContent.includes(k))) ? 2 : c.allText.includes(k) || c.keyMap['kw:' + k] ? 1 : 0); const full = res.filter(x => x === 2).length; return R(full === kws.length ? 'good' : res.every(x => x > 0) ? 'warn' : 'bad', `${full} / ${kws.length} 件`, kws.map((k, n) => `${k}：${['記載なし', '記載のみ', 'ページあり'][res[n]]}`).join('・')); } },
    { id: 'hours', cat: 'content', label: '診療時間', products: ['hp', 'meo'],
      fix: '診療時間・休診日を表で分かりやすく載せましょう。',
      run: c => has(c, /(診療|受付)時間/) && /\d{1,2}[:：時]\d{0,2}/.test(c.allText) ? R('good', 'あり') : R('bad', '見つからず') },
    { id: 'access', cat: 'content', label: 'アクセス（地図・最寄り駅）', products: ['hp'],
      fix: '地図・最寄り駅からの道順を載せると、初めての方が迷わず来院できます。',
      run: c => { const map = /google\.com\/maps|maps\.google|goo\.gl\/maps|maps\.app/.test(c.htmlBlob); const st = has(c, /駅|バス停|徒歩/); return map && st ? R('good', 'あり') : map || st ? R('warn', '一部のみ', map ? '駅からの案内なし' : '地図なし') : R('bad', '見つからず'); } },
    { id: 'parking', cat: 'content', label: '駐車場の案内', products: ['hp'],
      fix: '駐車場の有無・台数・提携駐車場を載せましょう。',
      run: c => has(c, /駐車場|パーキング|駐車/) ? R('good', 'あり') : R('warn', '見つからず') },
    { id: 'first', cat: 'content', label: '初診の方向けの案内', products: ['hp', 'nomoca_ai'],
      fix: '初めての方向けに、持ち物・流れ・所要時間をまとめたページを用意しましょう。',
      talk: '初診の方向けの案内がなく、初めての方が電話で確認するしかない状態です。',
      run: c => c.keyMap.first ? R('good', 'ページあり') : has(c, /初診|初めての方|はじめての方/) ? R('warn', '記載のみ') : R('bad', '見つからず') },
    { id: 'doctor', cat: 'content', label: '院長・医師の紹介', products: ['hp', 'mdoc'],
      fix: '院長の経歴・資格・診療への考えを載せると、安心して選んでもらいやすくなります。',
      talk: '院長紹介が{v}。経歴や想いが伝わっておらず、他院と比べる材料が少ない状態です。',
      run: c => { const a = has(c, /院長|医師紹介|ドクター紹介|スタッフ紹介|ドクター/); const b = has(c, /経歴|略歴|資格|所属学会|認定医|専門医|卒業/); return a && b ? R('good', '経歴まで記載') : a ? R('warn', '紹介のみ', '経歴・資格が見つかりません') : R('bad', '見つからず'); } },
    { id: 'price', cat: 'content', label: '料金・費用の案内', products: ['hp', 'mdoc'],
      fix: '自費診療の料金や費用の目安を載せると、問い合わせ前の不安を減らせます。',
      run: c => has(c, /料金|費用|価格|円[（(]税|税込|税別/) ? R('good', 'あり') : R('warn', '見つからず') },
    { id: 'faq', cat: 'content', label: 'よくある質問', products: ['hp', 'nomoca_ai'],
      fix: 'よくある質問をまとめると、電話での問い合わせを減らせます。',
      talk: 'よくある質問がなく、同じ質問の電話が受付に集中していると思われます。',
      run: c => c.keyMap.faq ? R('good', 'ページあり') : has(c, /よくある(ご)?質問|Q\s?&\s?A|ＦＡＱ|FAQ/i) ? R('warn', '記載のみ') : R('bad', '見つからず') },
    { id: 'facility', cat: 'content', label: '院内・設備の紹介', products: ['hp'],
      fix: '院内の写真や設備を紹介すると、来院前の不安を減らせます。',
      run: c => has(c, /院内|設備|医療機器|CT|マイクロスコープ|内視鏡|個室/) ? R('good', 'あり') : R('warn', '見つからず') },
    { id: 'fresh', cat: 'content', label: 'お知らせの更新', products: ['hp', 'mdoc'],
      fix: '休診日やお知らせを定期的に更新すると、「今も運営されている」安心感につながります。',
      talk: '最後の更新が {v}。更新が止まっていて、更新しにくいサイトの可能性があります。',
      run: c => { const d = c.latestText; if (!d) return R('warn', '日付が見つからず', c.latestSitemap ? `サイトマップの最終更新 ${fmtDate(c.latestSitemap)}` : ''); const n = days(d); return R(n <= 90 ? 'good' : n <= 365 ? 'warn' : 'bad', fmtDate(d), `${n} 日前（お知らせ欄などの日付から）。90 日以内で良好`); } },
    { id: 'blog', cat: 'content', label: 'コラム・ブログ（情報発信）', products: ['mdoc', 'hp'],
      fix: '治療や予防についてのコラムを発信すると、検索や AI で参照される機会が増えます。',
      talk: 'コラムなどの情報発信が{v}。検索や AI に参照される材料が少ない状態です。',
      run: c => linkHit(c, /コラム|ブログ|blog|column|症例/i).length ? R('good', 'あり') : R('warn', '見つからず') },
    { id: 'recruit', cat: 'content', label: '採用ページ', products: ['hp'],
      fix: '採用ページがあると、求人サイト以外からも応募を集められます。',
      run: c => c.keyMap.recruit || c.services.recruit.length ? R('good', 'あり', c.services.recruit.join('、')) : R('warn', '見つからず') },
    { id: 'cashless', cat: 'content', label: 'キャッシュレス決済の案内', products: ['nomoca_regi'],
      fix: '使える支払い方法（クレジットカード・電子マネー・QR 決済）を載せましょう。',
      talk: 'キャッシュレス対応の記載が{v}。会計の効率化とあわせてご提案できます。',
      run: c => has(c, /キャッシュレス|クレジット(カード)?|電子マネー|QR\s?(コード)?決済|PayPay|交通系/) ? R('good', 'あり') : R('bad', '見つからず') },
    { id: 'wait', cat: 'content', label: '順番受付・待ち時間の案内', products: ['nomoca_recep', 'nomoca_regi'],
      fix: '混雑しやすい時間帯や順番受付の方法を載せると、待ち時間への不満を減らせます。',
      talk: '待ち時間・順番受付の案内が{v}。受付や会計の混雑対策をご提案できます。',
      run: c => has(c, /順番|待ち時間|混雑|受付状況|呼び出し|再来受付|自動受付|自動精算/) || /doctorqube|ticket\.ai/.test(c.extBlob) ? R('good', 'あり') : R('warn', '見つからず') },
    { id: 'afterhours', cat: 'content', label: '診療時間外の問い合わせ手段', products: ['nomoca_ai'],
      fix: '時間外でも問い合わせできる手段（フォーム・チャット・LINE など）を用意しましょう。',
      talk: '時間外の問い合わせ手段が{v}。診療時間外の質問や予約希望を取りこぼしています。',
      run: c => { const ch = c.services.chat.length, line = c.services.line.length, form = topDoc(c).querySelector('form textarea') || linkHit(c, /問い?合わ?せ|contact|inquiry|メール|mailto/i).length; const web = c.services.reserve.length; const parts = [ch && 'チャット', line && 'LINE', form && 'フォーム・メール', web && 'Web予約'].filter(Boolean); return ch ? R('good', parts.join('・')) : parts.length ? R('warn', parts.join('・'), 'AI・チャットでの即時回答はなし') : R('bad', '電話のみ'); } },
    { id: 'monshin', cat: 'content', label: '来院前の手続き（Web問診など）', products: ['nomoca_ai', 'nomoca_recep'],
      fix: '来院前に済ませられる手続き（Web 問診・問診票のダウンロード）を用意すると、受付時間を短縮できます。',
      talk: 'Web問診など来院前の手続きが{v}。受付での記入に時間がかかっています。',
      run: c => c.services.monshin.length || has(c, /(WEB|Web|ウェブ|ネット|オンライン)\s?問診/) ? R('good', 'あり', c.services.monshin.join('、')) : has(c, /問診票/) ? R('warn', '問診票のみ') : R('bad', '見つからず') },

    // 予約・問い合わせ導線
    { id: 'tel', cat: 'cta', label: '電話をタップでかけられる', products: ['hp'],
      fix: 'スマホで電話番号をタップするとそのまま発信できるようにしましょう。',
      run: c => { const t = c.allLinks.some(l => /^tel:/i.test(l.raw)); return t ? R('good', 'あり') : c.phones.length ? R('warn', '番号の表示のみ') : R('bad', '電話番号が見つからず'); } },
    { id: 'webrsv', cat: 'cta', label: 'Web予約', products: ['hp', 'nomoca_ai'],
      fix: '24 時間受け付けられる Web 予約を用意すると、電話がつながらない時間の予約も取りこぼしません。',
      talk: 'Web予約が{v}。電話でしか予約できず、時間外の予約希望を取りこぼしています。',
      run: c => c.services.reserve.length ? R('good', c.services.reserve.slice(0, 3).join('、')) : c.keyMap.reserve || linkHit(c, /web\s?予約|ネット予約|オンライン予約/i).length ? R('good', 'あり') : R('bad', '見つからず', '電話予約のみの可能性') },
    { id: 'line', cat: 'cta', label: 'LINE', products: ['nomoca_ai'],
      fix: 'LINE 公式アカウントがあると、予約やお知らせを気軽に届けられます。',
      run: c => c.services.line.length ? R('good', 'あり') : R('warn', 'なし') },
    { id: 'chat', cat: 'cta', label: 'チャット・AI 自動応答', products: ['nomoca_ai'],
      fix: 'よくある質問にすぐ答えるチャットがあると、電話の件数を減らせます。',
      talk: 'HP にチャット・AI 応答がありません。NOMOCa AI で 24 時間の一次対応ができます。',
      run: c => c.services.chat.length ? R('good', c.services.chat.join('、')) : R('bad', 'なし') },
    { id: 'cta_count', cat: 'cta', label: '予約・電話・問い合わせへの導線の数', products: ['hp'],
      fix: 'ページの上部や下部に「予約」「電話」ボタンを置き、どこからでも連絡できるようにしましょう。',
      run: c => { const n = linkHit({ allLinks: linksOf(c.top) }, /予約|tel:|line\.me|lin\.ee|問い?合わ?せ|contact|reserve/i).length; return R(n >= 5 ? 'good' : n >= 2 ? 'warn' : 'bad', `トップに ${n} か所`); } },

    // 計測
    { id: 'ga4', cat: 'measure', label: 'Google アナリティクス（GA4）', products: ['ads', 'hp'],
      fix: 'アクセス解析（GA4）を入れると、どこから何人来ているかが分かるようになります。',
      talk: 'GA4 が{v}。HP からの来院数を測れておらず、施策の効果が分からない状態です。',
      run: c => { const g = /\bG-[A-Z0-9]{6,}/.test(c.htmlBlob.toUpperCase()); const gtm = /GTM-[A-Z0-9]+/i.test(c.htmlBlob); const ua = /\bUA-\d{4,}-\d+/i.test(c.htmlBlob); return g ? R('good', 'あり') : gtm ? R('warn', 'タグマネージャー経由（未確認）') : ua ? R('bad', '旧版（UA）のみ', '旧版は 2023 年に計測停止しています') : R('bad', 'なし'); } },
    { id: 'gtm', cat: 'measure', label: 'タグマネージャー', products: ['ads'],
      run: c => /GTM-[A-Z0-9]+/i.test(c.htmlBlob) ? R('good', 'あり') : R('warn', 'なし') },
    { id: 'adtag', cat: 'measure', label: '広告タグ', products: ['ads'],
      fix: '広告を出す場合は、成果（予約・電話）を計測するタグを設定しましょう。',
      talk: '広告タグが{v}。広告をしていない、または成果を測れていない状態です。',
      run: c => { const f = [[/\bAW-\d+|googleadservices|googleads\.g\.doubleclick/i, 'Google 広告'], [/yjtag|yahoo_retargeting|s\.yimg\.jp\/images\/listing/i, 'Yahoo! 広告'], [/fbq\(|connect\.facebook\.net/i, 'Meta 広告'], [/line_tag|tr\.line\.me/i, 'LINE 広告']].filter(([re]) => re.test(c.htmlBlob)).map(x => x[1]); return f.length ? R('good', f.join('、')) : R('warn', 'なし'); } },
    { id: 'heatmap', cat: 'measure', label: 'ヒートマップ（見られ方の分析）', products: ['ads', 'hp'],
      run: c => c.services.heatmap.length ? R('good', c.services.heatmap.join('、')) : R('warn', 'なし') },

    // 制作・外部サービス
    { id: 'cms', cat: 'invest', label: 'HPの作り（更新のしやすさ）', products: ['hp'],
      fix: '医院側でお知らせを更新できる仕組み（CMS）だと、情報を新しく保ちやすくなります。',
      talk: 'HP は {v}。{d}',
      run: c => { const gen = (topDoc(c).querySelector('meta[name="generator"]') || {}).content || ''; const hit = WD.CMS_RULES.find(([re]) => re.test(gen) || re.test(c.htmlBlob.slice(0, 300000))); if (!hit) return R('warn', '独自 HTML', '院内で更新しにくい作りの可能性があります'); return hit[2] === 'builder' ? R('warn', hit[1], '簡易作成サービスのため、デザインや機能に制限があります') : R('good', hit[1]); } },
    { id: 'domain', cat: 'invest', label: '独自ドメイン', products: ['hp'],
      fix: '独自ドメイン（〇〇-clinic.jp など）だと、信頼性が上がり、サービスを変えても URL を引き継げます。',
      talk: '独自ドメインではなく {v} を使っています。',
      run: c => { const b = WD.BUILDER_DOMAINS.find(d => c.host.endsWith(d)); return b ? R('bad', b) : R('good', c.host); } },
    { id: 'oldtech', cat: 'invest', label: '古い作りの残り', products: ['hp'], deep: true,
      fix: '古い書き方や古いライブラリは表示崩れや安全面の原因になるため、更新をおすすめします。',
      talk: '古い作り（{v}）が残っており、作り直しの時期です。',
      run: c => { const f = []; const h = c.htmlBlob; if ((h.match(/<font[\s>]/g) || []).length > 2) f.push('font タグ'); if (/<frameset|<frame\s/.test(h)) f.push('フレーム'); if (/\.swf/.test(h)) f.push('Flash'); if ((h.match(/<table[^>]+width=/g) || []).length > 3) f.push('表組みレイアウト'); const jq = /jquery[-.]?(\d)\.(\d+)/.exec(h); if (jq && (+jq[1] < 2 && +jq[2] < 12)) f.push('古い jQuery ' + jq[1] + '.' + jq[2]); const cy = [...c.allText.matchAll(/(?:©|copyright|Copyright|\(c\))\s*(?:\d{4}\s*[-–〜~]\s*)?(\d{4})/g)].map(m => +m[1]); if (cy.length && Math.max(...cy) < new Date().getFullYear() - 2) f.push('著作権表記 ' + Math.max(...cy) + ' 年'); return f.length ? R(f.length >= 2 ? 'bad' : 'warn', f.join('・')) : R('good', 'なし'); } },
    { id: 'vendor', cat: 'invest', label: '制作会社の表記', products: ['hp'], info: true,
      run: c => { const foot = topDoc(c).querySelector('footer'); const t = (foot ? foot.textContent : c.top.text.slice(-1500)).replace(/\s+/g, ' '); const m = /(?:制作|製作|Produced by|Designed by|Created by|Powered by|Web\s?Design(?:ed)? by|ホームページ制作)\s*[:：]?\s*([^\s|｜/]{2,30})/i.exec(t); const credit = m ? m[1] : ''; const ext = foot ? [...foot.querySelectorAll('a[href^="http"]')].map(a => { try { return new URL(a.href).hostname; } catch { return ''; } }).filter(h => h && !sameSite(h, c.host) && !/google|facebook|instagram|line|twitter|x\.com|youtube|tiktok/.test(h)) : []; return credit || ext.length ? R('info', credit || ext[0], ext.slice(0, 3).join(' ')) : R('info', '表記なし'); } },
    { id: 'services', cat: 'invest', label: 'お金をかけている外部サービス', products: [], info: true,
      run: c => { const s = c.services; const list = ['reserve', 'monshin', 'chat', 'line', 'heatmap'].flatMap(k => s[k].map(x => `${WD.SERVICES[k].label}:${x}`)); return R('info', list.length ? `${list.length} 件` : 'なし', list.join('・')); } },

    // AIO：AI に伝わる土台（自動）
    { id: 'ai_bots', cat: 'aio', label: 'AI・検索エンジンの巡回を拒否していないか', products: ['hp'],
      fix: 'robots.txt で AI や検索エンジンの巡回を拒否していると、AI の回答や検索結果に出にくくなります。設定を見直しましょう。',
      talk: 'HP が {v}。AI や検索に情報が届かない設定になっています。',
      run: c => { const t = c.robotsTxt || ''; if (!t) return R('good', '拒否していない', 'robots.txt なし、または制限なし');
        const blocked = []; let uas = [], inRules = false;
        t.split(/\r?\n/).forEach(l => { const m = /^\s*([A-Za-z-]+)\s*:\s*(.*?)\s*(#.*)?$/.exec(l); if (!m) return; const k = m[1].toLowerCase(), v = m[2];
          if (k === 'user-agent') { if (inRules) { uas = []; inRules = false; } uas.push(v.toLowerCase()); }
          else if (k === 'disallow' || k === 'allow') { inRules = true; if (k === 'disallow' && v === '/') uas.forEach(u => blocked.push(u)); } });
        if (blocked.includes('*')) return R('bad', 'すべての巡回を拒否', 'robots.txt で全体を Disallow にしています');
        const hit = WD.AI_BOTS.filter(b => blocked.includes(b.toLowerCase()));
        return hit.length ? R(hit.some(b => /Googlebot|Bingbot/.test(b)) ? 'bad' : 'warn', `${hit.length} 種類を拒否`, hit.join(', ')) : R('good', '拒否していない'); } },
    { id: 'ai_entity', cat: 'aio', label: '医院の基本情報が文章で書かれているか', products: ['hp'],
      fix: '医院名・住所・電話番号・診療時間を、画像ではなく文字で載せましょう。AI は画像の中の文字を読み取れないことがあります。',
      talk: '基本情報のうち文字で読めるのは {v}。画像で載せていて AI に伝わっていない可能性があります。',
      run: (c, i) => { const t = c.allText; const nm = (i.name || '').replace(/\s|　/g, ''); const items = [['医院名', nm ? t.replace(/\s|　/g, '').includes(nm) : null], ['住所', /〒?\s*\d{3}[-‐－]\d{4}|[都道府県市区町村].{1,12}\d+(丁目|[-‐－]\d+)/.test(t)], ['電話番号', c.phones.length > 0], ['診療時間', /(診療|受付)時間/.test(t) && /\d{1,2}[:：時]\d{0,2}/.test(t)]].filter(x => x[1] !== null);
        const ok = items.filter(x => x[1]); const ng = items.filter(x => !x[1]).map(x => x[0]);
        return R(ng.length === 0 ? 'good' : ng.length === 1 ? 'warn' : 'bad', `${ok.length} / ${items.length} 項目`, ng.length ? '文字で見つからない：' + ng.join('・') : ''); } },
    { id: 'ai_faq', cat: 'aio', label: '質問と答えの形の情報（よくある質問）', products: ['hp', 'nomoca_ai'],
      fix: '患者さんがよく聞くことを「質問と答え」の形で載せると、AI が回答に引用しやすくなります。',
      talk: '質問と答えの形の情報が{v}。AI が引用できる材料が少ない状態です。',
      run: c => { const schema = /"@type"\s*:\s*"FAQPage"/i.test(c.htmlBlob); const page = !!c.keyMap.faq; const text = /よくある(ご)?質問|Q\s?&\s?A|ＦＡＱ|FAQ/i.test(c.allText);
        return schema ? R('good', 'あり（構造化データつき）') : page ? R('good', 'ページあり') : text ? R('warn', '記載のみ') : R('bad', '見つからず'); } },
    { id: 'ai_author', cat: 'aio', label: '誰が診るかの情報（院長の経歴・資格）', products: ['mdoc', 'hp'],
      fix: 'AI は信頼できる情報源を優先します。院長の経歴・資格・所属学会を文字で載せましょう。',
      talk: '院長の経歴・資格が{v}。AI にとって信頼できる医院と判断する材料が足りません。',
      run: (c, i, m) => { const r = WD.CHECKS.find(x => x.id === 'doctor').run(c, i, m); return R(r.s, r.v, r.d); } },
    { id: 'ai_schema', cat: 'aio', label: 'AI・検索エンジン向けの構造化データ（医療機関）', products: ['hp', 'mdoc'],
      fix: '医療機関であること・住所・診療時間を構造化データで伝えると、AI が医院を正しく認識しやすくなります。',
      talk: '構造化データ（医療機関）が{v}。AI が医院を正しく認識しにくい状態です。',
      run: (c, i, m) => { const r = WD.CHECKS.find(x => x.id === 'schema').run(c, i, m); return R(r.s, r.v, r.d); } },

    // MEO（手入力）
    { id: 'meo_rating', cat: 'meo', manual: true, label: 'Google マップの評価', products: ['meo'],
      fix: '来院された方に口コミをお願いする仕組みをつくると、評価が安定します。',
      talk: 'Google の評価が {v}。地域検索で他院と比べられたときに不利です。',
      run: (c, i, m) => m.rating === '' || m.rating == null ? R('na', '未入力') : R(+m.rating >= 4.2 ? 'good' : +m.rating >= 3.8 ? 'warn' : 'bad', `★${(+m.rating).toFixed(1)}`) },
    { id: 'meo_count', cat: 'meo', manual: true, label: '口コミの件数', products: ['meo'],
      fix: '口コミの件数が多いほど、地図検索で上位に出やすく、選ばれやすくなります。',
      talk: '口コミが {v}。上位の医院と比べて少なく、地図検索で埋もれています。',
      run: (c, i, m) => m.reviews === '' || m.reviews == null ? R('na', '未入力') : R(+m.reviews >= 100 ? 'good' : +m.reviews >= 30 ? 'warn' : 'bad', `${m.reviews} 件`) },
    { id: 'meo_latest', cat: 'meo', manual: true, label: '最新の口コミ', products: ['meo'],
      fix: '新しい口コミが続くと「今も選ばれている」印象になります。',
      run: (c, i, m) => m.latestDays === '' || m.latestDays == null ? R('na', '未入力') : R(+m.latestDays <= 30 ? 'good' : +m.latestDays <= 90 ? 'warn' : 'bad', `${m.latestDays} 日前`) },
    { id: 'meo_photos', cat: 'meo', manual: true, label: '写真', products: ['meo'],
      fix: '外観・院内・スタッフの写真を増やすと、来院前の安心感につながります。',
      run: (c, i, m) => !m.photos ? R('na', '未入力') : R(m.photos === '10+' ? 'good' : m.photos === '1-9' ? 'warn' : 'bad', { '10+': '10 枚以上', '1-9': '1〜9 枚', '0': 'なし' }[m.photos]) },
    { id: 'meo_low', cat: 'meo', manual: true, label: '最初に表示される 5 件のうち ★1〜2', products: ['meo'],
      fix: '低評価の口コミには丁寧に返信すると、見た人の印象が変わります。',
      run: (c, i, m) => m.low === '' || m.low == null ? R('na', '未入力') : R(+m.low === 0 ? 'good' : +m.low === 1 ? 'warn' : 'bad', `${m.low} 件`) },
    { id: 'meo_reply', cat: 'meo', manual: true, label: '口コミへの返信', products: ['meo'],
      fix: '口コミに返信すると、誠実な医院だと伝わります。',
      run: (c, i, m) => yn(m.reply, 'している', 'していない') },
    { id: 'meo_hp', cat: 'meo', manual: true, label: 'マップに HP を登録', products: ['meo', 'hp'],
      fix: 'Google マップに HP の URL を登録しましょう。',
      run: (c, i, m) => yn(m.hpLink, 'あり', 'なし') },
    { id: 'meo_nap', cat: 'meo', manual: true, label: '電話・住所が HP と一致', products: ['meo'],
      fix: 'HP と Google マップで電話番号・住所の表記をそろえましょう。',
      run: (c, i, m) => { if (m.phone) { const d = m.phone.replace(/\D/g, ''); if (c.phones && c.phones.length) return c.phones.includes(d) ? R('good', '電話一致') : R('bad', '電話不一致', 'HP：' + c.phones.slice(0, 2).join(', ')); } return yn(m.nap, '一致', '不一致'); } },
    { id: 'meo_wait', cat: 'meo', manual: true, label: '「待ち時間・会計」への不満の口コミ', products: ['nomoca_regi', 'nomoca_recep'],
      fix: '受付・会計の流れを見直すと、待ち時間の不満を減らせます。',
      talk: '口コミに待ち時間・会計への不満があります。自動精算機・再来受付機で解消できます。',
      run: (c, i, m) => yn(m.waitComplaint, 'なし', 'あり', true) },
    { id: 'meo_phone', cat: 'meo', manual: true, label: '「電話がつながらない」不満の口コミ', products: ['nomoca_ai'],
      fix: '電話以外の問い合わせ手段を用意すると、電話の混雑を減らせます。',
      talk: '口コミに「電話がつながらない」とあります。AI の 24 時間対応で解消できます。',
      run: (c, i, m) => yn(m.phoneComplaint, 'なし', 'あり', true) }
  ];

  function yn(v, yes, no, invert) {
    if (v !== 'y' && v !== 'n') return R('na', '未入力');
    const good = invert ? v === 'n' : v === 'y';
    return R(good ? 'good' : 'bad', invert ? (v === 'y' ? no : yes) : (v === 'y' ? yes : no));
  }

  // サイテーション・AIO は app.js で手入力から作ります
  WD.evaluate = function (site, input, manual) {
    const out = {};
    WD.CHECKS.forEach(ch => {
      if (ch.manual) { out[ch.id] = manual ? safe(() => ch.run(site || {}, input, manual)) : R('na', '-'); return; }
      if (!site || site.error) { out[ch.id] = R('na', '取得できず'); return; }
      out[ch.id] = safe(() => ch.run(site, input, manual || {}));
    });
    return out;
  };
  // 保存用（DOM を持たない軽い形）
  WD.lite = function (site) {
    if (!site) return null;
    return { url: site.url, finalUrl: site.finalUrl, host: site.host, error: site.error || '', phones: site.phones || [], psi: site.psi || null, terms: site.terms || {}, title: site.top ? site.top.title : '',
      pageCount: site.okPages ? site.okPages.length : 0, internalCount: site.internalCount || 0, fetchedAt: site.fetchedAt };
  };
  function safe(fn) { try { return fn(); } catch (e) { console.error(e); return R('na', '判定できず', String(e.message || e)); } }
})();
