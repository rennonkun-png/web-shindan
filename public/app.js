// 画面・レポート・営業メモ
(function () {
  const WD = window.WD;
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LS = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  };
  const ST = { good: '良好', warn: '一部対応', bad: '要改善', info: '参考', na: '—' };
  const SCORE = { good: 1, warn: 0.5, bad: 0 };
  const MK = { good: '○', warn: '△', bad: '×' };
  const stHtml = (s, text) => s in MK ? `<span class="st ${s}"><b>${MK[s]}</b>${esc(text || ST[s])}</span>` : `<span class="st na">${s === 'info' ? '参考' : esc(text || '－')}</span>`;

  // ── 設定 ─────────────────────────────────────────
  function defaults() {
    return { psiKey: '', brand: 'GENOVA', reportTitle: 'WEB 診断レポート', products: WD.DEFAULT_PRODUCTS, portals: WD.DEFAULT_PORTALS,
      aioTemplate: WD.AIO_TEMPLATE, productMap: {}, placesKey: '', geminiKey: '', geminiModel: 'gemini-flash-latest', autoComps: 3, aioExtra: WD.AIO_EXTRA };
  }
  let S = Object.assign(defaults(), LS.get('wd_settings', {}));
  const saveSettings = () => LS.set('wd_settings', S);
  const prodsOf = id => { if (S.productMap[id]) return S.productMap[id]; const c = WD.CHECKS.find(x => x.id === id); if (c) return c.products; if (id.startsWith('cit_')) return ['mdoc']; if (id.startsWith('aio_')) return ['mdoc', 'hp']; if (id.startsWith('kw_')) return ['hp', 'mdoc', 'ads']; return []; };
  const prodName = id => (S.products.find(p => p.id === id) || {}).name || id;

  // ── 状態 ─────────────────────────────────────────
  let state = null;   // 診断結果（保存対象）
  let pickFilter = 'all', curTab = 'pick';
  const freshOpts = () => ({ rings: true, radar: true, compare: true, detail: true, fix: true, fixList: false, focusFirst: true, productNames: false });

  // ── 刺したい商材 ─────────────────────────────────
  function renderFocusChips() {
    const cur = new Set(state ? state.focus : LS.get('wd_focus', []));
    document.querySelectorAll('.focusbox').forEach(box => {
      box.innerHTML = S.products.map(p => `<label class="chip"><input type="checkbox" value="${esc(p.id)}" ${cur.has(p.id) ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('');
    });
  }
  const readFocus = () => state ? state.focus : LS.get('wd_focus', []);
  document.addEventListener('change', e => {
    const box = e.target.closest('.focusbox'); if (!box) return;
    const f = [...box.querySelectorAll('input:checked')].map(i => i.value);
    LS.set('wd_focus', f);
    if (state) { state.focus = f; persist(); }
    renderFocusChips();
    if (state) renderAll();
  });

  // ── 入力フォーム ─────────────────────────────────
  function readInput() {
    const kws = $('#kw').value.split(/[、,，\s]+/).map(s => s.trim()).filter(Boolean).slice(0, 3);
    const comps = $('#comps').value.split(/\n/).map(l => l.trim()).filter(Boolean).slice(0, 10).map(l => {
      const m = /(https?:\/\/\S+|[\w.-]+\.[a-z]{2,}(?:\/\S*)?)/i.exec(l);
      if (!m) return null;
      const url = /^https?:/i.test(m[1]) ? m[1] : 'https://' + m[1];
      const name = l.replace(m[1], '').replace(/[,，\s　]+/g, ' ').trim();
      return { url, name: name || new URL(url).hostname };
    }).filter(Boolean);
    let url = $('#url').value.trim(); if (url && !/^https?:/i.test(url)) url = 'https://' + url;
    return { url, name: $('#name').value.trim(), area: $('#area').value.trim(), keywords: kws, comps, psi: $('#usePsi').checked };
  }
  function fillInput(i) {
    $('#url').value = i.url || ''; $('#name').value = i.name || ''; $('#area').value = i.area || '';
    $('#kw').value = (i.keywords || []).join('、'); $('#comps').value = (i.comps || []).map(c => `${c.name} ${c.url}`).join('\n');
    $('#usePsi').checked = i.psi !== false;
  }
  // 自動で判定した値はフォームには戻さない（次に別の医院を調べるとき残らないように）
  function formView(i) {
    const a = i.auto || [];
    return Object.assign({}, i, { name: a.includes('医院名') ? '' : i.name, area: a.includes('エリア') ? '' : i.area, keywords: a.includes('キーワード') ? [] : i.keywords, comps: a.includes('比較医院') ? [] : i.comps });
  }
  function showForm(open) {
    $('#form').hidden = !open; $('#summary').hidden = open || !state;
    if (state) $('#sumText').innerHTML = `<b>${esc(state.input.name || state.input.url)}</b><span>${esc(state.input.url)}</span><span>${esc([state.input.area, state.input.keywords.join('、')].filter(Boolean).join('／'))}${state.input.auto && state.input.auto.length ? `（${esc(state.input.auto.join('・'))}は自動判定）` : ''}</span>`;
  }
  $('#editBtn').addEventListener('click', () => showForm(true));

  const logEl = $('#log');
  const log = msg => { logEl.hidden = false; logEl.textContent = msg; };

  const ask = m => window.WD_DEMO ? true : confirm(m);
  $('#run').addEventListener('click', async () => {
    if (window.WD_DEMO) { log('このお試し版では新しい診断は実行できません（他サイトを読み込むにはサーバーが必要なため）。読み込み済みのサンプル結果で、項目の選択・手入力・営業メモ・レポートを操作できます。'); return; }
    const input = readInput();
    if (!input.url) { alert('HP の URL を入れてください'); return; }
    try { new URL(input.url); } catch { alert('URL の形が正しくありません'); return; }
    const focus = LS.get('wd_focus', []);
    const maxPages = Math.max(8, ...S.products.filter(p => focus.includes(p.id)).map(p => +p.crawl || 8));
    $('#run').disabled = true;
    const t0 = Date.now();
    let timer;
    try {
      const status = {};
      const show = () => log(Object.values(status).join('\n') + `\n（${Math.round((Date.now() - t0) / 1000)} 秒経過。全体で 1〜2 分ほどかかります）`);
      const mk = label => m => { status[label] = m; show(); };
      timer = setInterval(show, 1000);
      gemTried = false; gemDead = ''; gemModel = null; gemPlain = false; gemNote = ''; gemOk = false;
      const cfg = await WD.serverConfig();
      const placesOn = !!(S.placesKey || cfg.places), geminiOn = !!(S.geminiKey || cfg.gemini);
      const self = await WD.analyzeSite(input.url, { label: '自院', maxPages, keywords: input.keywords, psi: false, log: mk('自院') });
      const psiSelfP = input.psi && !self.error ? WD.runPSI(input.url, S.psiKey) : Promise.resolve(null);
      mk('自院')('自院：HP の確認が完了');
      // 空欄は HP から自動で判定
      input.auto = [];
      if (!self.error) {
        if (!input.name) { input.name = WD.detectName(self); if (input.name) input.auto.push('医院名'); }
        if (!input.area) { input.area = WD.detectArea(self); if (input.area) input.auto.push('エリア'); }
        if (!input.keywords.length) { input.keywords = WD.detectKeywords(self); input.auto.push('キーワード'); }
      }
      const selfHost = (self.host || new URL(input.url).hostname).replace(/^www\./, '');
      const same = h => h.replace(/^www\./, '') === selfHost;
      // キーワードごとの検索順位
      const kw = [];
      const pool = {};
      if (!self.error && input.area) {
        for (const k of input.keywords) {
          const q = `${input.area} ${k}`;
          mk('検索')(`検索順位を確認中：「${q}」`);
          const r = await WD.webSearch(q, 2);
          const idx = r.organic.findIndex(o => same(o.host));
          const t = k === '歯医者' ? null : (self.terms || {})[k];
          kw.push({ kw: k, q, ok: r.ok, error: r.error || '', rank: idx >= 0 ? idx + 1 : null, url: idx >= 0 ? r.organic[idx].url : '', depth: r.organic.length,
            local: r.local.some(o => same(o.host)), inTitle: k === '歯医者' ? /歯医者|歯科/.test(self.top.title || '') : (self.top.title || '').includes(k), page: !!(t && t.page), count: self.allText.split(k === '歯医者' ? /歯医者|歯科/ : k).length - 1,
            top: r.organic.slice(0, 5).map(o => o.host) });
          r.local.forEach((o, n) => { if (!same(o.host) && WD.isClinicSite(o)) { pool[o.host] = pool[o.host] || { url: o.url, host: o.host, score: 0 }; pool[o.host].score += 12 - n; } });
          r.organic.forEach((o, n) => { if (!same(o.host) && WD.isClinicSite(o)) { pool[o.host] = pool[o.host] || { url: new URL(o.url).origin + '/', host: o.host, score: 0 }; pool[o.host].score += Math.max(1, 10 - n); } });
        }
        mk('検索')('検索順位：完了');
      }
      // MEO（Google Places。キーがあるときだけ）
      let meoAuto = null, placeComps = [];
      if (placesOn && input.name) {
        mk('MEO')('Google マップの情報を取得中…');
        meoAuto = await fetchPlaces(input, selfHost);
        placeComps = meoAuto.comps || [];
        mk('MEO')(meoAuto.error ? `Google マップ：取得できず（${meoAuto.error}）` : 'Google マップ：完了');
      }
      // Places のキーがなく Gemini のキーがあるときは、AI に Google 検索で調べさせる（カード登録なし・参考値）
      if (!placesOn && geminiOn && input.name && !self.error) {
        mk('MEO')('Google マップの評価を AI で確認中…');
        meoAuto = await fetchMeoByAi(input);
        mk('MEO')(meoAuto.error ? `Google マップ：AI で確認できず（${meoAuto.error}）` : 'Google マップ：完了');
      }
      // 比較する医院（空欄なら自動で選ぶ）
      if (!input.comps.length && !self.error) {
        const n = Math.max(0, Math.min(5, +S.autoComps || 3));
        const fromPlaces = placeComps.filter(c => c.url).map(c => ({ url: c.url, name: c.name, meo: { rating: c.rating, reviews: c.reviews } }));
        const fromSearch = Object.values(pool).sort((x, y) => y.score - x.score).map(c => ({ url: c.url, name: c.host }));
        const seen = new Set();
        input.comps = fromPlaces.concat(fromSearch).filter(c => { try { const h = new URL(c.url).hostname.replace(/^www\./, ''); if (seen.has(h) || h === selfHost) return false; seen.add(h); return true; } catch { return false; } }).slice(0, n);
        input.comps.forEach(c => { c.auto = true; });
        if (input.comps.length) input.auto.push('比較医院');
      } else if (placeComps.length) {
        input.comps.forEach(c => { const h = new URL(c.url).hostname.replace(/^www\./, ''); const p = placeComps.find(x => x.url && new URL(x.url).hostname.replace(/^www\./, '') === h); if (p) c.meo = { rating: p.rating, reviews: p.reviews }; });
      }
      const compRes = [];
      let ci = 0;
      const compP = Promise.all(Array.from({ length: Math.min(3, input.comps.length) }, async () => {
        while (ci < input.comps.length) {
          const k = ci++; const c = input.comps[k];
          const site = await WD.analyzeSite(c.url, { label: c.name, maxPages: 6, keywords: input.keywords, psi: input.psi, psiKey: S.psiKey, log: mk(c.name) });
          if (c.auto && !site.error) { const nm = WD.detectName(site); if (nm) c.name = nm; }
          compRes[k] = { name: c.name, meo: c.meo || null, lite: WD.lite(site), auto: WD.evaluate(site, input, null) };
          mk(c.name)(`${c.name}：完了`);
        }
      }));
      // ポータル掲載（検索で確認）
      const citAuto = {};
      if (!self.error && input.name && kw.some(k => k.ok)) {
        for (const p of S.portals.filter(p => p.domain)) {
          mk('ポータル')(`ポータル掲載を確認中：${p.name}`);
          const r = await WD.webSearch(`site:${p.domain} ${input.name}`, 1);
          if (!r.ok && r.error !== '検索結果を読み取れませんでした') continue;
          const core = input.name.replace(/\s|　|医療法人.*?会/g, '');
          citAuto[p.name] = r.organic.some(o => o.host.includes(p.domain.replace(/^www\./, '')) && o.title.replace(/\s|　/g, '').includes(core.slice(0, Math.min(core.length, 8)))) ? 'y' : 'n';
        }
        mk('ポータル')('ポータル掲載：完了');
      }
      if (input.psi) mk('自院')('自院：PageSpeed Insights の結果を待っています…');
      self.psi = await psiSelfP; mk('自院')('自院：完了');
      await compP;
      const prev = state && state.input.url === input.url ? state : null;
      state = {
        id: Date.now().toString(36), createdAt: new Date().toISOString(), input, focus,
        self: { lite: WD.lite(self), auto: WD.evaluate(self, input, null) },
        comps: compRes.filter(Boolean), kw,
        manual: Object.assign({}, prev ? prev.manual : {}, meoAuto && !meoAuto.error ? meoAuto.manual : {}),
        meoAuto: meoAuto && !meoAuto.error ? { at: new Date().toISOString(), name: meoAuto.name, mapsUrl: meoAuto.mapsUrl, ai: !!meoAuto.ai } : null,
        citation: Object.assign({}, prev ? prev.citation : {}, citAuto), citAuto: Object.keys(citAuto),
        aio: {}, aioAuto: {},
        aioQs: defaultAioQs(input), vis: prev ? prev.vis : {}, ringVis: prev ? prev.ringVis : {}, opts: prev ? prev.opts : freshOpts()
      };
      if (prev) { // 同じ質問の手入力は引き継ぐ。項目の番号が変わるので表示の選択は付け直す
        state.aioQs.forEach((q, n) => { const k = prev.aioQs.indexOf(q); if (k >= 0 && prev.aio[k]) state.aio[n] = prev.aio[k]; });
        Object.keys(state.vis).forEach(k => { if (/^aio_/.test(k)) delete state.vis[k]; });
      }
      if (geminiOn && !self.error && input.name) {
        let qi = 0, done = 0;
        await Promise.all([0, 1].map(async () => { while (qi < state.aioQs.length && !gemDead) { const n = qi++; await runAio(n); mk('AI')(`AI の回答を確認中（${++done} / ${state.aioQs.length}）…`); } }));
        mk('AI')('AI の回答：完了');
      }
      state.autoInfo = { places: placesOn, gemini: geminiOn, search: kw.some(k => k.ok) };
      initVis();
      logEl.hidden = true;
      if (self.error) log(`自院の HP を取得できませんでした：${self.error}`);
      else if (gemDead) log(gemDead + '\nAIO の質問と Google マップは手入力に切り替えました。それ以外の項目は診断できています。');
      else if (gemNote) log(gemNote);
      $('#doneNote').textContent = `${Math.round((Date.now() - t0) / 1000)} 秒で完了・自院 ${state.self.lite.pageCount} ページを確認`;
      fillInput(formView(state.input)); showForm(false); renderFocusChips(); renderAll(); persist(); showTab('pick');
      $('#workspace').hidden = false;
      window.scrollTo({ top: 0 });
    } catch (e) { console.error(e); log('エラー：' + (e.message || e)); }
    finally { clearInterval(timer); $('#run').disabled = false; }
  });

  async function fetchPlaces(input, selfHost) {
    const mask = f => f.map(x => 'places.' + x).join(',');
    const r = await WD.api('places', { body: { textQuery: `${input.name} ${input.area || ''}`.trim(), languageCode: 'ja', regionCode: 'JP', maxResultCount: 3 },
      mask: mask(['displayName', 'rating', 'userRatingCount', 'websiteUri', 'nationalPhoneNumber', 'formattedAddress', 'photos', 'reviews', 'googleMapsUri']) }, S.placesKey);
    if (!r || r.error) return { error: r && r.error ? (r.error.message || String(r.error)) : '応答なし' };
    const ps = r.places || [];
    const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
    const p = ps.find(x => host(x.websiteUri) === selfHost) || ps[0];
    if (!p) return { error: 'Google マップに見つかりませんでした' };
    const rv = p.reviews || [];
    const txt = rv.map(x => (x.originalText && x.originalText.text) || (x.text && x.text.text) || '').join(' ');
    const times = rv.map(x => new Date(x.publishTime)).filter(d => !isNaN(d));
    const manual = { rating: p.rating != null ? String(p.rating) : '', reviews: p.userRatingCount != null ? String(p.userRatingCount) : '',
      photos: (p.photos || []).length >= 10 ? '10+' : (p.photos || []).length ? '1-9' : '0', hpLink: p.websiteUri ? 'y' : 'n', phone: p.nationalPhoneNumber || '' };
    if (times.length) manual.latestDays = String(Math.floor((Date.now() - Math.max(...times)) / 86400000));
    if (rv.length) { manual.low = String(Math.min(3, rv.filter(x => x.rating <= 2).length)); manual.waitComplaint = /待ち時間|待たされ|会計.{0,6}(遅|待)|待つ/.test(txt) ? 'y' : 'n'; manual.phoneComplaint = /電話.{0,8}(つながら|繋がら|出ない|出な)/.test(txt) ? 'y' : 'n'; }
    // 近くの同じ診療の医院
    let comps = [];
    if (input.area) {
      const c = await WD.api('places', { body: { textQuery: `${input.area} ${input.keywords[0] || 'クリニック'}`, languageCode: 'ja', regionCode: 'JP', maxResultCount: 10 },
        mask: mask(['displayName', 'rating', 'userRatingCount', 'websiteUri']) }, S.placesKey);
      comps = ((c && c.places) || []).filter(x => x.websiteUri && host(x.websiteUri) !== selfHost && WD.isClinicSite({ host: host(x.websiteUri), url: x.websiteUri, title: '' }))
        .map(x => ({ name: x.displayName && x.displayName.text || host(x.websiteUri), url: new URL(x.websiteUri).origin + '/', rating: x.rating, reviews: x.userRatingCount }));
    }
    return { manual, comps, name: p.displayName && p.displayName.text, mapsUrl: p.googleMapsUri };
  }
  // Gemini を呼ぶ。設定のモデルが無料枠で使えないときは、使えるモデルを自動で探して切り替える。
  // Google 検索つきがどのモデルでも使えないときは、検索なしで使えるかを試す（gemPlain）
  let gemModel = null, gemTried = false, gemDead = '', gemPlain = false, gemNote = '', gemOk = false;
  const gemErr = r => { if (!r) return '応答なし'; if (!r.error) return ''; const e = r.error;
    const q = (JSON.stringify(e.details || '').match(/"quotaId":"([^"]+)"/) || [])[1] || '';
    return (e.status === 'RESOURCE_EXHAUSTED' || e.code === 429 ? '無料枠の上限' : 'エラー') + `（${(e.message || String(e)).replace(/\s+/g, ' ').slice(0, 160)}${q ? '／' + q : ''}）`; };
  async function gemini(text, needSearch) {
    if (gemDead) return { error: { message: gemDead } };
    if (gemPlain && needSearch) return { error: { message: 'Google 検索つきの AI が無料枠で使えないため確認できません' } };
    const call = async (m, plain) => { for (let t = 0; t < 2; t++) {
      const body = { contents: [{ parts: [{ text }] }] }; if (!plain) body.tools = [{ google_search: {} }];
      const r = await WD.api('gemini', { model: m, body }, S.geminiKey);
      const perMin = r && r.error && /PerMinute/i.test(JSON.stringify(r.error.details || ''));
      if (perMin && t === 0 && gemOk) { await new Promise(z => setTimeout(z, 20000)); continue; }   // 一度は通ったモデルが 1 分あたりの制限に当たったときだけ、待ってやり直す
      return r; } };
    const cur = gemModel || S.geminiModel || 'gemini-flash-latest';
    let r = await call(cur, gemPlain);
    if (r && r.candidates) { gemOk = true; return r; }
    if (gemTried) return r;
    gemTried = true;
    const first = gemErr(r);
    const list = await WD.api('gemini_models', {}, S.geminiKey);
    const all = ((list && list.models) || []).filter(m => (m.supportedGenerationMethods || []).includes('generateContent')).map(m => m.name.replace(/^models\//, ''))
      .filter(n => !/image|tts|audio|live|embed|native|computer|robotics|veo|imagen|aqa|learnlm|guard/.test(n));
    const byNew = (x, y) => (/preview|exp/.test(x) ? 1 : 0) - (/preview|exp/.test(y) ? 1 : 0) || y.localeCompare(x, 'en', { numeric: true });
    // 無料枠はモデルごとに違うので、通常版・軽量版（lite）を新しい順に広く試す。断られた呼び出しはすぐ返るので時間はかからない
    const flash = all.filter(n => /^gemini-/.test(n) && /flash/.test(n) && !/lite/.test(n)).sort(byNew);
    const lite = all.filter(n => /^gemini-/.test(n) && /lite/.test(n)).sort(byNew);
    const gemma = all.filter(n => /^gemma-/.test(n)).sort(byNew);
    const uniq = arr => arr.filter((x, i) => x && arr.indexOf(x) === i);
    const cands = uniq([cur].concat(flash.slice(0, 6), lite.slice(0, 6)));
    for (const n of cands.slice(1)) {
      const x = await call(n, false);
      if (x && x.candidates) { gemOk = true; gemModel = n; S.geminiModel = n; saveSettings(); return x; }
    }
    // 検索つきは全滅。検索なしなら使えるかを確かめる（Gemma も含める）
    const plainCands = uniq(cands.concat(gemma.slice(0, 3)));
    for (const n of plainCands) {
      const x = await call(n, true);
      if (x && x.candidates) {
        gemOk = true; gemModel = n; S.geminiModel = n; saveSettings(); gemPlain = true;
        gemNote = `このキーの無料枠では「Google 検索つき」の AI が使えませんでした（${first}）。AIO の質問は検索なしの AI（${n}）で確認しました。Google マップの評価は検索が必要なため手入力です。`;
        return needSearch ? { error: { message: 'Google 検索つきの AI が無料枠で使えないため確認できません' } } : x;
      }
    }
    gemDead = `Gemini を無料枠で使えませんでした：${first}。検索なしでも使えませんでした。試したモデル：${plainCands.join(', ')}`;
    return { error: { message: gemDead } };
  }

  // AI（Gemini＋Google 検索）に Google マップの評価と口コミ件数を調べさせる
  async function fetchMeoByAi(input) {
    const q = `「${input.name}」（${input.area || ''}、公式サイト ${input.url}）の Google マップ（Google ビジネスプロフィール）での評価（星の平均）と口コミ（クチコミ）の件数を、Google 検索で調べてください。` +
      `他のサイト（EPARK、Caloo など）の評価は使わないでください。確認できない項目は null にし、推測はしないでください。` +
      `答えは次の JSON だけにしてください：{"rating": 数値または null, "reviews": 整数または null}`;
    const r = await gemini(q, true);
    if (!r || r.error || !r.candidates) return { error: r && r.error && r.error.message === gemDead ? gemDead : gemErr(r) || '応答なし' };
    const text = ((r.candidates[0].content || {}).parts || []).map(p => p.text || '').join('');
    const m = /\{[^{}]*"rating"[^{}]*\}/.exec(text);
    let j = null; try { j = m && JSON.parse(m[0]); } catch {}
    if (!j) return { error: 'AI の回答を読み取れませんでした' };
    const rating = +j.rating, reviews = parseInt(j.reviews, 10);
    const manual = {};
    if (rating >= 1 && rating <= 5) manual.rating = String(Math.round(rating * 10) / 10);
    if (reviews >= 0) manual.reviews = String(reviews);
    if (!Object.keys(manual).length) return { error: 'AI では評価を確認できませんでした' };
    return { manual, comps: [], name: input.name, ai: true };
  }
  const norm = t => String(t || '').replace(/[\s　・\-‐－]/g, '').toLowerCase();
  const isNameQ = q => !!state.input.name && q.includes(`「${state.input.name}」`);
  async function runAio(n) {
    const q = state.aioQs[n];
    const r = await gemini(q);
    if (!r || r.error || !r.candidates) { state.aioAuto[n] = { error: r && r.error && r.error.message === gemDead ? gemDead : gemErr(r) || '応答なし' }; return; }
    const cand = r.candidates[0];
    const text = ((cand.content || {}).parts || []).map(p => p.text || '').join('');
    const core = norm(state.input.name).replace(/^医療法人(社団|財団)?[^会]*会/, '');
    const ans = norm(text);
    const appears = !!core && ans.includes(core);
    // 医院名で聞いた質問は「AI が医院を知っているか」で判定する
    state.aio[n] = isNameQ(q) ? (appears && !/見つかりません|情報(は|が)(ありません|得られません)|確認できません|わかりません|特定できません/.test(text) ? 'y' : 'n') : (appears ? 'y' : 'n');
    const src = [...new Set((((cand.groundingMetadata || {}).groundingChunks) || []).map(c => c.web && (c.web.title || '')).filter(Boolean).map(t => t.toLowerCase().replace(/^www\./, '')))];
    state.aioAuto[n] = { at: new Date().toISOString(), model: r.modelVersion || S.geminiModel, plain: gemPlain, src, comps: state.comps.filter(c => c.name && ans.includes(norm(c.name))).map(c => c.name) };
  }

  function defaultAioQs(input) {
    const kws = input.keywords.length ? input.keywords : ['クリニック'];
    const dental = /歯/.test((input.name || '') + kws.join(''));
    const base = dental ? '歯医者' : (kws[0] || 'クリニック');
    const fill = t => t.replace(/\{area\}/g, input.area || '').replace(/\{name\}/g, input.name || '').replace(/\{base\}/g, base).replace(/\{symptom\}/g, dental ? '急に歯が痛くなった' : '急に体調が悪くなった');
    const qs = kws.slice(0, 3).map(kw => fill(S.aioTemplate.replace(/\{kw\}/g, kw)));
    (S.aioExtra || []).forEach(t => { if (/\{name\}/.test(t) && !input.name) return; const q = fill(t); if (!qs.includes(q)) qs.push(q); });
    return qs;
  }

  // ── 結果のまとめ ─────────────────────────────────
  function results() {
    const out = Object.assign({}, state.self.auto);
    WD.CHECKS.filter(c => c.manual).forEach(c => { try { out[c.id] = c.run(state.self.lite || {}, state.input, state.manual || {}); } catch { out[c.id] = { s: 'na', v: '-' }; } });
    S.portals.forEach((p, i) => { const v = state.citation[p.name]; out['cit_' + i] = v === 'y' ? { s: 'good', v: '掲載あり' } : v === 'n' ? { s: 'bad', v: '確認できず' } : { s: 'na', v: '未確認' }; });
    const selfHost = ((state.self.lite && state.self.lite.host) || '').replace(/^www\./, '');
    const autos = state.aioQs.map((q, i) => (state.aioAuto || {})[i]).filter(a => a && a.at);
    state.aioQs.forEach((q, i) => { const v = state.aio[i]; const au = (state.aioAuto || {})[i]; const nq = isNameQ(q);
      out['aio_' + i] = v === 'y' ? { s: 'good', v: nq ? '知っている' : '出た' } : v === 'n' ? { s: 'bad', v: nq ? '情報が出ない' : '出ない' } : { s: 'na', v: '未確認' };
      if (au && au.at) out['aio_' + i].d = [au.plain ? '検索なしの AI（学習済みの知識）で確認' : '', au.comps.length ? `回答に出た比較医院：${au.comps.join('、')}` : '', au.src.length ? `AI が参照したサイト：${au.src.slice(0, 5).join('、')}` : ''].filter(Boolean).join('／');
      if (au && au.error) out['aio_' + i].d = 'AI での自動確認に失敗：' + au.error; });
    // AI が何を見て答えたか
    const withSrc = autos.filter(a => !a.plain);
    if (autos.length && !withSrc.length) ['aio_src_self', 'aio_src_portal'].forEach(id => { out[id] = { s: 'na', v: '確認できず', d: '検索つきの AI が使えないため、参照サイトは分かりません' }; });
    if (autos.length) {
      const cnt = {}; autos.forEach(a => a.src.forEach(h => { cnt[h] = (cnt[h] || 0) + 1; }));
      const hosts = Object.keys(cnt).sort((x, y) => cnt[y] - cnt[x]);
      const selfN = autos.filter(a => a.src.some(h => h.includes(selfHost) || selfHost.includes(h))).length;
      if (withSrc.length) out.aio_src_self = { s: selfN >= Math.ceil(autos.length / 2) ? 'good' : selfN ? 'warn' : 'bad', v: `${autos.length} 問中 ${selfN} 問で参照`, d: selfN ? '' : 'AI は自院 HP を回答の根拠に使っていません' };
      const used = S.portals.filter(p => p.domain && hosts.some(h => h.includes(p.domain.replace(/^www\./, ''))));
      const miss = used.filter(p => state.citation[p.name] === 'n');
      if (withSrc.length) out.aio_src_portal = { s: miss.length ? 'bad' : used.length ? 'good' : 'info', v: miss.length ? `未掲載のサイトが根拠に：${miss.map(p => p.name).join('、')}` : used.length ? `掲載済みのサイトが根拠に：${used.map(p => p.name).join('、')}` : 'ポータルは使われず',
        d: hosts.length ? `よく参照されたサイト：${hosts.slice(0, 6).map(h => `${h}（${cnt[h]}）`).join('、')}` : '' };
      const mine = state.aioQs.filter((q, i) => !isNameQ(q) && state.aio[i] === 'y').length;
      const cc = {}; autos.forEach(a => a.comps.forEach(n => { cc[n] = (cc[n] || 0) + 1; }));
      const names = Object.keys(cc).sort((x, y) => cc[y] - cc[x]);
      out.aio_comp = !state.comps.length ? { s: 'na', v: '比較医院なし' } : { s: names.some(n => cc[n] > mine) ? 'bad' : names.some(n => cc[n] === mine && mine > 0) ? 'warn' : 'good',
        v: names.length ? names.slice(0, 4).map(n => `${n}（${cc[n]} 問）`).join('、') : '比較医院は出ていない', d: `自院は ${mine} 問で登場` };
    } else { ['aio_src_self', 'aio_src_portal', 'aio_comp'].forEach(id => { out[id] = { s: 'na', v: '未確認', d: 'Gemini の API キーを設定すると自動で確認します' }; }); }
    // 掲載ポータルの数（AI はポータルも情報源にします）
    const cv = S.portals.map(p => state.citation[p.name]).filter(v => v === 'y' || v === 'n');
    const cy = cv.filter(v => v === 'y').length;
    out.aio_portal = cv.length ? { s: cy >= 3 ? 'good' : cy >= 1 ? 'warn' : 'bad', v: `${cv.length} サイト中 ${cy} サイトに掲載` } : { s: 'na', v: '未確認' };
    (state.kw || []).forEach((k, i) => {
      const on = [k.inTitle ? 'タイトルに記載あり' : 'タイトルに記載なし', k.kw === '歯医者' ? '' : (k.page ? '専用ページあり' : '専用ページなし'), `HP 内の記載 ${k.count} 回`].filter(Boolean).join('・');
      out['kw_' + i] = !k.ok ? { s: 'na', v: '順位を取得できず', d: on } :
        k.rank ? { s: k.rank <= 5 ? 'good' : k.rank <= 10 ? 'warn' : 'bad', v: `${k.rank} 位`, d: on + (k.local ? '・地図枠に表示あり' : '') } :
        { s: 'bad', v: `${k.depth} 位以内に表示なし`, d: on + (k.local ? '・地図枠に表示あり' : '') };
    });
    if (state.meoAuto && state.meoAuto.ai) ['meo_rating', 'meo_count'].forEach(id => { if (out[id] && out[id].s !== 'na') out[id].d = 'AI（Gemini＋Google 検索）で確認した参考値'; });
    out.kw_gap = gapResult();
    return out;
  }
  // 比較医院の多くが書いていて、自院にほとんど記載がない診療内容
  function gapResult() {
    const cs = state.comps.filter(c => c.lite && c.lite.terms && !c.lite.error);
    const mine = (state.self.lite && state.self.lite.terms) || {};
    if (!cs.length) return { s: 'na', v: '比較医院なし' };
    const need = Math.max(1, Math.ceil(cs.length / 2));
    const all = {};
    cs.forEach(c => Object.keys(c.lite.terms).forEach(t => { if (c.lite.terms[t].n >= 3) all[t] = (all[t] || 0) + 1; }));
    const gap = Object.keys(all).filter(t => all[t] >= need && (!mine[t] || mine[t].n <= 1)).sort((x, y) => all[y] - all[x]);
    const weak = Object.keys(all).filter(t => all[t] >= need && mine[t] && mine[t].n > 1 && !mine[t].page && !mine[t].top && cs.filter(c => c.lite.terms[t] && c.lite.terms[t].page).length >= need);
    return { s: gap.length >= 3 ? 'bad' : gap.length || weak.length ? 'warn' : 'good', v: gap.length ? gap.slice(0, 6).join('、') : weak.length ? '記載はあるが専用ページなし' : 'なし',
      d: [gap.length ? `比較対象 ${cs.length} 院の半数以上が載せていて、自院 HP にほとんど記載がありません` : '', weak.length ? `専用ページがない診療：${weak.slice(0, 6).join('、')}（比較対象は専用ページあり）` : ''].filter(Boolean).join('。') };
  }
  function allChecks() {
    const list = WD.CHECKS.map(c => Object.assign({}, c, { products: prodsOf(c.id) }));
    S.portals.forEach((p, i) => list.push({ id: 'cit_' + i, cat: 'citation', label: p.name, products: prodsOf('cit_' + i),
      fix: '医療ポータルに医院情報を正しく載せると、検索や AI に参照される情報源が増えます。',
      talk: `${p.name} に掲載が確認できません。` }));
    (state.kw || []).forEach((k, i) => list.push({ id: 'kw_' + i, cat: 'kw', label: `「${k.q}」での検索順位`, products: prodsOf('kw_' + i),
      fix: `「${k.kw}」の専用ページを充実させ、ページタイトルと見出しに地域名と「${k.kw}」を入れると、この検索で見つけてもらいやすくなります。`,
      talk: `「${k.q}」で検索すると {v}（{d}）。このキーワードが弱い状態です。` }));
    list.push({ id: 'kw_gap', cat: 'kw', label: '競合にあって自院に少ない診療内容', products: prodsOf('kw_gap').length ? prodsOf('kw_gap') : ['hp', 'mdoc'],
      fix: '比較対象の医院が載せている診療内容のページを用意すると、その診療で探す人にも見つけてもらえます。',
      talk: '競合の多くが載せている「{v}」が自院 HP にほとんどありません。{d}' });
    state.aioQs.forEach((q, i) => list.push({ id: 'aio_' + i, cat: 'aio', ord: 0, label: `「${q}」`, products: prodsOf('aio_' + i),
      fix: isNameQ(q) ? 'AI が医院の情報を持っていません。HP に基本情報を文字で載せ、Google マップやポータルの情報をそろえると、AI に正しく伝わります。' : 'AI は Web 上の情報をもとに回答します。HP の案内の充実・構造化データ・ポータルへの掲載が AI に紹介される近道です。',
      talk: isNameQ(q) ? 'AI に医院名で聞いても情報が出ません。AI に医院が認識されていない状態です。' : `AI に「${q}」と聞いても名前が出ません。` }));
    list.push({ id: 'aio_comp', cat: 'aio', ord: 1, label: 'AI の回答に出た比較医院', products: prodsOf('aio_comp'),
      fix: '比較対象の医院は AI の回答に出ています。AI が参照しているサイトへの掲載と、HP の情報の充実で差を詰められます。', talk: 'AI の回答に競合が出ています：{v}（{d}）。' });
    list.push({ id: 'aio_src_self', cat: 'aio', ord: 1, label: 'AI が自院 HP を根拠にしたか', products: ['hp'],
      fix: 'AI が自院 HP を参照していません。診療内容・料金・よくある質問を文章で詳しく載せると、根拠として使われやすくなります。', talk: 'AI は回答の根拠に自院 HP を使っていません（{v}）。HP の情報量が足りていません。' });
    list.push({ id: 'aio_src_portal', cat: 'aio', ord: 1, label: 'AI が根拠にしたサイト', products: ['mdoc'],
      fix: 'AI が回答の根拠にしているサイトに医院情報を載せると、AI に紹介されやすくなります。', talk: 'AI が根拠にしているサイトに未掲載です：{v}。' });
    list.push({ id: 'aio_portal', cat: 'aio', ord: 2, label: '医療ポータルへの掲載数', products: ['mdoc'],
      fix: 'AI は医療ポータルの情報も参照します。主要なポータルに正しい情報を載せましょう。', talk: 'ポータル掲載が {v}。AI が参照できる外部の情報源が少ない状態です。' });
    list.forEach((c, n) => { c._n = n; if (c.ord == null) c.ord = c.cat === 'aio' ? 2 : 1; });
    list.sort((x, y) => x.ord - y.ord || x._n - y._n);
    return list;
  }
  const isFocus = ch => ch.products.some(p => state.focus.includes(p));
  function catScore(res, ids) {
    let sum = 0, n = 0;
    ids.forEach(id => { const r = res[id]; if (r && r.s in SCORE) { sum += SCORE[r.s]; n++; } });
    return n ? { pct: Math.round(sum / n * 100), n, good: ids.filter(id => res[id] && res[id].s === 'good').length } : null;
  }
  function compAvg(fn) { const v = state.comps.map(fn).filter(x => x != null); return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null; }

  function ringData(res, checks) {
    const psi = state.self.lite && state.self.lite.psi;
    const ok = x => x && !x.error;
    const out = {};
    WD.RINGS.forEach(r => {
      let pct = null, cmp = null;
      if (r.id === 'psi_perf') {
        pct = ok(psi) ? psi.perf : null;
        cmp = compAvg(c => ok(c.lite && c.lite.psi) ? c.lite.psi.perf : null);
      } else {
        const cats = r.cats || [r.id];
        const ids = checks.filter(c => cats.includes(c.cat)).map(c => c.id);
        const sc = catScore(res, ids);
        pct = sc ? sc.pct : null;
        if (['seo', 'cta', 'measure'].includes(r.id)) cmp = compAvg(c => { const x = catScore(c.auto, ids); return x ? x.pct : null; });
      }
      out[r.id] = { text: pct == null ? '－' : String(pct), max: '/ 100', pct, cmp };
    });
    return out;
  }
  const level = p => p == null ? 'na' : p >= 80 ? 'good' : p >= 50 ? 'warn' : 'bad';

  // 載せる・載せないの初期値：結果が出ている項目はオン。あとは利用者が決める。
  function initVis() {
    const res = results();
    allChecks().forEach(ch => { if (!(ch.id in state.vis)) state.vis[ch.id] = res[ch.id].s !== 'na'; });
    const rd = ringData(res, allChecks());
    WD.RINGS.forEach(r => { if (!(r.id in state.ringVis)) state.ringVis[r.id] = r.def && rd[r.id].pct != null; });
  }
  const vis = id => state.vis[id] === true;

  // ── タブ ────────────────────────────────────────
  function showTab(t) {
    curTab = t;
    document.querySelectorAll('.tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('.tabpane').forEach(p => { p.hidden = p.id !== 'tab-' + t; });
    if (t === 'report') renderReport();
    if (t === 'memo') renderMemo();
    if (t === 'pick') renderPick();
  }
  $('.tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) showTab(b.dataset.tab); });
  $('#print').addEventListener('click', () => { showTab('report'); setTimeout(() => window.print(), 50); });
  window.addEventListener('beforeprint', () => { if (state) renderReport(); });

  function renderAll() { renderPick(); renderManual(); renderMemo(); renderReport(); }
  function updateCounts() {
    const checks = allChecks();
    $('#pickCnt').textContent = `${checks.filter(c => vis(c.id)).length} / ${checks.length}`;
    document.querySelectorAll('[data-cnt]').forEach(el => {
      const rows = checks.filter(c => c.cat === el.dataset.cnt);
      el.textContent = `${rows.filter(c => vis(c.id)).length} / ${rows.length} 項目`;
    });
  }

  // ── ① 項目を選ぶ ─────────────────────────────────
  const FILTERS = [['all', 'すべて'], ['bad', '要改善'], ['warn', '一部対応'], ['good', '良好'], ['na', '未確認'], ['focus', '重点商材']];
  const sw = (attr, on) => `<input type="checkbox" class="ck" ${attr} ${on ? 'checked' : ''}>`;
  function renderPick() {
    const res = results(), checks = allChecks(), o = state.opts;
    const match = ch => pickFilter === 'all' || (pickFilter === 'focus' ? isFocus(ch) : (pickFilter === 'na' ? !(res[ch.id].s in SCORE) : res[ch.id].s === pickFilter));
    const cnt = k => checks.filter(ch => k === 'all' || (k === 'focus' ? isFocus(ch) : (k === 'na' ? !(res[ch.id].s in SCORE) : res[ch.id].s === k))).length;
    const OPT = [['radar', 'レーダーチャート'], ['compare', '比較医院との比較'], ['detail', '補足の説明'], ['fix', '改善のヒント'], ['fixList', '最後に改善のまとめ'], ['focusFirst', '重点商材の項目を上に並べる'], ['productNames', '関連サービス名（商材名）']];
    const rd = ringData(res, checks);
    const cats = WD.CATEGORIES.map(c => {
      const rows = checks.filter(ch => ch.cat === c.id && match(ch));
      if (!rows.length) return '';
      return `<section class="card pcat"><header><h3>${esc(c.label)}</h3><span class="cnt" data-cnt="${c.id}"></span>
          <span class="bulk"><button type="button" class="link" data-bulk="on" data-cat="${c.id}">すべて載せる</button><button type="button" class="link" data-bulk="off" data-cat="${c.id}">すべて外す</button></span></header>
        ${rows.map(ch => { const r = res[ch.id]; return `<label class="prow ${vis(ch.id) ? '' : 'off'}">
          ${sw(`data-vis="${esc(ch.id)}"`, vis(ch.id))}
          <span class="pl">${esc(ch.label)}${isFocus(ch) ? '<em class="fmark">重点</em>' : ''}</span>
          ${stHtml(r.s)}
          <span class="pv">${esc(r.v)}${r.d ? `<small>${esc(r.d)}</small>` : ''}</span></label>`; }).join('')}</section>`;
    }).join('');
    $('#tab-pick').innerHTML = `
      <p class="lead">チェックを入れた項目だけがレポートに載ります。チェックは自動では変わりません（手入力の項目は、最初に入力したときだけ入ります）。</p>
      <div class="toolbar">
        <span class="tl">絞り込んで見る</span>
        ${FILTERS.map(([k, l]) => `<button type="button" class="fbtn ${k} ${pickFilter === k ? 'on' : ''}" data-filter="${k}">${l}<b>${cnt(k)}</b></button>`).join('')}
        <span class="sp"></span>
        <span class="grp"><span class="tl">いま見えている項目を</span>
        <button type="button" class="ghost" data-bulk="on">すべて載せる</button><button type="button" class="ghost" data-bulk="off">すべて外す</button></span>
      </div>
      ${cats ? `<div class="pcols">${cats}</div>` : '<p class="empty">この条件に当てはまる項目はありません。</p>'}
      <section class="card parts"><header><h3>レポートに入れる部品</h3></header>
        <div class="pgrid">
          <div><h4>上部のスコア</h4><label class="line">${sw('data-opt="rings"', o.rings)}<span>スコアを出す</span></label>
            <div class="sub">${WD.RINGS.map(r => `<label class="line">${sw(`data-ring="${r.id}"`, state.ringVis[r.id])}<span>${esc(r.label)}</span><span class="num">${esc(rd[r.id].text)}</span></label>`).join('')}</div></div>
          <div><h4>そのほか</h4>${OPT.map(([k, l]) => `<label class="line">${sw(`data-opt="${k}"`, o[k])}<span>${l}</span></label>`).join('')}</div>
        </div></section>`;
    updateCounts();
  }
  $('#tab-pick').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.vis) { state.vis[t.dataset.vis] = t.checked; t.closest('.prow').classList.toggle('off', !t.checked); updateCounts(); }
    else if (t.dataset.ring) state.ringVis[t.dataset.ring] = t.checked;
    else if (t.dataset.opt) state.opts[t.dataset.opt] = t.checked;
    else return;
    persist();
  });
  $('#tab-pick').addEventListener('click', e => {
    const f = e.target.closest('[data-filter]'), b = e.target.closest('[data-bulk]');
    if (f) { pickFilter = f.dataset.filter; renderPick(); }
    if (b) {
      const scope = b.dataset.cat ? b.closest('.pcat') : $('#tab-pick');
      scope.querySelectorAll('[data-vis]').forEach(i => { state.vis[i.dataset.vis] = b.dataset.bulk === 'on'; });
      renderPick(); persist();
    }
  });

  // ── ② 手入力 ────────────────────────────────────
  function sel(name, val, opts) { return `<select data-m="${name}">${opts.map(([v, l]) => `<option value="${v}" ${String(val ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`; }
  const YN = (y, n) => [['', '未入力'], ['y', y], ['n', n]];
  const seg = (attr, val, opts) => `<span class="seg">${opts.map(([v, l, cls]) => `<label><input type="radio" name="${attr.replace(/\W/g, '_')}" ${attr} value="${v}" ${(val || '') === v ? 'checked' : ''}><span class="${cls || ''}">${l}</span></label>`).join('')}</span>`;

  function renderManual() {
    const m = state.manual, i = state.input;
    const mapQ = encodeURIComponent(`${i.name || ''} ${i.area || ''}`.trim() || i.url);
    const q = s => encodeURIComponent(s);
    $('#tab-manual').innerHTML = `
      <p class="lead">ここは費用をかけないために、担当者が実際のページを見て入れる所です。「開く」ボタンで該当ページが開きます。入れた内容はすぐ保存されます。</p>
      <section class="card wide"><header><h3>Google マップ（MEO）</h3><span class="cnt">${state.meoAuto ? (state.meoAuto.ai ? '評価と口コミ件数は AI（Gemini＋Google 検索）で確認した参考値です。お客様に出す前に「Google マップを開く」で確かめてください' : `自動で取得済み（${esc(state.meoAuto.name || '')}）。違う医院なら手で直してください`) : '手入力（設定に Gemini の API キーを入れると、評価と口コミ件数を自動で確認します）'}</span><a class="btn" href="https://www.google.com/maps/search/?api=1&query=${mapQ}" target="_blank" rel="noopener">Google マップを開く ↗</a></header>
        <div class="mgrid">
          <label>評価（★）<input type="number" step="0.1" min="1" max="5" data-m="rating" value="${esc(m.rating ?? '')}" placeholder="4.6"></label>
          <label>口コミの件数<input type="number" min="0" data-m="reviews" value="${esc(m.reviews ?? '')}" placeholder="14"></label>
          <label>最新の口コミ（何日前）<input type="number" min="0" data-m="latestDays" value="${esc(m.latestDays ?? '')}" placeholder="158"></label>
          <label>写真${sel('photos', m.photos, [['', '未入力'], ['10+', '10 枚以上'], ['1-9', '1〜9 枚'], ['0', 'なし']])}</label>
          <label>最初の 5 件のうち ★1〜2${sel('low', m.low, [['', '未入力'], ['0', '0 件'], ['1', '1 件'], ['2', '2 件'], ['3', '3 件以上']])}</label>
          <label>口コミへの返信${sel('reply', m.reply, YN('している', 'していない'))}</label>
          <label>マップに HP を登録${sel('hpLink', m.hpLink, YN('あり', 'なし'))}</label>
          <label>マップの電話番号（HP と自動で照合）<input data-m="phone" placeholder="011-123-4567" value="${esc(m.phone ?? '')}"></label>
          <label>住所の表記が HP と一致${sel('nap', m.nap, YN('一致', '不一致'))}</label>
          <label>「待ち時間・会計」への不満の口コミ${sel('waitComplaint', m.waitComplaint, YN('あり', 'なし'))}</label>
          <label>「電話がつながらない」不満の口コミ${sel('phoneComplaint', m.phoneComplaint, YN('あり', 'なし'))}</label>
        </div></section>
      <section class="card"><header><h3>医療ポータルへの掲載（サイテーション）</h3><span class="cnt">${(state.citAuto || []).length ? '検索で自動確認済み。「なし」は念のため「検索を開く」で確認してください' : '手入力'}</span></header>
        ${S.portals.map(p => `<div class="mrow"><span class="mn">${esc(p.name)}</span>
          <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/search?q=${q(`site:${p.domain} "${i.name || i.url}"`)}">検索を開く ↗</a>
          ${seg(`data-cit="${esc(p.name)}"`, state.citation[p.name], [['', '未確認'], ['y', '掲載あり', 'g'], ['n', 'なし', 'b']])}</div>`).join('')}</section>
      <section class="card"><header><h3>AI の回答に出るか（AIO）</h3><span class="cnt">${Object.values(state.aioAuto || {}).some(a => a.at) ? 'Gemini で自動確認済み' : '手入力（設定に Gemini の API キーを入れると自動で確認します）'}</span></header>
        <p class="hint">質問を AI で開き、回答に「${esc(i.name || '医院名')}」が出たかを選びます。質問文は書き換えられます。</p>
        ${state.aioQs.map((qq, n) => `<div class="aioq"><input data-aioq="${n}" value="${esc(qq)}">
          <div class="mrow"><a class="btn" target="_blank" rel="noopener" href="https://chatgpt.com/?q=${q(qq)}">ChatGPT ↗</a>
          <a class="btn" target="_blank" rel="noopener" href="https://www.perplexity.ai/search?q=${q(qq)}">Perplexity ↗</a>
          <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/search?udm=50&q=${q(qq)}">Google AI モード ↗</a>
          ${seg(`data-aio="${n}"`, state.aio[n], [['', '未確認'], ['y', '出た', 'g'], ['n', '出ない', 'b']])}</div></div>`).join('')}
        <button type="button" class="ghost" id="aioAdd">質問を追加</button></section>`;
  }
  function onManual(t, rerender) {
    const before = results();
    if (t.dataset.m) state.manual[t.dataset.m] = t.value;
    else if (t.dataset.cit) state.citation[t.dataset.cit] = t.value;
    else if (t.dataset.aio) state.aio[t.dataset.aio] = t.value;
    else if (t.dataset.aioq) { state.aioQs[+t.dataset.aioq] = t.value; rerender = true; }
    else return;
    const after = results();
    // 初めて結果が入った項目だけオンにする（それ以外のオン・オフは触らない）
    Object.keys(after).forEach(id => { if (before[id] && before[id].s === 'na' && after[id].s !== 'na') state.vis[id] = true; });
    const rb = ringData(before, allChecks()), ra = ringData(after, allChecks());
    ['meo', 'aio', 'citation'].forEach(r => { if (rb[r].pct == null && ra[r].pct != null) state.ringVis[r] = WD.RINGS.find(x => x.id === r).def; });
    if (rerender) renderManual();
    updateCounts(); persist();
  }
  $('#tab-manual').addEventListener('change', e => onManual(e.target));
  $('#tab-manual').addEventListener('click', e => {
    if (e.target.id === 'aioAdd') { state.aioQs.push(S.aioTemplate.replace('{area}', state.input.area).replace('{kw}', '').replace('{name}', state.input.name)); state.vis['aio_' + (state.aioQs.length - 1)] = false; renderManual(); updateCounts(); persist(); }
  });

  // ── ③ 営業メモ（印刷しない） ─────────────────────
  function fillTalk(t, r, i) {
    return (t || '').replace(/\{v\}/g, r.v || '').replace(/\{d\}/g, r.d || '').replace(/\{area\}/g, i.area || '').replace(/\{kw1\}/g, (i.keywords || [])[0] || '').replace(/\{name\}/g, i.name || '');
  }
  function memoData() {
    const res = results(), checks = allChecks(), i = state.input;
    const lackOf = pid => checks.filter(c => c.products.includes(pid) && res[c.id] && (res[c.id].s === 'bad' || res[c.id].s === 'warn'))
      .sort((a, b) => (res[a.id].s === 'bad' ? 0 : 1) - (res[b.id].s === 'bad' ? 0 : 1));
    return S.products.map(p => ({ p, lack: lackOf(p.id), focus: state.focus.includes(p.id) }))
      .map(x => Object.assign(x, { lines: x.lack.map(c => ({ c, r: res[c.id], text: fillTalk(c.talk || `${c.label}が「${res[c.id].v}」です。`, res[c.id], i) })) }));
  }
  function renderMemo() {
    const data = memoData();
    const focus = data.filter(d => d.focus), others = data.filter(d => !d.focus && d.lack.length).sort((a, b) => b.lack.length - a.lack.length);
    const block = d => `<section class="card memo-p"><header><h3>${esc(d.p.name)}</h3>
        <span class="cnt">要改善 ${d.lines.filter(l => l.r.s === 'bad').length} 件　一部対応 ${d.lines.filter(l => l.r.s === 'warn').length} 件</span></header>
      <p class="pitch">${esc(d.p.pitch || '')}</p>
      ${d.lines.length ? `<ul>${d.lines.map(l => `<li>${stHtml(l.r.s)}<span>${esc(l.text)}</span></li>`).join('')}</ul>` : '<p class="hint">この商材につながる不足は見つかりませんでした。</p>'}</section>`;
    $('#tab-memo').innerHTML = `
      <p class="lead">社内用です。印刷・PDF には出ません。刺したい商材を選ぶと、その商材で解決できる不足をまとめます。</p>
      <div class="toolbar"><span class="tl">刺したい商材</span><div class="focusbox"></div><span class="sp"></span><button type="button" class="ghost" id="copyMemo">メモをコピー</button></div>
      ${focus.length ? `<div class="memo-cols">${focus.map(block).join('')}</div>` : '<p class="empty">上で商材を選んでください。</p>'}
      ${others.length ? `<section class="card"><header><h3>ほかに刺せそうな商材</h3></header>${others.map(d => `<div class="mrow"><span class="mn">${esc(d.p.name)}</span><span class="pv">不足 ${d.lack.length} 項目<small>${d.lack.slice(0, 4).map(c => esc(c.label.replace(/[「」]/g, ''))).join('、')}${d.lack.length > 4 ? ' ほか' : ''}</small></span></div>`).join('')}
        <p class="hint">選んだ商材は HP を多めのページまで調べます。商材を変えたあと「条件を変える → 診断する」でやり直すと、その商材向けに調べ直します。</p></section>` : ''}`;
    renderFocusChips();
  }
  $('#tab-memo').addEventListener('click', e => {
    if (e.target.id !== 'copyMemo') return;
    const i = state.input;
    const txt = [`【${i.name || i.url}】WEB診断 営業メモ`, `${i.url} / ${i.area} / ${i.keywords.join('、')}`, '']
      .concat(memoData().filter(d => d.focus || d.lack.length).flatMap(d => [`■ ${d.p.name}${d.focus ? '（重点）' : ''}`, ...d.lines.map(l => `・[${ST[l.r.s]}] ${l.text}`), `→ ${d.p.pitch || ''}`, ''])).join('\n');
    navigator.clipboard.writeText(txt).then(() => { e.target.textContent = 'コピーしました'; setTimeout(() => e.target.textContent = 'メモをコピー', 1500); });
  });

  // ── ④ レポート ──────────────────────────────────
  function ringSvg(pct, lv) {
    const r = 26, C = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    return `<svg viewBox="0 0 64 64" class="ring ${lv}"><circle cx="32" cy="32" r="${r}" class="bg"/><circle cx="32" cy="32" r="${r}" class="fg" stroke-dasharray="${C * v / 100} ${C}" transform="rotate(-90 32 32)"/></svg>`;
  }
  function radarSvg(axes) {
    const n = axes.length; if (n < 3) return '';
    const cx = 180, cy = 118, R = 84;
    const pt = (k, f) => { const a = -Math.PI / 2 + 2 * Math.PI * k / n; return [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f]; };
    const poly = vals => vals.map((v, k) => pt(k, (v || 0) / 100).join(',')).join(' ');
    const grid = [0.25, 0.5, 0.75, 1].map(f => `<polygon points="${axes.map((_, k) => pt(k, f).join(',')).join(' ')}" class="grid"/>`).join('');
    const labels = axes.map((a, k) => { const [x, y] = pt(k, 1.2); return `<text x="${x}" y="${y}" text-anchor="${Math.abs(x - cx) < 5 ? 'middle' : x > cx ? 'start' : 'end'}" dominant-baseline="middle">${esc(a.label)} <tspan class="v">${a.self ?? '—'}</tspan></text>`; }).join('');
    const hasCmp = axes.some(a => a.cmp != null) && state.opts.compare;
    return `<svg viewBox="0 0 360 240" class="radar">${grid}${axes.map((_, k) => `<line x1="${cx}" y1="${cy}" x2="${pt(k, 1)[0]}" y2="${pt(k, 1)[1]}" class="grid"/>`).join('')}
      ${hasCmp ? `<polygon points="${poly(axes.map(a => a.cmp))}" class="cmp"/>` : ''}<polygon points="${poly(axes.map(a => a.self))}" class="self"/>${labels}</svg>
      ${hasCmp ? '<div class="legend"><span class="ls"></span>自院 <span class="lc"></span>比較対象の平均</div>' : ''}`;
  }

  function renderReport() {
    const o = state.opts, i = state.input, res = results(), checks = allChecks();
    const rd = ringData(res, checks);
    const cmpLine = id => {
      if (!o.compare || !state.comps.length) return '';
      if (id === 'meo_rating' || id === 'meo_count') {
        const ms = state.comps.map(c => c.meo).filter(m => m && m.rating != null);
        if (!ms.length) return '';
        const avg = k => ms.reduce((a, m) => a + (+m[k] || 0), 0) / ms.length;
        return `<p class="cmpl">比較対象 ${ms.length} 院の平均：${id === 'meo_rating' ? '★' + avg('rating').toFixed(1) : Math.round(avg('reviews')) + ' 件'}</p>`;
      }
      if (/^(cit|aio|kw)_/.test(id) || (WD.CHECKS.find(c => c.id === id) || {}).manual) return '';
      const rs = state.comps.map(c => c.auto[id]).filter(r => r && r.s in SCORE);
      return rs.length ? `<p class="cmpl">比較対象 ${rs.length} 院のうち ${rs.filter(r => r.s === 'good').length} 院は対応済み</p>` : '';
    };
    let cats = WD.CATEGORIES.map(c => ({ c, rows: checks.filter(ch => ch.cat === c.id && vis(ch.id)) })).filter(x => x.rows.length);
    if (o.focusFirst) {
      cats.forEach(x => x.rows.sort((a, b) => (isFocus(b) ? 1 : 0) - (isFocus(a) ? 1 : 0)));
      cats.sort((a, b) => (b.rows.some(isFocus) ? 1 : 0) - (a.rows.some(isFocus) ? 1 : 0));
    }
    const hasX = o.fix || o.productNames || (o.compare && state.comps.length);
    const section = ({ c, rows }) => `<section class="cat"><h3>${esc(c.label)}</h3><table class="rt"><thead><tr><th>項目</th><th>判定</th><th>現状</th>${hasX ? '<th>改善のポイント</th>' : ''}</tr></thead><tbody>${rows.map(ch => {
      const r = res[ch.id], lack = r.s === 'bad' || r.s === 'warn';
      const x = [o.fix && ch.fix && lack ? `<p>${esc(ch.fix)}</p>` : '', cmpLine(ch.id),
        o.productNames && ch.products.length && lack ? `<p class="prod">関連サービス：${ch.products.map(prodName).map(esc).join('／')}</p>` : ''].join('');
      return `<tr class="${r.s}"><th>${esc(ch.label)}</th><td class="c-st">${stHtml(r.s)}</td><td class="c-v">${esc(r.v)}${o.detail && r.d ? `<small>${esc(r.d)}</small>` : ''}</td>${hasX ? `<td class="c-x">${x}</td>` : ''}</tr>`;
    }).join('')}</tbody></table></section>`;
    const ringsHtml = o.rings ? WD.RINGS.filter(r => state.ringVis[r.id]).map(r => {
      const d = rd[r.id], lv = level(d.pct);
      return `<div class="tile ${lv}"><div class="tl">${esc(r.label)}</div><div class="tn">${esc(d.text)}<small>${esc(d.max)}</small></div>
        <div class="tj">${stHtml(lv)}</div>${o.compare && d.cmp != null ? `<div class="tc">比較対象の平均 ${d.cmp}</div>` : ''}</div>`;
    }).join('') : '';
    const axes = [['SEO', ['seo', 'content', 'kw']], ['導線', ['cta']], ['計測', ['measure']], ['MEO', ['meo']], ['AIO', ['aio']], ['ポータル', ['citation']]].map(([label, cats]) => {
      const ids = checks.filter(c => cats.includes(c.cat)).map(c => c.id); const sc = catScore(res, ids);
      return { label, self: sc ? sc.pct : null, cmp: ['MEO', 'AIO', 'ポータル'].includes(label) ? null : compAvg(c => { const s = catScore(c.auto, ids); return s ? s.pct : null; }) };
    }).filter(a => a.self != null);
    const fixes = checks.filter(ch => vis(ch.id) && res[ch.id].s === 'bad' && ch.fix);
    const d = new Date(state.createdAt);
    const top = [ringsHtml ? `<div class="tiles">${ringsHtml}</div>` : '', o.radar && axes.length >= 3 ? `<div class="radarwrap">${radarSvg(axes)}</div>` : ''].join('');
    $('#report').innerHTML = `
      <div class="rhead"><span class="brand">${esc(S.brand)}</span><span class="rtitle">${esc(S.reportTitle)}</span><span class="rdate">${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日</span></div>
      <h2>${esc(i.name || i.url)} 様</h2>
      <p class="meta">${[esc(i.url), esc(i.area), esc(i.keywords.join('、'))].filter(Boolean).join('　｜　')}${state.comps.length && o.compare ? `<br>比較対象：${state.comps.map(c => esc(c.name)).join('、')}` : ''}</p>
      ${top ? `<div class="rtop">${top}</div>` : ''}
      ${cats.length ? cats.map(section).join('') : '<p class="empty">載せる項目がありません。「項目の選択」でチェックを入れてください。</p>'}
      ${o.fixList && fixes.length ? `<section class="cat"><h3>改善のまとめ</h3><table class="rt fixes"><tbody>${fixes.map(ch => `<tr><th>${esc(ch.label)}</th><td>${esc(ch.fix)}</td></tr>`).join('')}</tbody></table></section>` : ''}
      <p class="foot">HP は公開されている内容を機械的に確認したもので、画像内の文字や確認していないページの内容は判定に含まれないことがあります（自院 HP は ${state.self.lite ? state.self.lite.pageCount : 0} ページを確認）。Google マップ・医療ポータル・AI の回答は担当者が確認した時点のもので、検索順位や集患効果を保証するものではありません。</p>`;
  }

  // ── 保存・履歴 ───────────────────────────────────
  function persist() {
    if (!state) return;
    const h = LS.get('wd_hist', []).filter(x => x.id !== state.id);
    h.unshift(state); LS.set('wd_hist', h.slice(0, 30));
  }
  function load(st) {
    state = st; if (!state.opts) state.opts = freshOpts();
    if (!state.vis) state.vis = {}; if (!state.ringVis) state.ringVis = {}; if (!state.kw) state.kw = []; if (!state.aioAuto) state.aioAuto = {}; Object.values(state.aioAuto).forEach(a => { if (a) { a.src = a.src || []; a.comps = a.comps || []; } });
    initVis(); fillInput(formView(state.input)); showForm(false); renderFocusChips(); renderAll(); showTab('pick');
    $('#doneNote').textContent = new Date(state.createdAt).toLocaleString('ja-JP') + ' の診断';
    $('#workspace').hidden = false; logEl.hidden = true;
  }
  $('#histBtn').addEventListener('click', () => {
    const h = LS.get('wd_hist', []);
    $('#histList').innerHTML = h.length ? h.map(x => `<li><button type="button" data-load="${x.id}">${esc(x.input.name || x.input.url)}</button> <small>${new Date(x.createdAt).toLocaleString('ja-JP')}</small> <button type="button" class="small ghost" data-del="${x.id}">削除</button></li>`).join('') : '<li>まだありません</li>';
    $('#histDlg').showModal();
  });
  $('#histList').addEventListener('click', e => {
    const l = e.target.dataset.load, d = e.target.dataset.del;
    if (l) { load(LS.get('wd_hist', []).find(x => x.id === l)); $('#histDlg').close(); }
    if (d && ask('この診断を削除しますか？')) { LS.set('wd_hist', LS.get('wd_hist', []).filter(x => x.id !== d)); e.target.closest('li').remove(); }
  });
  $('#exportBtn').addEventListener('click', () => {
    if (!state) { alert('先に診断してください'); return; }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(state, null, 1)], { type: 'application/json' }));
    a.download = `web診断_${(state.input.name || state.input.url).replace(/[\\/:*?"<>|]/g, '_')}.json`; a.click();
  });
  $('#importFile').addEventListener('change', async e => {
    const f = e.target.files[0]; if (!f) return;
    try { const st = JSON.parse(await f.text()); if (!st.input || !st.self) throw new Error('形式が違います'); st.id = st.id || Date.now().toString(36); load(st); persist(); $('#histDlg').close(); }
    catch (err) { alert('読み込めませんでした：' + err.message); }
    e.target.value = '';
  });

  // ── 設定 ─────────────────────────────────────────
  function renderSettings() {
    const prods = S.products;
    const checks = (state ? allChecks() : WD.CHECKS.map(c => Object.assign({}, c, { products: prodsOf(c.id) })));
    $('#setBody').innerHTML = `
      <label>PageSpeed Insights の API キー（無料）<input id="sPsi" value="${esc(S.psiKey)}" placeholder="AIza…"></label>
      <p class="hint">キーなしだと共用の無料枠がすぐ上限になります。<a href="https://developers.google.com/speed/docs/insights/v5/get-started" target="_blank" rel="noopener">取得方法 ↗</a>（Google アカウントで無料・1 日 25,000 回まで）。キーはこのブラウザにだけ保存されます。</p>
      <div class="grid2">
        <label>Google Places の API キー（任意。MEO をより正確に自動取得）<input id="sPlaces" value="${esc(S.placesKey)}" placeholder="AIza…"></label>
        <label>Gemini の API キー（AI の回答と、Google マップの評価を自動確認。カード登録なし）<input id="sGemini" value="${esc(S.geminiKey)}" placeholder="AIza…"></label>
        <label>Gemini のモデル名<input id="sGModel" value="${esc(S.geminiModel)}"></label>
        <label>比較医院を空欄にしたとき自動で選ぶ数（0〜5）<input id="sAutoComps" type="number" min="0" max="5" value="${esc(S.autoComps)}"></label>
      </div>
      <p class="hint">キーは空欄でも使えます（その場合 MEO と AI は手入力）。Gemini は <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">Google AI Studio ↗</a> で無料のキーを作れます。Google Places は Google Cloud で請求先（カード）の登録が必要ですが、このツールは月 <span id="sPlLimit">900</span> 回で自動的に止まるので、無料枠（月 1,000 回）を超えません（今月の利用：<span id="sPlUsed">－</span> 回）。キーはこのブラウザにだけ保存されます。</p>
      <div class="grid2"><label>レポートの左上の表記<input id="sBrand" value="${esc(S.brand)}"></label><label>レポートの題名<input id="sTitle" value="${esc(S.reportTitle)}"></label></div>
      <h4>商材</h4>
      <table class="mtable prods"><tr><th>商材名</th><th>提案の一言（営業メモ用）</th><th>調べるページ数</th><th></th></tr>
      ${prods.map((p, k) => `<tr><td><input data-p="${k}" data-f="name" value="${esc(p.name)}"></td><td><textarea data-p="${k}" data-f="pitch" rows="2">${esc(p.pitch || '')}</textarea></td><td><input type="number" min="3" max="40" data-p="${k}" data-f="crawl" value="${esc(p.crawl || 8)}"></td><td><button type="button" class="small ghost" data-pdel="${k}">削除</button></td></tr>`).join('')}</table>
      <button type="button" class="small" id="pAdd">商材を追加</button>
      <h4>商材 × 項目（その項目が足りないとき、どの商材を刺せるか）</h4>
      <div class="matrix"><table class="mtable"><tr><th>項目</th>${prods.map(p => `<th class="vt">${esc(p.name)}</th>`).join('')}</tr>
      ${checks.filter(c => !c.info).map(c => `<tr><td>${esc(WD.CATEGORIES.find(x => x.id === c.cat).short)}｜${esc(c.label)}</td>${prods.map(p => `<td class="c"><input type="checkbox" data-map="${esc(c.id)}" value="${esc(p.id)}" ${c.products.includes(p.id) ? 'checked' : ''}></td>`).join('')}</tr>`).join('')}</table></div>
      <h4>医療ポータル（1 行に「名前,ドメイン」）</h4>
      <textarea id="sPortals" rows="6">${esc(S.portals.map(p => `${p.name},${p.domain}`).join('\n'))}</textarea>
      <label>AI への質問：キーワードごと（{area} {kw} が置き換わります）<input id="sAio" value="${esc(S.aioTemplate)}"></label>
      <label>AI への質問：追加（1 行に 1 問。{area} {base} {name} {symptom} が置き換わります。{base} は「歯医者」など）<textarea id="sAioExtra" rows="6">${esc((S.aioExtra || []).join('\n'))}</textarea></label>
      <p><button type="button" class="small ghost" id="sReset">設定を初期状態に戻す</button></p>`;
  }
  $('#setBtn').addEventListener('click', () => { renderSettings(); $('#setDlg').showModal();
    WD.serverConfig().then(c => { if (c && c.placesLimit && $('#sPlLimit')) { $('#sPlLimit').textContent = c.placesLimit; $('#sPlUsed').textContent = c.placesUsed || 0; } }); });
  $('#setBody').addEventListener('click', e => {
    if (e.target.id === 'pAdd') { readSettingsForm(); S.products.push({ id: 'p' + Date.now().toString(36), name: '新しい商材', pitch: '', crawl: 8 }); renderSettings(); }
    if (e.target.dataset.pdel) { readSettingsForm(); S.products.splice(+e.target.dataset.pdel, 1); renderSettings(); }
    if (e.target.id === 'sReset' && ask('設定を初期状態に戻しますか？（API キーは残します）')) { S = Object.assign(defaults(), { psiKey: S.psiKey, placesKey: S.placesKey, geminiKey: S.geminiKey }); renderSettings(); }
  });
  function readSettingsForm() {
    S.psiKey = $('#sPsi').value.trim(); S.placesKey = $('#sPlaces').value.trim(); S.geminiKey = $('#sGemini').value.trim(); S.geminiModel = $('#sGModel').value.trim() || 'gemini-flash-latest'; S.autoComps = +$('#sAutoComps').value; S.brand = $('#sBrand').value; S.reportTitle = $('#sTitle').value;
    document.querySelectorAll('[data-p]').forEach(el => { const p = S.products[+el.dataset.p]; if (p) p[el.dataset.f] = el.dataset.f === 'crawl' ? +el.value : el.value; });
    const map = {};
    document.querySelectorAll('[data-map]').forEach(el => { (map[el.dataset.map] = map[el.dataset.map] || []); if (el.checked) map[el.dataset.map].push(el.value); });
    S.productMap = map;
    S.portals = $('#sPortals').value.split('\n').map(l => l.split(/[,，\t]/).map(s => s.trim())).filter(x => x[0]).map(([name, domain]) => ({ name, domain: domain || '' }));
    S.aioTemplate = $('#sAio').value || WD.AIO_TEMPLATE;
    S.aioExtra = $('#sAioExtra').value.split('\n').map(x => x.trim()).filter(Boolean);
  }
  $('#setSave').addEventListener('click', () => {
    readSettingsForm(); saveSettings(); $('#setDlg').close(); renderFocusChips();
    if (state) { renderAll(); persist(); }
  });

  // 起動
  fillInput(LS.get('wd_lastInput', {}));
  ['#url', '#name', '#area', '#kw', '#comps'].forEach(s => $(s).addEventListener('change', () => LS.set('wd_lastInput', readInput())));
  renderFocusChips();
  if (window.WD_DEMO) {
    $('#print').hidden = true;
    const h = LS.get('wd_hist', []);
    load(h.find(x => x.id === window.WD_DEMO.id) || JSON.parse(JSON.stringify(window.WD_DEMO)));
    $('#doneNote').textContent = 'サンプル結果（お試し版）';
  }
})();
