// 產生要發佈到 GitHub Pages 的 dist/：複製 web/，並寫入真正的 config.js。
// 只寫入雲端網址與 publishable（公開）金鑰；secret key 絕不可出現在這裡。
// 用法：SUPABASE_URL=… SUPABASE_ANON_KEY=… node scripts/build-pages.mjs
import { cp, mkdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const url = process.env.SUPABASE_URL;
const anonKey = process.env.SUPABASE_ANON_KEY;

if (!url || !anonKey) throw new Error('缺少 SUPABASE_URL 或 SUPABASE_ANON_KEY');
if (/^sb_secret_/.test(anonKey) || anonKey.includes('service_role')) {
  throw new Error('這裡只能放公開金鑰（publishable key），不可放 secret / service_role key');
}

await rm(`${root}dist`, { recursive: true, force: true });
await mkdir(`${root}dist`);
await cp(`${root}web`, `${root}dist`, { recursive: true });
await writeFile(`${root}dist/config.js`, `window.APP_CONFIG = ${JSON.stringify({ url, anonKey })};\n`);
await writeFile(`${root}dist/.nojekyll`, '');
console.log(`已產生 dist/（目標 ${url}）`);
