import { defineConfig, type Plugin } from 'vite';
import fs from 'node:fs';
import path from 'node:path';

/**
 * 讓專案根目錄的 data/ 同時作為單一真相來源：
 * - dev 模式：直接攔截 /data/* 並從磁碟即時讀取，確保遊戲中按 R 熱重載能立刻讀到剛存檔的 JSON。
 * - build 模式：打包時自動將 data/ 複製進 dist/data/。
 */
function serveAndCopyDataPlugin(): Plugin {
  const dataDir = path.resolve(__dirname, 'data');

  return {
    name: 'privateer-data-dir',
    configureServer(server) {
      server.middlewares.use('/data', (req, res, next) => {
        // 程式用 import 讀 JSON 時交給 Vite 轉成模組
        if (/[?&]import\b/.test(req.url ?? '')) return next();
        const rawUrl = (req.url ?? '/').split('?')[0];
        const safeRel = path.normalize(rawUrl).replace(/^(\.\.(\/|\\|$))+/, '');
        const filePath = path.join(dataDir, safeRel);
        if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          fs.createReadStream(filePath).pipe(res);
          return;
        }
        next();
      });
    },
    closeBundle() {
      const distData = path.resolve(__dirname, 'dist', 'data');
      if (fs.existsSync(dataDir)) {
        fs.cpSync(dataDir, distData, { recursive: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [serveAndCopyDataPlugin()],
  build: {
    rollupOptions: {
      // index.html 是遊戲；stress.html 是敵機架數壓力測試頁；ship_gallery.html 是船艦展示頁
      input: ['index.html', 'stress.html', 'ship_gallery.html'].map((f) => path.resolve(__dirname, f)),
    },
  },
  server: {
    port: 5173,
    open: false,
  },
});
