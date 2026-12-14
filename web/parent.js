// 家長畫面：孩子與課程、訊息中心、請假申請。
import { bindingPanel, createCodeButton } from './binding.js';
import {
  loadAttendance, loadChildren, loadLeaves, loadLineLink, loadNotices,
} from './data.js';
import {
  CONTACT_TEXT, dateText, nextClassDay, percent, timeText, today, weekStart, weekText,
  weekdaysText, weekly,
} from './stats.js';
import {
  classTime, countNumber, countsLine, empty, h, heading, leavePill, reasonFields, reasonText,
  select, statusPill,
} from './ui.js';

const NO_CHILD = '還沒有連結到學生資料，請洽櫃台。';
const activeClasses = (child) => child.enrollments
  .filter((e) => !e.left_on && e.classes && !e.classes.is_deleted).map((e) => e.classes);
const rate = (value) => h('b', { class: value === null ? 'zero' : (value >= 0.5 ? 'good' : 'bad') }, percent(value));
const table = (headers, rows) => h('div', { class: 'table' }, h('table', null,
  h('thead', null, h('tr', null, headers.map((text) => h('th', null, text)))),
  h('tbody', null, rows.map((cells) => h('tr', null, cells.map((cell) => h('td', null, cell)))))));

async function children({ api }) {
  const [{ children: kids }, attendance] = await Promise.all([loadChildren(api), loadAttendance(api)]);

  return [
    heading('孩子與課程', '出席率 =（出席＋遲到）÷ 應到堂數。'),
    kids.length ? kids.map((kid) => {
      const records = attendance.filter((r) => r.student_id === kid.id);
      const weeks = weekly(records);
      const current = weeks.find((w) => w.week === weekStart(today()));
      const classNames = new Map(kid.enrollments.filter((e) => e.classes).map((e) => [e.classes.id, e.classes.name]));
      return [
        h('div', { class: 'card' },
          h('div', { class: 'cardhead' },
            h('div', null, h('h2', null, `${kid.name}（${kid.grade}）`),
              activeClasses(kid).map((c) => h('p', { class: 'mute' },
                `${c.name}：每週${weekdaysText(c.class_weekdays.map((w) => w.weekday))} ${classTime(c)}・${c.room}`
                + (c.teachers ? `・${c.teachers.name}老師` : '')))),
            current && h('div', { class: 'big plain' }, h('span', null, '本週出席率'), rate(current.count.rate))),
          current
            ? h('p', null, '本週：', countsLine(current.count))
            : h('p', { class: 'mute' }, '本週還沒有點名紀錄。')),
        h('div', { class: 'grid2' }, h('div', { class: 'card' }, h('h2', null, '每週出席率（最近 6 週）'),
          weeks.length
            ? table(['週次', '出席', '請假', '遲到', '缺席', '出席率'], weeks.slice(0, 6).map(({ week, count }) => [
              weekText(week), ...['present', 'leave', 'late', 'absent'].map((s) => countNumber(s, count[s])), rate(count.rate),
            ]))
            : empty('目前還沒有出缺席紀錄。')),
        h('div', { class: 'card' }, h('h2', null, '最近出缺席紀錄'),
          records.length
            ? table(['日期', '課程', '狀態'], records.slice(0, 6).map((r) => [
              dateText(r.class_date), classNames.get(r.class_id) ?? '', statusPill(r.status),
            ]))
            : empty('目前還沒有出缺席紀錄。'))),
      ];
    }) : empty(NO_CHILD),
  ];
}

// 一則通知：訊息、回覆內容、請假進度、可以做的回覆
function message(ctx, notice, leaves) {
  const { api } = ctx;
  const leave = leaves.find((l) => l.notification_id === notice.id); // 新的在前
  const parts = [h('div', { class: 'msg' }, notice.content), h('div', { class: 'meta' }, timeText(notice.created_at))];

  if (notice.replied_at) {
    parts.push(
      h('div', { class: 'msg me' }, notice.reply_kind === 'acknowledged' ? '已知悉' : `請假：${notice.reply_text}`),
      h('div', { class: 'meta me' }, timeText(notice.replied_at)));
  }
  if (leave) {
    parts.push(h('div', { class: 'meta' }, leavePill(leave.status, '請假'),
      leave.status === 'rejected' && ` ${leave.review_note}（如需協助請聯絡櫃台）`));
  }

  const canLeave = notice.type === 'absent' && notice.reply_kind !== 'leave';
  if (!canLeave && notice.replied_at) return parts;

  const ack = !notice.replied_at && h('button', {
    type: 'button',
    class: 'ghost',
    onclick: () => ctx.act(ack, async () => {
      await api.rpc('acknowledge_notification', { p_notification_id: notice.id });
      return '已回覆「已知悉」。';
    }),
  }, '已知悉');

  if (!canLeave) return [...parts, h('div', { class: 'replybox' }, ack)];

  const fields = reasonFields(`reason-${notice.id}`);
  const send = h('button', {
    type: 'button',
    onclick: () => ctx.act(send, async () => {
      await api.rpc('request_leave', { p_notification_id: notice.id, ...fields.value() });
      return '已送出請假，等櫃台審核。';
    }),
  }, '送出請假');
  return [...parts, h('div', { class: 'replybox' }, h('p', null, '要為這次缺席請假嗎？'), fields.node,
    h('div', { class: 'actions' }, send, ack))];
}

// 通知管道是 LINE 的家長：顯示綁定狀態，可產生綁定碼
function lineCard(ctx, link) {
  const again = h('button', { type: 'button', class: 'ghost', onclick: () => ctx.rerender() }, '重新整理狀態');
  return h('div', { class: 'card' },
    h('h2', null, 'LINE 綁定'),
    h('p', null, link ? `已綁定（${timeText(link.linked_at)}）。要換另一個 LINE 帳號時，再產生一組綁定碼。`
      : '尚未綁定。產生綁定碼後，用手機把它傳給官方帳號。'),
    ctx.state.code ? bindingPanel(ctx) : h('div', { class: 'actions' }, createCodeButton(ctx), again));
}

async function inbox(ctx) {
  const { api } = ctx;
  const [{ guardian, children: kids }, notices, leaves] = await Promise.all([loadChildren(api), loadNotices(api), loadLeaves(api)]);
  // 打開訊息中心就算已讀（FR-31）
  if (notices.some((n) => !n.read_at)) {
    await api.rpc('mark_notifications_read');
    ctx.updateBadge();
  }

  const pref = guardian?.contact_pref ?? 'web';
  const title = { line: '點名系統 LINE 官方帳號', sms: '簡訊・點名系統', web: '點名系統訊息' }[pref];
  const link = pref === 'line' ? await loadLineLink(api) : null;
  let day = '';
  const body = notices.map((notice) => {
    const date = today(new Date(notice.created_at));
    const separator = date !== day && h('div', { class: 'day' }, dateText(date));
    day = date;
    return [separator, message(ctx, notice, leaves)];
  });

  let where = '通知只顯示在這個網頁，不會發到手機。';
  if (pref === 'line') {
    where = link ? '新的通知也會傳到你綁定的 LINE。' : '完成下面的 LINE 綁定後，新的通知也會傳到手機。';
  }

  const side = guardian && h('aside', { class: 'card side plain' },
    h('p', { class: 'eyebrow' }, '家長資料'), h('h3', null, guardian.name),
    h('dl', { class: 'dl' }, [['關係', guardian.relation], ['通知管道', CONTACT_TEXT[pref]],
      ['孩子', kids.map((k) => k.name).join('、')], ['通知則數', String(notices.length)]]
      .map(([k, v]) => [h('dt', null, k), h('dd', null, v)])));

  return [
    heading('訊息中心', `你的通知管道：${CONTACT_TEXT[pref]}。${where}`),
    pref === 'line' && lineCard(ctx, link),
    notices.length
      ? h('div', { class: 'split inbox' },
        h('div', { class: `chat ${pref}` }, h('div', { class: 'chat-top' }, title), h('div', { class: 'chat-body' }, body)),
        side)
      : empty('目前沒有通知。孩子缺席、遲到或請假時會出現在這裡。'),
  ];
}

function leaveForm(ctx, kids) {
  const { api, state, rerender } = ctx;
  const kid = kids.find((k) => k.id === state.childId) ?? kids[0];
  const classes = activeClasses(kid).filter((c) => c.is_active);
  if (!classes.length) return empty(`${kid.name}目前沒有課程。`);
  const current = classes.find((c) => c.id === state.leaveClassId) ?? classes[0];
  const days = current.class_weekdays.map((w) => w.weekday);

  const date = h('input', { type: 'date', 'aria-label': '請假日期', min: today(), value: nextClassDay(days) });
  const fields = reasonFields('advance-reason');
  const send = h('button', {
    type: 'button',
    onclick: () => ctx.act(send, async () => {
      await api.rpc('request_leave', {
        p_class_id: current.id, p_student_id: kid.id, p_date: date.value || null, ...fields.value(),
      });
      return '已送出請假，等櫃台審核。';
    }),
  }, '送出請假申請');

  return h('div', { class: 'card' },
    h('h2', null, '事前請假'),
    h('div', { class: 'bar' },
      select('選擇孩子', kids.map((k) => [k.id, k.name]), kid.id, (e) => { state.childId = e.target.value; rerender(); }),
      select('選擇班級', classes.map((c) => [c.id, c.name]), current.id,
        (e) => { state.leaveClassId = e.target.value; rerender(); }),
      date),
    h('p', { class: 'mute' }, `只能選今天以後的上課日（每週${weekdaysText(days)}）。過去的缺席請從訊息中心的缺席通知提出。`),
    fields.node,
    h('div', { class: 'actions' }, send));
}

async function leave(ctx) {
  const { api } = ctx;
  const [{ children: kids }, leaves] = await Promise.all([loadChildren(api), loadLeaves(api)]);
  const names = new Map(kids.map((k) => [k.id, k.name]));
  const classNames = new Map(kids.flatMap((k) => k.enrollments).filter((e) => e.classes)
    .map((e) => [e.classes.id, e.classes.name]));

  return [
    heading('請假申請', '送出後由櫃台審核；審核前可以取消。'),
    kids.length ? leaveForm(ctx, kids) : empty(NO_CHILD),
    h('div', { class: 'card' }, h('h2', null, '我的請假紀錄'),
      leaves.length ? h('div', { class: 'rows' }, leaves.map((item) => {
        const cancel = item.status === 'pending' && h('button', {
          type: 'button',
          class: 'ghost',
          onclick: () => ctx.act(cancel, async () => {
            await api.rpc('cancel_leave', { p_leave_id: item.id });
            return '已取消請假。';
          }),
        }, '取消請假');
        return h('div', { class: 'row' },
          h('div', { class: 'row-main' },
            h('b', null, `${names.get(item.student_id) ?? ''} ${dateText(item.class_date)}`),
            ` ${classNames.get(item.class_id) ?? ''}`,
            h('small', { class: 'mute' }, reasonText(item) + (item.review_note ? `／櫃台：${item.review_note}` : ''))),
          leavePill(item.status),
          cancel);
      })) : empty('還沒有請假紀錄。')),
  ];
}

export default {
  label: '家長',
  tabs: [
    { id: 'children', label: '孩子與課程', render: children },
    { id: 'inbox', label: '訊息中心', render: inbox, unread: true },
    { id: 'leave', label: '請假申請', render: leave },
  ],
};
