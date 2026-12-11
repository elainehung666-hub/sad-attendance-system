// 函式測試：用測試帳號實際呼叫 6 個資料庫函式。
// 另外建立兩個臨時班級與學生，測完全部刪除，不動到虛構資料，可以重複執行。
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { api, loginAll, rpc, taipeiDate } from '../scripts/client.mjs';

const uuid = (kind, n) => `${String(kind).padStart(8, '0')}-0000-4000-8000-${String(n).padStart(12, '0')}`;
const TEACHER_A = uuid(1, 1);
const GUARDIAN_A = uuid(2, 1);
const GUARDIAN_B = uuid(2, 2);
const GUARDIAN_OTHER = uuid(2, 3);

const CLASS = uuid(9, 1);
const STOPPED = uuid(9, 2);
const CLASSES = `in.(${CLASS},${STOPPED})`;
// 15 人（NFR-04）：1 是家長甲的孩子、2 是家長乙的孩子；15 號今天才入班（BR-13）
const KID = Array.from({ length: 15 }, (_, i) => uuid(9, 101 + i));
const [CHILD_A, CHILD_B] = KID;
const NEWCOMER = KID[14];

const today = taipeiDate();
const yesterday = taipeiDate(-1);
const twoDaysAgo = taipeiDate(-2);
const tomorrow = taipeiDate(1);
let unreadBefore = [];

async function ok(promise) {
  const { status, data, ok: success } = await promise;
  assert.ok(success, `應該成功，實際 ${status} ${JSON.stringify(data)}`);
  return data;
}

async function rejected(promise, status, message) {
  const result = await promise;
  assert.equal(result.status, status, JSON.stringify(result.data));
  if (message) assert.match(result.data.message, message);
}

const get = (who, query) => ok(api(who, 'GET', `/rest/v1/${query}`));
const post = (table, body) => ok(api('service', 'POST', `/rest/v1/${table}`, body));
const del = (query) => ok(api('service', 'DELETE', `/rest/v1/${query}`));

// 整班名單；沒指定的人一律出席
const roster = (date, marks = {}) => KID.filter((id) => date === today || id !== NEWCOMER)
  .map((id) => ({ student_id: id, status: marks[id] ?? 'present' }));
const submit = (date, marks, who = 'teacherA') =>
  rpc(who, 'submit_attendance', { p_class_id: CLASS, p_date: date, p_records: roster(date, marks) });

const record = async (student, date) => (await get('teacherA',
  `attendance?class_id=eq.${CLASS}&student_id=eq.${student}&class_date=eq.${date}&select=*`))[0];

// 某學生某天的點名通知，舊到新
async function notices(student, date) {
  const row = await record(student, date);
  if (!row) return [];
  const changes = await get('desk', `attendance_changes?attendance_id=eq.${row.id}&select=id`);
  return get('desk', `notifications?attendance_change_id=in.(${changes.map((c) => c.id)})&order=created_at&select=*,deliveries(status)`);
}

const leaveOf = async (id) => (await get('desk', `leave_requests?id=eq.${id}&select=*`))[0];
const noticeOf = async (id) => (await get('desk', `notifications?id=eq.${id}&select=*`))[0];
const advance = (who, student, date, extra = {}) =>
  rpc(who, 'request_leave', { p_class_id: CLASS, p_student_id: student, p_date: date, p_reason: '生病', ...extra });

async function cleanup() {
  const rows = await get('service', `attendance?class_id=${CLASSES}&select=id`);
  const changes = rows.length
    ? await get('service', `attendance_changes?attendance_id=in.(${rows.map((r) => r.id)})&select=id`) : [];
  const leaves = await get('service', `leave_requests?class_id=${CLASSES}&select=id`);
  if (changes.length) await del(`notifications?attendance_change_id=in.(${changes.map((c) => c.id)})`);
  if (leaves.length) await del(`notifications?leave_request_id=in.(${leaves.map((l) => l.id)})`);
  await del(`leave_requests?class_id=${CLASSES}`);
  if (changes.length) await del(`attendance_changes?id=in.(${changes.map((c) => c.id)})`);
  await del(`attendance?class_id=${CLASSES}`);
  await del(`enrollments?class_id=${CLASSES}`);
  await del(`students?id=in.(${KID})`);
  await del(`classes?id=${CLASSES}`);
}

before(async () => {
  await loginAll();
  await cleanup(); // 上次中途中斷時留下的臨時資料
  unreadBefore = (await get('service', 'notifications?read_at=is.null&select=id')).map((n) => n.id);

  const lesson = { teacher_id: TEACHER_A, room: '測試', start_time: '09:00', end_time: '10:00' };
  await post('classes', [
    { ...lesson, id: CLASS, name: '函式測試班', is_active: true },
    { ...lesson, id: STOPPED, name: '函式測試停用班', is_active: false },
  ]);
  // 上課日：除了「後天」以外的每一天，用來測非上課日
  const offDay = new Date(`${taipeiDate(2)}T00:00:00Z`).getUTCDay() || 7;
  await post('class_weekdays', [1, 2, 3, 4, 5, 6, 7].filter((d) => d !== offDay)
    .map((weekday) => ({ class_id: CLASS, weekday })));
  await post('students', KID.map((id, i) => ({
    id, name: `測試生${i + 1}`, grade: '國一',
    guardian_id: [GUARDIAN_A, GUARDIAN_B][i] ?? GUARDIAN_OTHER,
    enrolled_date: id === NEWCOMER ? today : taipeiDate(-30),
  })));
  await post('enrollments', KID.map((id) => ({
    class_id: CLASS, student_id: id, joined_on: id === NEWCOMER ? today : taipeiDate(-30),
  })));
});

after(async () => {
  await cleanup();
  if (unreadBefore.length) {
    await ok(api('service', 'PATCH', `/rest/v1/notifications?id=in.(${unreadBefore})`, { read_at: null }));
  }
});

describe('未登入', () => {
  test('6 個函式全部被拒絕', async () => {
    const calls = {
      submit_attendance: { p_class_id: CLASS, p_date: today, p_records: [] },
      mark_notifications_read: {},
      acknowledge_notification: { p_notification_id: CLASS },
      request_leave: { p_reason: '生病' },
      cancel_leave: { p_leave_id: CLASS },
      review_leave: { p_leave_id: CLASS, p_approve: true },
    };
    for (const [name, args] of Object.entries(calls)) {
      assert.equal((await rpc('anon', name, args)).status, 401, name);
    }
  });
});

describe('submit_attendance 送出點名', () => {
  test('整班寫入、只通知非出席者，15 人約 3 秒內', async () => {
    const started = Date.now();
    const result = await ok(submit(today, { [CHILD_A]: 'absent', [CHILD_B]: 'late' }));
    assert.ok(Date.now() - started < 3000);
    assert.deepEqual(result, { created: 15, changed: 0, notified: 2 });

    const [absent] = await notices(CHILD_A, today);
    assert.equal(absent.type, 'absent');
    assert.match(absent.content, /^【點名系統】測試生1 \d\d\/\d\d 函式測試班：缺席，請回覆是否請假。$/);
    assert.deepEqual(absent.deliveries, [{ status: 'skipped' }]);
    assert.equal((await notices(CHILD_B, today))[0].type, 'late');
  });

  test('原樣再送一次：沒有新紀錄、歷程與通知', async () => {
    const result = await ok(submit(today, { [CHILD_A]: 'absent', [CHILD_B]: 'late' }));
    assert.deepEqual(result, { created: 0, changed: 0, notified: 0 });
    assert.equal((await notices(CHILD_A, today)).length, 1);
  });

  test('改回出席發更正通知，歷程保留舊狀態', async () => {
    const result = await ok(submit(today, { [CHILD_A]: 'absent' }));
    assert.deepEqual(result, { created: 0, changed: 1, notified: 1 });
    assert.deepEqual((await notices(CHILD_B, today)).map((n) => n.type), ['late', 'correction']);
    const row = await record(CHILD_B, today);
    assert.ok(row.modified_at);
    const history = await get('desk',
      `attendance_changes?attendance_id=eq.${row.id}&order=changed_at&select=old_status,new_status,source`);
    assert.deepEqual(history.map((h) => [h.old_status, h.new_status]), [[null, 'late'], ['late', 'present']]);
  });

  test('已綁定 LINE 的家長記為待發送', async () => {
    await post('line_links', { guardian_id: GUARDIAN_B, line_user_id: 'functions-test' });
    try {
      await ok(submit(today, { [CHILD_A]: 'absent', [CHILD_B]: 'leave' }));
      const last = (await notices(CHILD_B, today)).at(-1);
      assert.equal(last.type, 'leave_confirm');
      assert.deepEqual(last.deliveries, [{ status: 'pending' }]);
    } finally {
      await del(`line_links?guardian_id=eq.${GUARDIAN_B}`);
    }
  });

  test('別人的班、非老師被拒絕', async () => {
    for (const who of ['teacherB', 'desk', 'guardianA']) {
      await rejected(submit(today, {}, who), 403);
    }
  });

  test('未來日期、停用班級、名單不符、狀態錯誤被拒絕，且整筆不寫入', async () => {
    await rejected(submit(tomorrow), 400, /未來/);
    await rejected(rpc('teacherA', 'submit_attendance',
      { p_class_id: STOPPED, p_date: today, p_records: roster(today) }), 400, /停用/);

    const call = (records) => rpc('teacherA', 'submit_attendance',
      { p_class_id: CLASS, p_date: twoDaysAgo, p_records: records });
    const full = roster(twoDaysAgo);
    await rejected(call(full.slice(1)), 400, /不一致/);
    await rejected(call([...full, full[0]]), 400, /不一致/);
    await rejected(call([...full, { student_id: NEWCOMER, status: 'present' }]), 400, /不一致/);
    await rejected(call([{ ...full[0], status: 'unknown' }, ...full.slice(1)]), 400, /狀態/);
    await rejected(call([]), 400, /空的/);
    assert.deepEqual(await get('teacherA', `attendance?class_id=eq.${CLASS}&class_date=eq.${twoDaysAgo}&select=id`), []);
  });
});

describe('通知：已讀與已知悉', () => {
  test('mark_notifications_read 只標記自己的', async () => {
    const [mine] = await notices(CHILD_A, today);
    const theirs = (await notices(CHILD_B, today))[0];
    assert.equal(mine.read_at, null);
    assert.ok(await ok(rpc('guardianA', 'mark_notifications_read')) >= 1);
    assert.ok((await noticeOf(mine.id)).read_at);
    assert.equal((await noticeOf(theirs.id)).read_at, null);
    assert.equal(await ok(rpc('guardianA', 'mark_notifications_read')), 0);
    for (const who of ['teacherA', 'desk']) await rejected(rpc(who, 'mark_notifications_read'), 403);
  });

  test('acknowledge_notification：本人一次，別人與重複被拒絕', async () => {
    const [mine] = await notices(CHILD_A, today);
    const args = { p_notification_id: mine.id };
    for (const who of ['guardianB', 'teacherA', 'desk']) {
      await rejected(rpc(who, 'acknowledge_notification', args), 403);
    }
    await ok(rpc('guardianA', 'acknowledge_notification', args));
    assert.equal((await noticeOf(mine.id)).reply_kind, 'acknowledged');
    await rejected(rpc('guardianA', 'acknowledge_notification', args), 400, /已經回覆/);
  });
});

describe('請假：申請、取消、審核', () => {
  let fromNotice;
  let leaveId;

  test('按過已知悉後仍可從缺席通知請假', async () => {
    [fromNotice] = await notices(CHILD_A, today);
    const args = { p_notification_id: fromNotice.id, p_reason: '生病' };
    await rejected(rpc('guardianB', 'request_leave', args), 403);
    await rejected(rpc('teacherA', 'request_leave', args), 403);
    leaveId = await ok(rpc('guardianA', 'request_leave', args));

    const leave = await leaveOf(leaveId);
    assert.deepEqual([leave.status, leave.source, leave.class_date], ['pending', 'reply', today]);
    assert.equal((await noticeOf(fromNotice.id)).reply_kind, 'leave');
    await rejected(rpc('guardianA', 'request_leave', args), 400, /已經提出/);
  });

  test('cancel_leave：只能本人取消待審核，通知變回未回覆', async () => {
    await rejected(rpc('guardianB', 'cancel_leave', { p_leave_id: leaveId }), 403);
    await rejected(rpc('desk', 'cancel_leave', { p_leave_id: leaveId }), 403);
    await ok(rpc('guardianA', 'cancel_leave', { p_leave_id: leaveId }));

    assert.equal((await leaveOf(leaveId)).status, 'cancelled');
    const note = await noticeOf(fromNotice.id);
    assert.ok(note.read_at);
    assert.deepEqual([note.reply_kind, note.replied_at], [null, null]);
    await rejected(rpc('guardianA', 'cancel_leave', { p_leave_id: leaveId }), 400, /待審核/);
  });

  test('review_leave 核准：缺席改請假、寫歷程、通知家長，老師看得到', async () => {
    leaveId = await ok(rpc('guardianA', 'request_leave', { p_notification_id: fromNotice.id, p_detail: '發燒' }));
    const args = { p_leave_id: leaveId, p_approve: true };
    for (const who of ['teacherA', 'guardianA']) await rejected(rpc(who, 'review_leave', args), 403);
    await ok(rpc('desk', 'review_leave', args));

    const row = await record(CHILD_A, today);
    assert.equal(row.status, 'leave');
    const history = await get('desk', `attendance_changes?attendance_id=eq.${row.id}&source=eq.leave_approval&select=old_status,new_status`);
    assert.deepEqual(history, [{ old_status: 'absent', new_status: 'leave' }]);
    const result = await get('guardianA', `notifications?leave_request_id=eq.${leaveId}&select=type`);
    assert.deepEqual(result, [{ type: 'leave_approved' }]);
    await rejected(rpc('desk', 'review_leave', args), 400, /已核准/);
    await rejected(rpc('guardianA', 'cancel_leave', { p_leave_id: leaveId }), 400, /待審核/);
  });

  test('核准後老師改回出席：發更正通知', async () => {
    await ok(submit(today, { [CHILD_B]: 'leave' }));
    assert.equal((await notices(CHILD_A, today)).at(-1).type, 'correction');
  });

  test('缺席紀錄已改掉的舊通知不能請假', async () => {
    await ok(submit(yesterday, { [CHILD_B]: 'absent' }));
    const [stale] = await notices(CHILD_B, yesterday);
    await ok(submit(yesterday, { [CHILD_B]: 'late' }));
    const args = { p_notification_id: stale.id, p_reason: '生病' };
    await rejected(rpc('guardianB', 'request_leave', args), 400, /不是缺席/);
    const late = (await notices(CHILD_B, yesterday)).at(-1);
    await rejected(rpc('guardianB', 'request_leave', { ...args, p_notification_id: late.id }), 400, /缺席通知/);
  });

  test('事前申請：日期、班級、孩子、原因、重複', async () => {
    await rejected(advance('guardianA', CHILD_A, yesterday), 400, /今天以後/);
    await rejected(advance('guardianA', CHILD_A, taipeiDate(2)), 400, /上課日/);
    await rejected(advance('guardianA', CHILD_B, tomorrow), 403);
    await rejected(advance('guardianA', CHILD_A, tomorrow, { p_class_id: STOPPED }), 400, /不在這個班/);
    await rejected(advance('guardianA', CHILD_A, tomorrow, { p_reason: null, p_detail: '  ' }), 400, /原因/);
    await rejected(advance('guardianA', CHILD_A, tomorrow, { p_reason: '睡過頭' }), 400, /原因/);

    leaveId = await ok(advance('guardianA', CHILD_A, tomorrow));
    assert.equal((await leaveOf(leaveId)).source, 'advance');
    await rejected(advance('guardianA', CHILD_A, tomorrow), 400, /已經有/);
  });

  test('review_leave 退回：要填理由、紀錄不變、通知家長', async () => {
    await rejected(rpc('desk', 'review_leave', { p_leave_id: leaveId, p_approve: false, p_note: ' ' }), 400, /理由/);
    await ok(rpc('desk', 'review_leave', { p_leave_id: leaveId, p_approve: false, p_note: '請先聯絡櫃台' }));
    assert.equal((await leaveOf(leaveId)).status, 'rejected');
    const [note] = await get('guardianA', `notifications?leave_request_id=eq.${leaveId}&select=type,content`);
    assert.equal(note.type, 'leave_rejected');
    assert.match(note.content, /請先聯絡櫃台/);
  });

  test('事前核准的請假，老師點「請假」不重複通知（BR-17）', async () => {
    await ok(submit(today)); // 全部改回出席
    const id = await ok(advance('guardianB', CHILD_B, today));
    await ok(rpc('desk', 'review_leave', { p_leave_id: id, p_approve: true }));
    assert.equal((await record(CHILD_B, today)).status, 'present'); // 只有「缺席」才會被改
    const count = (await notices(CHILD_B, today)).length;
    await ok(submit(today, { [CHILD_B]: 'leave' }));
    assert.equal((await record(CHILD_B, today)).status, 'leave');
    assert.equal((await notices(CHILD_B, today)).length, count);
  });
});
