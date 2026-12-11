// 本機網頁伺服器：只提供 web/ 資料夾，只開放自己這台電腦。
// 執行：npm run web
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { env } from './accounts.mjs';

const root = resolve(fileURLToPath(new URL('../web', import.meta.url)));

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
};

function send(res, status, type, body) {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

export function createWebServer() {
  // 只把網址和公開金鑰交給網頁。.env 的其他內容（密碼、伺服器金鑰）不會送出。
  const config = `window.APP_CONFIG = ${JSON.stringify({
    url: env('SUPABASE_URL'),
    anonKey: env('SUPABASE_ANON_KEY'),
  })};\n`;

  return createServer(async (req, res) => {
    try {
      const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
      if (path === '/config.js') return send(res, 200, TYPES['.js'], config);

      const file = join(root, path === '/' ? 'index.html' : path);
      const type = TYPES[extname(file)];
      if (!file.startsWith(root + sep) || !type) throw new Error('not allowed');
      send(res, 200, type, await readFile(file));
    } catch {
      send(res, 404, 'text/plain; charset=utf-8', '找不到這個頁面');
    }
  });
}

// 直接執行這個檔案時才啟動；測試會自己呼叫 createWebServer()
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = 3000;
  createWebServer()
    .on('error', (error) => {
      console.error(error.code === 'EADDRINUSE'
        ? `連接埠 ${port} 已被使用。是不是已經有另一個視窗在執行 npm run web？`
        : error.message);
      process.exit(1);
    })
    .listen(port, '127.0.0.1', () => console.log(`網頁已啟動：http://127.0.0.1:${port} （按 Ctrl+C 停止）`));
}
