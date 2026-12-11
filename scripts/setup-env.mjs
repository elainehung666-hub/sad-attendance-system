// 建立或補齊 .env：寫入本機 Supabase 的網址與金鑰、產生測試帳號密碼。
// 已經有值的測試密碼不會被改掉。畫面上不顯示任何金鑰或密碼。
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { ACCOUNTS } from './accounts.mjs';

const path = existsSync('.env') ? '.env' : '.env.example';
let text = readFileSync(path, 'utf8');

const read = (name) => text.match(new RegExp(`^${name}=(.*)$`, 'm'))?.[1].trim() ?? '';

function set(name, value) {
  const line = new RegExp(`^${name}=.*$`, 'm');
  text = line.test(text) ? text.replace(line, () => `${name}=${value}`) : `${text.trimEnd()}\n${name}=${value}\n`;
}

const status = execSync('npx --no-install supabase status -o env', {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'ignore'],
});
const fromStatus = (name) => status.match(new RegExp(`^${name}="?([^"\\r\\n]*)"?`, 'm'))?.[1];

for (const [envName, statusName] of [
  ['SUPABASE_URL', 'API_URL'],
  ['SUPABASE_ANON_KEY', 'ANON_KEY'],
  ['SUPABASE_SERVICE_ROLE_KEY', 'SERVICE_ROLE_KEY'],
]) {
  const value = fromStatus(statusName);
  if (!value) throw new Error(`supabase status 沒有 ${statusName}，請確認已執行 npx supabase start`);
  set(envName, value);
}

let created = 0;
for (const { passwordEnv } of ACCOUNTS) {
  if (read(passwordEnv)) continue;
  set(passwordEnv, randomBytes(9).toString('base64url'));
  created += 1;
}

writeFileSync('.env', text);
console.log(`.env 已更新（新產生 ${created} 組測試密碼）。`);
