// LINE 綁定與發送紀錄函式測試（不連 LINE）。
// 只新增名稱以「測試LINE」開頭的資料與假的 LINE 代號，測完刪除。
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { api, loginAll, rpc, taipeiDate } from '../scripts/client.mjs';

const TEACHER_A = '00000001-0000-4000-8000-000000000001';
const GUARDIAN_A = '00000002-0000-4000-8000-000000000001';
const GUARDIAN_B = '00000002-0000-4000-8000-000000000002';
const MARK = '測試LINE';
const PREFIX = encodeURIComponent(`${MARK}*`);
const FAKE = 'Utest-line-';
const today = taipeiDate();

async function ok(promise) {
  const { status, data, ok: success } = await promise;
  assert.ok(success, `應該成功，實際 ${status} ${JSON.stringify(data)}`);
  return data;
}

async function rejected(promise, message, status = 400) {
  const result = await promise;
  assert.equal(result.status, status, JSON.stringify(result.data));
  if (message) assert.match(result.data.message, message);
}

const get = (query) => ok(api('service', 'GET', `/rest/v1/${query}`));
const del = (query) => ok(api('service', 'DELETE', `/rest/v1/${query}`));
const patch = (query, body) => ok(api('service', 'PATCH', `/rest/v1/${query}`, body));

const newCode = async (who, args) => (await ok(rpc(who, 'create_binding_code', args))).code;
const redeem = (code, user) => ok(rpc('service', 'redeem_binding_code',
  { p_code: code, p_line_user_id: FAKE + user }));
const links = () => get(`line_links?line_user_id=like.${FAKE}*&select=guardian_id,line_user_id`);
const claim = () => ok(rpc('service', 'claim_line_deliveries', { p_limit: 1000 }));
const delivery = async (id) => (await get(`deliveries?id=eq.${id}&select=*`))[0];

async function cleanup() {
  await del(`line_links?line_user_id=like.${FAKE}*`);
  const students = (await get(`students?name=like.${PREFIX}&select=id`)).map((s) => s.id);
  const classes = (await get(`classes?name=like.${PREFIX}&select=id`)).map((c) => c.id);
  const guardians = (await get(`guardians?name=like.${PREFIX}&select=id`)).map((g) => g.id);
  await del(`binding_codes?guardian_id=in.(${[GUARDIAN_A, GUARDIAN_B, ...guardians]})`);
  if (classes.length) {
    const rows = await get(`attendance?class_id=in.(${classes})&select=id`);
    if (rows.length) {
      const ids = rows.map((r) => r.id);
      const changes = await get(`attendance_changes?attendance_id=in.(${ids})&select=id`);
      await del(`notifications?attendance_change_id=in.(${changes.map((c) => c.id)})`);
      await del(`attendance_changes?attendance_id=in.(${ids})`);
      await del(`attendance?id=in.(${ids})`);
    }
    await del(`enrollments?class_id=in.(${classes})`);
  }
  if (students.length) await del(`students?id=in.(${students})`);
  if (classes.length) await del(`classes?id=in.(${classes})`);
  if (guardians.length) await del(`guardians?id=in.(${guardians})`);
}

let classId;
let studentId;
let guardianId;

// 老師甲把測試學生標成指定狀態，回傳這次產生的發送紀錄
async function mark(status) {
  const before_ = (await get(`notifications?guardian_id=eq.${guardianId}&select=id`)).map((n) => n.id);
  await ok(rpc('teacherA', 'submit_attendance',
    { p_class_id: classId, p_date: today, p_records: [{ student_id: studentId, status }] }));
  const [notice] = await get(`notifications?guardian_id=eq.${guardianId}&select=id,content`
    + (before_.length ? `&id=not.in.(${before_})` : ''));
  const [row] = await get(`deliveries?notification_id=eq.${notice.id}&select=id,status`);
  return { ...row, content: notice.content };
}

before(async () => {
  await loginAll();
  await cleanup();
  classId = await ok(rpc('desk', 'create_class', {
    p_name: `${MARK}班`, p_teacher_id: TEACHER_A, p_room: '303 教室',
    p_start: '18:30', p_end: '20:30', p_weekdays: [1],
  }));
  await ok(rpc('desk', 'create_student_with_guardian', {
    p_name: `${MARK}生`, p_grade: '國一', p_class_ids: [classId],
    p_guardian_name: `${MARK}家長`, p_relation: '母', p_phone: '0922-222-222', p_contact_pref: 'line',
  }));
  [{ id: studentId, guardian_id: guardianId }] = await get(`students?name=like.${PREFIX}&select=id,guardian_id`);
});

after(cleanup);

describe('綁定碼', () => {
  test('只有家長本人與櫃台可以產生', async () => {
    assert.match(await newCode('guardianA'), /^[A-HJKMNP-Z2-9]{8}$/);
    await rejected(rpc('guardianA', 'create_binding_code', { p_guardian_id: GUARDIAN_B }), /只能產生自己的/, 403);
    await rejected(rpc('teacherA', 'create_binding_code', { p_guardian_id: GUARDIAN_A }), /櫃台或家長/, 403);
    await rejected(rpc('anon', 'create_binding_code', { p_guardian_id: GUARDIAN_A }), null, 401);
    await newCode('desk', { p_guardian_id: guardianId });
  });

  test('通知管道不是 LINE 的家長不能產生', async () => {
    const [other] = await get('guardians?contact_pref=eq.web&select=id&limit=1');
    await rejected(rpc('desk', 'create_binding_code', { p_guardian_id: other.id }), /不是 LINE/);
  });

  test('資料庫只存雜湊，一般使用者讀不到', async () => {
    const code = await newCode('guardianA');
    const rows = await get(`binding_codes?guardian_id=eq.${GUARDIAN_A}&select=*`);
    assert.equal(rows.length, 1);
    assert.ok(!JSON.stringify(rows).includes(code));
    await rejected(api('guardianA', 'GET', '/rest/v1/binding_codes?select=*'), null, 403);
  });

  test('只能用一次；小寫與空白也接受', async () => {
    const code = await newCode('guardianA');
    assert.equal(await redeem(` ${code.slice(0, 4).toLowerCase()} ${code.slice(4)} `, 'one'), 'linked');
    assert.equal(await redeem(code, 'two'), 'invalid');
    assert.deepEqual(await links(), [{ guardian_id: GUARDIAN_A, line_user_id: `${FAKE}one` }]);
    const mine = await ok(api('guardianA', 'GET', '/rest/v1/line_links?select=guardian_id'));
    assert.deepEqual(mine, [{ guardian_id: GUARDIAN_A }]);
  });

  test('過期與被新碼取代的舊碼無效', async () => {
    const old = await newCode('guardianB');
    const latest = await newCode('guardianB');
    assert.equal(await redeem(old, 'b'), 'invalid');
    await patch(`binding_codes?guardian_id=eq.${GUARDIAN_B}`, { expires_at: new Date(Date.now() - 1000) });
    assert.equal(await redeem(latest, 'b'), 'invalid');
    assert.equal(await redeem('NOSUCH22', 'b'), 'invalid');
  });

  test('同一個 LINE 帳號改綁另一位家長', async () => {
    assert.equal(await redeem(await newCode('guardianB'), 'one'), 'linked');
    assert.deepEqual(await links(), [{ guardian_id: GUARDIAN_B, line_user_id: `${FAKE}one` }]);
  });

  test('解除綁定', async () => {
    assert.equal(await ok(rpc('service', 'unlink_line', { p_line_user_id: `${FAKE}one` })), true);
    assert.deepEqual(await links(), []);
  });

  test('伺服器端函式不開放給登入使用者與訪客', async () => {
    const calls = [
      ['redeem_binding_code', { p_code: 'A', p_line_user_id: `${FAKE}x` }],
      ['unlink_line', { p_line_user_id: `${FAKE}x` }],
      ['claim_line_deliveries', {}],
      ['finish_line_delivery', { p_delivery_id: GUARDIAN_A, p_ok: true, p_attempts: 1 }],
    ];
    for (const [name, args] of calls) {
      await rejected(rpc('desk', name, args), null, 403);
      await rejected(rpc('guardianA', name, args), null, 403);
      await rejected(rpc('anon', name, args), null, 401);
    }
  });
});

describe('發送紀錄', () => {
  let failedId;

  test('未綁定時記為略過', async () => {
    assert.equal((await mark('absent')).status, 'skipped');
  });

  test('綁定後為待發送，認領一次後不會重複認領', async () => {
    assert.equal(await redeem(await newCode('desk', { p_guardian_id: guardianId }), 'send'), 'linked');
    const row = await mark('late');
    assert.equal(row.status, 'pending');
    const mine = (await claim()).find((c) => c.delivery_id === row.id);
    assert.deepEqual(mine, { delivery_id: row.id, line_user_id: `${FAKE}send`, content: row.content });
    assert.ok(!(await claim()).some((c) => c.delivery_id === row.id));
    failedId = row.id;
  });

  test('超過 5 分鐘沒有結果可以再認領', async () => {
    await patch(`deliveries?id=eq.${failedId}`, { claimed_at: new Date(Date.now() - 6 * 60_000) });
    assert.ok((await claim()).some((c) => c.delivery_id === failedId));
  });

  test('失敗留下原因，只有櫃台可以重送', async () => {
    await ok(rpc('service', 'finish_line_delivery',
      { p_delivery_id: failedId, p_ok: false, p_attempts: 3, p_error: 'LINE 500' }));
    let row = await delivery(failedId);
    assert.deepEqual([row.status, row.attempts, row.error], ['failed', 3, 'LINE 500']);

    await rejected(rpc('teacherA', 'retry_delivery', { p_delivery_id: failedId }), /只有櫃台/, 403);
    await rejected(rpc('anon', 'retry_delivery', { p_delivery_id: failedId }), null, 401);
    await ok(rpc('desk', 'retry_delivery', { p_delivery_id: failedId }));
    assert.equal((await delivery(failedId)).status, 'pending');

    assert.ok((await claim()).some((c) => c.delivery_id === failedId));
    await ok(rpc('service', 'finish_line_delivery', { p_delivery_id: failedId, p_ok: true, p_attempts: 1 }));
    row = await delivery(failedId);
    assert.deepEqual([row.status, row.attempts, row.error], ['sent', 4, null]);
    assert.ok(row.sent_at);
    await rejected(rpc('desk', 'retry_delivery', { p_delivery_id: failedId }), /只有發送失敗/);
  });

  test('解除綁定後，待發送改為略過', async () => {
    const row = await mark('absent');
    await ok(rpc('service', 'unlink_line', { p_line_user_id: `${FAKE}send` }));
    assert.ok(!(await claim()).some((c) => c.delivery_id === row.id));
    assert.equal((await delivery(row.id)).status, 'skipped');
  });
});
