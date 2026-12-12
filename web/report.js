// 儀表板與月報表的計算。不碰畫面、不碰資料庫，方便測試。
// 傳入的班級與紀錄，已經由資料庫權限過濾過（老師只拿得到自己班的）。
import { absentStreak, addDays, tally, today, weekly } from './stats.js';

const byName = (a, b) => a.localeCompare(b, 'zh-Hant');
const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

export const monthOf = (date) => date.slice(0, 7);
export const monthText = (month) =>
  (month === 'all' ? '全部月份' : `${month.slice(0, 4)} 年 ${Number(month.slice(5))} 月`);

// 有紀錄的月份（新的在前）
export const monthsOf = (records) => [...new Set(records.map((r) => monthOf(r.class_date)))].sort().reverse();

// 預設月份：本月有紀錄就本月，否則最近有紀錄的月份
export function defaultMonth(records, now = today()) {
  const months = monthsOf(records);
  return months.includes(monthOf(now)) ? monthOf(now) : (months[0] ?? monthOf(now));
}

// 週的日期範圍。看某個月時，跨月的週只顯示（也只計算）當月的天數
export function rangeText(week, month = 'all') {
  let first = week;
  let last = addDays(week, 6);
  if (month !== 'all') {
    while (monthOf(first) < month) first = addDays(first, 1);
    while (monthOf(last) > month) last = addDays(last, -1);
  }
  return first === last ? shortDate(first) : `${shortDate(first)}–${shortDate(last)}`;
}

// 通知屬於哪一班、哪位學生、哪一天：看它是由出缺席紀錄還是請假單產生的
export const noticeLesson = (notice) => notice.attendance_changes?.attendance ?? notice.leave_requests ?? null;

// 一次算出儀表板要的所有數字
// month：'YYYY-MM' 或 'all'；classId：班級編號或 'all'
export function buildReport({ classes, records, notices }, { month, classId = 'all' }) {
  const picked = classes.filter((c) => classId === 'all' || c.id === classId);
  const classOf = new Map(picked.map((c) => [c.id, c]));
  const students = new Map(classes.flatMap((c) => c.enrollments).filter((e) => e.students)
    .map((e) => [e.students.id, e.students]));
  const inMonth = (date) => month === 'all' || monthOf(date) === month;
  const mine = records.filter((r) => classOf.has(r.class_id));
  // 停用的學生與班級，過去的紀錄照樣計入
  const scoped = mine.filter((r) => inMonth(r.class_date));

  const group = (list, key) => {
    const groups = new Map();
    for (const item of list) {
      const k = key(item);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(item);
    }
    return groups;
  };

  // 每週：選「全部月份」時只列最近 6 週
  let weeks = weekly(scoped);
  if (month === 'all') weeks = weeks.slice(0, 6);
  weeks = weeks.reverse().map((w) => ({ ...w, range: rangeText(w.week, month) }));

  const byClass = [...group(scoped, (r) => r.class_id)]
    .map(([id, list]) => ({ lesson: classOf.get(id), count: tally(list) }))
    .sort((a, b) => byName(a.lesson.name, b.lesson.name));

  const people = [...group(scoped, (r) => r.student_id)]
    .map(([id, list]) => ({ student: students.get(id), count: tally(list) }))
    .sort((a, b) => a.count.rate - b.count.rate || byName(a.student.name, b.student.name));

  // 連續缺席看目前狀態（不受月份影響），只提醒在學、在班、班級未停用的學生
  const history = group(mine, (r) => `${r.class_id}|${r.student_id}`);
  const alerts = [];
  for (const lesson of picked) {
    if (!lesson.is_active) continue;
    for (const e of lesson.enrollments) {
      if (!e.students?.is_active || e.left_on) continue;
      const list = history.get(`${lesson.id}|${e.students.id}`) ?? [];
      const streak = absentStreak(list);
      if (streak < 2) continue;
      const last = list.map((r) => r.class_date).sort().at(-1);
      alerts.push({
        student: e.students,
        lesson,
        streak,
        last,
        notices: notices.filter((n) => {
          const at = noticeLesson(n);
          return at?.class_id === lesson.id && at.student_id === e.students.id && at.class_date === last;
        }),
      });
    }
  }
  alerts.sort((a, b) => b.streak - a.streak || byName(a.student.name, b.student.name));

  // 最近通知追蹤：新的在前
  const recent = notices
    .map((notice) => ({ notice, at: noticeLesson(notice) }))
    .filter(({ at }) => at && classOf.has(at.class_id) && inMonth(at.class_date))
    .sort((a, b) => b.notice.created_at.localeCompare(a.notice.created_at))
    .slice(0, 8)
    .map(({ notice, at }) => ({ notice, lesson: classOf.get(at.class_id), student: students.get(at.student_id) }));

  // LINE 發送失敗的通知：要能重送，所以不受月份與班級篩選影響
  const anyClass = new Map(classes.map((c) => [c.id, c]));
  const failed = notices
    .map((notice) => ({
      notice, at: noticeLesson(notice), delivery: notice.deliveries?.find((d) => d.status === 'failed'),
    }))
    .filter(({ at, delivery }) => delivery && at && anyClass.has(at.class_id))
    .sort((a, b) => b.notice.created_at.localeCompare(a.notice.created_at))
    .map(({ notice, at, delivery }) => ({
      notice, delivery, lesson: anyClass.get(at.class_id), student: students.get(at.student_id),
    }));

  // 月報表：每個班的每位學生一列
  const rows = [...group(scoped, (r) => `${r.class_id}|${r.student_id}`).values()]
    .map((list) => ({
      lesson: classOf.get(list[0].class_id),
      student: students.get(list[0].student_id),
      count: tally(list),
    }))
    .sort((a, b) => byName(a.lesson.name, b.lesson.name) || byName(a.student.name, b.student.name));

  return { total: tally(scoped), weeks, byClass, people, alerts, recent, failed, rows };
}

// 一格 CSV。開頭是 = + - @ 的文字，Excel 會當公式執行，前面加單引號擋掉
function cell(value) {
  const text = String(value);
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

// 開頭加 UTF-8 BOM，Excel 開啟中文才不會亂碼
export function monthlyCSV(rows, month) {
  const table = [
    ['月份', '班級', '學生', '年級', '出席', '缺席', '請假', '遲到', '應到', '出席率'],
    ...rows.map(({ lesson, student, count }) => [monthText(month), lesson.name, student.name, student.grade,
      count.present, count.absent, count.leave, count.late, count.total, `${Math.round(count.rate * 100)}%`]),
  ];
  return `﻿${table.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
