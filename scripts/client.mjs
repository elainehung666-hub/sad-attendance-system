// 用測試帳號呼叫本機資料 API（示範流程與函式測試共用）。不會印出密碼或憑證。
import { ACCOUNTS, env } from './accounts.mjs';

const url = env('SUPABASE_URL');
const anonKey = env('SUPABASE_ANON_KEY');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');
const tokens = {};

// who：帳號代號、'anon'（未登入）或 'service'（只供測試準備與清除資料）
export async function api(who, method, path, body) {
  const key = who === 'service' ? serviceKey : anonKey;
  const res = await fetch(url + path, {
    method,
    headers: {
      apikey: key,
      ...(tokens[who] || !key.startsWith('sb_') ? { Authorization: `Bearer ${tokens[who] ?? key}` } : {}),
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, ok: res.ok, data: text ? JSON.parse(text) : null };
}

export const rpc = (who, name, args = {}) => api(who, 'POST', `/rest/v1/rpc/${name}`, args);

export async function loginAll() {
  for (const account of ACCOUNTS) {
    const { ok, data } = await api('anon', 'POST', '/auth/v1/token?grant_type=password',
      { email: account.email, password: env(account.passwordEnv) });
    if (!ok) throw new Error(`${account.email} 登入失敗，請先執行 npm run db:reset`);
    tokens[account.key] = data.access_token;
  }
}

// 台北時間的日期（YYYY-MM-DD），offset 為相差天數
export function taipeiDate(offset = 0) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' })
    .format(new Date(Date.now() + offset * 86400000));
}
