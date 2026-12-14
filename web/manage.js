// 櫃台維護：班級總覽、學生與家長名單（新增、修改、停用、重新啟用、刪除已停用的）。
// 欄位檢查由資料庫函式做；被拒絕時顯示原因，表單裡填的內容保留。
import { bindingPanel, createCodeButton } from './binding.js';
import { loadClasses, loadStudents, loadTeachers } from './data.js';
import { highlight } from './highlight.js';
import {
  CONTACT_TEXT, rosterOn, today, weekdaysText,
} from './stats.js';
import {
  classCard, classTime, empty, h, heading, icon,
} from './ui.js';

const GRADES = ['國一', '國二', '國三', '高一', '高二', '高三'];
const RELATIONS = ['母', '父', '祖母', '祖父', '阿姨', '叔叔'];

const stoppedMark = (item) => (item.is_active ? '' : '（已停用）');
const labeled = (text, control) => h('label', null, text, control);
const textInput = (value, props) => h('input', { type: 'text', value, maxlength: '20', ...props });
const options = (list, value) => h('select', null,
  list.map(([v, text]) => h('option', { value: v, selected: v === value }, text)));
const checkbox = (value, text, checked) => {
  const input = h('input', { type: 'checkbox', value, checked });
  return { input, node: h('label', null, input, text) };
};
const chosen = (boxes) => boxes.filter((b) => b.input.checked).map((b) => b.input.value);
const group = (title, boxes) => h('fieldset', null, h('legend', null, title), h('div', { class: 'chips' }, boxes.map((b) => b.node)));

// 表單：送出成功就關掉表單並顯示訊息
function editor(ctx, { title, note, submitText, save }, ...fields) {
  const submit = h('button', { type: 'submit' }, submitText);
  const close = () => { ctx.state.form = null; ctx.rerender(); };
  return h('div', { class: 'card plain' }, // plain：整張表單不上關鍵字顏色
    h('h2', null, title),
    note && h('p', { class: 'mute cap' }, note),
    h('form', {
      class: 'editor',
      novalidate: true,
      onsubmit: (event) => {
        event.preventDefault();
        ctx.act(submit, async () => {
          const done = await save();
          ctx.state.form = null;
          return done;
        });
      },
    }, fields, h('div', { class: 'actions' }, submit,
      h('button', { type: 'button', class: 'ghost', onclick: close }, '取消'))));
}

const openForm = (ctx, key) => { ctx.state.form = key; ctx.state.confirm = null; ctx.rerender(); };

// 停用要再按一次確定；重新啟用直接做。key 用來記住正在確認哪一筆
function activeButtons(ctx, {
  key, item, rpcName, deleteName, idName, warning,
}) {
  const set = (button, active) => ctx.act(button, async () => {
    await ctx.api.rpc(rpcName, { [idName]: item.id, p_active: active });
    ctx.state.confirm = null;
    return active ? `已重新啟用 ${item.name}。` : `已停用 ${item.name}。`;
  });
  const confirm = (value) => { ctx.state.confirm = value; ctx.rerender(); };
  const cancel = () => h('button', { type: 'button', class: 'ghost', onclick: () => confirm(null) }, '先不要');
  if (!item.is_active) {
    // 刪除無法復原，同樣要再按一次確定
    if (ctx.state.confirm === key) {
      const sure = h('button', {
        type: 'button',
        onclick: () => ctx.act(sure, async () => {
          const result = await ctx.api.rpc(deleteName, { [idName]: item.id });
          ctx.state.confirm = null;
          return result === 'hidden' ? `已從名單移除 ${item.name}，過去紀錄保留。` : `已刪除 ${item.name}。`;
        }),
      }, '確定刪除');
      return [h('small', { class: 'mute' }, '刪除後無法復原；有點名或請假紀錄的，紀錄仍保留在統計裡。'), sure, cancel()];
    }
    const on = h('button', { type: 'button', class: 'ghost', onclick: () => set(on, true) }, '重新啟用');
    return [on, h('button', { type: 'button', class: 'ghost', onclick: () => confirm(key) }, '刪除')];
  }
  if (ctx.state.confirm !== key) {
    return h('button', { type: 'button', class: 'ghost', onclick: () => confirm(key) }, '停用');
  }
  const yes = h('button', { type: 'button', onclick: () => set(yes, false) }, '確定停用');
  return [
    h('small', { class: 'mute' }, warning),
    yes,
    cancel(),
  ];
}

// ---------- 班級總覽 ----------
function classForm(ctx, teachers, lesson) {
  const name = textInput(lesson?.name, { placeholder: '例如：國中自然班' });
  const teacher = options([['', '請選擇'], ...teachers.map((t) => [t.id, `${t.name}（${t.subject}）`])],
    lesson?.teacher_id ?? '');
  const room = textInput(lesson?.room, { placeholder: '例如：203 教室' });
  const meets = new Set(lesson?.class_weekdays.map((w) => w.weekday));
  const days = [...'一二三四五六日'].map((text, i) => checkbox(String(i + 1), `週${text}`, meets.has(i + 1)));
  const start = h('input', { type: 'time', value: lesson?.start_time.slice(0, 5) ?? '18:30' });
  const end = h('input', { type: 'time', value: lesson?.end_time.slice(0, 5) ?? '20:30' });

  return editor(ctx, {
    title: lesson ? `修改班級：${lesson.name}` : '新增班級',
    note: lesson ? '換授課老師後，原本的老師就看不到這個班。' : '建立後，到「學生與家長」替這個班加學生。',
    submitText: lesson ? '儲存修改' : '新增班級',
    save: async () => {
      const args = {
        p_name: name.value,
        p_teacher_id: teacher.value || null,
        p_room: room.value,
        p_start: start.value || null,
        p_end: end.value || null,
        p_weekdays: chosen(days).map(Number),
      };
      if (lesson) await ctx.api.rpc('update_class', { p_class_id: lesson.id, ...args });
      else await ctx.api.rpc('create_class', args);
      return `已${lesson ? '儲存' : '新增'}班級 ${name.value.trim()}。`;
    },
  },
  labeled('班級名稱', name), labeled('授課老師', teacher), labeled('教室', room),
  group('上課日（至少選一天）', days), labeled('開始時間', start), labeled('結束時間', end));
}

export async function classes(ctx) {
  const { api, state } = ctx;
  const [all, teachers] = await Promise.all([loadClasses(api), loadTeachers(api)]);
  const list = all.filter((c) => !c.is_deleted);

  const subjectOf = new Map(teachers.map((t) => [t.id, t.subject]));
  const head = new Set(list.flatMap((c) => rosterOn(c.enrollments, today()).map((s) => s.id)));
  const see = (id) => { state.studentClass = id; state.q = ''; ctx.go('students'); };
  const kpi = (n, label) => h('div', null, h('b', null, String(n)), h('span', null, label));

  return [
    heading('班級總覽', '掌握每個班級的老師、上課時段與人數。', state.form === 'class:new' ? null : [
      h('button', { type: 'button', onclick: () => openForm(ctx, 'class:new') }, icon('plus'), '新增班級'),
      h('button', { type: 'button', class: 'link', onclick: () => see('all') }, '查看學生名單 ›')]),
    state.form === 'class:new' && classForm(ctx, teachers),
    h('div', { class: 'kpis plain' }, kpi(list.length, '開課班級'), kpi(teachers.length, '授課老師'), kpi(head.size, '在班學生')),
    list.length ? h('div', { class: 'pgrid' }, list.map((c, i) => (state.form === `class:${c.id}`
      ? h('div', { class: 'editing' }, classForm(ctx, teachers, c))
      : classCard({
        index: i,
        glyph: (subjectOf.get(c.teacher_id) ?? c.name)[0],
        eyebrow: `${c.teachers?.name ?? '未指定'}老師`,
        title: c.name + stoppedMark(c),
        lines: [['clock', `每週${weekdaysText(c.class_weekdays.map((w) => w.weekday))} ${classTime(c)}`], ['pin', c.room]],
        body: h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'ghost', onclick: () => openForm(ctx, `class:${c.id}`) }, '修改'),
          activeButtons(ctx, {
            key: `class:${c.id}`,
            item: c,
            rpcName: 'set_class_active',
            deleteName: 'delete_class',
            idName: 'p_class_id',
            warning: '停用後不能點名，過去紀錄保留。',
          })),
        count: rosterOn(c.enrollments, today()).length,
        footer: h('button', { type: 'button', class: 'link', onclick: () => see(c.id) }, '查看名單 ›'),
      }))))
      : empty('還沒有任何班級。'),
  ];
}

// ---------- 學生與家長 ----------
const currentClassIds = (student) => student.enrollments.filter((e) => !e.left_on).map((e) => e.class_id);

function studentForm(ctx, { lessons, guardians }, student) {
  const name = textInput(student?.name, { placeholder: '例如：林小明' });
  const gradeList = student && !GRADES.includes(student.grade) ? [student.grade, ...GRADES] : GRADES;
  const grade = options(gradeList.map((g) => [g, g]), student?.grade ?? GRADES[0]);

  const mine = new Set(student ? currentClassIds(student) : []);
  const boxes = lessons.filter((c) => c.is_active).map((c) => checkbox(c.id, c.name, mine.has(c.id)));

  const describe = (g) => `${g.name}（${g.relation}）${g.phone}`;
  const picker = options([
    ...(student ? [] : [['', '建立新家長']]),
    ...guardians.map((g) => [g.id, describe(g)]),
  ], student?.guardian_id ?? '');

  const guardianName = textInput('', { placeholder: '例如：林媽媽' });
  const relation = textInput('', { maxlength: '10', list: 'relations', placeholder: '例如：母' });
  const phone = h('input', { type: 'tel', maxlength: '12', placeholder: '0912-345-678' });
  const pref = options(Object.entries(CONTACT_TEXT), 'line');
  const fields = h('div', { class: 'fields' },
    labeled('家長姓名', guardianName), labeled('關係', relation), labeled('電話', phone), labeled('通知管道', pref),
    h('datalist', { id: 'relations' }, RELATIONS.map((r) => h('option', { value: r }))));
  const hint = h('p', { class: 'mute cap' });

  // 換家長時帶入那位家長的資料；新增學生選現有家長時不在這裡改家長資料
  const pick = () => {
    const g = guardians.find((x) => x.id === picker.value);
    guardianName.value = g?.name ?? '';
    relation.value = g?.relation ?? '';
    phone.value = g?.phone ?? '';
    pref.value = g?.contact_pref ?? 'line';
    fields.hidden = !student && Boolean(g);
    const children = (g?.students ?? []).map((s) => s.name).join('、');
    if (!g) hint.textContent = '';
    else if (!student) hint.textContent = `目前的孩子：${children || '無'}。要改家長資料，請到孩子那一列按「修改」。`;
    else hint.textContent = `下面的資料修改後，會一起套用到這位家長的孩子：${children || '（目前沒有其他孩子）'}。`;
  };
  picker.addEventListener('change', pick);
  pick();

  return editor(ctx, {
    title: student ? `修改學生：${student.name}` : '新增學生',
    note: student ? '取消勾選班級＝今天起退出該班；過去的紀錄保留。' : '建立後，老師從今天起可以點到名。',
    submitText: student ? '儲存修改' : '新增學生',
    save: async () => {
      const args = {
        p_name: name.value,
        p_grade: grade.value,
        p_class_ids: chosen(boxes),
        p_guardian_id: picker.value || null,
        p_guardian_name: guardianName.value,
        p_relation: relation.value,
        p_phone: phone.value.trim(),
        p_contact_pref: pref.value,
      };
      if (student) await ctx.api.rpc('update_student', { p_student_id: student.id, ...args });
      else {
        await ctx.api.rpc('create_student_with_guardian', args);
        ctx.state.q = '';
        ctx.state.studentClass = 'all';
      }
      return `已${student ? '儲存' : '新增'}學生 ${name.value.trim()}。`;
    },
  },
  labeled('學生姓名', name), labeled('年級', grade),
  boxes.length ? group('班級（可複選）', boxes) : h('p', { class: 'mute' }, '目前沒有可以報名的班級，請先到「班級總覽」新增。'),
  labeled('家長', picker), hint, fields);
}

export async function students(ctx) {
  const { api, state } = ctx;
  const [allLessons, { students: all, guardians: parents }] = await Promise.all([loadClasses(api), loadStudents(api)]);
  const lessons = allLessons.filter((c) => !c.is_deleted);
  const list = all.filter((s) => !s.is_deleted);
  const guardians = parents.map((g) => ({ ...g, students: g.students.filter((s) => !s.is_deleted) }));
  const data = { lessons, guardians };
  const lessonOf = new Map(lessons.map((c) => [c.id, c]));
  const guardianOf = new Map(guardians.map((g) => [g.id, g]));
  const filter = lessonOf.has(state.studentClass) ? state.studentClass : 'all';
  state.q ??= '';

  const row = (s) => {
    if (state.form === `student:${s.id}`) return h('div', { class: 'row editing' }, studentForm(ctx, data, s));
    const guardian = guardianOf.get(s.guardian_id);
    const names = currentClassIds(s).map((id) => lessonOf.get(id)).filter(Boolean).map((c) => c.name + stoppedMark(c));
    const code = state.code?.key === s.id;
    return h('div', { class: 'row student' },
      h('div', null, h('b', null, s.name), ` ${s.grade}${stoppedMark(s)}`),
      h('div', { class: 'plain' }, names.length ? names.map((n) => h('span', { class: 'tag' }, n)) : h('span', { class: 'mute' }, '未報名')),
      h('small', { class: 'mute' }, guardian
        ? `${guardian.name}（${guardian.relation}）・${guardian.phone}・${CONTACT_TEXT[guardian.contact_pref]}` : '—'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'ghost', onclick: () => openForm(ctx, `student:${s.id}`) }, '修改'),
        guardian?.contact_pref === 'line' && !code
          && createCodeButton(ctx, { guardianId: guardian.id, key: s.id }),
        activeButtons(ctx, {
          key: `student:${s.id}`,
          item: s,
          rpcName: 'set_student_active',
          deleteName: 'delete_student',
          idName: 'p_student_id',
          warning: '停用後不再出現在點名單，過去紀錄保留。',
        })),
      code && bindingPanel(ctx, guardian.name));
  };

  // 篩選和搜尋只重畫清單，打字時游標不會跑掉
  const results = h('div');
  const show = () => {
    const picked = list
      .filter((s) => (filter === 'all' || currentClassIds(s).includes(filter)) && s.name.includes(state.q.trim()))
      .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.name.localeCompare(b.name, 'zh-Hant'));
    results.replaceChildren(
      h('p', { class: 'mute cap' }, `共 ${picked.length} 位`),
      picked.length ? h('div', { class: 'rows' },
        h('div', { class: 'row student head plain' }, ['姓名', '報名班級', '家長聯絡方式', ''].map((t) => h('span', null, t))),
        picked.map(row)) : empty('找不到符合的學生，請換個姓名或班級。'));
  };
  show();

  const search = h('input', {
    type: 'search',
    value: state.q,
    placeholder: '搜尋學生姓名',
    'aria-label': '搜尋學生姓名',
    oninput: (event) => { state.q = event.target.value; show(); highlight(results); },
  });
  const byClass = options([['all', '全部班級'], ...lessons.map((c) => [c.id, c.name + stoppedMark(c)])], filter);
  byClass.setAttribute('aria-label', '依班級篩選');
  byClass.addEventListener('change', () => { state.studentClass = byClass.value; ctx.rerender(); });

  return [
    heading('學生與家長名單', '通知會依各家長的偏好管道發送。', state.form === 'student:new' ? null
      : h('button', { type: 'button', onclick: () => openForm(ctx, 'student:new') }, icon('plus'), '新增學生')),
    state.form === 'student:new' && studentForm(ctx, data),
    h('div', { class: 'bar' }, byClass, search),
    results,
  ];
}
