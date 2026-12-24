import fs from 'node:fs';
import path from 'node:path';
import { build, type Rollup } from 'vite';

/** 把船艦展示頁打包成一個 HTML 檔，不必安裝或開伺服器就能打開 */
const root = path.resolve(import.meta.dirname, '..');
const result = (await build({
  root,
  configFile: false,
  logLevel: 'warn',
  build: { write: false, rollupOptions: { input: path.join(root, 'ship_gallery.html') } },
})) as Rollup.RollupOutput;

let html = '';
let js = '';
let css = '';
for (const file of result.output) {
  if (file.type === 'chunk') js += file.code;
  else if (file.fileName.endsWith('.css')) css += String(file.source);
  else if (file.fileName.endsWith('.html')) html = String(file.source);
}
if (!html || !js || !css) throw new Error('打包結果不完整');
html = html
  .replace(/<script type="module"[^>]*><\/script>\s*/, '')
  .replace(/<link rel="stylesheet"[^>]*>\s*/, '')
  // 用函式取代，避免程式碼裡的 $& 被當成取代語法
  .replace('</head>', () => `<style>${css}</style>\n  </head>`)
  .replace('</body>', () => `<script type="module">${js.replaceAll('</script', '<\\/script')}</script>\n  </body>`);
const out = path.join(root, 'dist', 'ship_gallery_single.html');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html);
console.log(`已輸出 ${out}（${(html.length / 1024).toFixed(0)} KB）`);
