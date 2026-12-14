// 儀表板（櫃台看全校，老師看自己的班）：數字卡、每週與各班出席率、連續缺席、個人出席率、通知追蹤、匯出 CSV。
import { loadStats } from './data.js';
import {
  buildReport, defaultMonth, monthOf, monthText, monthlyCSV, monthsOf, noticeLesson,
} from './report.js';
import { STATUS_TEXT, dateText, percent, timeText } from './stats.js';
import {
  countNumber, empty, fragment, h, heading, icon, noticeState, select,
} from './ui.js';

const NOTICE_TYPE = {
  absent: '缺席', late: '遲到', leave_confirm: '請假確認', correction: '更正', leave_approved: '請假核准', leave_rejected: '請假退回',
};

const DELIVERY = {
  pending: ['c-late', '待發送'], sent: ['c-present', '已送出'], failed: ['c-absent', '發送失敗'], skipped: ['c-mute', '略過（未綁定）'],
};

// 沒有發送紀錄：家長的通知管道不是 LINE
const deliveryState = (notice) => {
  const delivery = notice.deliveries?.[0];
  if (!delivery) return h('span', { class: 'mute' }, '—');
  const [color, text] = DELIVERY[delivery.status];
  return h('span', { class: `pill ${color}` }, text);
};

// 出席率顏色：50% 以上綠色，未滿 50% 紅色（NFR-07）
const rateClass = (rate) => {
  if (rate === null) return 'zero';
  return rate >= 0.5 ? 'good' : 'bad';
};
const rateText = (rate) => h('b', { class: rateClass(rate) }, percent(rate));

// 出席率圓環與走勢折線：只用數字組成 SVG
function ring(rate) {
  const length = 2 * Math.PI * 84;
  const color = rate === null ? '#8e8e93' : (rate >= 0.5 ? '#30d158' : '#ff453a');
  return fragment(`<svg viewBox="0 0 200 200" role="img" aria-label="最近一週出席率 ${percent(rate)}"><circle class="ring-bg" cx="100" cy="100" r="84"/><circle class="ring-fg" cx="100" cy="100" r="84" stroke="${color}" stroke-dasharray="${length.toFixed(1)}" stroke-dashoffset="${(length * (1 - (rate ?? 0))).toFixed(1)}" transform="rotate(-90 100 100)"/></svg>`);
}

function spark(rates) {
  if (rates.length < 2) return null;
  const low = Math.min(...rates);
  const high = Math.max(...rates);
  const span = Math.max(high - low, 0.1);
  const x = (i) => (14 + i * (272 / (rates.length - 1))).toFixed(1);
  const y = (r) => (34 - ((r - (high + low) / 2) / span) * 46).toFixed(1);
  const points = rates.map((r, i) => `${x(i)},${y(r)}`).join(' ');
  const dots = rates.map((r, i) => `<circle cx="${x(i)}" cy="${y(r)}" r="${i === rates.length - 1 ? 6 : 4}" fill="${i === rates.length - 1 ? '#0a84ff' : '#1d1d1f'}" stroke="#0a84ff" stroke-width="3"/>`).join('');
  return fragment(`<svg class="spark" viewBox="0 0 300 68" role="img" aria-label="近 ${rates.length} 週出席率走勢"><polyline points="${points}" fill="none" stroke="#0a84ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${dots}</svg>`);
}

const column = (week) => {
  const fill = h('i', { class: rateClass(week.count.rate) });
  fill.style.height = `${(week.count.rate ?? 0) * 100}%`;
  return h('div', { class: 'col' }, rateText(week.count.rate),
    h('div', { class: 'ctrack', role: 'img', 'aria-label': `${week.range} 出席率 ${percent(week.count.rate)}` }, fill),
    h('span', null, week.range), h('small', null, `${week.count.total} 人次`));
};

const bar = (name, sub, rate) => {
  const fill = h('i', { class: rateClass(rate) });
  fill.style.width = `${(rate ?? 0) * 100}%`;
  return h('div', { class: 'brow' },
    h('div', null, name, h('small', { class: 'mute' }, sub)),
    h('div', { class: 'track', role: 'img', 'aria-label': `${name} 出席率 ${percent(rate)}` }, fill),
    rateText(rate));
};

const tile = (label, value, sub, extra) => h('div', { class: extra ? `tile ${extra}` : 'tile' },
  h('div', { class: 'label' }, label), value, sub && h('small', { class: 'mute' }, sub));

const card = (title, note, ...children) => h('div', { class: 'card' },
  h('h2', null, title), note && h('p', { class: 'mute cap' }, note), children);

// numeric：靠右對齊的欄位（從 0 起算）
const table = (columns, rows, numeric = []) => h('div', { class: 'table' }, h('table', null,
  h('thead', null, h('tr', null, columns.map((c, i) => h('th', { class: numeric.includes(i) ? 'num' : undefined }, c)))),
  h('tbody', null, rows.map(({ cells, warn }) => h('tr', { class: warn ? 'warn' : undefined },
    cells.map((value, i) => h('td', { class: numeric.includes(i) ? 'num' : undefined }, value)))))));

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const link = h('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function dashboard(ctx, { teacher = false } = {}) {
  const { api, state, rerender, flash } = ctx;
  const data = await loadStats(api);
  const title = teacher ? '出缺席統計' : '出缺席儀表板';
  const intro = teacher ? '只顯示你負責的班級。' : '全校出缺席一覽。';
  if (!data.classes.length) return [heading(title, intro), empty('目前沒有可以統計的班級。')];

  const months = monthsOf(data.records);
  const month = state.statsMonth ?? defaultMonth(data.records);
  const classId = data.classes.some((c) => c.id === state.statsClass) ? state.statsClass : 'all';
  const report = buildReport(data, { month, classId });
  const {
    total, weeks, byClass, people, alerts, recent, failed, rows,
  } = report;

  const className = (c) => c.name + (c.is_deleted ? '（已刪除）' : (c.is_active ? '' : '（已停用）'));
  const csv = h('button', {
    type: 'button',
    class: 'ghost push',
    disabled: !rows.length,
    onclick: () => {
      download(`出缺席月報表_${month === 'all' ? '全部' : month}.csv`, monthlyCSV(rows, month));
      flash(`已匯出月報表 CSV（${rows.length} 筆）。`);
    },
  }, '匯出月報表 CSV');

  csv.prepend(icon('download'));
  const filters = h('div', { class: 'bar filters' },
    select('選擇月份', [...(months.includes(month) || month === 'all' ? months : [month, ...months]),
      'all'].map((m) => [m, monthText(m)]), month,
    (e) => { state.statsMonth = e.target.value; rerender(); }),
    select('選擇班級', [['all', teacher ? '我的全部班級' : '全部班級'], ...data.classes.map((c) => [c.id, className(c)])],
      classId, (e) => { state.statsClass = e.target.value; rerender(); }),
    csv);

  const latest = weeks.at(-1);
  // 家長通知追蹤：目前月份與班級範圍內的已回覆／已讀／未讀
  const inScope = new Set(data.classes.filter((c) => classId === 'all' || c.id === classId).map((c) => c.id));
  const scopedNotices = data.notices.filter((n) => {
    const at = noticeLesson(n);
    return at && inScope.has(at.class_id) && (month === 'all' || monthOf(at.class_date) === month);
  });
  const replied = scopedNotices.filter((n) => n.replied_at).length;
  const read = scopedNotices.filter((n) => n.read_at && !n.replied_at).length;
  const unread = scopedNotices.length - replied - read;
  const replyRate = scopedNotices.length ? replied / scopedNotices.length : null;
  const parts = [['var(--ok)', '已回覆', replied], ['var(--late)', '已讀、未回覆', read], ['var(--absent)', '已發送、家長未讀', unread]];
  const dot = (color) => { const i = h('i'); i.style.background = color; return i; };
  const stat = (status, name) => h('div', { class: 'bt stat plain' },
    h('div', { class: 'top' }, h('span', { class: `ico c-${status}` }, icon(name)), h('span', { class: 'lbl' }, `${STATUS_TEXT[status]}人次`)),
    h('div', null, countNumber(status, total[status]), h('small', null, status === 'present' ? `應到 ${total.total} 人次` : '\u00a0')));
  const names = new Set(alerts.map((a) => a.student.id)).size;

  const bento = h('div', { class: 'bento' },
    h('div', { class: 'bt hero-b w2 h2 plain' },
      h('p', { class: 'lbl' }, latest ? `最近一週出席率（${latest.range}）` : '最近一週出席率'),
      h('div', { class: 'ring' }, ring(latest?.count.rate ?? null), h('div', { class: 'ring-c' },
        rateText(latest?.count.rate ?? null), h('span', null, `${monthText(month)}出席率 ${percent(total.rate)}`))),
      spark(weeks.map((w) => w.count.rate).filter((r) => r !== null)),
      weeks.length > 1 && h('p', { class: 'spark-cap' }, `近 ${weeks.length} 週走勢`)),
    stat('present', 'check'), stat('leave', 'doc'), stat('late', 'clock'), stat('absent', 'x'),
    h('div', { class: 'bt w2 plain' }, h('h3', null, '每週出席率'), h('p', { class: 'cap' }, '週一到週日為一週；跨月的週只計算當月的天數。'),
      h('div', { class: 'cols' }, weeks.map(column))),
    h('div', { class: 'bt w2 plain' }, h('h3', null, '班級出席率'), h('p', { class: 'cap' }, `${monthText(month)}各班。`),
      h('div', { class: 'bars' }, byClass.map((c) => bar(c.lesson.name, `${c.count.total} 人次`, c.count.rate)))),
    h('div', { class: 'bt w2 plain' },
      h('div', { class: 'top' }, h('span', { class: 'ico c-absent' }, icon('alert')), h('span', { class: 'lbl' }, '連續缺席提醒')),
      h('div', { class: 'alert-body' }, h('div', null, h('b', { class: names ? 'bad' : 'good' }, String(names)), h('small', null, '人')),
        alerts.length ? h('ul', { class: 'names' },
          alerts.slice(0, 3).map((a) => h('li', null, h('span', null, h('b', null, a.student.name), ' ', h('small', null, a.lesson.name)),
            h('span', { class: 'redbadge' }, `${a.streak} 次`))),
          alerts.length > 3 && h('li', { class: 'more' }, `還有 ${alerts.length - 3} 筆，請見下方詳細資料`))
          : h('p', { class: 'ok-note' }, '目前沒有連續缺席 2 次以上的學生。'))),
    h('div', { class: 'bt w2 plain' },
      h('div', { class: 'top' }, h('span', { class: 'ico c-late' }, icon('bell')), h('span', { class: 'lbl' }, '家長通知追蹤')),
      scopedNotices.length ? [
        h('div', { class: 'nhead' }, h('b', { class: rateClass(replyRate) }, percent(replyRate)), h('small', null, '已回覆')),
        h('div', { class: 'stack tall', role: 'img', 'aria-label': parts.map(([, t, n]) => `${t} ${n}`).join('、') },
          parts.filter(([, , n]) => n).map(([color, , n]) => { const i = dot(color); i.style.flex = `${n} 1 0`; return i; })),
        h('ul', { class: 'legend' }, parts.map(([color, text, n]) => h('li', null, h('span', null, dot(color), text), h('b', null, String(n))))),
      ] : h('p', { class: 'mute' }, '這段期間沒有發出通知。')));

  const alertCard = h('div', { class: alerts.length ? 'card alert' : 'card' },
    h('h2', null, '連續缺席提醒'),
    h('p', { class: 'mute cap' }, '從最近一堂往回算，連續缺席 2 次以上；請假不算缺席。不受月份影響。'),
    alerts.length
      ? table(['學生', '班級', '連續次數', '最近缺席日', '家長回覆'], alerts.map((a) => ({
        warn: true,
        cells: [[h('b', null, a.student.name), ` ${a.student.grade}`], a.lesson.name,
          h('span', { class: 'redbadge' }, `${a.streak} 次`), dateText(a.last),
          noticeState(a.notices) ?? '沒有發出通知'],
      })), [2])
      : h('p', { class: 'good' }, '目前沒有連續缺席 2 次以上的學生。'));

  const alerted = new Set(alerts.map((a) => a.student.id));
  const shown = state.statsAll ? people : people.slice(0, 10);
  const peopleCard = card('個人出席率',
    `由低到高排序${people.length > shown.length ? '，目前顯示前 10 名' : ''}；紅底為連續缺席的學生。`,
    table(['學生', '應到', '出席', '請假', '遲到', '缺席', '出席率'], shown.map(({ student, count }) => ({
      warn: alerted.has(student.id),
      cells: [[h('b', null, student.name), ` ${student.grade}`, !student.is_active && h('small', { class: 'mute' }, student.is_deleted ? '（已刪除）' : '（已停用）')],
        count.total, ...['present', 'leave', 'late', 'absent'].map((s) => countNumber(s, count[s])), rateText(count.rate)],
    })), [1, 2, 3, 4, 5, 6]),
    people.length > 10 && h('div', { class: 'actions' }, h('button', {
      type: 'button',
      class: 'ghost',
      onclick: () => { state.statsAll = !state.statsAll; rerender(); },
    }, state.statsAll ? '只顯示前 10 名' : `顯示全部 ${people.length} 位`)));

  // LINE 發送狀態與重送只給櫃台
  const noticeCard = card('最近通知追蹤',
    `最新 8 則。家長通知：已發送 → 已讀 → 已回覆。${teacher ? '' : 'LINE 欄是傳到手機的結果。'}`,
    recent.length
      ? table(['發送時間', '學生', '班級', '類型', '狀態', !teacher && 'LINE'].filter(Boolean),
        recent.map(({ notice, lesson, student }) => ({
          cells: [timeText(notice.created_at), student?.name ?? '—', lesson.name, NOTICE_TYPE[notice.type],
            noticeState([notice]), ...(teacher ? [] : [deliveryState(notice)])],
        })))
      : h('p', { class: 'mute' }, '這段期間沒有發出通知。'));

  const resend = (delivery) => {
    const button = h('button', {
      type: 'button',
      class: 'ghost',
      onclick: () => ctx.act(button, async () => {
        await api.rpc('retry_delivery', { p_delivery_id: delivery.id });
        const result = await api.pushLine();
        return result ? `已重送：送出 ${result.sent} 則、失敗 ${result.failed} 則。`
          : '已改回待發送，但這次連不上推播程式；下次點名或審核時會一起送出。';
      }),
    }, '重送');
    return button;
  };
  const failedCard = !teacher && failed.length > 0 && h('div', { class: 'card alert' },
    h('h2', null, `LINE 發送失敗（${failed.length} 則）`),
    h('p', { class: 'mute cap' }, '不受月份與班級篩選影響。排除原因後按「重送」。'),
    table(['發送時間', '學生', '班級', '類型', '失敗原因', ''], failed.map(({ notice, delivery, lesson, student }) => ({
      cells: [timeText(notice.created_at), student?.name ?? '—', lesson.name, NOTICE_TYPE[notice.type],
        h('div', { class: 'reason' }, delivery.error ?? '未知錯誤'), resend(delivery)],
    }))));

  const note = h('p', { class: 'mute' }, '出席率 =（出席＋遲到）÷ 應到堂數；請假計入應到、不計入出席。');
  if (!total.total) {
    return [heading(title, intro), filters, failedCard,
      empty('這個月份與班級還沒有出缺席紀錄。請換一個月份，或等老師送出點名。'), alertCard, noticeCard, note];
  }

  return [
    heading(title, intro), filters, failedCard, bento,
    h('h2', null, '詳細資料'),
    alertCard, peopleCard, noticeCard, note,
  ];
}
