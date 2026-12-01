// Netlify 用の入口。/api/* へのアクセスがここに届きます（netlify.toml の設定）
'use strict';
process.env.WD_USAGE_FILE = process.env.WD_USAGE_FILE || '/tmp/places-usage.json';
const core = require('../../lib/core');

exports.handler = async (event) => {
  const route = (event.path || '').replace(/^.*\/api\//, '').replace(/\/$/, '');
  const body = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : (event.body || '');
  const h = event.headers || {};
  let r;
  try { r = await core.handle(route, event.queryStringParameters || {}, body, h['x-access-code']); }
  catch (e) { r = { status: 500, body: { error: { message: String(e && e.message || e) } } }; }
  return { statusCode: r.status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' }, body: JSON.stringify(r.body) };
};
