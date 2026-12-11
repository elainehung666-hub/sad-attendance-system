-- 步驟 4：點名、回覆、請假審核的資料庫函式（依 docs/03）
-- 出缺席、請假單、通知仍然沒有直接寫入權限，只能透過下面 6 個函式。
-- 每個函式先檢查「你是誰、能不能做」，任何一項不合格就整筆不寫入。

-- 記下請假單是從哪一則缺席通知提出的，取消時才能把那則通知改回「未回覆」
alter table public.leave_requests
  add column notification_id uuid references public.notifications (id) on delete set null;

-- ---------- 內部共用（一般使用者不能直接呼叫） ----------
create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Taipei')::date
$$;

-- 建立一則通知；家長的通知管道是 LINE 時另記一筆發送紀錄（已綁定＝待發送，未綁定＝略過）
create function private.notify(
  p_student_id uuid, p_change_id uuid, p_leave_id uuid, p_type text, p_content text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_guardian public.guardians;
  v_id uuid;
begin
  select g.* into v_guardian
  from public.guardians g
  join public.students s on s.guardian_id = g.id
  where s.id = p_student_id;

  insert into public.notifications (guardian_id, attendance_change_id, leave_request_id, type, content)
  values (v_guardian.id, p_change_id, p_leave_id, p_type, p_content)
  returning id into v_id;

  if v_guardian.contact_pref = 'line' then
    insert into public.deliveries (notification_id, channel, status)
    values (v_id, 'line',
      case when exists (select 1 from public.line_links where guardian_id = v_guardian.id)
        then 'pending' else 'skipped' end);
  end if;
end
$$;

-- 通知開頭：「姓名 MM/DD 班名」
create function private.lesson_label(p_class_id uuid, p_student_id uuid, p_date date) returns text
language sql stable security definer set search_path = '' as $$
  select s.name || ' ' || to_char(p_date, 'MM/DD') || ' ' || c.name
  from public.students s, public.classes c
  where s.id = p_student_id and c.id = p_class_id
$$;

revoke all on function private.today() from public;
revoke all on function private.notify(uuid, uuid, uuid, text, text) from public;
revoke all on function private.lesson_label(uuid, uuid, date) from public;

-- ---------- 老師：送出整班點名 ----------
-- p_records：[{"student_id": "...", "status": "present|absent|late|leave"}, ...]
create function public.submit_attendance(p_class_id uuid, p_date date, p_records jsonb)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_active boolean;
  v_row record;
  v_old public.attendance;
  v_attendance_id uuid;
  v_change_id uuid;
  v_type text;
  v_created int := 0;
  v_changed int := 0;
  v_notified int := 0;
begin
  if private.my_role() is distinct from 'teacher' or not private.teaches_class(p_class_id) then
    raise exception '只能為自己的班級點名' using errcode = '42501';
  end if;

  -- 鎖住班級：同一班的點名、請假、審核排隊處理，避免互相覆蓋
  select is_active into v_active from public.classes where id = p_class_id for update;

  if not v_active then
    raise exception '這個班級已停用，不能點名';
  end if;
  if p_date is null or p_date > private.today() then
    raise exception '不能點未來日期的名';
  end if;
  if p_records is null or jsonb_typeof(p_records) <> 'array' or jsonb_array_length(p_records) = 0 then
    raise exception '點名名單是空的';
  end if;

  if exists (
    select 1 from jsonb_to_recordset(p_records) as r(student_id uuid, status text)
    where r.student_id is null or r.status is null
      or r.status not in ('present', 'absent', 'leave', 'late')
  ) then
    raise exception '每位學生都要有出席、缺席、請假或遲到其中一種狀態';
  end if;

  -- 名單要和當天的班級名單完全一致（BR-13：入班日之後才出現）
  if exists (
    with sent as (
      select r.student_id from jsonb_to_recordset(p_records) as r(student_id uuid)
    ), roster as (
      select e.student_id
      from public.enrollments e
      join public.students s on s.id = e.student_id
      where e.class_id = p_class_id and s.is_active
        and e.joined_on <= p_date and (e.left_on is null or e.left_on >= p_date)
    )
    (select student_id from sent except all select student_id from roster)
    union all
    (select student_id from roster except all select student_id from sent)
  ) then
    raise exception '名單和當天的班級名單不一致（有人少了、多了或重複），請重新整理後再送出';
  end if;

  for v_row in
    select * from jsonb_to_recordset(p_records) as r(student_id uuid, status text)
  loop
    select * into v_old from public.attendance
    where class_id = p_class_id and student_id = v_row.student_id and class_date = p_date;

    if v_old.id is null then
      insert into public.attendance (class_id, student_id, class_date, status, marked_by)
      values (p_class_id, v_row.student_id, p_date, v_row.status, auth.uid())
      returning id into v_attendance_id;
      v_created := v_created + 1;
    elsif v_old.status <> v_row.status then
      update public.attendance set status = v_row.status, modified_at = now()
      where id = v_old.id;
      v_attendance_id := v_old.id;
      v_changed := v_changed + 1;
    else
      continue; -- BR-03：沒有改變就什麼都不做
    end if;

    insert into public.attendance_changes (attendance_id, old_status, new_status, changed_by, source)
    values (v_attendance_id, v_old.status, v_row.status, auth.uid(), 'roll_call')
    returning id into v_change_id;

    v_type := null;
    if v_row.status in ('absent', 'late') then
      v_type := v_row.status;
    elsif v_row.status = 'leave' then
      -- BR-17：櫃台已核准過這天的請假，就不重複通知
      if not exists (
        select 1 from public.leave_requests
        where class_id = p_class_id and student_id = v_row.student_id
          and class_date = p_date and status = 'approved'
      ) then
        v_type := 'leave_confirm';
      end if;
    elsif v_old.id is not null and (
      -- BR-16：改回出席，而且之前就這堂課通知過家長
      exists (
        select 1 from public.notifications n
        join public.attendance_changes ch on ch.id = n.attendance_change_id
        where ch.attendance_id = v_attendance_id
      ) or exists (
        select 1 from public.notifications n
        join public.leave_requests l on l.id = n.leave_request_id
        where l.class_id = p_class_id and l.student_id = v_row.student_id
          and l.class_date = p_date and n.type = 'leave_approved'
      )
    ) then
      v_type := 'correction';
    end if;

    if v_type is not null then
      perform private.notify(v_row.student_id, v_change_id, null, v_type,
        case when v_type = 'correction' then '更正：' else '' end
        || private.lesson_label(p_class_id, v_row.student_id, p_date) || '：'
        || case v_row.status when 'absent' then '缺席' when 'late' then '遲到'
             when 'leave' then '請假' else '出席' end);
      v_notified := v_notified + 1;
    end if;
  end loop;

  return jsonb_build_object('created', v_created, 'changed', v_changed, 'notified', v_notified);
end
$$;

-- ---------- 家長：通知標記已讀 ----------
create function public.mark_notifications_read()
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  if private.my_role() is distinct from 'guardian' then
    raise exception '只有家長可以標記通知已讀' using errcode = '42501';
  end if;

  update public.notifications set read_at = now()
  where guardian_id = private.my_guardian_id() and read_at is null;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- ---------- 家長：回覆「已知悉」 ----------
create function public.acknowledge_notification(p_notification_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note public.notifications;
begin
  if private.my_role() is distinct from 'guardian' then
    raise exception '只有家長可以回覆通知' using errcode = '42501';
  end if;

  select * into v_note from public.notifications
  where id = p_notification_id and guardian_id = private.my_guardian_id()
  for update;
  if v_note.id is null then
    raise exception '找不到這則通知' using errcode = '42501';
  end if;
  if v_note.replied_at is not null then
    raise exception '這則通知已經回覆過';
  end if;

  update public.notifications
  set read_at = coalesce(read_at, now()), reply_kind = 'acknowledged', replied_at = now()
  where id = v_note.id;
end
$$;

-- ---------- 家長：申請請假 ----------
-- 兩種用法：事前申請（班級、學生、日期），或從缺席通知提出（只給通知編號）
create function public.request_leave(
  p_reason text default null,
  p_detail text default null,
  p_class_id uuid default null,
  p_student_id uuid default null,
  p_date date default null,
  p_notification_id uuid default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_note public.notifications;
  v_class uuid := p_class_id;
  v_student uuid := p_student_id;
  v_date date := p_date;
  v_detail text := nullif(btrim(coalesce(p_detail, '')), '');
  v_status text;
  v_id uuid;
begin
  if private.my_role() is distinct from 'guardian' then
    raise exception '只有家長可以申請請假' using errcode = '42501';
  end if;
  if p_reason is not null and p_reason not in ('生病', '家庭事務', '學校活動') then
    raise exception '請假原因只能選生病、家庭事務、學校活動，其他請寫在說明';
  end if;
  if p_reason is null and v_detail is null then
    raise exception '請選擇請假原因或填寫說明';
  end if;

  if p_notification_id is not null then
    select * into v_note from public.notifications
    where id = p_notification_id and guardian_id = private.my_guardian_id()
    for update;
    if v_note.id is null then
      raise exception '找不到這則通知' using errcode = '42501';
    end if;
    if v_note.type <> 'absent' then
      raise exception '只有缺席通知可以提出請假';
    end if;
    -- 「已知悉」之後仍可改提請假；已經提過請假的不能再提
    if v_note.reply_kind = 'leave' then
      raise exception '這則通知已經提出過請假，如需修改請聯絡櫃台';
    end if;

    select a.class_id, a.student_id, a.class_date, a.status
      into v_class, v_student, v_date, v_status
    from public.attendance_changes ch
    join public.attendance a on a.id = ch.attendance_id
    where ch.id = v_note.attendance_change_id;
  end if;

  if v_student is null or not coalesce(private.my_child(v_student), false) then
    raise exception '只能替自己的孩子請假' using errcode = '42501';
  end if;

  perform 1 from public.classes where id = v_class for update;

  if p_notification_id is not null then
    -- 鎖住班級後重讀：老師可能剛改過
    select status into v_status from public.attendance
    where class_id = v_class and student_id = v_student and class_date = v_date;
    if v_status <> 'absent' then
      raise exception '這堂課的紀錄已經不是缺席，不需要從這則通知請假';
    end if;
  else
    if v_date is null or v_date < private.today() then
      raise exception '事前請假只能選今天以後的日期；過去的缺席請從缺席通知提出';
    end if;
    if not exists (
      select 1 from public.enrollments e
      join public.students s on s.id = e.student_id
      join public.classes c on c.id = e.class_id
      where e.class_id = v_class and e.student_id = v_student and s.is_active and c.is_active
        and e.joined_on <= v_date and (e.left_on is null or e.left_on >= v_date)
    ) then
      raise exception '孩子在這一天不在這個班';
    end if;
    if not exists (
      select 1 from public.class_weekdays
      where class_id = v_class and weekday = extract(isodow from v_date)
    ) then
      raise exception '這一天不是這個班的上課日';
    end if;
  end if;

  if exists (
    select 1 from public.leave_requests
    where class_id = v_class and student_id = v_student and class_date = v_date
      and status in ('pending', 'approved')
  ) then
    raise exception '這一天已經有待審核或已核准的請假';
  end if;

  insert into public.leave_requests
    (class_id, student_id, class_date, reason, detail, source, submitted_by, notification_id)
  values (v_class, v_student, v_date, p_reason, v_detail,
    case when p_notification_id is null then 'advance' else 'reply' end,
    auth.uid(), p_notification_id)
  returning id into v_id;

  if p_notification_id is not null then
    update public.notifications
    set read_at = coalesce(read_at, now()), reply_kind = 'leave',
        reply_text = concat_ws('：', p_reason, v_detail), replied_at = now()
    where id = p_notification_id;
  end if;

  return v_id;
end
$$;

-- ---------- 家長：取消待審核的請假 ----------
create function public.cancel_leave(p_leave_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_leave public.leave_requests;
begin
  if private.my_role() is distinct from 'guardian' then
    raise exception '只有家長可以取消請假' using errcode = '42501';
  end if;

  select * into v_leave from public.leave_requests where id = p_leave_id;
  if v_leave.id is null or not private.my_child(v_leave.student_id) then
    raise exception '找不到這張請假單' using errcode = '42501';
  end if;

  perform 1 from public.classes where id = v_leave.class_id for update;
  select * into v_leave from public.leave_requests where id = p_leave_id for update;
  if v_leave.status <> 'pending' then
    raise exception '只有待審核的請假可以取消';
  end if;

  update public.leave_requests set status = 'cancelled' where id = p_leave_id;

  -- 從缺席通知提出的：通知變回「已讀、未回覆」
  update public.notifications
  set reply_kind = null, reply_text = null, replied_at = null
  where id = v_leave.notification_id;
end
$$;

-- ---------- 櫃台：審核請假 ----------
create function public.review_leave(p_leave_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_leave public.leave_requests;
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
  v_attendance_id uuid;
begin
  if private.my_role() is distinct from 'desk' then
    raise exception '只有櫃台可以審核請假' using errcode = '42501';
  end if;
  if p_approve is null then
    raise exception '請選擇核准或退回';
  end if;

  select * into v_leave from public.leave_requests where id = p_leave_id;
  if v_leave.id is null then
    raise exception '找不到這張請假單';
  end if;

  perform 1 from public.classes where id = v_leave.class_id for update;
  select * into v_leave from public.leave_requests where id = p_leave_id for update;
  if v_leave.status <> 'pending' then
    raise exception '這張請假單目前是「%」，不能重複處理',
      case v_leave.status when 'approved' then '已核准' when 'rejected' then '已退回' else '已取消' end;
  end if;
  if not p_approve and v_note is null then
    raise exception '退回請假要填寫理由';
  end if;

  update public.leave_requests
  set status = case when p_approve then 'approved' else 'rejected' end,
      reviewed_by = auth.uid(), reviewed_at = now(), review_note = v_note
  where id = p_leave_id;

  -- BR-11：核准後，當天紀錄若是「缺席」改成「請假」
  if p_approve then
    update public.attendance set status = 'leave', modified_at = now()
    where class_id = v_leave.class_id and student_id = v_leave.student_id
      and class_date = v_leave.class_date and status = 'absent'
    returning id into v_attendance_id;

    if v_attendance_id is not null then
      insert into public.attendance_changes (attendance_id, old_status, new_status, changed_by, source)
      values (v_attendance_id, 'absent', 'leave', auth.uid(), 'leave_approval');
    end if;
  end if;

  perform private.notify(v_leave.student_id, null, p_leave_id,
    case when p_approve then 'leave_approved' else 'leave_rejected' end,
    private.lesson_label(v_leave.class_id, v_leave.student_id, v_leave.class_date)
      || case when p_approve then ' 請假已核准' else ' 請假已退回：' || v_note end);
end
$$;

-- ---------- 執行權：未登入者一律不能呼叫 ----------
revoke all on function public.submit_attendance(uuid, date, jsonb) from public, anon;
revoke all on function public.mark_notifications_read() from public, anon;
revoke all on function public.acknowledge_notification(uuid) from public, anon;
revoke all on function public.request_leave(text, text, uuid, uuid, date, uuid) from public, anon;
revoke all on function public.cancel_leave(uuid) from public, anon;
revoke all on function public.review_leave(uuid, boolean, text) from public, anon;

grant execute on function public.submit_attendance(uuid, date, jsonb) to authenticated;
grant execute on function public.mark_notifications_read() to authenticated;
grant execute on function public.acknowledge_notification(uuid) to authenticated;
grant execute on function public.request_leave(text, text, uuid, uuid, date, uuid) to authenticated;
grant execute on function public.cancel_leave(uuid) to authenticated;
grant execute on function public.review_leave(uuid, boolean, text) to authenticated;
