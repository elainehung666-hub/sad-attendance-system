// LINE 推播：把待發送的通知逐一送出並回寫結果。只用標準的 Web API，Deno（雲端）與 Node（測試）都能執行。
// 不記錄 LINE 使用者代號、訊息內容與密鑰。
import { createRpc } from '../line-webhook/handler.js';

export { createRpc };

const PUSH_URL = 'https://api.line.me/v2/bot/message/push';
const MAX_TRIES = 3;
const BATCH = 10; // 每次認領的則數；同一批一起送
const BUDGET = 60_000; // 超過這麼久就不再認領下一批，剩下的留到下次

// 網頁和函式不同網域，要回這些標頭瀏覽器才肯送。身分靠登入憑證（不是 cookie），來源不設限
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const json = (status, body) => new Response(JSON.stringify(body), {
  status, headers: { ...CORS, 'Content-Type': 'application/json' },
});

// 用登入憑證查呼叫者的角色。憑證無效回 null
export function createRoleLookup({ url, key, fetch: send = fetch }) {
  const service = { apikey: key, ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }) };
  return async (token) => {
    const who = await send(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
    if (who.status === 401 || who.status === 403) return null;
    if (!who.ok) throw new Error(`確認身分失敗（${who.status}）`);
    const { id } = await who.json();
    const res = await send(`${url}/rest/v1/profiles?select=role&id=eq.${encodeURIComponent(id)}`, { headers: service });
    if (!res.ok) throw new Error(`讀取角色失敗（${res.status}）`);
    return (await res.json())[0]?.role ?? '';
  };
}

// LINE 拒絕時的原因（顯示在櫃台畫面）
async function reason(res) {
  let detail = '';
  try {
    detail = (await res.json()).message ?? '';
  } catch { /* 不是 JSON 就只記狀態碼 */ }
  if (res.status === 429) return `本月免費則數已用完或傳送太頻繁（429）${detail && `：${detail}`}`;
  return `LINE ${res.status}${detail && `：${detail}`}`;
}

export function createHandler({
  accessToken, rpc, roleOf, siteUrl = '', fetch: send = fetch, log = console.error,
  sleep = (ms) => new Promise((done) => { setTimeout(done, ms); }),
  timeout = 8000, now = Date.now,
}) {
  // 送一則。500 以上、逾時與連線失敗才重試；重試鍵讓 LINE 不會重複發送
  async function push(item) {
    // 回覆與請假要在網頁做，所以附上網址（和通知同一則，不多花則數）
    const text = siteUrl ? `${item.content}\n查看與回覆：${siteUrl}` : item.content;
    let error = '';
    for (let tries = 1; tries <= MAX_TRIES; tries += 1) {
      try {
        const res = await send(PUSH_URL, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
            'X-Line-Retry-Key': item.delivery_id,
          },
          body: JSON.stringify({ to: item.line_user_id, messages: [{ type: 'text', text }] }),
          signal: AbortSignal.timeout(timeout),
        });
        if (res.ok || res.status === 409) return { ok: true, tries }; // 409：先前已經受理
        error = await reason(res);
        if (res.status < 500) return { ok: false, tries, error };
      } catch (cause) {
        error = cause.name === 'TimeoutError' ? '連 LINE 逾時' : '連不上 LINE';
      }
      if (tries < MAX_TRIES) await sleep(tries * 1000);
    }
    return { ok: false, tries: MAX_TRIES, error };
  }

  async function deliver(item, total) {
    const result = await push(item);
    if (result.ok) total.sent += 1;
    else {
      total.failed += 1;
      log(`LINE 發送失敗：${result.error}`);
    }
    try {
      await rpc('finish_line_delivery', {
        p_delivery_id: item.delivery_id, p_ok: result.ok, p_attempts: result.tries, p_error: result.error ?? null,
      });
    } catch (error) {
      log(error.message); // 回寫失敗：5 分鐘後會再認領，同一個重試鍵不會重複發送
    }
  }

  return async (request) => {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (request.method !== 'POST') return json(405, { message: 'method not allowed' });
    const token = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!token) return json(401, { message: '請先登入' });

    const total = { sent: 0, failed: 0 };
    try {
      const role = await roleOf(token);
      if (role === null) return json(401, { message: '登入已失效' });
      if (role !== 'teacher' && role !== 'desk') return json(403, { message: '只有老師或櫃台可以發送通知' });
      // 沒有 token 就不認領，紀錄維持待發送
      if (!accessToken) {
        log('缺少 LINE_CHANNEL_ACCESS_TOKEN');
        return json(500, { message: 'not configured' });
      }
      const started = now();
      do {
        const items = await rpc('claim_line_deliveries', { p_limit: BATCH });
        if (!items.length) break;
        await Promise.all(items.map((item) => deliver(item, total)));
      } while (now() - started < BUDGET);
    } catch (error) {
      log(error.message);
      return json(500, { message: '發送通知時發生錯誤', ...total });
    }
    return json(200, total);
  };
}
