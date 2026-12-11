// 櫃台畫面：班級總覽（步驟 5C 加維護功能）、請假審核、出缺席儀表板。
import { dashboard } from './dashboard.js';
import { loadClasses, loadLeaveQueue } from './data.js';
import { dateText, rosterOn, timeText, today, weekdaysText } from './stats.js';
import {
  classTime, empty, h, heading, leavePill, reasonText,
} from './ui.js';

async function classes({ api }) {
  const list = await loadClasses(api);
  return [
    heading('班級總覽'),
    list.length ? h('ul', { class: 'cards' }, list.map((c) => h('li', null,
      h('strong', null, c.name + (c.is_active ? '' : '（已停用）')),
      h('span', { class: 'mute' }, `每週${weekdaysText(c.class_weekdays.map((w) => w.weekday))} ${classTime(c)}・${c.room}`),
      h('span', { class: 'cap' }, `授課老師：${c.teachers?.name ?? '未指定'}`),
      h('span', { class: 'count' }, `${rosterOn(c.enrollments, today()).length} 位學生`))))
      : empty('還沒有任何班級。'),
  ];
}

function summary(item) {
  const { students: student, classes: lesson } = item.enrollments;
  return h('div', { class: 'row-main' },
    h('b', null, `${student.name} ${dateText(item.class_date)}`), ` ${lesson.name}`,
    h('small', { class: 'mute' }, `原因：${reasonText(item)}`),
    h('small', { class: 'mute' },
      `${student.guardians.name}（${student.guardians.relation}）於 ${timeText(item.submitted_at)} 提出`
      + `・${item.source === 'reply' ? '回覆缺席通知' : '事前申請'}`));
}

function pendingRow(ctx, item) {
  const { api } = ctx;
  const note = h('input', { type: 'text', maxlength: '60', placeholder: '退回理由（退回時必填）', 'aria-label': '退回理由' });
  const review = (button, approve) => ctx.act(button, async () => {
    await api.rpc('review_leave', { p_leave_id: item.id, p_approve: approve, p_note: note.value.trim() || null });
    return approve ? '已核准請假，並通知家長。' : '已退回請假，並通知家長。';
  });
  const approve = h('button', { type: 'button', onclick: () => review(approve, true) }, '核准');
  const reject = h('button', { type: 'button', class: 'ghost', onclick: () => review(reject, false) }, '退回');
  return h('div', { class: 'row' }, summary(item), h('div', { class: 'actions' }, note, approve, reject));
}

async function leaves(ctx) {
  const { pending, done } = await loadLeaveQueue(ctx.api);
  return [
    heading('請假審核', '核准後，當天紀錄若是「缺席」會改成「請假」。'),
    pending.length ? h('div', { class: 'rows' }, pending.map((item) => pendingRow(ctx, item)))
      : empty('目前沒有待審核的請假。'),
    done.length && [
      h('h2', null, '最近處理過的 10 筆'),
      h('div', { class: 'rows' }, done.map((item) => h('div', { class: 'row' }, summary(item),
        h('div', null, leavePill(item.status), item.review_note && ` ${item.review_note}`)))),
    ],
  ];
}

export default {
  label: '櫃台',
  tabs: [
    { id: 'classes', label: '班級總覽', render: classes },
    { id: 'leaves', label: '請假審核', render: leaves },
    { id: 'dashboard', label: '儀表板', render: (ctx) => dashboard(ctx) },
  ],
};
