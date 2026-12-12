// 把 .env.cloud 裡的兩個 LINE 密鑰送到雲端 Edge Function。只送這兩行，畫面不印出值。
// 執行：npm run line:secrets
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { env } from './accounts.mjs';

const lines = ['LINE_CHANNEL_SECRET', 'LINE_CHANNEL_ACCESS_TOKEN'].map((name) => `${name}=${env(name)}`);
const dir = mkdtempSync(join(tmpdir(), 'line-secrets-'));
try {
  const file = join(dir, 'secrets.env');
  writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  execSync(`npx supabase secrets set --env-file "${file}" --yes`, { stdio: 'inherit' });
} finally {
  rmSync(dir, { recursive: true, force: true });
}
