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
      aioTemplate: WD.AIO_TEMPLATE, productMap: {} };
  }
  let S = Object.assign(defaults(), LS.get('wd_settings', {}));
  const saveSettings = () => LS.set('wd_settings', S);
  const prodsOf = id => { if (S.productMap[id]) return S.productMap[id]; const c = WD.CHECKS.find(x => x.id === id); if (c) return c.products; if (id.startsWith('cit_')) return ['mdoc']; if (id.startsWith('aio_')) return ['mdoc', 'hp']; return []; };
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
  function showForm(open) {
    $('#form').hidden = !open; $('#summary').hidden = open || !state;
    if (state) $('#sumText').innerHTML = `<b>${esc(state.input.name || state.input.url)}</b><span>${esc(state.input.url)}</span><span>${esc([state.input.area, state.input.keywords.join('、')].filter(Boolean).join('／'))}</span>`;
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
      const show = () => log(Object.values(status).join('\n') + `\n（${Math.round((Date.now() - t0) / 1000)} 秒経過。PageSpeed は 1 院 30〜60 秒かかります）`);
      const mk = label => m => { status[label] = m; show(); };
      timer = setInterval(show, 1000);
      const selfP = WD.analyzeSite(input.url, { label: '自院', maxPages, keywords: input.keywords, psi: input.psi, psiKey: S.psiKey, log: mk('自院') });
      const compRes = [];
      let ci = 0;
      const compP = Promise.all(Array.from({ length: Math.min(3, input.comps.length) }, async () => {
        while (ci < input.comps.length) {
          const k = ci++; const c = input.comps[k];
          const site = await WD.analyzeSite(c.url, { label: c.name, maxPages: 6, keywords: input.keywords, psi: input.psi, psiKey: S.psiKey, log: mk(c.name) });
          compRes[k] = { name: c.name, lite: WD.lite(site), auto: WD.evaluate(site, input, null) };
          mk(c.name)(`${c.name}：完了`);
        }
      }));
      const self = await selfP; mk('自院')('自院：完了');
      await compP;
      const prev = state && state.input.url === input.url ? state : null;
      state = {
        id: Date.now().toString(36), createdAt: new Date().toISOString(), input, focus,
        self: { lite: WD.lite(self), auto: WD.evaluate(self, input, null) },
        comps: compRes.filter(Boolean),
        manual: prev ? prev.manual : {}, citation: prev ? prev.citation : {}, aio: prev ? prev.aio : {},
        aioQs: prev ? prev.aioQs : null, vis: prev ? prev.vis : {}, ringVis: prev ? prev.ringVis : {}, opts: prev ? prev.opts : freshOpts()
      };
      if (!state.aioQs) state.aioQs = defaultAioQs(input);
      initVis();
      logEl.hidden = true;
      if (self.error) log(`自院の HP を取得できませんでした：${self.error}`);
      $('#doneNote').textContent = `${Math.round((Date.now() - t0) / 1000)} 秒で完了・自院 ${state.self.lite.pageCount} ページを確認`;
      showForm(false); renderFocusChips(); renderAll(); persist(); showTab('pick');
      $('#workspace').hidden = false;
      window.scrollTo({ top: 0 });
    } catch (e) { console.error(e); log('エラー：' + (e.message || e)); }
    finally { clearInterval(timer); $('#run').disabled = false; }
  });

  function defaultAioQs(input) {
    const kws = input.keywords.length ? input.keywords : ['クリニック'];
    return kws.slice(0, 3).map(kw => S.aioTemplate.replace('{area}', input.area || '').replace('{kw}', kw).replace('{name}', input.name || ''));
  }

  // ── 結果のまとめ ─────────────────────────────────
  function results() {
    const out = Object.assign({}, state.self.auto);
    WD.CHECKS.filter(c => c.manual).forEach(c => { try { out[c.id] = c.run(state.self.lite || {}, state.input, state.manual || {}); } catch { out[c.id] = { s: 'na', v: '-' }; } });
    S.portals.forEach((p, i) => { const v = state.citation[p.name]; out['cit_' + i] = v === 'y' ? { s: 'good', v: '掲載あり' } : v === 'n' ? { s: 'bad', v: '確認できず' } : { s: 'na', v: '未確認' }; });
    state.aioQs.forEach((q, i) => { const v = state.aio[i]; out['aio_' + i] = v === 'y' ? { s: 'good', v: '出た' } : v === 'n' ? { s: 'bad', v: '出ない' } : { s: 'na', v: '未確認' }; });
    return out;
  }
  function allChecks() {
    const list = WD.CHECKS.map(c => Object.assign({}, c, { products: prodsOf(c.id) }));
    S.portals.forEach((p, i) => list.push({ id: 'cit_' + i, cat: 'citation', label: p.name, products: prodsOf('cit_' + i),
      fix: '医療ポータルに医院情報を正しく載せると、検索や AI に参照される情報源が増えます。',
      talk: `${p.name} に掲載が確認できません。` }));
    state.aioQs.forEach((q, i) => list.push({ id: 'aio_' + i, cat: 'aio', label: `「${q}」`, products: prodsOf('aio_' + i),
      fix: 'AI は Web 上の情報をもとに回答します。HP の案内の充実・構造化データ・ポータルへの掲載が AI に紹介される近道です。',
      talk: `AI に「${q}」と聞いても名前が出ません。` }));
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
    const byCat = cat => checks.filter(c => c.cat === cat).map(c => c.id);
    const psi = state.self.lite && state.self.lite.psi;
    const ok = x => x && !x.error;
    const out = {};
    WD.RINGS.forEach(r => {
      if (r.id === 'psi_seo' || r.id === 'psi_perf') {
        const k = r.id === 'psi_seo' ? 'seo' : 'perf';
        const v = ok(psi) ? psi[k] : null;
        out[r.id] = { text: v == null ? '—' : String(v), max: '/ 100', pct: v, cmp: compAvg(c => ok(c.lite && c.lite.psi) ? c.lite.psi[k] : null) };
      } else {
        const ids = byCat(r.id);
        const sc = catScore(res, ids);
        let text = sc ? String(sc.pct) : '—', max = '/ 100';
        if (r.id === 'aio' || r.id === 'citation') { text = sc ? `${sc.good}/${sc.n}` : '—'; max = r.id === 'aio' ? '問で登場' : 'サイトに掲載'; }
        if (r.id === 'meo' && state.manual.rating) { text = '★' + (+state.manual.rating).toFixed(1); max = state.manual.reviews ? `口コミ ${state.manual.reviews} 件` : ''; }
        const auto = ['content', 'cta', 'measure'].includes(r.id);
        out[r.id] = { text, max, pct: sc ? sc.pct : null, cmp: auto ? compAvg(c => { const s = catScore(c.auto, ids); return s ? s.pct : null; }) : null };
      }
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
      <section class="card wide"><header><h3>Google マップ（MEO）</h3><a class="btn" href="https://www.google.com/maps/search/?api=1&query=${mapQ}" target="_blank" rel="noopener">Google マップを開く ↗</a></header>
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
      <section class="card"><header><h3>医療ポータルへの掲載（サイテーション）</h3></header>
        ${S.portals.map(p => `<div class="mrow"><span class="mn">${esc(p.name)}</span>
          <a class="btn" target="_blank" rel="noopener" href="https://www.google.com/search?q=${q(`site:${p.domain} "${i.name || i.url}"`)}">検索を開く ↗</a>
          ${seg(`data-cit="${esc(p.name)}"`, state.citation[p.name], [['', '未確認'], ['y', '掲載あり', 'g'], ['n', 'なし', 'b']])}</div>`).join('')}</section>
      <section class="card"><header><h3>AI の回答に出るか（AIO）</h3></header>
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
      if (!o.compare || !state.comps.length || /^(cit|aio)_/.test(id) || (WD.CHECKS.find(c => c.id === id) || {}).manual) return '';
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
    const axes = ['seo', 'content', 'cta', 'measure', 'meo'].map(id => {
      const ids = checks.filter(c => c.cat === id).map(c => c.id); const sc = catScore(res, ids);
      return { label: WD.CATEGORIES.find(c => c.id === id).short, self: sc ? sc.pct : null, cmp: compAvg(c => { const s = catScore(c.auto, ids); return s ? s.pct : null; }) };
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
    if (!state.vis) state.vis = {}; if (!state.ringVis) state.ringVis = {};
    initVis(); fillInput(state.input); showForm(false); renderFocusChips(); renderAll(); showTab('pick');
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
      <label>AI への質問のひな形（{area} {kw} {name} が置き換わります）<input id="sAio" value="${esc(S.aioTemplate)}"></label>
      <p><button type="button" class="small ghost" id="sReset">設定を初期状態に戻す</button></p>`;
  }
  $('#setBtn').addEventListener('click', () => { renderSettings(); $('#setDlg').showModal(); });
  $('#setBody').addEventListener('click', e => {
    if (e.target.id === 'pAdd') { readSettingsForm(); S.products.push({ id: 'p' + Date.now().toString(36), name: '新しい商材', pitch: '', crawl: 8 }); renderSettings(); }
    if (e.target.dataset.pdel) { readSettingsForm(); S.products.splice(+e.target.dataset.pdel, 1); renderSettings(); }
    if (e.target.id === 'sReset' && ask('設定を初期状態に戻しますか？（API キーは残します）')) { S = Object.assign(defaults(), { psiKey: S.psiKey }); renderSettings(); }
  });
  function readSettingsForm() {
    S.psiKey = $('#sPsi').value.trim(); S.brand = $('#sBrand').value; S.reportTitle = $('#sTitle').value;
    document.querySelectorAll('[data-p]').forEach(el => { const p = S.products[+el.dataset.p]; if (p) p[el.dataset.f] = el.dataset.f === 'crawl' ? +el.value : el.value; });
    const map = {};
    document.querySelectorAll('[data-map]').forEach(el => { (map[el.dataset.map] = map[el.dataset.map] || []); if (el.checked) map[el.dataset.map].push(el.value); });
    S.productMap = map;
    S.portals = $('#sPortals').value.split('\n').map(l => l.split(/[,，\t]/).map(s => s.trim())).filter(x => x[0]).map(([name, domain]) => ({ name, domain: domain || '' }));
    S.aioTemplate = $('#sAio').value || WD.AIO_TEMPLATE;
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
