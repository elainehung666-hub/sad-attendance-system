// 各角色首頁的唯讀小清單。完整功能在步驟 5。
// 三種角色用的查詢看起來可以拿到很多資料，實際回傳哪幾列由資料庫權限決定。

const time = (value) => value.slice(0, 5);
const classTime = (c) => `${time(c.start_time)}–${time(c.end_time)}`;

async function classList(api) {
  const classes = await api.get('classes?select=name,room,start_time,end_time,is_active,'
    + 'enrollments(left_on,students(is_active))&order=name');
  return classes.map((c) => ({
    title: c.name + (c.is_active ? '' : '（已停用）'),
    detail: `${c.room}・${classTime(c)}`,
    count: c.enrollments.filter((e) => !e.left_on && e.students?.is_active).length,
  }));
}

async function childList(api) {
  const children = await api.get('students?select=name,grade,'
    + 'enrollments(left_on,classes(name,room,start_time,end_time))&order=name');
  return children.map((s) => ({
    title: `${s.name}（${s.grade}）`,
    detail: s.enrollments.filter((e) => !e.left_on && e.classes)
      .map((e) => `${e.classes.name}・${e.classes.room}・${classTime(e.classes)}`)
      .join('、') || '目前沒有課程',
  }));
}

export const HOMES = {
  desk: { label: '櫃台', heading: '全校班級', load: classList, empty: '還沒有任何班級。' },
  teacher: { label: '老師', heading: '我的班級', load: classList, empty: '目前沒有指派給你的班級，請洽櫃台。' },
  guardian: { label: '家長', heading: '我的孩子', load: childList, empty: '還沒有連結到學生資料，請洽櫃台。' },
};
