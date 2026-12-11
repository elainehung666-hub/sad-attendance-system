// 畫面查詢測試：用網頁實際的 web/data.js，確認每個角色查得到畫面需要的資料。
// 只讀不寫。執行前先 npm run db:reset。
import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import { ACCOUNTS, env } from '../scripts/accounts.mjs';
import { createApi } from '../web/api.js';
import {
  loadAttendance, loadClasses, loadContacts, loadLeaveQueue, loadLeaves, loadNotices, loadRollCall, loadStats,
  unreadCount,
} from '../web/data.js';
import { buildReport, noticeLesson } from '../web/report.js';
import { addDays, today } from '../web/stats.js';

const clients = {};
before(async () => {
  for (const account of ACCOUNTS) {
    const data = new Map();
    const storage = { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v), removeItem: (k) => data.delete(k) };
    clients[account.key] = createApi({ url: env('SUPABASE_URL'), anonKey: env('SUPABASE_ANON_KEY'), storage });
    await clients[account.key].login(account.email, env(account.passwordEnv));
  }
});

describe('畫面查詢', () => {
  test('老師：名單、家長稱呼（無電話）、點名資料', async () => {
    const [first] = await loadClasses(clients.teacherA);
    const contacts = await loadContacts(clients.teacherA, first.id);
    assert.ok(contacts.length);
    assert.ok(contacts.every((c) => !('phone' in c)));

    let found = false;
    for (let i = 1; i <= 7 && !found; i += 1) {
      const { history, records, leaves } = await loadRollCall(clients.teacherA, first.id, addDays(today(), -i));
      assert.ok(history.length);
      assert.ok(Array.isArray(leaves));
      found = records.length > 0 && records.every((r) => Array.isArray(r.attendance_changes));
    }
    assert.ok(found, '過去一週應該有點名紀錄');
  });

  test('家長：紀錄、通知、請假只有自己的', async () => {
    const mine = await loadAttendance(clients.guardianA);
    assert.equal(new Set(mine.map((r) => r.student_id)).size, 1);
    assert.ok(Array.isArray(await loadNotices(clients.guardianA)));
    assert.ok(Array.isArray(await loadLeaves(clients.guardianA)));
    assert.equal(typeof await unreadCount(clients.guardianA), 'number');
  });

  test('櫃台：請假清單查得到學生、班級與家長稱呼', async () => {
    const { pending, done } = await loadLeaveQueue(clients.desk);
    for (const item of [...pending, ...done]) {
      assert.ok(item.enrollments.students.name && item.enrollments.students.guardians.name);
      assert.ok(item.enrollments.classes.name);
    }
  });

  test('儀表板：櫃台看全校，老師只有自己的班', async () => {
    const all = await loadStats(clients.desk);
    const mine = await loadStats(clients.teacherA);
    assert.equal(mine.classes.length, 2);
    assert.ok(all.classes.length > mine.classes.length);

    const own = new Set(mine.classes.map((c) => c.id));
    assert.ok(mine.records.length && mine.records.every((r) => own.has(r.class_id)));
    assert.ok(mine.notices.length && mine.notices.every((n) => own.has(noticeLesson(n)?.class_id)));

    const report = buildReport(all, { month: 'all' });
    assert.equal(report.total.total, all.records.length);
    assert.ok(report.rows.every((row) => row.lesson && row.student));
    assert.ok(report.recent.every((item) => item.student));
  });

  test('櫃台：班級總覽查得到授課老師', async () => {
    const classes = await loadClasses(clients.desk);
    assert.ok(classes.length && classes.every((c) => c.teachers?.name));
  });

  test('超過 1000 筆會分批讀完', async () => {
    const asked = [];
    const api = createApi({
      url: 'http://local', anonKey: 'x',
      storage: { getItem: () => JSON.stringify({ accessToken: 'x', expiresAt: Date.now() + 3_600_000 }) },
    });
    const real = globalThis.fetch;
    globalThis.fetch = async (url) => {
      asked.push(String(url));
      return new Response(JSON.stringify(Array(asked.length < 3 ? 1000 : 5).fill(0)));
    };
    try {
      assert.equal((await api.getAll('attendance?order=id')).length, 2005);
    } finally {
      globalThis.fetch = real;
    }
    assert.match(asked[2], /limit=1000&offset=2000$/);
  });
});
