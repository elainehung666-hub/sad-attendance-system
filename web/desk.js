// 櫃台畫面：班級總覽、學生與家長名單（manage.js）、請假審核、出缺席儀表板。
import { dashboard } from './dashboard.js';
import { loadLeaveQueue } from './data.js';
import { classes, students } from './manage.js';
import { dateText, timeText } from './stats.js';
import {
  empty, h, heading, leavePill, reasonText,
} from './ui.js';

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
    api.pushLine(); // 不等結果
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
    { id: 'students', label: '學生與家長', render: students },
    { id: 'leaves', label: '請假審核', render: leaves },
    { id: 'dashboard', label: '儀表板', render: (ctx) => dashboard(ctx) },
  ],
};
