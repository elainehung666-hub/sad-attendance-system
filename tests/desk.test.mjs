// 櫃台維護函式測試。
// 只新增名稱以「測試櫃台」開頭的班級、學生、家長，測完刪除，不動到其他資料。
import assert from 'node:assert/strict';
import { after, before, describe, test } from 'node:test';
import { api, loginAll, rpc, taipeiDate } from '../scripts/client.mjs';

const TEACHER_A = '00000001-0000-4000-8000-000000000001';
const MARK = '測試櫃台';
const PREFIX = encodeURIComponent(`${MARK}*`);
const today = taipeiDate();
const yesterday = taipeiDate(-1);

async function ok(promise) {
  const { status, data, ok: success } = await promise;
  assert.ok(success, `應該成功，實際 ${status} ${JSON.stringify(data)}`);
  return data;
}

async function rejected(promise, message, status = 400) {
  const result = await promise;
  assert.equal(result.status, status, JSON.stringify(result.data));
  assert.match(result.data.message, message);
}

const get = (who, query) => ok(api(who, 'GET', `/rest/v1/${query}`));
const del = (query) => ok(api('service', 'DELETE', `/rest/v1/${query}`));

async function cleanup() {
  const students = (await get('service', `students?name=like.${PREFIX}&select=id`)).map((s) => s.id);
  const classes = (await get('service', `classes?name=like.${PREFIX}&select=id`)).map((c) => c.id);
  if (classes.length) {
    const rows = await get('service', `attendance?class_id=in.(${classes})&select=id`);
    if (rows.length) {
      const ids = rows.map((r) => r.id);
      const changes = await get('service', `attendance_changes?attendance_id=in.(${ids})&select=id`);
      await del(`notifications?attendance_change_id=in.(${changes.map((c) => c.id)})`);
      await del(`attendance_changes?attendance_id=in.(${ids})`);
      await del(`attendance?id=in.(${ids})`);
    }
    await del(`enrollments?class_id=in.(${classes})`);
  }
  if (students.length) await del(`students?id=in.(${students})`);
  if (classes.length) await del(`classes?id=in.(${classes})`);
  await del(`guardians?name=like.${PREFIX}`);
}

const classArgs = (extra = {}) => ({
  p_name: `${MARK}班`, p_teacher_id: TEACHER_A, p_room: '303 教室',
  p_start: '18:30', p_end: '20:30', p_weekdays: [1, 3], ...extra,
});
const studentArgs = (classIds, extra = {}) => ({
  p_name: `${MARK}生`, p_grade: '國一', p_class_ids: classIds,
  p_guardian_name: `${MARK}家長`, p_relation: '母', p_phone: '0911-111-111', p_contact_pref: 'web', ...extra,
});

let classId;
let secondId;
let studentId;
let guardianId;

const student = async () => (await get('desk', `students?id=eq.${studentId}&select=*`))[0];
const enrollment = async (cls) => (await get('desk',
  `enrollments?class_id=eq.${cls}&student_id=eq.${studentId}&select=joined_on,left_on`))[0];
const submit = (cls, ids) => rpc('teacherA', 'submit_attendance', {
  p_class_id: cls, p_date: today, p_records: ids.map((id) => ({ student_id: id, status: 'present' })),
});
const update = (classIds, extra = {}) => rpc('desk', 'update_student',
  { p_student_id: studentId, p_guardian_id: guardianId, ...studentArgs(classIds), ...extra });

before(async () => {
  await loginAll();
  await cleanup();
});
after(cleanup);

describe('櫃台維護函式', () => {
  test('只有櫃台能用', async () => {
    for (const who of ['teacherA', 'guardianA']) {
      await rejected(rpc(who, 'create_class', classArgs()), /只有櫃台/, 403);
      await rejected(rpc(who, 'create_student_with_guardian', studentArgs([])), /只有櫃台/, 403);
    }
    assert.equal((await rpc('anon', 'create_class', classArgs())).ok, false);
  });

  test('新增班級，不合格的欄位會說明原因', async () => {
    classId = await ok(rpc('desk', 'create_class', classArgs()));
    await rejected(rpc('desk', 'create_class', classArgs()), /已經有/);
    await rejected(rpc('desk', 'create_class', classArgs({ p_name: `${MARK}二班`, p_weekdays: [] })), /上課日/);
    await rejected(rpc('desk', 'create_class', classArgs({ p_name: `${MARK}二班`, p_end: '18:00' })), /晚於/);
    await rejected(rpc('desk', 'create_class', classArgs({ p_name: '  ' })), /班級名稱/);
    secondId = await ok(rpc('desk', 'create_class', classArgs({ p_name: `${MARK}二班` })));
  });

  test('新增學生連同家長，老師當天點得到名', async () => {
    await rejected(rpc('desk', 'create_student_with_guardian', studentArgs([classId], { p_phone: '123' })), /電話/);
    await rejected(rpc('desk', 'create_student_with_guardian', studentArgs([])), /班級/);
    assert.equal((await get('desk', `guardians?name=like.${PREFIX}&select=id`)).length, 0, '失敗時不能留下家長');

    studentId = await ok(rpc('desk', 'create_student_with_guardian', studentArgs([classId])));
    guardianId = (await student()).guardian_id;
    assert.deepEqual(await enrollment(classId), { joined_on: today, left_on: null });
    await ok(submit(classId, [studentId]));
  });

  test('可以選現有家長', async () => {
    const sibling = await ok(rpc('desk', 'create_student_with_guardian',
      { p_name: `${MARK}弟`, p_grade: '國一', p_class_ids: [secondId], p_guardian_id: guardianId }));
    const [row] = await get('desk', `students?id=eq.${sibling}&select=guardian_id`);
    assert.equal(row.guardian_id, guardianId);
    assert.equal((await get('desk', `guardians?name=like.${PREFIX}&select=id`)).length, 1);
  });

  test('同一位學生或家長不能建立兩次', async () => {
    // 再建一次同姓名同電話的家長
    await rejected(rpc('desk', 'create_student_with_guardian', studentArgs([classId])), /同電話的家長/);
    // 選現有家長、同姓名的孩子
    const again = { p_name: `${MARK}生`, p_grade: '國二', p_class_ids: [classId], p_guardian_id: guardianId };
    await rejected(rpc('desk', 'create_student_with_guardian', again), /已經建立過/);
    // 停用後也不能重建，要用重新啟用
    await ok(rpc('desk', 'set_student_active', { p_student_id: studentId, p_active: false }));
    await rejected(rpc('desk', 'create_student_with_guardian', again), /已經建立過/);
    await ok(rpc('desk', 'set_student_active', { p_student_id: studentId, p_active: true }));
    assert.equal((await get('desk', `students?name=eq.${encodeURIComponent(`${MARK}生`)}&select=id`)).length, 1);
  });

  test('退班從今天起生效，加回來沿用原本入班日', async () => {
    await ok(update([secondId]));
    assert.deepEqual(await enrollment(classId), { joined_on: today, left_on: yesterday });
    await rejected(submit(classId, [studentId]), /名單/);
    await ok(update([classId, secondId]));
    assert.deepEqual(await enrollment(classId), { joined_on: today, left_on: null });
    await rejected(update([]), /至少要選一個班級/);
  });

  test('修改家長資料、換成另一位現有家長', async () => {
    await ok(update([classId], { p_phone: '0922-222-222' }));
    const [mine] = await get('desk', `guardians?id=eq.${guardianId}&select=phone`);
    assert.equal(mine.phone, '0922-222-222');

    const other = await ok(api('service', 'POST', '/rest/v1/guardians',
      { name: `${MARK}乙`, relation: '父', phone: '0933-333-333' }));
    await ok(update([classId], { p_guardian_id: other[0].id, p_guardian_name: `${MARK}乙`, p_relation: '父' }));
    assert.equal((await student()).guardian_id, other[0].id);
    await ok(update([classId]));
  });

  test('停用與重新啟用學生', async () => {
    await ok(rpc('desk', 'set_student_active', { p_student_id: studentId, p_active: false }));
    assert.equal((await student()).is_active, false);
    await rejected(submit(classId, [studentId]), /名單/);
    await ok(rpc('desk', 'set_student_active', { p_student_id: studentId, p_active: true }));
    await ok(submit(classId, [studentId]));
  });

  test('修改、停用與重新啟用班級', async () => {
    await ok(rpc('desk', 'update_class', { p_class_id: classId, ...classArgs({ p_room: '404 教室', p_weekdays: [5] }) }));
    const [row] = await get('desk', `classes?id=eq.${classId}&select=room,class_weekdays(weekday)`);
    assert.deepEqual(row, { room: '404 教室', class_weekdays: [{ weekday: 5 }] });

    await ok(rpc('desk', 'set_class_active', { p_class_id: classId, p_active: false }));
    await rejected(submit(classId, [studentId]), /已停用/);
    await rejected(update([classId]), /已停用/);
    await ok(rpc('desk', 'set_class_active', { p_class_id: classId, p_active: true }));
    await ok(submit(classId, [studentId]));
  });

  test('刪除：要先停用；有紀錄的保留紀錄，沒有紀錄的真的刪掉', async () => {
    await rejected(rpc('desk', 'delete_student', { p_student_id: studentId }), /先停用/);
    await rejected(rpc('teacherA', 'delete_student', { p_student_id: studentId }), /只有櫃台/, 403);

    // 沒有任何紀錄：學生和沒有其他孩子的家長一起刪掉
    const args = studentArgs([secondId], { p_name: `${MARK}空`, p_guardian_name: `${MARK}空家長`, p_phone: '0944-444-444' });
    const empty = await ok(rpc('desk', 'create_student_with_guardian', args));
    await ok(rpc('desk', 'set_student_active', { p_student_id: empty, p_active: false }));
    assert.equal(await ok(rpc('desk', 'delete_student', { p_student_id: empty })), 'removed');
    assert.equal((await get('desk', `students?id=eq.${empty}&select=id`)).length, 0);
    assert.equal((await get('desk', `guardians?name=eq.${encodeURIComponent(`${MARK}空家長`)}&select=id`)).length, 0);

    // 空的班級也是真的刪掉
    const blank = await ok(rpc('desk', 'create_class', classArgs({ p_name: `${MARK}空班` })));
    await ok(rpc('desk', 'set_class_active', { p_class_id: blank, p_active: false }));
    assert.equal(await ok(rpc('desk', 'delete_class', { p_class_id: blank })), 'removed');

    // 有點名紀錄：只做標記，紀錄還在
    await ok(rpc('desk', 'set_student_active', { p_student_id: studentId, p_active: false }));
    assert.equal(await ok(rpc('desk', 'delete_student', { p_student_id: studentId })), 'hidden');
    assert.equal((await student()).is_deleted, true);
    assert.ok((await get('desk', `attendance?student_id=eq.${studentId}&select=id`)).length > 0);
    assert.equal((await rpc('desk', 'set_student_active', { p_student_id: studentId, p_active: true })).ok, false);

    await ok(rpc('desk', 'set_class_active', { p_class_id: classId, p_active: false }));
    assert.equal(await ok(rpc('desk', 'delete_class', { p_class_id: classId })), 'hidden');
    // 名稱可以重新使用
    await ok(rpc('desk', 'create_class', classArgs()));
  });
});
