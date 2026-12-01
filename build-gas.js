// public/ の HTML・JS を 1 つの HTML にまとめ、gas/index.html を作ります（Apps Script 用）。
//   node build-gas.js
const fs = require('fs'), path = require('path');
const pub = p => fs.readFileSync(path.join(__dirname, 'public', p), 'utf8');
let html = pub('index.html');
for (const f of ['config.js', 'analyzer.js', 'app.js']) {
  html = html.replace(`<script src="${f}"></script>`, () => `<script>\n${pub(f).replace(/<\/script/gi, '<\\/script')}\n</script>`);
}
fs.writeFileSync(path.join(__dirname, 'gas', 'index.html'), html);
console.log('gas/index.html を作りました（' + Math.round(html.length / 1024) + ' KB）');
