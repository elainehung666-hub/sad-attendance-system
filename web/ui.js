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

// 線條圖示（24×24，跟隨文字顏色）。這裡的 SVG 全是固定字串或數字，不含使用者資料
const PATHS = {
  classes: '<rect x="3" y="3" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="3" width="7.5" height="7.5" rx="2"/><rect x="3" y="13.5" width="7.5" height="7.5" rx="2"/><rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2"/>',
  students: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.6-3.6 3.2-5.5 6.5-5.5s5.9 1.9 6.5 5.5"/><path d="M16 4.7a3.5 3.5 0 0 1 0 6.6"/><path d="M18 14.8c2 .7 3.2 2.5 3.5 5.2"/>',
  chart: '<path d="M5 20v-7M12 20V4M19 20v-10"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  roll: '<rect x="4.5" y="3.5" width="15" height="17.5" rx="3"/><path d="m8.5 10 1.8 1.8L14 8.2M8.5 16.5h7"/>',
  book: '<path d="m2 9 10-5 10 5-10 5z"/><path d="M6 11.5V16c0 1.4 2.7 3 6 3s6-1.6 6-3v-4.5M22 9v6"/>',
  chat: '<path d="M21 11.5a8.5 8.5 0 0 1-12.4 7.5L3 20.5l1.6-5A8.5 8.5 0 1 1 21 11.5z"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.3 2.6 2.6L16 9.5"/>',
  x: '<circle cx="12" cy="12" r="9"/><path d="m9 9 6 6M15 9l-6 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/>',
  doc: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  alert: '<path d="M12 3.5 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.4v.1"/>',
  bell: '<path d="M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2 2 0 0 0 4 0"/>',
  pin: '<path d="M12 21s7-5.6 7-11a7 7 0 0 0-14 0c0 5.4 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  leave: '<rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4M9 15h6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  download: '<path d="M12 4v11m0 0-4-4m4 4 4-4M5 19.5h14"/>',
};

export function fragment(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template.content.firstChild;
}

export const icon = (name) => fragment(`<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${PATHS[name]}</svg>`);

// 目前頁面是誰、哪個分頁（app.js 切換分頁時設定），標題區用它決定圖示與小字
const page = { role: 'desk', roleLabel: '', icon: 'classes' };
export const setPage = (value) => Object.assign(page, value);

export const heading = (title, sub, cta) => h('section', { class: 'hero' },
  h('div', { class: `hico r-${page.role}`, 'aria-hidden': 'true' }, icon(page.icon)),
  h('p', { class: 'eyebrow plain' }, page.roleLabel),
  h('h1', null, title),
  sub && h('p', { class: 'sub plain' }, sub),
  cta && h('div', { class: 'cta' }, cta));

// 班級卡片的大字：只看班級名稱。跳過開頭的符號與學制、年級（國中、高一、小六…）後取第一個字
const GRADE_PREFIX = /^(國小|國中|高中|高職|[小國高][一二三四五六])+/;
const trimSymbols = (text) => text.replace(/^[^\p{L}\p{N}]+/u, '');
export const classGlyph = (name) => {
  const rest = trimSymbols(trimSymbols(name).replace(GRADE_PREFIX, ''));
  return [...(rest || name)][0];
};

// 班級卡片：漸層封面＋一個大字，下面是內容與底部人數
export const classCard = ({ index, glyph, eyebrow, title, lines, body, count, footer }) => h('article', { class: 'pcard' },
  h('div', { class: `art plain g${index % 4}`, 'aria-hidden': 'true' }, h('span', null, glyph)),
  h('div', { class: 'pbody' },
    h('p', { class: 'eyebrow plain' }, eyebrow),
    h('h3', null, title),
    lines.map(([name, text]) => h('p', { class: 'when' }, icon(name), h('span', null, text))),
    body,
    h('div', { class: 'pfoot' },
      h('div', { class: 'plain' }, h('b', null, String(count)), h('span', null, '位學生')),
      footer)));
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
