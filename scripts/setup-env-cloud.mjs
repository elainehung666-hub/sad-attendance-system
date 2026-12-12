// 建立或補齊 .env.cloud（雲端專案的設定）。不進 git；已有的值不會被改掉。
// 只寫入公開的網址與 publishable key，並產生雲端用的測試密碼。
// SUPABASE_SERVICE_ROLE_KEY（secret key）請自己貼進檔案，不要貼到對話。
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ACCOUNTS } from './accounts.mjs';

const URL_ = 'https://qmawyytysvngbolncbkl.supabase.co';
const PUBLISHABLE = 'sb_publishable_UY_DU5Su72zIsOD4R95LMQ_m3MFBYoj';

let text = existsSync('.env.cloud')
  ? readFileSync('.env.cloud', 'utf8')
  : '# 雲端專案設定（不進 git）。SUPABASE_SERVICE_ROLE_KEY 請貼 Dashboard 的 Secret key。\n';

const read = (name) => text.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1].trim() ?? '';
function set(name, value) {
  const line = new RegExp(`^${name}=.*$`, 'm');
  text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
}

set('SUPABASE_URL', URL_);
set('SUPABASE_ANON_KEY', PUBLISHABLE);
if (!read('SUPABASE_SERVICE_ROLE_KEY')) set('SUPABASE_SERVICE_ROLE_KEY', '');

let created = 0;
for (const { passwordEnv } of ACCOUNTS) {
  if (read(passwordEnv)) continue;
  set(passwordEnv, randomBytes(9).toString('base64url'));
  created += 1;
}

writeFileSync('.env.cloud', text);
console.log(`.env.cloud 已更新（新產生 ${created} 組測試密碼）。`);
if (!read('SUPABASE_SERVICE_ROLE_KEY')) console.log('下一步：用記事本開 .env.cloud，把 Secret key 貼在 SUPABASE_SERVICE_ROLE_KEY= 後面。');
