// line-push 測試：假密鑰、假的 LINE API，不連真的 LINE、不花則數。
// 前半段用假資料庫測重試與錯誤處理；後半段用本機資料庫，資料名稱以「測試推播」開頭，測完刪除。
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, env } from '../scripts/accounts.mjs';
import { api, loginAll, rpc, taipeiDate } from '../scripts/client.mjs';
import { createHandler, createRoleLookup, createRpc } from '../supabase/functions/line-push/handler.js';
import { createApi } from '../web/api.js';

const ITEM = { delivery_id: '00000000-0000-4000-8000-00000000000a', line_user_id: 'Utest-push-x', content: '測試內容' };

const post = (run, token = 't', method = 'POST') => run(new Request('http://localhost/line-push', {
  method, headers: token ? { authorization: `Bearer ${token}` } : {},
}));

// 假的資料庫：一批待發送，記下回寫的結果
function fake(responses, {
  role = 'teacher', accessToken = 'test-token', items = [ITEM], siteUrl,
} = {}) {
  const sent = [];
  const finished = [];
  const logs = [];
  const waits = [];
  let claimed = false;
  const run = createHandler({
    accessToken,
    siteUrl,
    roleOf: async () => role,
    log: (text) => logs.push(text),
    sleep: async (ms) => waits.push(ms),
    rpc: async (name, args) => {
      if (name === 'finish_line_delivery') return finished.push(args);
      const batch = claimed ? [] : items;
      claimed = true;
      return batch;
    },
    fetch: async (url, options) => {
      sent.push({ url, ...options });
      const next = responses[Math.min(sent.length, responses.length) - 1];
      if (next instanceof Error) throw next;
      return new Response(JSON.stringify(next === 200 ? {} : { message: 'fake reason' }), { status: next });
    },
  });
  return { run, sent, finished, logs, waits };
}

async function outcome(responses) {
  const line = fake(responses);
  const res = await post(line.run);
  assert.equal(res.status, 200);
  return { ...line, total: await res.json(), result: line.finished[0] };
}

describe('呼叫者', () => {
  test('預檢請求回 CORS 標頭；GET 回 405', async () => {
    const { run } = fake([200]);
    const res = await post(run, null, 'OPTIONS');
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.match(res.headers.get('access-control-allow-headers'), /authorization.*apikey/);
    assert.equal((await post(run, 't', 'GET')).status, 405);
  });

  test('沒登入、憑證無效、家長都不能發送', async () => {
    for (const [role, token, status] of [['teacher', null, 401], [null, 't', 401], ['guardian', 't', 403], ['', 't', 403]]) {
      const line = fake([200], { role });
      assert.equal((await post(line.run, token)).status, status);
      assert.equal(line.sent.length + line.finished.length, 0);
    }
  });

  test('沒有設定 LINE token 時回 500，紀錄保持待發送', async () => {
    const line = fake([200], { accessToken: '' });
    assert.equal((await post(line.run)).status, 500);
    assert.equal(line.sent.length + line.finished.length, 0);
  });
});

describe('發送與重試', () => {
  test('成功：內容、收訊人與重試鍵正確', async () => {
    const { sent, result, total } = await outcome([200]);
    assert.deepEqual(total, { sent: 1, failed: 0 });
    assert.equal(sent[0].url, 'https://api.line.me/v2/bot/message/push');
    assert.equal(sent[0].headers.Authorization, 'Bearer test-token');
    assert.equal(sent[0].headers['X-Line-Retry-Key'], ITEM.delivery_id);
    assert.deepEqual(JSON.parse(sent[0].body),
      { to: ITEM.line_user_id, messages: [{ type: 'text', text: ITEM.content }] });
    assert.deepEqual(result, { p_delivery_id: ITEM.delivery_id, p_ok: true, p_attempts: 1, p_error: null });
  });

  test('有設定網址時附在通知最後', async () => {
    const line = fake([200], { siteUrl: 'https://example.test/app/' });
    await post(line.run);
    assert.equal(JSON.parse(line.sent[0].body).messages[0].text, `${ITEM.content}\n查看與回覆：https://example.test/app/`);
  });

  test('409（先前已受理）視為已送出', async () => {
    const { result, sent } = await outcome([500, 409]);
    assert.deepEqual([result.p_ok, result.p_attempts, sent.length], [true, 2, 2]);
  });

  test('500 最多試 3 次，之後記失敗與原因', async () => {
    const { result, sent, waits, total, logs } = await outcome([500]);
    assert.deepEqual([sent.length, result.p_ok, result.p_attempts], [3, false, 3]);
    assert.equal(result.p_error, 'LINE 500：fake reason');
    assert.deepEqual(waits, [1000, 2000]);
    assert.deepEqual(total, { sent: 0, failed: 1 });
    assert.ok(!logs.join().includes(ITEM.line_user_id) && !logs.join().includes(ITEM.content));
  });

  test('逾時與連線失敗會重試，重試成功就算送出', async () => {
    const timeout = Object.assign(new Error('timeout'), { name: 'TimeoutError' });
    const { result } = await outcome([timeout, new Error('reset'), 200]);
    assert.deepEqual([result.p_ok, result.p_attempts], [true, 3]);
    assert.equal((await outcome([timeout])).result.p_error, '連 LINE 逾時');
  });

  test('429 與其他 4xx 不重試', async () => {
    for (const [status, message] of [[429, /免費則數.*429/], [400, /LINE 400/], [401, /LINE 401/]]) {
      const { result, sent } = await outcome([status]);
      assert.deepEqual([sent.length, result.p_ok, result.p_attempts], [1, false, 1]);
      assert.match(result.p_error, message);
    }
  });
});

describe('網頁端的 pushLine', () => {
  const session = JSON.stringify({ accessToken: 'user-token', expiresAt: Date.now() + 3_600_000 });

  test('失敗只回 null，不丟錯誤，也不會把人登出', async () => {
    let removed = false;
    const client = createApi({
      url: 'http://local', anonKey: 'sb_publishable_x',
      storage: { getItem: () => session, removeItem: () => { removed = true; } },
    });
    const real = globalThis.fetch;
    try {
      for (const respond of [
        async () => new Response('', { status: 401 }),
        async () => new Response('', { status: 500 }),
        async () => { throw new Error('offline'); },
      ]) {
        globalThis.fetch = respond;
        assert.equal(await client.pushLine(), null);
      }
      let asked;
      globalThis.fetch = async (url, options) => {
        asked = { url, ...options };
        return new Response('{"sent":1,"failed":0}');
      };
      assert.deepEqual(await client.pushLine(), { sent: 1, failed: 0 });
      assert.equal(asked.url, 'http://local/functions/v1/line-push');
      assert.equal(asked.headers.Authorization, 'Bearer user-token');
    } finally {
      globalThis.fetch = real;
    }
    assert.equal(removed, false);
  });
});

describe('接本機資料庫', () => {
  const TEACHER_A = '00000001-0000-4000-8000-000000000001';
  const MARK = '測試推播';
  const PREFIX = encodeURIComponent(`${MARK}*`);
  const USER = 'Utest-push-guardian';
  const tokens = {};
  const calls = [];
  let lineStatus = 200;
  let handler;
  let classId;
  let studentId;
  let guardianId;

  const ok = async (promise) => {
    const { status, data, ok: success } = await promise;
    assert.ok(success, `應該成功，實際 ${status} ${JSON.stringify(data)}`);
    return data;
  };
  const get = (query) => ok(api('service', 'GET', `/rest/v1/${query}`));
  const del = (query) => ok(api('service', 'DELETE', `/rest/v1/${query}`));

  async function cleanup() {
    await del(`line_links?line_user_id=eq.${USER}`);
    const students = (await get(`students?name=like.${PREFIX}&select=id`)).map((s) => s.id);
    const classes = (await get(`classes?name=like.${PREFIX}&select=id`)).map((c) => c.id);
    const guardians = (await get(`guardians?name=like.${PREFIX}&select=id`)).map((g) => g.id);
    if (guardians.length) await del(`binding_codes?guardian_id=in.(${guardians})`);
    if (classes.length) {
      const rows = (await get(`attendance?class_id=in.(${classes})&select=id`)).map((r) => r.id);
      if (rows.length) {
        const changes = (await get(`attendance_changes?attendance_id=in.(${rows})&select=id`)).map((c) => c.id);
        await del(`notifications?attendance_change_id=in.(${changes})`);
        await del(`attendance_changes?attendance_id=in.(${rows})`);
        await del(`attendance?id=in.(${rows})`);
      }
      await del(`enrollments?class_id=in.(${classes})`);
    }
    if (students.length) await del(`students?id=in.(${students})`);
    if (classes.length) await del(`classes?id=in.(${classes})`);
    if (guardians.length) await del(`guardians?id=in.(${guardians})`);
  }

  // 老師甲把測試學生標成指定狀態，回傳這次產生的發送紀錄編號
  async function mark(status) {
    const seen = (await get(`notifications?guardian_id=eq.${guardianId}&select=id`)).map((n) => n.id);
    await ok(rpc('teacherA', 'submit_attendance',
      { p_class_id: classId, p_date: taipeiDate(), p_records: [{ student_id: studentId, status }] }));
    const [notice] = await get(`notifications?guardian_id=eq.${guardianId}&select=id`
      + (seen.length ? `&id=not.in.(${seen})` : ''));
    return (await get(`deliveries?notification_id=eq.${notice.id}&select=id`))[0].id;
  }

  const delivery = async (id) => (await get(`deliveries?id=eq.${id}&select=status,attempts,error,sent_at`))[0];
  const callsFor = (id) => calls.filter((c) => c.headers['X-Line-Retry-Key'] === id);

  before(async () => {
    await loginAll();
    for (const account of ACCOUNTS) {
      const data = await ok(api('anon', 'POST', '/auth/v1/token?grant_type=password',
        { email: account.email, password: env(account.passwordEnv) }));
      tokens[account.key] = data.access_token;
    }
    const url = env('SUPABASE_URL');
    const key = env('SUPABASE_SERVICE_ROLE_KEY');
    handler = createHandler({
      accessToken: 'test-token',
      rpc: createRpc({ url, key }),
      roleOf: createRoleLookup({ url, key }),
      sleep: async () => {},
      log: () => {},
      fetch: async (target, options) => {
        calls.push({ url: target, ...options });
        return new Response('{}', { status: lineStatus });
      },
    });

    await cleanup();
    classId = await ok(rpc('desk', 'create_class', {
      p_name: `${MARK}班`, p_teacher_id: TEACHER_A, p_room: '303 教室',
      p_start: '18:30', p_end: '20:30', p_weekdays: [1],
    }));
    await ok(rpc('desk', 'create_student_with_guardian', {
      p_name: `${MARK}生`, p_grade: '國一', p_class_ids: [classId],
      p_guardian_name: `${MARK}家長`, p_relation: '母', p_phone: '0933-333-333', p_contact_pref: 'line',
    }));
    [{ id: studentId, guardian_id: guardianId }] = await get(`students?name=like.${PREFIX}&select=id,guardian_id`);
    const { code } = await ok(rpc('desk', 'create_binding_code', { p_guardian_id: guardianId }));
    await ok(rpc('service', 'redeem_binding_code', { p_code: code, p_line_user_id: USER }));
  });

  after(cleanup);

  test('角色用真的登入憑證判斷', async () => {
    assert.equal((await post(handler, tokens.guardianA)).status, 403);
    assert.equal((await post(handler, 'not-a-token')).status, 401);
    assert.equal((await post(handler, env('SUPABASE_ANON_KEY'))).status, 401);
    assert.equal((await post(handler, tokens.desk)).status, 200);
  });

  test('點名缺席後呼叫，家長收到一則；再呼叫不會重複', async () => {
    const id = await mark('absent');
    assert.equal((await post(handler, tokens.teacherA)).status, 200);
    const [call] = callsFor(id);
    const body = JSON.parse(call.body);
    assert.equal(body.to, USER);
    assert.match(body.messages[0].text, /缺席/);
    assert.equal((await delivery(id)).status, 'sent');

    await post(handler, tokens.teacherA);
    assert.equal(callsFor(id).length, 1);
  });

  test('失敗留下原因，櫃台重送後送出', async () => {
    const id = await mark('late');
    lineStatus = 500;
    await post(handler, tokens.teacherA);
    let row = await delivery(id);
    assert.deepEqual([row.status, row.attempts, row.error], ['failed', 3, 'LINE 500']);

    lineStatus = 200;
    await ok(rpc('desk', 'retry_delivery', { p_delivery_id: id }));
    await post(handler, tokens.desk);
    row = await delivery(id);
    assert.deepEqual([row.status, row.attempts, row.error], ['sent', 4, null]);
    assert.ok(row.sent_at);
  });
});
