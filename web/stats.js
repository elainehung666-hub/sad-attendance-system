// 日期與出缺席的計算。不碰畫面、不碰資料庫，方便測試。
// 日期一律用 'YYYY-MM-DD' 字串；「今天」以台北時間為準。

export const STATUSES = ['present', 'absent', 'leave', 'late'];
export const STATUS_TEXT = { present: '出席', absent: '缺席', leave: '請假', late: '遲到' };
export const LEAVE_TEXT = { pending: '待審核', approved: '已核准', rejected: '已退回', cancelled: '已取消' };
export const CONTACT_TEXT = { line: 'LINE', sms: '簡訊', web: '站內' };
const WEEKDAY = '一二三四五六日';

export const today = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Taipei' }).format(now);

const utc = (date) => new Date(`${date}T00:00:00Z`);

export function addDays(date, days) {
  const result = utc(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

// 1 = 週一 … 7 = 週日（和資料庫的 class_weekdays 相同）
export const weekday = (date) => utc(date).getUTCDay() || 7;
export const weekdaysText = (list) => [...list].sort((a, b) => a - b).map((d) => WEEKDAY[d - 1]).join('、');

const shortDate = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
export const dateText = (date, now = today()) =>
  (date === now ? `今天（${shortDate(date)}）` : `${shortDate(date)}（${WEEKDAY[weekday(date) - 1]}）`);

// 資料庫的時間戳 → 台北時間「12/11 18:30」
export const timeText = (iso) => new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
}).format(new Date(iso));

// 一週為週一至週日（BR-09）
export const weekStart = (date) => addDays(date, 1 - weekday(date));
export const weekText = (start) => `${shortDate(start)}–${shortDate(addDays(start, 6))}`;

// 從指定日期（含）起第一個上課日；沒有上課日就回傳原日期
export function nextClassDay(weekdays, from = today()) {
  for (let i = 0; i < 7; i += 1) {
    const date = addDays(from, i);
    if (weekdays.includes(weekday(date))) return date;
  }
  return from;
}

// 出席率 =（出席＋遲到）÷ 應到堂數；請假計入應到、不計入出席（BR-06）
export function tally(records) {
  const count = { present: 0, absent: 0, leave: 0, late: 0, total: records.length };
  for (const r of records) count[r.status] += 1;
  count.rate = count.total ? (count.present + count.late) / count.total : null;
  return count;
}

export const percent = (rate) => (rate === null ? '—' : `${Math.round(rate * 100)}%`);

// 連續缺席：從最近一堂往回只累計「缺席」（BR-07）。records 為同一學生同一班。
export function absentStreak(records) {
  const sorted = [...records].sort((a, b) => b.class_date.localeCompare(a.class_date));
  const end = sorted.findIndex((r) => r.status !== 'absent');
  return end === -1 ? sorted.length : end;
}

// 依週分組，新的在前：[{ week, count }]
export function weekly(records) {
  const groups = new Map();
  for (const r of records) {
    const week = weekStart(r.class_date);
    if (!groups.has(week)) groups.set(week, []);
    groups.get(week).push(r);
  }
  return [...groups.keys()].sort().reverse().map((week) => ({ week, count: tally(groups.get(week)) }));
}

// 某一天的班級名單：在學、當天已入班且還沒退班（BR-13）。依姓名排序。
export const rosterOn = (enrollments, date) => enrollments
  .filter((e) => e.students?.is_active && e.joined_on <= date && (!e.left_on || e.left_on >= date))
  .map((e) => e.students)
  .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
