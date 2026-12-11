// 日期與出缺席計算的測試（不需要資料庫）。
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  absentStreak, addDays, dateText, nextClassDay, rosterOn, tally, today, weekStart, weekday, weekly,
} from '../web/stats.js';

const rec = (class_date, status) => ({ class_date, status });

describe('日期', () => {
  test('今天以台北時間為準', () => {
    assert.equal(today(new Date('2026-12-11T15:59:00Z')), '2026-12-11');
    assert.equal(today(new Date('2026-12-11T16:00:00Z')), '2026-12-12');
  });

  test('星期、週一、跨月跨年', () => {
    assert.equal(weekday('2026-12-11'), 5);
    assert.equal(weekday('2026-12-13'), 7);
    assert.equal(weekStart('2026-12-13'), '2026-12-07');
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(dateText('2026-12-09', '2026-12-11'), '12/9（三）');
    assert.equal(dateText('2026-12-11', '2026-12-11'), '今天（12/11）');
  });

  test('下一個上課日（含當天）', () => {
    assert.equal(nextClassDay([1, 3, 5], '2026-12-11'), '2026-12-11');
    assert.equal(nextClassDay([1, 3], '2026-12-11'), '2026-12-14');
    assert.equal(nextClassDay([], '2026-12-11'), '2026-12-11');
  });
});

describe('出缺席計算', () => {
  test('出席率：遲到算出席、請假算應到（BR-06）', () => {
    const count = tally(['present', 'late', 'leave', 'absent'].map((s) => rec('2026-12-01', s)));
    assert.equal(count.rate, 0.5);
    assert.equal(tally([]).rate, null);
  });

  test('連續缺席：只算缺席，請假與遲到會中斷（BR-07）', () => {
    assert.equal(absentStreak([rec('2026-12-01', 'present'), rec('2026-12-04', 'absent'), rec('2026-12-02', 'absent')]), 2);
    assert.equal(absentStreak([rec('2026-12-01', 'absent'), rec('2026-12-02', 'leave')]), 0);
    assert.equal(absentStreak([rec('2026-12-01', 'absent')]), 1);
    assert.equal(absentStreak([]), 0);
  });

  test('每週分組，週一到週日，新的在前（BR-09）', () => {
    const weeks = weekly([rec('2026-12-06', 'absent'), rec('2026-12-07', 'present'), rec('2026-12-11', 'present')]);
    assert.deepEqual(weeks.map((w) => [w.week, w.count.total]), [['2026-12-07', 2], ['2026-11-30', 1]]);
  });

  test('名單：入班前、退班後、停用的學生不出現（BR-13）', () => {
    const e = (name, joined_on, left_on = null, is_active = true) => ({ joined_on, left_on, students: { name, is_active } });
    const list = rosterOn([
      e('甲', '2026-12-01'), e('乙', '2026-12-12'), e('丙', '2026-12-01', '2026-12-10'),
      e('丁', '2026-12-01', null, false),
    ], '2026-12-11');
    assert.deepEqual(list.map((s) => s.name), ['甲']);
  });
});
