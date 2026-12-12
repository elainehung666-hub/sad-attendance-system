// LINE 的 webhook 入口。不檢查 Supabase 登入憑證（config.jsonc 設 verify_jwt = false），
// 改由 handler.js 驗 LINE 簽章。密鑰由 `supabase secrets set` 提供。
import { createHandler, createRpc } from './handler.js';

const env = (name: string) => Deno.env.get(name) ?? '';

// 新版金鑰放在 SUPABASE_SECRET_KEYS（JSON）；本機或舊專案用 SUPABASE_SERVICE_ROLE_KEY
const serviceKey = JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default ?? env('SUPABASE_SERVICE_ROLE_KEY');

Deno.serve(createHandler({
  secret: env('LINE_CHANNEL_SECRET'),
  accessToken: env('LINE_CHANNEL_ACCESS_TOKEN'),
  rpc: createRpc({ url: env('SUPABASE_URL'), key: serviceKey }),
}));
