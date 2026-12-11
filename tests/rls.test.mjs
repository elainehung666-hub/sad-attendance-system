// 權限測試：用 5 個測試帳號實際登入，透過資料 API 檢查誰看得到什麼。
// 執行前先 npm run db:reset。被擋下的寫入不會改到資料。
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { ACCOUNTS, env } from '../scripts/accounts.mjs';

const url = env('SUPABASE_URL');
const anonKey = env('SUPABASE_ANON_KEY');
const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY');

const uuid = (kind, n) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEACHER = (n) => uuid(1, n);
const GUARDIAN = (n) => uuid(2, n);
const STUDENT = (n) => uuid(3, n);
const MATH_A = uuid(4, 1);
const MATH_B = uuid(4, 2);
const ENGLISH = uuid(4, 3);

const TABLES = ['profiles', 'teachers', 'guardians', 'students', 'classes', 'class_weekdays',
  'enrollments', 'attendance', 'attendance_changes', 'leave_requests', 'notifications',
  'deliveries', 'line_links', 'binding_codes'];

const tokens = {};
const ids = {};

async function api(who, method, path, body) {
  const key = who === 'service' ? serviceKey : anonKey;
  const res = await fetch(url + path, {
    method,
    headers: {
      apikey: key,
      Authorization: `Bearer ${tokens[who] ?? key}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, data: text ? JSON.parse(text) : null };
}

async function rows(who, query) {
  const { status, data } = await api(who, 'GET', `/rest/v1/${query}`);
  assert.equal(status, 200, `${who} 讀 ${query} 失敗：${JSON.stringify(data)}`);
  return data;
}

const unique = (list, field) => [...new Set(list.map((row) => row[field]))].sort();

// 寫入必須被擋：回錯誤，或 RLS 讓它一列都沒改到
async function assertBlocked(who, method, path, body) {
  const { status, data } = await api(who, method, `/rest/v1/${path}`, body);
  const blocked = status === 401 || status === 403 || (status === 200 && data.length === 0);
  assert.ok(blocked, `${who} 的 ${method} ${path} 應該被擋，實際 ${status} ${JSON.stringify(data)}`);
}

before(async () => {
  for (const account of ACCOUNTS) {
    const { status, data } = await api('anon', 'POST', '/auth/v1/token?grant_type=password',
      { email: account.email, password: env(account.passwordEnv) });
    assert.equal(status, 200, `${account.email} 登入失敗`);
    tokens[account.key] = data.access_token;
    ids[account.key] = data.user.id;
  }
});

describe('櫃台', () => {
  test('讀得到全部班級、學生、家長與角色', async () => {
    assert.equal((await rows('desk', 'classes?select=id')).length, 3);
    assert.equal((await rows('desk', 'students?select=id')).length, 20);
    assert.equal((await rows('desk', 'guardians?select=id,phone')).length, 18);
    assert.equal((await rows('desk', 'profiles?select=id')).length, 5);
  });

  test('可以新增與修改班級', async () => {
    const created = await api('desk', 'POST', '/rest/v1/classes',
      { name: '測試用班級', teacher_id: TEACHER(1), room: '301', start_time: '09:00', end_time: '10:00' });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const id = created.data[0].id;
    try {
      const updated = await api('desk', 'PATCH', `/rest/v1/classes?id=eq.${id}`, { room: '302' });
      assert.equal(updated.data[0].room, '302');
    } finally {
      await api('service', 'DELETE', `/rest/v1/classes?id=eq.${id}`);
    }
  });

  test('不能直接改點名紀錄（D6）、不能刪除學生、不能改帳號連結', async () => {
    await assertBlocked('desk', 'PATCH', `attendance?class_id=eq.${MATH_A}`, { status: 'present' });
    await assertBlocked('desk', 'DELETE', `students?id=eq.${STUDENT(1)}`);
    await assertBlocked('desk', 'PATCH', `guardians?id=eq.${GUARDIAN(3)}`, { user_id: ids.desk });
  });

  test('讀不到綁定碼', async () => {
    await assertBlocked('desk', 'GET', 'binding_codes?select=id');
  });
});

describe('老師之間互相隔離', () => {
  test('老師甲只看得到自己的兩個班', async () => {
    assert.deepEqual(unique(await rows('teacherA', 'classes?select=id'), 'id'), [MATH_A, MATH_B]);
    for (const table of ['class_weekdays', 'enrollments', 'attendance', 'leave_requests']) {
      assert.deepEqual(unique(await rows('teacherA', `${table}?select=class_id`), 'class_id'), [MATH_A, MATH_B], table);
    }
  });

  test('老師乙只看得到自己的班', async () => {
    for (const [table, field] of [['classes', 'id'], ['class_weekdays', 'class_id'],
      ['enrollments', 'class_id'], ['attendance', 'class_id'], ['leave_requests', 'class_id']]) {
      assert.deepEqual(unique(await rows('teacherB', `${table}?select=${field}`), field), [ENGLISH], table);
    }
  });

  test('學生名單只包含自己班的學生', async () => {
    assert.deepEqual(unique(await rows('teacherB', 'students?select=id'), 'id'),
      [STUDENT(2), STUDENT(3), STUDENT(20)]);
    const a = unique(await rows('teacherA', 'students?select=id'), 'id');
    assert.equal(a.length, 18);
    assert.ok(!a.includes(STUDENT(2)) && !a.includes(STUDENT(20)));
  });

  test('通知、修改歷程、發送紀錄只來自自己的班', async () => {
    const mine = new Set((await rows('teacherB', 'attendance?select=id')).map((r) => r.id));
    const changes = await rows('teacherB', 'attendance_changes?select=id,attendance_id');
    assert.ok(changes.length > 0);
    assert.ok(changes.every((c) => mine.has(c.attendance_id)));

    const idsA = new Set((await rows('teacherA', 'notifications?select=id')).map((r) => r.id));
    const idsB = (await rows('teacherB', 'notifications?select=id')).map((r) => r.id);
    assert.ok(idsA.size > 0 && idsB.length > 0);
    assert.ok(idsB.every((id) => !idsA.has(id)));

    const sent = await rows('teacherB', 'deliveries?select=notification_id');
    assert.ok(sent.every((d) => idsB.includes(d.notification_id)));
  });

  test('只讀得到自己的老師資料', async () => {
    assert.deepEqual(unique(await rows('teacherA', 'teachers?select=id'), 'id'), [TEACHER(1)]);
  });
});

describe('老師看不到家長電話（D5）', () => {
  test('直接查 guardians 一列都沒有', async () => {
    assert.deepEqual(await rows('teacherA', 'guardians?select=*'), []);
  });

  test('函式只回傳稱呼、關係、通知管道', async () => {
    const { status, data } = await api('teacherA', 'POST', '/rest/v1/rpc/class_guardian_contacts', { p_class_id: MATH_A });
    assert.equal(status, 200, JSON.stringify(data));
    assert.equal(data.length, 15);
    assert.deepEqual(Object.keys(data[0]).sort(), ['contact_pref', 'guardian_name', 'relation', 'student_id']);
  });

  test('查別人的班、或由家長與櫃台呼叫都被拒絕', async () => {
    for (const [who, classId] of [['teacherA', ENGLISH], ['guardianA', MATH_A], ['desk', MATH_A]]) {
      const { status } = await api(who, 'POST', '/rest/v1/rpc/class_guardian_contacts', { p_class_id: classId });
      assert.equal(status, 403, who);
    }
  });
});

describe('家長之間互相隔離', () => {
  for (const [who, other, child, guardian, classId, teacher] of [
    ['guardianA', 'guardianB', STUDENT(1), GUARDIAN(1), MATH_A, TEACHER(1)],
    ['guardianB', 'guardianA', STUDENT(2), GUARDIAN(2), ENGLISH, TEACHER(2)],
  ]) {
    test(`${who} 只看得到自己孩子的資料（看不到 ${other} 的）`, async () => {
      assert.deepEqual(unique(await rows(who, 'students?select=id'), 'id'), [child]);
      for (const table of ['enrollments', 'attendance', 'leave_requests']) {
        assert.deepEqual(unique(await rows(who, `${table}?select=student_id`), 'student_id'), [child], table);
      }
      assert.deepEqual(unique(await rows(who, 'notifications?select=guardian_id'), 'guardian_id'), [guardian]);
      assert.deepEqual(unique(await rows(who, 'guardians?select=id'), 'id'), [guardian]);
      assert.deepEqual(unique(await rows(who, 'classes?select=id'), 'id'), [classId]);
      assert.deepEqual(unique(await rows(who, 'class_weekdays?select=class_id'), 'class_id'), [classId]);
      assert.deepEqual(unique(await rows(who, 'teachers?select=id'), 'id'), [teacher]);
      assert.deepEqual(await rows(who, 'attendance_changes?select=id'), []);
      assert.deepEqual(await rows(who, 'deliveries?select=id'), []);
    });
  }

  test('LINE 綁定狀態只有本人看得到', async () => {
    await api('service', 'POST', '/rest/v1/line_links', { guardian_id: GUARDIAN(1), line_user_id: 'test-only' });
    try {
      assert.equal((await rows('guardianA', 'line_links?select=guardian_id')).length, 1);
      for (const who of ['guardianB', 'teacherA', 'desk']) {
        assert.deepEqual(await rows(who, 'line_links?select=guardian_id'), [], who);
      }
    } finally {
      await api('service', 'DELETE', `/rest/v1/line_links?guardian_id=eq.${GUARDIAN(1)}`);
    }
  });
});

describe('一般使用者不能直接寫入', () => {
  const day = '2026-01-05';
  for (const who of ['desk', 'teacherA', 'guardianA']) {
    test(`${who} 不能寫出缺席、請假單、通知`, async () => {
      await assertBlocked(who, 'POST', 'attendance',
        { class_id: MATH_A, student_id: STUDENT(1), class_date: day, status: 'present' });
      await assertBlocked(who, 'PATCH', `attendance?student_id=eq.${STUDENT(1)}`, { status: 'present' });
      await assertBlocked(who, 'POST', 'leave_requests',
        { class_id: MATH_A, student_id: STUDENT(1), class_date: day, reason: '生病', source: 'advance' });
      await assertBlocked(who, 'PATCH', 'leave_requests?status=eq.pending', { status: 'approved' });
      await assertBlocked(who, 'PATCH', `notifications?guardian_id=eq.${GUARDIAN(1)}`, { reply_text: 'x' });
    });

    test(`${who} 不能改自己的角色`, async () => {
      await assertBlocked(who, 'PATCH', `profiles?id=eq.${ids[who]}`, { role: 'desk' });
    });
  }

  for (const who of ['teacherA', 'guardianA']) {
    test(`${who} 不能做櫃台的維護工作`, async () => {
      await assertBlocked(who, 'POST', 'classes',
        { name: '不該出現的班', teacher_id: TEACHER(1), room: 'x', start_time: '09:00', end_time: '10:00' });
      await assertBlocked(who, 'PATCH', `classes?id=eq.${MATH_A}`, { room: 'x' });
      await assertBlocked(who, 'PATCH', `students?id=eq.${STUDENT(1)}`, { name: 'x' });
      await assertBlocked(who, 'DELETE', `class_weekdays?class_id=eq.${MATH_A}`);
    });
  }
});

describe('未登入', () => {
  test('每一張資料表都讀不到', async () => {
    for (const table of TABLES) {
      const { status } = await api('anon', 'GET', `/rest/v1/${table}?select=*`);
      assert.equal(status, 401, table);
    }
  });

  test('不能呼叫查詢家長稱呼的函式', async () => {
    const { status } = await api('anon', 'POST', '/rest/v1/rpc/class_guardian_contacts', { p_class_id: MATH_A });
    assert.equal(status, 401);
  });

  test('不能自行註冊帳號', async () => {
    const { status, data } = await api('anon', 'POST', '/auth/v1/signup',
      { email: 'stranger@example.com', password: 'not-a-real-password-123' });
    assert.equal(status, 422, JSON.stringify(data));
    assert.equal(data.error_code, 'signup_disabled');
  });
});
