// LINE webhook 的處理邏輯。只用標準的 Web API，Deno（雲端）與 Node（測試）都能執行。
// 不記錄 LINE 使用者代號、訊息內容、綁定碼與密鑰。

const REPLY_URL = 'https://api.line.me/v2/bot/message/reply';
const CODE = /^[A-HJKMNP-Z2-9]{8}$/; // 與資料庫 create_binding_code 的字元一致

export const TEXT = {
  help: '這是點名系統的通知帳號。要接收孩子的出缺席通知，請先在點名系統產生 8 碼綁定碼（或向櫃台索取），再把綁定碼傳到這裡。',
  linked: '綁定成功！之後孩子的缺席、遲到與請假通知會傳到這裡。',
  invalid: '這組綁定碼無法使用：可能打錯、已過期或已經用過。請重新產生一組再傳一次。',
  busy: '系統忙碌中，請稍後再傳一次。',
};

// 呼叫資料庫函式（用伺服器端金鑰）
export function createRpc({ url, key, fetch: send = fetch }) {
  return async (name, args) => {
    const res = await send(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: key,
        // 新版金鑰（sb_secret_…）不是 JWT，不能放在 Authorization
        ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (!res.ok) throw new Error(`資料庫函式 ${name} 失敗（${res.status}）`);
    return res.json();
  };
}

// x-line-signature = Base64(HMAC-SHA256(channel secret, 原始 body))
export async function verifySignature(secret, body, signature) {
  if (!signature) return false;
  let given;
  try {
    given = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, given, body);
}

export function createHandler({ secret, accessToken, rpc, fetch: send = fetch, log = console.error }) {
  async function reply(replyToken, text) {
    const res = await send(REPLY_URL, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ replyToken, messages: [{ type: 'text', text }] }),
    });
    if (!res.ok) log(`LINE 回覆失敗（${res.status}）`);
  }

  async function answer(event, userId) {
    if (event.type === 'unfollow') { // 封鎖或刪除好友：解除綁定
      await rpc('unlink_line', { p_line_user_id: userId });
      return null;
    }
    if (event.type === 'follow') return TEXT.help;
    if (event.type !== 'message') return null;
    const code = (event.message?.type === 'text' ? event.message.text : '')
      .replace(/[\s-]/g, '').toUpperCase();
    if (!CODE.test(code)) return TEXT.help;
    const result = await rpc('redeem_binding_code', { p_code: code, p_line_user_id: userId });
    return result === 'linked' ? TEXT.linked : TEXT.invalid;
  }

  async function handle(event) {
    // 只處理一對一聊天；群組與聊天室一律不理
    if (event.source?.type !== 'user' || !event.source.userId) return;
    let text;
    try {
      text = await answer(event, event.source.userId);
    } catch (error) {
      log(error.message);
      text = TEXT.busy;
    }
    if (text && event.replyToken) {
      try {
        await reply(event.replyToken, text);
      } catch (error) {
        log(`LINE 回覆失敗：${error.message}`);
      }
    }
  }

  return async (request) => {
    if (request.method !== 'POST') return new Response('method not allowed', { status: 405 });
    if (!secret || !accessToken) {
      log('缺少 LINE_CHANNEL_SECRET 或 LINE_CHANNEL_ACCESS_TOKEN');
      return new Response('not configured', { status: 500 });
    }
    const body = await request.arrayBuffer(); // 簽章要用原始內容驗
    if (!await verifySignature(secret, body, request.headers.get('x-line-signature'))) {
      return new Response('invalid signature', { status: 401 });
    }
    let events;
    try {
      ({ events = [] } = JSON.parse(new TextDecoder().decode(body)));
    } catch {
      return new Response('bad request', { status: 400 });
    }
    for (const event of events) await handle(event); // LINE 後台的 Verify 會送空陣列
    return new Response('ok');
  };
}
