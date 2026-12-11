// 建立畫面元素的小工具。文字一律用文字節點放進畫面，不會被當成 HTML。
import { LEAVE_TEXT, STATUS_TEXT } from './stats.js';

// h('button', { class: 'ghost', onclick: fn }, '文字', 子元素…)
export function h(tag, props, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(Infinity).filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

export const heading = (title, sub) => [h('h1', null, title), sub && h('p', { class: 'mute' }, sub)];
export const empty = (text) => h('p', { class: 'empty' }, text);
export const classTime = (c) => `${c.start_time.slice(0, 5)}–${c.end_time.slice(0, 5)}`;

// options：[[值, 顯示文字]]
export const select = (label, options, value, onchange) => h('select', { 'aria-label': label, onchange },
  options.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));

export const statusPill = (status) => h('span', { class: `pill c-${status}` }, STATUS_TEXT[status]);

const LEAVE_COLOR = { pending: 'late', approved: 'present', rejected: 'absent', cancelled: 'mute' };
export const leavePill = (status, prefix = '') =>
  h('span', { class: `pill c-${LEAVE_COLOR[status]}` }, prefix + LEAVE_TEXT[status]);

// 家長通知進度：已發送 → 已讀 → 已回覆。沒有通知回傳 null
export function noticeState(notices) {
  const sorted = [...notices].sort((a, b) => a.created_at.localeCompare(b.created_at));
  const replied = sorted.filter((n) => n.replied_at).at(-1);
  if (replied) {
    return [h('span', { class: 'pill c-present' }, '已回覆'), ' ',
      replied.reply_kind === 'acknowledged' ? '已知悉' : `請假：${replied.reply_text}`];
  }
  if (!sorted.length) return null;
  if (sorted.at(-1).read_at) return [h('span', { class: 'pill c-late' }, '已讀'), ' 未回覆'];
  return [h('span', { class: 'pill c-absent' }, '已發送'), ' 家長未讀'];
}

export const reasonText = (leave) => [leave.reason, leave.detail].filter(Boolean).join('：');

// 次數顏色：出席、請假綠色；遲到、缺席紅色；0 灰色（NFR-07）
export const countNumber = (status, n) => h('b', {
  class: !n ? 'zero' : (status === 'present' || status === 'leave' ? 'good' : 'bad'),
}, String(n));

export const countsLine = (count) => ['present', 'leave', 'late', 'absent']
  .map((s, i) => [i ? '・' : '', `${STATUS_TEXT[s]} `, countNumber(s, count[s])]);

// 請假原因：三個固定選項（可不選）＋自填說明。回傳 { node, value() }
export function reasonFields(name) {
  const radios = ['生病', '家庭事務', '學校活動'].map((reason) => {
    const input = h('input', { type: 'radio', name, value: reason });
    return { input, node: h('label', null, input, reason) };
  });
  const detail = h('input', { type: 'text', maxlength: '60', placeholder: '補充說明（沒選原因時必填）', 'aria-label': '補充說明' });
  return {
    node: [h('div', { class: 'chips', role: 'radiogroup', 'aria-label': '請假原因' }, radios.map((r) => r.node)), detail],
    value: () => ({
      p_reason: radios.find((r) => r.input.checked)?.input.value ?? null,
      p_detail: detail.value.trim() || null,
    }),
  };
}
