// line-webhook 測試：假密鑰、假簽章、假的 LINE API；資料庫用本機的。不連真的 LINE。
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { env } from '../scripts/accounts.mjs';
import { api, loginAll, rpc } from '../scripts/client.mjs';
import { createHandler, createRpc, TEXT } from '../supabase/functions/line-webhook/handler.js';

const GUARDIAN_A = '00000002-0000-4000-8000-000000000001';
const SECRET = 'test-secret';
const USER = 'Utest-hook-user';

const replies = [];
const logs = [];
const fakeLine = async (url, options) => {
  replies.push({ url, ...JSON.parse(options.body) });
  return new Response('{}');
};
const handler = createHandler({
  secret: SECRET,
  accessToken: 'test-token',
  rpc: createRpc({ url: env('SUPABASE_URL'), key: env('SUPABASE_SERVICE_ROLE_KEY') }),
  fetch: fakeLine,
  log: (text) => logs.push(text),
});

const sign = (body) => createHmac('sha256', SECRET).update(body).digest('base64');
const post = (body, signature = sign(body), run = handler) => run(new Request('http://localhost/line-webhook', {
  method: 'POST', body, headers: signature ? { 'x-line-signature': signature } : {},
}));
const event = (extra, source = { type: 'user', userId: USER }) =>
  JSON.stringify({ events: [{ replyToken: 'r', source, ...extra }] });
const say = (text) => event({ type: 'message', message: { type: 'text', text } });

async function send(body) {
  replies.length = 0;
  assert.equal((await post(body)).status, 200);
  return replies[0]?.messages[0].text;
}

const links = async () => (await api('service', 'GET',
  `/rest/v1/line_links?line_user_id=eq.${USER}&select=guardian_id`)).data;
const cleanup = async () => {
  await api('service', 'DELETE', `/rest/v1/line_links?line_user_id=eq.${USER}`);
  await api('service', 'DELETE', `/rest/v1/binding_codes?guardian_id=eq.${GUARDIAN_A}`);
};

before(async () => {
  await loginAll();
  await cleanup();
});
after(cleanup);

describe('簽章與請求', () => {
  test('沒有簽章、簽章錯誤、內容被改過都拒絕', async () => {
    const body = say('hi');
    replies.length = 0;
    assert.equal((await post(body, null)).status, 401);
    assert.equal((await post(body, '%%%not-base64%%%')).status, 401);
    assert.equal((await post(body, sign(`${body} `))).status, 401);
    assert.equal(replies.length, 0);
  });

  test('LINE 後台 Verify 的空事件回 200；GET 回 405', async () => {
    assert.equal((await post('{"destination":"x","events":[]}')).status, 200);
    assert.equal((await handler(new Request('http://localhost/line-webhook'))).status, 405);
  });

  test('沒有設定密鑰時回 500', async () => {
    const empty = createHandler({ secret: '', accessToken: '', rpc: null, log: () => {} });
    assert.equal((await post('{}', 'x', empty)).status, 500);
  });
});

describe('事件', () => {
  test('加好友與一般文字回使用說明', async () => {
    assert.equal(await send(event({ type: 'follow' })), TEXT.help);
    assert.equal(await send(say('你好')), TEXT.help);
  });

  test('群組訊息不理', async () => {
    assert.equal(await send(event({ type: 'message', message: { type: 'text', text: 'ABCD2345' } },
      { type: 'group', groupId: 'G', userId: USER })), undefined);
  });

  test('正確的碼綁定成功，用過的碼無效', async () => {
    const { code } = (await rpc('guardianA', 'create_binding_code')).data;
    assert.equal(await send(say(`${code.slice(0, 4).toLowerCase()} ${code.slice(4)}`)), TEXT.linked);
    assert.deepEqual(await links(), [{ guardian_id: GUARDIAN_A }]);
    assert.equal(await send(say(code)), TEXT.invalid);
  });

  test('封鎖（unfollow）解除綁定', async () => {
    assert.equal(await send(JSON.stringify({ events: [{ type: 'unfollow', source: { type: 'user', userId: USER } }] })), undefined);
    assert.deepEqual(await links(), []);
  });

  test('資料庫出錯時回「系統忙碌」，紀錄裡沒有代號與綁定碼', async () => {
    logs.length = 0;
    const broken = createHandler({
      secret: SECRET,
      accessToken: 't',
      fetch: fakeLine,
      log: (text) => logs.push(text),
      rpc: async () => { throw new Error('資料庫函式 redeem_binding_code 失敗（500）'); },
    });
    replies.length = 0;
    assert.equal((await post(say('ABCD2345'), undefined, broken)).status, 200);
    assert.equal(replies[0].messages[0].text, TEXT.busy);
    assert.ok(!logs.join().includes(USER) && !logs.join().includes('ABCD2345'));
  });
});
