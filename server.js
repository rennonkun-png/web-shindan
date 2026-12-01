// 医院WEB診断 — ローカル / 社内サーバー用（依存パッケージなし・Node.js 18 以上）
//   起動: node server.js   → http://localhost:3000
//   キーは環境変数 PSI_API_KEY / GEMINI_API_KEY / PLACES_API_KEY、合言葉は ACCESS_CODE で渡せます（どれも任意）。
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const core = require('./lib/core');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

function send(res, code, body, type = 'application/json; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname.startsWith('/api/')) {
      let raw = '';
      if (req.method === 'POST') for await (const ch of req) { raw += ch; if (raw.length > 200000) break; }
      const r = await core.handle(u.pathname.slice(5), Object.fromEntries(u.searchParams), raw, req.headers['x-access-code']);
      return send(res, r.status, r.body);
    }
    let p = path.normalize(decodeURIComponent(u.pathname)).replace(/^([/\\])+/, '');
    if (!p) p = 'index.html';
    const file = path.join(PUBLIC, p);
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'forbidden', 'text/plain');
    fs.readFile(file, (err, data) => err ? send(res, 404, 'not found', 'text/plain') : send(res, 200, data, MIME[path.extname(file)] || 'application/octet-stream'));
  } catch (e) { send(res, 500, { error: String(e) }); }
}).listen(PORT, () => console.log(`医院WEB診断: http://localhost:${PORT}`));
