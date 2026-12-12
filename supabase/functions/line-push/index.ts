// LINE 推播入口，由網頁在點名送出、請假審核、重送之後呼叫。
// config.jsonc 設 verify_jwt = false，改由 handler.js 用登入憑證確認是老師或櫃台。
import { createHandler, createRoleLookup, createRpc } from './handler.js';

const env = (name: string) => Deno.env.get(name) ?? '';

// 新版金鑰放在 SUPABASE_SECRET_KEYS（JSON）；本機或舊專案用 SUPABASE_SERVICE_ROLE_KEY
const url = env('SUPABASE_URL');
const key = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default ?? env('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(createHandler({
  accessToken: env('LINE_CHANNEL_ACCESS_TOKEN'),
  siteUrl: 'https://elainehung666-hub.github.io/sad-attendance-system/', // 附在通知最後，公開網址
  rpc: createRpc({ url, key }),
  roleOf: createRoleLookup({ url, key }),
}));
