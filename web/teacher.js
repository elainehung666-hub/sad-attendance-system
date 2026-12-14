// 老師畫面：課表與名單、點名／補登。
import { dashboard } from './dashboard.js';
import { loadClasses, loadContacts, loadRollCall } from './data.js';
import {
  CONTACT_TEXT, STATUSES, STATUS_TEXT, absentStreak, dateText, rosterOn, tally, timeText,
  today, weekday, weekdaysText,
} from './stats.js';
import {
  classCard, classTime, empty, h, heading, icon, leavePill, noticeState, reasonText, select,
} from './ui.js';

const NO_CLASS = '目前沒有指派給你的班級，請洽櫃台。';

async function schedule(ctx) {
  const { api, state } = ctx;
  const classes = (await loadClasses(api)).filter((c) => !c.is_deleted);
  const contacts = await Promise.all(classes.map((c) => loadContacts(api, c.id)));

  return [
    heading('課表與名單', '你負責的班級與學生。家長只顯示稱呼、關係與通知管道。'),
    classes.length ? h('div', { class: 'pgrid' }, classes.map((c, i) => {
      const roster = rosterOn(c.enrollments, today());
      const byStudent = new Map(contacts[i].map((g) => [g.student_id, g]));
      return classCard({
        index: i,
        glyph: c.name.replace(/^[國高中小]+/, '')[0] ?? c.name[0],
        eyebrow: `${c.teachers?.name ?? ''}老師`,
        title: c.name + (c.is_active ? '' : '（已停用）'),
        lines: [['clock', `每週${weekdaysText(c.class_weekdays.map((w) => w.weekday))} ${classTime(c)}`], ['pin', c.room]],
        body: h('ul', { class: 'people' }, roster.map((s) => {
          const g = byStudent.get(s.id);
          return h('li', null, h('b', null, s.name), ` ${s.grade}`,
            g && h('span', { class: 'mute' }, `${g.guardian_name}（${g.relation}）・${CONTACT_TEXT[g.contact_pref]}`));
        })),
        count: roster.length,
        footer: h('button', {
          type: 'button', class: 'link', onclick: () => { state.classId = c.id; ctx.go('rollcall'); },
        }, '前往點名 ›'),
      });
    })) : empty(NO_CLASS),
  ];
}

// 家長這堂課的通知與請假狀態
function parentState(record, leave) {
  const notices = (record?.attendance_changes ?? []).flatMap((c) => c.notifications);
  const notice = noticeState(notices)
    ?? h('span', { class: 'mute' }, record ? '不需通知' : '尚未送出');
  return [notice, leave && h('div', null, leavePill(leave.status, '請假'), ' ', reasonText(leave))];
}

async function rollCall(ctx) {
  const { api, state, rerender } = ctx;
  const classes = (await loadClasses(api)).filter((c) => !c.is_deleted);
  if (!classes.length) return [heading('點名'), empty(NO_CLASS)];

  const date = state.date ?? today();
  const meetsOn = (c) => c.class_weekdays.some((w) => w.weekday === weekday(date));
  // 預設班級：這一天有課的班，沒有就第一班
  const current = classes.find((c) => c.id === state.classId)
    ?? classes.find((c) => c.is_active && meetsOn(c)) ?? classes[0];
  state.classId = current.id;

  const { history, records, leaves } = await loadRollCall(api, current.id, date);
  const roster = rosterOn(current.enrollments, date);
  const recordOf = new Map(records.map((r) => [r.student_id, r]));
  const leaveOf = new Map(leaves.map((l) => [l.student_id, l]));

  // 預設值：既有紀錄；否則已核准請假者「請假」，其他人「出席」（BR-11）
  const key = `${current.id}|${date}`;
  const base = (id) => recordOf.get(id)?.status ?? (leaveOf.get(id)?.status === 'approved' ? 'leave' : 'present');
  const edits = state.edits?.key === key ? state.edits.marks : {};
  state.edits = { key, marks: edits };
  const mark = (id) => edits[id] ?? base(id);

  // 右側摘要欄：大數字、比例條、四格人數，點按鈕就即時更新
  const bigNumber = h('div', { class: 'sum-big plain' });
  const stack = h('div', { class: 'stack', role: 'img' });
  const boxes = [['present', 'check', 'c-present', 's-ok'], ['late', 'clock', 'c-late', 's-late'],
    ['leave', 'doc', 'c-leave', 's-leave'], ['absent', 'x', 'c-absent', 's-absent']];
  const cells = new Map(boxes.map(([status, , color]) => [status, h('b', { class: color })]));
  const dirty = h('b', { class: 'bad' }, '　有尚未送出的修改。');
  function update() {
    const count = tally(roster.map((s) => ({ status: mark(s.id) })));
    bigNumber.replaceChildren(String(count.present), h('small', null, ` / ${roster.length} 人出席`));
    stack.setAttribute('aria-label', boxes.map(([s]) => `${STATUS_TEXT[s]} ${count[s]}`).join('、'));
    stack.replaceChildren(...boxes.filter(([s]) => count[s]).map(([s, , , seg]) => {
      const part = h('i', { class: seg });
      part.style.flex = `${count[s]} 1 0`;
      return part;
    }));
    for (const [status, cell] of cells) cell.textContent = String(count[status]);
    dirty.hidden = !(records.length && roster.some((s) => recordOf.get(s.id)?.status !== mark(s.id)));
  }

  const buttons = new Map();
  function setMark(id, status) {
    edits[id] = status;
    for (const [value, button] of buttons.get(id)) button.setAttribute('aria-pressed', String(value === status));
    update();
  }

  const rows = roster.map((s) => {
    const group = new Map(STATUSES.map((status) => [status, h('button', {
      type: 'button',
      class: `c-${status}`,
      'aria-pressed': String(mark(s.id) === status),
      onclick: () => setMark(s.id, status),
    }, STATUS_TEXT[status])]));
    buttons.set(s.id, group);

    const streak = absentStreak(history.filter((r) => r.student_id === s.id));
    const record = recordOf.get(s.id);
    return h('div', { class: streak >= 2 ? 'row warn' : 'row' },
      h('div', { class: 'row-main' }, h('b', null, s.name), ` ${s.grade} `,
        streak >= 2 && h('span', { class: 'redbadge' }, `連續缺席 ${streak} 次`),
        record?.modified_at && h('small', { class: 'mute' }, `已修改 ${timeText(record.modified_at)}`)),
      h('div', { class: 'seg', role: 'group', 'aria-label': `${s.name}的出缺席` }, [...group.values()]),
      h('div', { class: 'row-side' }, parentState(record, leaveOf.get(s.id))));
  });
  update();

  let info = '這堂課尚未點名。預設全部出席（已核准請假者為請假），只要點選例外的學生再送出。';
  if (records.length) {
    const first = records.map((r) => r.marked_at).sort()[0];
    const last = records.map((r) => r.modified_at).filter(Boolean).sort().at(-1);
    info = `已於 ${timeText(first)} 點名${last ? `，最後修改 ${timeText(last)}` : ''}。可直接修改後再送出（補登）。`;
  }

  const submit = h('button', {
    type: 'button',
    disabled: !current.is_active || !roster.length,
    onclick: () => ctx.act(submit, async () => {
      const result = await api.rpc('submit_attendance', {
        p_class_id: current.id,
        p_date: date,
        p_records: roster.map((s) => ({ student_id: s.id, status: mark(s.id) })),
      });
      state.edits = null;
      api.pushLine(); // 不等結果：LINE 送得慢或失敗都不影響點名
      const what = result.created ? '' : (result.changed ? `，更新 ${result.changed} 筆紀錄` : '，紀錄沒有變動');
      const who = result.notified ? `已通知 ${result.notified} 位家長。` : '沒有需要通知的家長。';
      return `已送出點名（${current.name}・${dateText(date)}）${what}。${who}`;
    }),
  }, '送出點名');

  submit.classList.add('primary');
  const summary = h('aside', { class: 'summary plain', 'aria-label': '本堂摘要' },
    h('div', { class: 'sum-extra' }, h('p', { class: 'eyebrow' }, '本堂摘要'), h('h3', null, current.name),
      h('p', { class: 'when' }, `${dateText(date)}・${current.room}`)),
    bigNumber,
    stack,
    h('div', { class: 'sum-grid sum-extra' }, boxes.map(([status, name, color]) => h('div', null,
      h('span', null, h('em', { class: color }, icon(name)), STATUS_TEXT[status]), cells.get(status)))),
    h('p', { class: 'sum-note sum-extra' }, info, dirty, h('br'), '名單右欄為家長通知狀態：已發送 → 已讀 → 已回覆。'),
    submit,
    h('button', {
      type: 'button', class: 'link sum-extra', onclick: () => roster.forEach((s) => setMark(s.id, 'present')),
    }, '全部設為出席'));

  return [
    heading('點名', `${current.name}・${dateText(date)}`),
    h('div', { class: 'bar center' },
      select('選擇班級', classes.map((c) => [c.id, c.name + (c.is_active ? '' : '（已停用）')]), current.id,
        (e) => { state.classId = e.target.value; rerender(); }),
      h('input', {
        type: 'date', 'aria-label': '點名日期', value: date, max: today(),
        onchange: (e) => {
          const value = e.target.value;
          if (!value || value > today()) return ctx.flash('不能點未來日期的名，請選今天或之前。', true);
          state.date = value;
          return rerender();
        },
      })),
    !meetsOn(current) && h('p', { class: 'hint' },
      `${dateText(date)}不是${current.name}的上課日（每週${weekdaysText(current.class_weekdays.map((w) => w.weekday))}），仍可點名或補登。`),
    h('div', { class: 'split' },
      roster.length ? h('div', { class: 'rows' }, rows) : empty('這一天這個班沒有學生。'),
      summary),
  ];
}

export default {
  label: '老師',
  tabs: [
    { id: 'schedule', label: '課表與名單', render: schedule },
    { id: 'rollcall', label: '點名', render: rollCall },
    { id: 'stats', label: '出缺席統計', render: (ctx) => dashboard(ctx, { teacher: true }) },
  ],
};
