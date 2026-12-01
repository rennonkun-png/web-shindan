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

  // ── 設定 ─────────────────────────────────────────
  function defaults() {
    return { psiKey: '', brand: 'GENOVA', reportTitle: 'WEB 診断レポート', products: WD.DEFAULT_PRODUCTS, portals: WD.DEFAULT_PORTALS,
      aioTemplate: WD.AIO_TEMPLATE, productMap: {}, preset: 'all' };
  }
  let S = Object.assign(defaults(), LS.get('wd_settings', {}));
  const saveSettings = () => LS.set('wd_settings', S);
  const prodsOf = id => { if (S.productMap[id]) return S.productMap[id]; const c = WD.CHECKS.find(x => x.id === id); if (c) return c.products; if (id.startsWith('cit_')) return ['mdoc']; if (id.startsWith('aio_')) return ['mdoc', 'hp']; return []; };
  const prodName = id => (S.products.find(p => p.id === id) || {}).name || id;

  // ── 状態 ─────────────────────────────────────────
  let state = null;   // 診断結果（保存対象）
  const freshOpts = () => ({ rings: true, radar: true, compare: true, detail: true, fix: true, fixList: true, focusFirst: true, productNames: false, hideOff: false });

  // ── 入力フォーム ─────────────────────────────────
  function renderFocusChips() {
    const cur = new Set(state ? state.focus : LS.get('wd_focus', []));
    $('#focus').innerHTML = S.products.map(p => `<label class="chip"><input type="checkbox" value="${esc(p.id)}" ${cur.has(p.id) ? 'checked' : ''}><span>${esc(p.name)}</span></label>`).join('');
  }
  function readFocus() { return [...document.querySelectorAll('#focus input:checked')].map(i => i.value); }

  $('#focus').addEventListener('change', () => {
    LS.set('wd_focus', readFocus());
    if (state) { state.focus = readFocus(); renderAll(); persist(); }
  });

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

  const logEl = $('#log');
  const log = msg => { logEl.hidden = false; logEl.textContent = msg; };

  $('#run').addEventListener('click', async () => {
    const input = readInput();
    if (!input.url) { alert('HP の URL を入れてください'); return; }
    try { new URL(input.url); } catch { alert('URL の形が正しくありません'); return; }
    const focus = readFocus();
    const maxPages = Math.max(8, ...S.products.filter(p => focus.includes(p.id)).map(p => +p.crawl || 8));
    $('#run').disabled = true;
    const t0 = Date.now();
    try {
      const status = {};
      const show = () => log(Object.values(status).join('\n') + `\n（${Math.round((Date.now() - t0) / 1000)} 秒経過・PageSpeed は 1 院 30〜60 秒かかります）`);
      const mk = label => m => { status[label] = m; show(); };
      const timer = setInterval(show, 1000);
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
      clearInterval(timer);
      const prev = state && state.input.url === input.url ? state : null;
      state = {
        id: Date.now().toString(36), createdAt: new Date().toISOString(), input, focus,
        self: { lite: WD.lite(self), auto: WD.evaluate(self, input, null), pagesChecked: self.okPages ? self.okPages.map(p => p.title || p.url).slice(0, 30) : [] },
        comps: compRes.filter(Boolean),
        manual: prev ? prev.manual : {}, citation: prev ? prev.citation : {}, aio: prev ? prev.aio : {},
        aioQs: prev ? prev.aioQs : null, vis: {}, ringVis: {}, opts: prev ? prev.opts : freshOpts()
      };
      if (!state.aioQs) state.aioQs = defaultAioQs(input);
      applyPreset(S.preset || 'all');
      log(self.error ? `自院の HP を取得できませんでした：${self.error}` : `診断が終わりました（${Math.round((Date.now() - t0) / 1000)} 秒・自院 ${state.self.lite.pageCount} ページを確認）。Google マップ・ポータル・AI の結果は左の「手入力」で入れてください。`);
      renderAll(); persist();
      $('#workspace').hidden = false;
      $('#workspace').scrollIntoView({ behavior: 'smooth' });
    } catch (e) { console.error(e); log('エラー：' + (e.message || e)); }
    finally { $('#run').disabled = false; }
  });
  $('#print').addEventListener('click', () => window.print());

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
  const isFocus = (ch) => ch.products.some(p => state.focus.includes(p));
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
        out[r.id] = { val: v, text: v == null ? '—' : String(v), max: '/ 100', pct: v, cmp: compAvg(c => ok(c.lite && c.lite.psi) ? c.lite.psi[k] : null) };
      } else {
        const ids = byCat(r.id);
        const sc = catScore(res, ids);
        let text = sc ? String(sc.pct) : '—', max = '/ 100';
        if (r.id === 'aio' || r.id === 'citation') { text = sc ? `${sc.good}/${sc.n}` : '—'; max = r.id === 'aio' ? '問で登場' : 'サイト'; }
        if (r.id === 'meo' && state.manual.rating) { text = '★' + (+state.manual.rating).toFixed(1); max = state.manual.reviews ? `口コミ ${state.manual.reviews} 件` : ''; }
        const auto = ['content', 'cta', 'measure'].includes(r.id);
        out[r.id] = { val: sc ? sc.pct : null, text, max, pct: sc ? sc.pct : null, cmp: auto ? compAvg(c => { const s = catScore(c.auto, ids); return s ? s.pct : null; }) : null };
      }
    });
    return out;
  }
  const level = p => p == null ? 'na' : p >= 80 ? 'good' : p >= 50 ? 'warn' : 'bad';

  // ── 表示プリセット ───────────────────────────────
  const PRESETS = [
    ['all', 'すべて表示'], ['bad', '足りない所だけ'], ['good', '良い所だけ'], ['goodFocus', '良い所＋重点の不足'],
    ['focus', '重点商材の項目'], ['focusBad', '重点商材の不足だけ']
  ];
  function applyPreset(p) {
    const res = results(); const checks = allChecks();
    checks.forEach(ch => {
      const s = res[ch.id] ? res[ch.id].s : 'na', f = isFocus(ch);
      const lack = s === 'bad' || s === 'warn';
      state.vis[ch.id] = p === 'all' ? s !== 'na' || !ch.manual && !/^(cit|aio)_/.test(ch.id)
        : p === 'bad' ? lack : p === 'good' ? s === 'good' : p === 'goodFocus' ? s === 'good' || (f && lack)
        : p === 'focus' ? f && s !== 'na' : p === 'focusBad' ? f && lack : true;
    });
    const rd = ringData(res, checks);
    WD.RINGS.forEach(r => {
      const l = level(rd[r.id].pct);
      state.ringVis[r.id] = rd[r.id].pct == null ? false : p === 'bad' || p === 'focusBad' ? l !== 'good' : p === 'good' ? l === 'good' : r.def;
    });
    state.preset = p; S.preset = p; saveSettings();
  }

  // ── 描画 ────────────────────────────────────────
  function renderAll() { renderControls(); renderManual(); renderMemo(); renderReport(); }

  function renderControls() {
    const o = state.opts;
    const OPT = [['rings', 'スコアの丸'], ['radar', 'レーダーチャート'], ['compare', '比較医院との比較'], ['detail', '詳細'], ['fix', '項目ごとの改善のヒント'],
      ['fixList', '最後に改善のまとめ'], ['focusFirst', '重点商材の項目を上に'], ['productNames', 'レポートに商材名を載せる'], ['hideOff', '非表示の項目を画面でも隠す']];
    $('#controls').innerHTML = `
      <h3>表示の切り替え</h3>
      <div class="presets">${PRESETS.map(([k, l]) => `<button type="button" data-preset="${k}" class="${state.preset === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <p class="hint">レポートの各行の左のチェックで 1 項目ずつ出し入れできます（チェックを外した行は印刷されません）。</p>
      <h4>スコアの丸</h4>
      <div class="opts">${WD.RINGS.map(r => `<label><input type="checkbox" data-ring="${r.id}" ${state.ringVis[r.id] ? 'checked' : ''}> ${esc(r.label)}</label>`).join('')}</div>
      <h4>レポートの中身</h4>
      <div class="opts">${OPT.map(([k, l]) => `<label><input type="checkbox" data-opt="${k}" ${o[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div>`;
  }
  $('#controls').addEventListener('click', e => {
    const b = e.target.closest('[data-preset]'); if (!b) return;
    applyPreset(b.dataset.preset); renderAll(); persist();
  });
  $('#controls').addEventListener('change', e => {
    const t = e.target;
    if (t.dataset.ring) state.ringVis[t.dataset.ring] = t.checked;
    if (t.dataset.opt) state.opts[t.dataset.opt] = t.checked;
    renderReport(); persist();
  });

  function sel(name, val, opts) { return `<select data-m="${name}">${opts.map(([v, l]) => `<option value="${v}" ${String(val ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`; }
  const YN = (y, n) => [['', '未入力'], ['y', y], ['n', n]];

  function renderManual() {
    const m = state.manual, i = state.input;
    const mapQ = encodeURIComponent(`${i.name || ''} ${i.area || ''}`.trim() || i.url);
    const q = s => encodeURIComponent(s);
    const openSet = [...document.querySelectorAll('#manual details')].map(d => d.open);
    if (openSet.length) setTimeout(() => document.querySelectorAll('#manual details').forEach((d, k) => { d.open = openSet[k]; }));
    $('#manual').innerHTML = `
      <details open><summary>Google マップ（MEO）</summary>
        <p class="hint"><a href="https://www.google.com/maps/search/?api=1&query=${mapQ}" target="_blank" rel="noopener">Google マップで開く ↗</a> を見ながら入れてください。</p>
        <div class="grid2">
          <label>評価（★）<input type="number" step="0.1" min="1" max="5" data-m="rating" value="${esc(m.rating ?? '')}"></label>
          <label>口コミ件数<input type="number" min="0" data-m="reviews" value="${esc(m.reviews ?? '')}"></label>
          <label>最新の口コミ（何日前）<input type="number" min="0" data-m="latestDays" value="${esc(m.latestDays ?? '')}"></label>
          <label>写真${sel('photos', m.photos, [['', '未入力'], ['10+', '10 枚以上'], ['1-9', '1〜9 枚'], ['0', 'なし']])}</label>
          <label>最初の 5 件の ★1〜2${sel('low', m.low, [['', '未入力'], ['0', '0 件'], ['1', '1 件'], ['2', '2 件'], ['3', '3 件以上']])}</label>
          <label>口コミへの返信${sel('reply', m.reply, YN('している', 'していない'))}</label>
          <label>マップに HP 登録${sel('hpLink', m.hpLink, YN('あり', 'なし'))}</label>
          <label>マップの電話番号<input data-m="phone" placeholder="011-123-4567" value="${esc(m.phone ?? '')}"></label>
          <label>住所の表記が HP と一致${sel('nap', m.nap, YN('一致', '不一致'))}</label>
          <label>待ち時間・会計の不満口コミ${sel('waitComplaint', m.waitComplaint, YN('あり', 'なし'))}</label>
          <label>「電話がつながらない」口コミ${sel('phoneComplaint', m.phoneComplaint, YN('あり', 'なし'))}</label>
        </div>
      </details>
      <details><summary>医療ポータルへの掲載（サイテーション）</summary>
        <p class="hint">「確認」で Google 検索（site: 指定）が開きます。</p>
        <table class="mtable">${S.portals.map(p => `<tr><td>${esc(p.name)}</td><td><a target="_blank" rel="noopener" href="https://www.google.com/search?q=${q(`site:${p.domain} "${i.name || i.url}"`)}">確認 ↗</a></td>
          <td><select data-cit="${esc(p.name)}">${[['', '未確認'], ['y', '掲載あり'], ['n', 'なし']].map(([v, l]) => `<option value="${v}" ${(state.citation[p.name] || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td></tr>`).join('')}</table>
      </details>
      <details><summary>AI の回答に出るか（AIO）</summary>
        <p class="hint">質問を開いて、回答に「${esc(i.name || '医院名')}」が出たかを選んでください。質問文は書き換えられます。</p>
        ${state.aioQs.map((qq, n) => `<div class="aioq">
          <input data-aioq="${n}" value="${esc(qq)}">
          <div class="row"><a target="_blank" rel="noopener" href="https://chatgpt.com/?q=${q(qq)}">ChatGPT ↗</a>
          <a target="_blank" rel="noopener" href="https://www.perplexity.ai/search?q=${q(qq)}">Perplexity ↗</a>
          <a target="_blank" rel="noopener" href="https://www.google.com/search?udm=50&q=${q(qq)}">Google AI モード ↗</a>
          <select data-aio="${n}">${[['', '未確認'], ['y', '出た'], ['n', '出ない']].map(([v, l]) => `<option value="${v}" ${(state.aio[n] || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>`).join('')}
        <button type="button" id="aioAdd" class="small">質問を追加</button>
      </details>`;
  }
  function onManual(e) {
    const t = e.target; let changed = false;
    if (t.dataset.m) { state.manual[t.dataset.m] = t.value; changed = true; }
    if (t.dataset.cit) { state.citation[t.dataset.cit] = t.value; changed = true; }
    if (t.dataset.aio) { state.aio[t.dataset.aio] = t.value; changed = true; }
    if (t.dataset.aioq && e.type === 'change') { state.aioQs[+t.dataset.aioq] = t.value; renderManual(); changed = true; }
    if (!changed) return;
    // 手入力した項目は表示をオンにする（プリセットの条件に合うかで決める）
    applyPresetKeepManual();
    renderMemo(); renderReport(); renderControls(); persist();
  }
  function applyPresetKeepManual() {
    const keep = Object.assign({}, state.vis), ring = Object.assign({}, state.ringVis);
    applyPreset(state.preset || 'all');
    allChecks().forEach(ch => { if (!ch.manual && !/^(cit|aio)_/.test(ch.id) && ch.id in keep) state.vis[ch.id] = keep[ch.id]; });
    WD.RINGS.forEach(r => { if (!['meo', 'aio', 'citation'].includes(r.id) && r.id in ring) state.ringVis[r.id] = ring[r.id]; });
  }
  $('#manual').addEventListener('change', onManual);
  $('#manual').addEventListener('input', e => { if (e.target.tagName === 'INPUT' && e.target.type === 'number' || e.target.dataset.m === 'phone') { clearTimeout(onManual.t); onManual.t = setTimeout(() => onManual({ target: e.target, type: 'input' }), 400); } });
  $('#manual').addEventListener('click', e => {
    if (e.target.id === 'aioAdd') { state.aioQs.push(S.aioTemplate.replace('{area}', state.input.area).replace('{kw}', '').replace('{name}', state.input.name)); renderManual(); renderReport(); persist(); }
  });

  // 営業メモ（印刷しない）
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
    const block = d => `<div class="memo-p"><div class="memo-h"><b>${esc(d.p.name)}</b> <span class="cnt">${d.lines.filter(l => l.r.s === 'bad').length} 要改善 / ${d.lines.filter(l => l.r.s === 'warn').length} 一部</span>
        <button type="button" class="small" data-only="${esc(d.p.id)}">この商材の不足だけ表示</button></div>
      ${d.lines.length ? `<ul>${d.lines.map(l => `<li class="${l.r.s}"><span class="badge ${l.r.s}">${ST[l.r.s]}</span> ${esc(l.text)}</li>`).join('')}</ul>` : '<p class="hint">この商材に関係する不足は見つかりませんでした。</p>'}
      <p class="pitch">→ ${esc(d.p.pitch || '')}</p></div>`;
    $('#memo').innerHTML = `<h3>営業メモ（刺しどころ）<button type="button" class="small" id="copyMemo">コピー</button></h3>
      ${focus.length ? focus.map(block).join('') : '<p class="hint">上の「刺したい商材」を選ぶと、その商材につながる不足をここにまとめます（選んだ商材は HP を多めのページまで調べます）。</p>'}
      ${others.length ? `<h4>ほかに刺せそうな商材</h4><ul class="others">${others.map(d => `<li><b>${esc(d.p.name)}</b>：${d.lack.length} 項目（${d.lack.slice(0, 3).map(c => esc(c.label.replace(/[「」]/g, ''))).join('、')}${d.lack.length > 3 ? '…' : ''}） <button type="button" class="small" data-addfocus="${esc(d.p.id)}">重点に追加</button></li>`).join('')}</ul>` : ''}`;
  }
  $('#memo').addEventListener('click', e => {
    const only = e.target.closest('[data-only]'), add = e.target.closest('[data-addfocus]');
    if (only) {
      const res = results();
      allChecks().forEach(ch => { const s = res[ch.id] && res[ch.id].s; state.vis[ch.id] = ch.products.includes(only.dataset.only) && (s === 'bad' || s === 'warn'); });
      state.preset = 'custom'; renderControls(); renderReport(); persist();
    }
    if (add) { state.focus = [...new Set(state.focus.concat(add.dataset.addfocus))]; LS.set('wd_focus', state.focus); renderFocusChips(); renderAll(); persist(); }
    if (e.target.id === 'copyMemo') {
      const i = state.input;
      const txt = [`【${i.name || i.url}】WEB診断 営業メモ`, `${i.url} / ${i.area} / ${i.keywords.join('、')}`, '']
        .concat(memoData().filter(d => d.focus || d.lack.length).flatMap(d => [`■ ${d.p.name}${d.focus ? '（重点）' : ''}`, ...d.lines.map(l => `・[${ST[l.r.s]}] ${l.text}`), `→ ${d.p.pitch || ''}`, ''])).join('\n');
      navigator.clipboard.writeText(txt).then(() => { e.target.textContent = 'コピーしました'; setTimeout(() => e.target.textContent = 'コピー', 1500); });
    }
  });

  // レポート
  function ringSvg(pct, lv) {
    const r = 26, C = 2 * Math.PI * r, v = pct == null ? 0 : Math.max(0, Math.min(100, pct));
    return `<svg viewBox="0 0 64 64" class="ring ${lv}"><circle cx="32" cy="32" r="${r}" class="bg"/><circle cx="32" cy="32" r="${r}" class="fg" stroke-dasharray="${C * v / 100} ${C}" transform="rotate(-90 32 32)"/></svg>`;
  }
  function radarSvg(axes) {
    const n = axes.length; if (n < 3) return '';
    const cx = 150, cy = 120, R = 85;
    const pt = (k, f) => { const a = -Math.PI / 2 + 2 * Math.PI * k / n; return [cx + Math.cos(a) * R * f, cy + Math.sin(a) * R * f]; };
    const poly = vals => vals.map((v, k) => pt(k, (v || 0) / 100).join(',')).join(' ');
    const grid = [0.25, 0.5, 0.75, 1].map(f => `<polygon points="${axes.map((_, k) => pt(k, f).join(',')).join(' ')}" class="grid"/>`).join('');
    const labels = axes.map((a, k) => { const [x, y] = pt(k, 1.22); return `<text x="${x}" y="${y}" text-anchor="${Math.abs(x - cx) < 5 ? 'middle' : x > cx ? 'start' : 'end'}" dominant-baseline="middle">${esc(a.label)} <tspan class="v">${a.self ?? '—'}</tspan></text>`; }).join('');
    const hasCmp = axes.some(a => a.cmp != null) && state.opts.compare;
    return `<svg viewBox="0 0 300 245" class="radar">${grid}${axes.map((_, k) => `<line x1="${cx}" y1="${cy}" x2="${pt(k, 1)[0]}" y2="${pt(k, 1)[1]}" class="grid"/>`).join('')}
      ${hasCmp ? `<polygon points="${poly(axes.map(a => a.cmp))}" class="cmp"/>` : ''}<polygon points="${poly(axes.map(a => a.self))}" class="self"/>${labels}</svg>
      ${hasCmp ? '<div class="legend"><span class="ls"></span>自院 <span class="lc"></span>比較対象の平均</div>' : ''}`;
  }

  function renderReport() {
    const o = state.opts, i = state.input, res = results(), checks = allChecks();
    const rd = ringData(res, checks);
    const vis = id => state.vis[id] !== false;
    const cmpLine = id => {
      if (!o.compare || !state.comps.length || /^(cit|aio)_/.test(id) || (WD.CHECKS.find(c => c.id === id) || {}).manual) return '';
      const rs = state.comps.map(c => c.auto[id]).filter(r => r && r.s in SCORE);
      if (!rs.length) return '';
      return `<div class="cmp">比較対象 ${rs.length} 院のうち ${rs.filter(r => r.s === 'good').length} 院が良好</div>`;
    };
    let cats = WD.CATEGORIES.map(c => ({ c, rows: checks.filter(ch => ch.cat === c.id) }));
    if (o.focusFirst) {
      cats.forEach(x => x.rows.sort((a, b) => (isFocus(b) ? 1 : 0) - (isFocus(a) ? 1 : 0)));
      cats.sort((a, b) => (b.rows.some(isFocus) ? 1 : 0) - (a.rows.some(isFocus) ? 1 : 0));
    }
    const section = ({ c, rows }) => {
      const shown = rows.filter(ch => vis(ch.id));
      const rowsHtml = rows.filter(ch => vis(ch.id) || !o.hideOff).map(ch => {
        const r = res[ch.id] || { s: 'na', v: '-' }, on = vis(ch.id), f = isFocus(ch);
        const prodTag = o.productNames && ch.products.length && (r.s === 'bad' || r.s === 'warn') ? `<div class="prod">関連サービス：${ch.products.map(prodName).map(esc).join('／')}</div>` : '';
        return `<tr class="${on ? '' : 'off'} ${f ? 'focus' : ''}">
          <td class="tg no-print"><input type="checkbox" data-vis="${esc(ch.id)}" ${on ? 'checked' : ''}></td>
          <th>${esc(ch.label)}${f ? '<span class="fmark no-print">重点</span>' : ''}</th>
          <td class="st"><span class="badge ${r.s}">${ST[r.s]}</span></td>
          <td class="val">${esc(r.v)}</td>
          <td class="det">${o.detail && r.d ? `<div>${esc(r.d)}</div>` : ''}${cmpLine(ch.id)}${o.fix && ch.fix && (r.s === 'bad' || r.s === 'warn') ? `<div class="fix">${esc(ch.fix)}</div>` : ''}${prodTag}</td></tr>`;
      }).join('');
      if (!rowsHtml) return '';
      const sc = catScore(res, rows.map(x => x.id));
      return `<section class="cat ${shown.length ? '' : 'alloff'}"><h3>${esc(c.label)}${sc && shown.length === rows.length ? ` <small>${sc.pct} 点</small>` : ''}</h3><table class="rows">${rowsHtml}</table></section>`;
    };
    const ringsHtml = o.rings ? WD.RINGS.filter(r => state.ringVis[r.id]).map(r => {
      const d = rd[r.id], lv = level(d.pct);
      return `<div class="rg">${ringSvg(d.pct, lv)}<div class="rv"><b>${esc(d.text)}</b><small>${esc(d.max)}</small></div>
        <div class="rl">${esc(r.label)}</div><div class="rs ${lv}">${ST[lv]}</div>${o.compare && d.cmp != null ? `<div class="rc">比較対象の平均 ${d.cmp}</div>` : ''}</div>`;
    }).join('') : '';
    const axes = ['seo', 'content', 'cta', 'measure', 'meo'].map(id => {
      const ids = checks.filter(c => c.cat === id).map(c => c.id); const sc = catScore(res, ids);
      return { label: WD.CATEGORIES.find(c => c.id === id).short, self: sc ? sc.pct : null, cmp: compAvg(c => { const s = catScore(c.auto, ids); return s ? s.pct : null; }) };
    }).filter(a => a.self != null);
    const fixes = checks.filter(ch => vis(ch.id) && res[ch.id] && res[ch.id].s === 'bad' && ch.fix);
    const d = new Date(state.createdAt);
    const pageNote = state.self.lite ? `自院 HP は ${state.self.lite.pageCount} ページを確認` : '';
    $('#report').innerHTML = `
      <div class="rhead"><span class="brand">${esc(S.brand)}</span><span class="rtitle">${esc(S.reportTitle)}</span></div>
      <h2>${esc(i.name || i.url)} 様</h2>
      <p class="meta">${esc(i.url)}　${esc(i.area)}　${esc(i.keywords.join('、'))}${state.comps.length ? `　／　比較対象：${state.comps.map(c => esc(c.name)).join('、')}` : ''}</p>
      ${state.self.lite && state.self.lite.error ? `<p class="err">HP を取得できませんでした：${esc(state.self.lite.error)}</p>` : ''}
      ${ringsHtml ? `<div class="rings">${ringsHtml}</div>` : ''}
      ${o.radar && axes.length >= 3 ? `<div class="radarwrap">${radarSvg(axes)}</div>` : ''}
      ${cats.map(section).join('')}
      ${o.fixList && fixes.length ? `<section class="fixes"><h3>改善のヒント</h3>${fixes.map(ch => `<div class="fx"><b>${esc(ch.label)}</b><p>${esc(ch.fix)}</p></div>`).join('')}</section>` : ''}
      <p class="foot">診断日 ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日。${pageNote}。HP は公開されている内容を機械的に確認したもので、画像内の文字や確認していないページの内容は判定に含まれないことがあります。Google マップ・医療ポータル・AI の回答は担当者が確認した時点のもので、検索順位や集患効果を保証するものではありません。</p>`;
  }
  $('#report').addEventListener('change', e => {
    const id = e.target.dataset.vis; if (!id) return;
    state.vis[id] = e.target.checked; state.preset = 'custom'; renderControls(); renderReport(); persist();
  });

  // ── 保存・履歴 ───────────────────────────────────
  function persist() {
    if (!state) return;
    const h = LS.get('wd_hist', []).filter(x => x.id !== state.id);
    h.unshift(state); LS.set('wd_hist', h.slice(0, 30));
  }
  function load(st) {
    state = st; if (!state.opts) state.opts = freshOpts();
    fillInput(state.input); renderFocusChips(); renderAll();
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
    if (d && confirm('この診断を削除しますか？')) { LS.set('wd_hist', LS.get('wd_hist', []).filter(x => x.id !== d)); e.target.closest('li').remove(); }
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
    if (e.target.id === 'sReset' && confirm('設定を初期状態に戻しますか？（API キーは残します）')) { S = Object.assign(defaults(), { psiKey: S.psiKey }); renderSettings(); }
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
})();
