// 畫面需要的查詢都放這裡，不碰畫面，測試可以直接呼叫。
// 查詢看起來可以拿到很多資料，實際回傳哪幾列由資料庫權限決定。

const NOTICE = 'id,type,content,created_at,read_at,reply_kind,reply_text,replied_at';

export const loadClasses = (api) => api.get('classes?select=id,name,teacher_id,room,start_time,end_time,is_active,is_deleted,teachers(name),'
  + 'class_weekdays(weekday),enrollments(student_id,joined_on,left_on,students(id,name,grade,is_active,is_deleted))'
  + '&order=name');

export const loadTeachers = (api) => api.get('teachers?select=id,name,subject&order=name');

// 櫃台的學生與家長名單（家長電話只有櫃台和本人讀得到）
export async function loadStudents(api) {
  const [students, guardians] = await Promise.all([
    api.getAll('students?select=id,name,grade,is_active,is_deleted,guardian_id,enrollments(class_id,left_on)&order=name,id'),
    api.getAll('guardians?select=id,name,relation,phone,contact_pref,students(name,is_deleted)&order=name,id'),
  ]);
  return { students, guardians };
}

// 老師只能透過函式拿家長稱呼與通知管道（不含電話）
export const loadContacts = (api, classId) => api.rpc('class_guardian_contacts', { p_class_id: classId });

export async function loadRollCall(api, classId, date) {
  const lesson = `class_id=eq.${classId}&class_date=eq.${date}`;
  const [history, records, leaves] = await Promise.all([
    api.getAll(`attendance?class_id=eq.${classId}&select=student_id,class_date,status&order=class_date.desc,student_id`),
    api.get(`attendance?${lesson}&select=student_id,status,marked_at,modified_at,`
      + `attendance_changes(notifications(${NOTICE}))`),
    api.get(`leave_requests?${lesson}&status=in.(pending,approved)&select=student_id,status,reason,detail`),
  ]);
  return { history, records, leaves };
}

export async function loadChildren(api) {
  const [guardians, children] = await Promise.all([
    api.get('guardians?select=name,relation,contact_pref'),
    api.get('students?select=id,name,grade,is_active,enrollments(joined_on,left_on,'
      + 'classes(id,name,room,start_time,end_time,is_active,is_deleted,class_weekdays(weekday),teachers(name)))&order=name'),
  ]);
  return { guardian: guardians[0], children };
}

// 家長自己的 LINE 綁定狀態（沒綁定是空陣列）
export const loadLineLink = async (api) => (await api.get('line_links?select=linked_at'))[0] ?? null;

export const loadAttendance = (api) => api.getAll(
  'attendance?select=student_id,class_id,class_date,status&order=class_date.desc,class_id,student_id');

export const loadNotices = (api) => api.getAll(`notifications?select=${NOTICE}&order=created_at,id`);

export const unreadCount = async (api) => (await api.get('notifications?read_at=is.null&select=id')).length;

export const loadLeaves = (api) => api.getAll('leave_requests?select=id,class_id,student_id,class_date,reason,detail,'
  + 'source,status,submitted_at,reviewed_at,review_note,notification_id&order=submitted_at.desc,id');

// 儀表板要的資料。老師只拿得到自己班的（由資料庫權限決定）
export async function loadStats(api) {
  const lesson = '(class_id,student_id,class_date)';
  const [classes, records, notices] = await Promise.all([
    loadClasses(api),
    loadAttendance(api),
    // notifications 和 leave_requests 之間有兩個關聯，要指定用哪一個
    api.getAll('notifications?select=id,type,created_at,read_at,reply_kind,reply_text,replied_at,'
      + 'deliveries(id,status,error),'
      + `attendance_changes(attendance${lesson}),leave_requests!notifications_leave_request_id_fkey${lesson}`
      + '&order=created_at.desc,id'),
  ]);
  return { classes, records, notices };
}

// 櫃台的請假清單，帶出學生、班級與家長稱呼
export async function loadLeaveQueue(api) {
  const select = 'select=id,class_date,reason,detail,source,status,submitted_at,reviewed_at,review_note,'
    + 'enrollments(students(name,grade,guardians(name,relation)),classes(name))';
  const [pending, done] = await Promise.all([
    api.getAll(`leave_requests?${select}&status=eq.pending&order=class_date,submitted_at`),
    api.get(`leave_requests?${select}&status=in.(approved,rejected)&reviewed_at=not.is.null&order=reviewed_at.desc&limit=10`),
  ]);
  return { pending, done };
}
