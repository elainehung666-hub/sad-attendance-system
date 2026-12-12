// 儀表板與月報表的計算測試。不需要資料庫。
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  buildReport, defaultMonth, monthText, monthlyCSV, monthsOf, rangeText,
} from '../web/report.js';

const student = (id, extra = {}) => ({ id, name: `學生${id}`, grade: '國一', is_active: true, ...extra });
const lesson = (id, students, extra = {}) => ({
  id, name: `班級${id}`, is_active: true,
  enrollments: students.map((s) => ({ left_on: null, students: s })),
  ...extra,
});
const record = (classId, studentId, date, status) => ({ class_id: classId, student_id: studentId, class_date: date, status });

const a = student('a');
const stopped = student('b', { is_active: false });
const data = {
  classes: [lesson('1', [a, stopped]), lesson('2', [a])],
  records: [
    record('1', 'a', '2026-11-30', 'present'),
    record('1', 'a', '2026-12-02', 'absent'),
    record('1', 'a', '2026-12-04', 'absent'),
    record('1', 'b', '2026-12-02', 'absent'),
    record('1', 'b', '2026-12-04', 'absent'),
    record('2', 'a', '2026-12-03', 'late'),
  ],
  notices: [
    { id: 'n1', type: 'absent', created_at: '2026-12-04T12:00:00Z', attendance_changes: { attendance: record('1', 'a', '2026-12-04') } },
    { id: 'n2', type: 'leave_approved', created_at: '2026-11-30T12:00:00Z', leave_requests: record('2', 'a', '2026-11-30') },
  ],
};

describe('月份與週', () => {
  test('有紀錄的月份新的在前；本月沒紀錄時用最近的月份', () => {
    assert.deepEqual(monthsOf(data.records), ['2026-12', '2026-11']);
    assert.equal(defaultMonth(data.records, '2026-11-15'), '2026-11');
    assert.equal(defaultMonth(data.records, '2027-01-02'), '2026-12');
    assert.equal(monthText('2026-12'), '2026 年 12 月');
  });

  test('跨月的週只顯示當月的天數', () => {
    assert.equal(rangeText('2026-11-30', '2026-12'), '12/1–12/6');
    assert.equal(rangeText('2026-11-30', '2026-11'), '11/30');
    assert.equal(rangeText('2026-11-30'), '11/30–12/6');
  });

  test('看 12 月時，11/30 的紀錄不算進跨月的那一週', () => {
    const { weeks, total } = buildReport(data, { month: '2026-12' });
    assert.equal(weeks.length, 1);
    assert.equal(weeks[0].count.total, 5);
    assert.equal(total.total, 5);
  });
});

describe('儀表板', () => {
  test('停用學生的紀錄照算，但不列連續缺席提醒', () => {
    const { people, alerts } = buildReport(data, { month: '2026-12' });
    assert.deepEqual(people.map((p) => p.student.id).sort(), ['a', 'b']);
    assert.deepEqual(alerts.map((x) => [x.student.id, x.lesson.id, x.streak]), [['a', '1', 2]]);
    assert.equal(alerts[0].notices[0].id, 'n1');
  });

  test('停用的班級不提醒', () => {
    const classes = [lesson('1', [a, stopped], { is_active: false })];
    assert.equal(buildReport({ ...data, classes }, { month: 'all' }).alerts.length, 0);
  });

  test('選班級與月份後，數字、通知與報表都跟著篩', () => {
    const report = buildReport(data, { month: '2026-12', classId: '2' });
    assert.equal(report.total.total, 1);
    assert.equal(report.total.rate, 1);
    assert.equal(report.recent.length, 0);
    assert.equal(report.rows.length, 1);
    assert.deepEqual(buildReport(data, { month: 'all' }).recent.map((r) => r.notice.id), ['n1', 'n2']);
  });
});

describe('LINE 發送失敗清單', () => {
  test('只列失敗的，而且不受月份與班級篩選影響', () => {
    const [first, second] = data.notices;
    const notices = [
      { ...first, deliveries: [{ id: 'd1', status: 'sent', error: null }] },
      { ...second, deliveries: [{ id: 'd2', status: 'failed', error: 'LINE 500' }] },
    ];
    const { failed } = buildReport({ ...data, notices }, { month: '2026-12', classId: '1' });
    assert.deepEqual(failed.map((f) => [f.delivery.id, f.delivery.error, f.student.id, f.lesson.id]),
      [['d2', 'LINE 500', 'a', '2']]);
    assert.equal(buildReport(data, { month: 'all' }).failed.length, 0);
  });
});

describe('CSV', () => {
  test('有 BOM、標題列與每人每班一列', () => {
    const { rows } = buildReport(data, { month: '2026-12' });
    const csv = monthlyCSV(rows, '2026-12');
    assert.ok(csv.startsWith('﻿"月份","班級","學生","年級"'));
    assert.equal(csv.trim().split('\r\n').length, 4);
    assert.ok(csv.includes('"2026 年 12 月","班級1","學生a","國一","0","2","0","0","2","0%"'));
  });

  test('像公式的姓名不會被 Excel 執行，雙引號會跳脫', () => {
    const rows = [{ lesson: { name: '=1+1' }, student: { name: 'a"b', grade: '-1' }, count: { rate: 1 } }];
    const csv = monthlyCSV(rows, 'all');
    assert.ok(csv.includes(`"'=1+1","a""b","'-1"`));
  });
});
