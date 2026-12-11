// 示範流程：npm run demo（先 npm run db:reset）。按 Enter 才做下一段。
// 用 .env 的測試密碼登入，畫面不會顯示密碼。
import { createInterface } from 'node:readline/promises';
import { api, loginAll, rpc, taipeiDate } from './client.mjs';

const MATH_A = '00000004-0000-4000-8000-000000000001';
const STATUS = { present: '出席', absent: '缺席', late: '遲到', leave: '請假' };
const LEAVE = { pending: '待審核', approved: '已核准', rejected: '已退回', cancelled: '已取消' };
const today = taipeiDate();

const terminal = process.stdin.isTTY && createInterface({ input: process.stdin, output: process.stdout });
async function step(title) {
  if (terminal) await terminal.question('\n按 Enter 繼續…');
  console.log(`\n===== ${title} =====`);
}

async function ok(promise) {
  const { ok: success, data } = await promise;
  if (!success) throw new Error(`操作失敗：${data?.message ?? JSON.stringify(data)}`);
  return data;
}
const get = (who, query) => ok(api(who, 'GET', `/rest/v1/${query}`));

let names;
const idOf = (name) => Object.keys(names).find((id) => names[id] === name);

// 老師甲看到的今天紀錄：{ 學生 id: 狀態 }
const todayRecords = async () => Object.fromEntries((await get('teacherA',
  `attendance?class_id=eq.${MATH_A}&class_date=eq.${today}&select=student_id,status`))
  .map((r) => [r.student_id, r.status]));

async function submit(marks) {
  const records = Object.keys(names).map((id) => ({ student_id: id, status: marks[id] ?? 'present' }));
  const result = await ok(rpc('teacherA', 'submit_attendance', { p_class_id: MATH_A, p_date: today, p_records: records }));
  console.log(`送出成功：新紀錄 ${result.created} 筆、修改 ${result.changed} 筆、通知 ${result.notified} 位家長`);
}

async function showStatus(...students) {
  const marks = await todayRecords();
  for (const name of students) console.log(`  ${name}：${STATUS[marks[idOf(name)]]}`);
}

let failed = false;
async function mustReject(label, promise) {
  const { ok: success, data } = await promise;
  if (success) failed = true;
  console.log(`  ${label} → ${success ? '【沒有被擋下，這是錯誤！】' : `被拒絕：${data.message}`}`);
}

async function main() {
  await loginAll();
  const enrolled = await get('teacherA',
    `enrollments?class_id=eq.${MATH_A}&left_on=is.null&joined_on=lte.${today}&select=students(id,name)&order=student_id`);
  names = Object.fromEntries(enrolled.map((e) => [e.students.id, e.students.name]));

  if (Object.keys(await todayRecords()).length) {
    console.log('今天的國中數學 A 班已經點過名了。請先執行 npm run db:reset，再跑示範。');
    process.exitCode = 1;
    return;
  }
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  console.log(`示範日期：${today}，班級：國中數學 A 班（${enrolled.length} 人）`);
  if (![1, 3, 5].includes(weekday)) console.log('（提醒：今天不是這個班的上課日，仍可點名。）');

  const marks = { [idOf('陳小安')]: 'absent', [idOf('張小凱')]: 'late' };

  await step('1. 老師甲點名：陳小安缺席、張小凱遲到，其他人出席');
  await submit(marks);
  await showStatus('陳小安', '張小凱');

  await step('2. 老師甲什麼都不改，再送一次');
  await submit(marks);

  await step('3. 家長甲（陳媽媽）打開通知，從缺席通知請假（生病）');
  console.log(`標記已讀 ${await ok(rpc('guardianA', 'mark_notifications_read'))} 則`);
  const [absent] = await get('guardianA', 'notifications?type=eq.absent&order=created_at.desc&limit=1&select=id,content');
  console.log(`通知內容：${absent.content}`);
  const leaveId = await ok(rpc('guardianA', 'request_leave', { p_notification_id: absent.id, p_reason: '生病' }));
  const [note] = await get('guardianA', `notifications?id=eq.${absent.id}&select=read_at,replied_at,reply_text`);
  const [leave] = await get('guardianA', `leave_requests?id=eq.${leaveId}&select=status`);
  console.log(`通知：${note.read_at ? '已讀' : '未讀'}、${note.replied_at ? `已回覆（${note.reply_text}）` : '未回覆'}`);
  console.log(`請假單：${LEAVE[leave.status]}`);

  await step('4. 櫃台核准請假');
  await ok(rpc('desk', 'review_leave', { p_leave_id: leaveId, p_approve: true }));
  console.log('老師甲看到的今天紀錄：');
  await showStatus('陳小安');
  const [result] = await get('guardianA', `notifications?leave_request_id=eq.${leaveId}&select=content`);
  console.log(`家長甲收到：${result.content}`);

  await step('5. 老師甲把張小凱改回出席');
  await submit({ [idOf('陳小安')]: 'leave' });
  const [latest] = await get('teacherA', 'notifications?type=eq.correction&order=created_at.desc&limit=1&select=content');
  console.log(`產生的通知：${latest.content}`);

  await step('6. 故意做不該做的事');
  await mustReject('老師乙點老師甲的班',
    rpc('teacherB', 'submit_attendance', { p_class_id: MATH_A, p_date: today, p_records: [] }));
  await mustReject('老師甲點明天的名',
    rpc('teacherA', 'submit_attendance', { p_class_id: MATH_A, p_date: taipeiDate(1), p_records: [] }));
  const [pending] = await get('guardianA', 'leave_requests?status=eq.pending&limit=1&select=id');
  if (pending) {
    await mustReject('家長乙取消家長甲的請假', rpc('guardianB', 'cancel_leave', { p_leave_id: pending.id }));
  }
  await mustReject('家長甲自己核准請假', rpc('guardianA', 'review_leave', { p_leave_id: leaveId, p_approve: true }));
  await mustReject('未登入就點名',
    rpc('anon', 'submit_attendance', { p_class_id: MATH_A, p_date: today, p_records: [] }));

  console.log(failed ? '\n示範發現問題，請把畫面貼給 Claude。' : '\n示範完成。要還原資料請執行 npm run db:reset');
  if (failed) process.exitCode = 1;
}

try {
  await main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (terminal) terminal.close();
}
