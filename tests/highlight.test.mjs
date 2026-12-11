// 關鍵字比對的測試（不需要資料庫）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { splitKeywords } from '../web/highlight.js';

const keys = (text) => splitKeywords(text).filter((_, i) => i % 2);

test('星期、日期時間、班別、身分會標出來', () => {
  assert.deepEqual(keys('國中數學 A 班：每週一、三、五 18:30–20:30・王大明老師'),
    ['A 班', '週一、三、五', '18:30–20:30', '老師']);
  assert.deepEqual(keys('12/9（三）今天（12/11）星期六'), ['12/9（三）', '12/11', '星期六']);
  assert.deepEqual(keys('櫃台通知家長'), ['櫃台', '家長']);
});

test('其他文字不標', () => {
  assert.deepEqual(keys('本週出席率 67%　週次　201 教室　出席 3・國中英文班　09:'), []);
  assert.equal(splitKeywords('沒有關鍵字').join(''), '沒有關鍵字');
});
