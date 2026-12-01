// お試し版（サンプル結果入り・1 ファイル）を作ります:  node build-artifact.js demo.json out.html
const fs = require('fs'), path = require('path');
const pub = p => fs.readFileSync(path.join(__dirname, 'public', p), 'utf8');
const [demoPath, out] = process.argv.slice(2);
const html = pub('index.html');
const style = /<style>[\s\S]*?<\/style>/.exec(html)[0];
const body = /<body>([\s\S]*?)<script src=/.exec(html)[1];
const esc = s => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
const demo = fs.readFileSync(demoPath, 'utf8').replace(/</g, '\\u003c');
fs.writeFileSync(out, `<title>医院WEB診断</title>\n${style}\n${body}
<script>window.WD_DEMO = ${demo};</script>
${['config.js', 'analyzer.js', 'app.js'].map(f => `<script>\n${esc(pub(f))}\n</script>`).join('\n')}\n`);
console.log('wrote', out);
