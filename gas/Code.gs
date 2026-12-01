// 医院WEB診断 — Google Apps Script 版（社内の Google Workspace で無料で公開できます）
// 使い方は README.md の「Google Apps Script で公開する」を参照。
// PageSpeed Insights の API キーは「プロジェクトの設定 → スクリプト プロパティ」に PSI_API_KEY として入れます。

function doGet() {
  return HtmlService.createHtmlOutputFromFile('index')
    .setTitle('医院WEB診断')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
var MAX_BYTES = 3 * 1024 * 1024;

function fetchPage(target) {
  var started = Date.now();
  var url = target;
  try {
    for (var hop = 0; hop < 6; hop++) {
      if (!/^https?:\/\//i.test(url)) throw new Error('http / https 以外は取得できません');
      var res = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: false, validateHttpsCertificates: true,
        headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8' } });
      var code = res.getResponseCode();
      var h = res.getAllHeaders();
      var loc = h['Location'] || h['location'];
      if (code >= 300 && code < 400 && loc) { url = resolveUrl_(Array.isArray(loc) ? loc[0] : loc, url); continue; }
      var ct = String(h['Content-Type'] || h['content-type'] || '');
      var bytes = res.getContent();
      var size = bytes.length;
      if (bytes.length > MAX_BYTES) bytes = bytes.slice(0, MAX_BYTES);
      var html = '';
      if (!ct || /text|xml|json|html/i.test(ct)) {
        var cs = (/charset=([\w-]+)/i.exec(ct) || [])[1];
        if (!cs) {
          var head = Utilities.newBlob(bytes.slice(0, 4096)).getDataAsString('ISO-8859-1');
          cs = (/<meta[^>]+charset=["']?([\w-]+)/i.exec(head) || [])[1] || 'UTF-8';
        }
        if (/^(sjis|x-sjis|shift-jis|windows-31j|cp932)$/i.test(cs)) cs = 'Shift_JIS';
        try { html = Utilities.newBlob(bytes).getDataAsString(cs); } catch (e) { html = Utilities.newBlob(bytes).getDataAsString('UTF-8'); }
      }
      return { ok: code < 400, status: code, url: target, finalUrl: url, contentType: ct, server: String(h['Server'] || ''),
        poweredBy: String(h['X-Powered-By'] || ''), bytes: size, elapsedMs: Date.now() - started, html: html };
    }
    throw new Error('リダイレクトが多すぎます');
  } catch (e) {
    return { ok: false, url: target, error: String(e && e.message || e) };
  }
}

function resolveUrl_(loc, base) {
  if (/^https?:\/\//i.test(loc)) return loc;
  var m = /^(https?:\/\/[^\/]+)(\/[^?#]*)?/i.exec(base);
  if (loc.indexOf('//') === 0) return base.split(':')[0] + ':' + loc;
  if (loc.charAt(0) === '/') return m[1] + loc;
  var dir = (m[2] || '/').replace(/[^\/]*$/, '');
  return m[1] + dir + loc;
}

function psi(target) {
  var key = PropertiesService.getScriptProperties().getProperty('PSI_API_KEY');
  var q = 'url=' + encodeURIComponent(target) + '&strategy=mobile&locale=ja&category=performance&category=seo&category=accessibility&category=best-practices' + (key ? '&key=' + encodeURIComponent(key) : '');
  try {
    var res = UrlFetchApp.fetch('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?' + q, { muteHttpExceptions: true });
    var j = JSON.parse(res.getContentText());
    if (j.error || !j.lighthouseResult) return j;
    var lh = j.lighthouseResult, cats = {}, audits = {};
    Object.keys(lh.categories || {}).forEach(function (k) { cats[k] = { score: lh.categories[k].score }; });
    ['largest-contentful-paint', 'first-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time', 'speed-index'].forEach(function (k) {
      if (lh.audits[k]) audits[k] = { displayValue: lh.audits[k].displayValue };
    });
    return { lighthouseResult: { categories: cats, audits: audits } };
  } catch (e) { return { error: { message: String(e && e.message || e) } }; }
}

// Google Places（MEO）と Gemini（AI の回答確認）。キーは画面の設定か、スクリプト プロパティ PLACES_API_KEY / GEMINI_API_KEY
function getConfig() {
  var p = PropertiesService.getScriptProperties();
  var ym = Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyyMM');
  return { psi: !!p.getProperty('PSI_API_KEY'), places: !!p.getProperty('PLACES_API_KEY'), gemini: !!p.getProperty('GEMINI_API_KEY'),
    placesUsed: Math.max(+(p.getProperty('PLACES_A_' + ym) || 0), +(p.getProperty('PLACES_B_' + ym) || 0)), placesLimit: +(p.getProperty('PLACES_MONTHLY_LIMIT') || 900) };
}

function apiCall(kind, payload, key) {
  var p = PropertiesService.getScriptProperties();
  try {
    if (kind === 'places') {
      var k = key || p.getProperty('PLACES_API_KEY');
      if (!k) return { error: { message: 'Google Places の API キーが未設定です' } };
      var over = placesCount_(String(payload.mask || '').indexOf('reviews') >= 0 ? 'A' : 'B');
      if (over) return { error: { message: over } };
      var r = UrlFetchApp.fetch('https://places.googleapis.com/v1/places:searchText', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'X-Goog-Api-Key': k, 'X-Goog-FieldMask': String(payload.mask || '') }, payload: JSON.stringify(payload.body) });
      return JSON.parse(r.getContentText());
    }
    if (kind === 'gemini') {
      var gk = key || p.getProperty('GEMINI_API_KEY');
      if (!gk) return { error: { message: 'Gemini の API キーが未設定です' } };
      var model = String(payload.model || 'gemini-flash-latest').replace(/[^\w.\-]/g, '');
      var gr = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
        headers: { 'x-goog-api-key': gk }, payload: JSON.stringify(payload.body) });
      return JSON.parse(gr.getContentText());
    }
    if (kind === 'gemini_models') {
      var mk = key || p.getProperty('GEMINI_API_KEY');
      if (!mk) return { error: { message: 'Gemini の API キーが未設定です' } };
      var mr = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { muteHttpExceptions: true, headers: { 'x-goog-api-key': mk } });
      return JSON.parse(mr.getContentText());
    }
    return { error: { message: 'unknown kind' } };
  } catch (e) { return { error: { message: String(e && e.message || e) } }; }
}

// Google Places の呼び出し回数を月ごとに数え、上限（既定 900 回。無料枠 1,000 回の手前）で止めます。
// 上限はスクリプト プロパティ PLACES_MONTHLY_LIMIT で変えられます。月の区切りは Google の請求と同じ太平洋時間です。
function placesCount_(sku) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var p = PropertiesService.getScriptProperties();
    var key = 'PLACES_' + sku + '_' + Utilities.formatDate(new Date(), 'America/Los_Angeles', 'yyyyMM');
    var limit = +(p.getProperty('PLACES_MONTHLY_LIMIT') || 900);
    var n = +(p.getProperty(key) || 0);
    if (n >= limit) return '今月の Google マップ自動取得は上限（' + limit + ' 回）に達したため止めています。手入力してください';
    p.setProperty(key, String(n + 1));
    return '';
  } finally { lock.releaseLock(); }
}
