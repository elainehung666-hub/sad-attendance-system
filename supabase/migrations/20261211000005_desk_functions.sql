-- 步驟 5C：櫃台維護班級、學生與家長的函式（依 docs/03）
-- 只新增函式與放寬一個檢查，不改動既有資料；用 `supabase migration up` 套用即可，不必重建資料庫。

-- 退班從「今天起」生效：left_on 記昨天。當天才入班又退班時，left_on 會比 joined_on 早一天。
alter table public.enrollments drop constraint enrollments_check;
alter table public.enrollments
  add constraint enrollments_check check (left_on is null or left_on >= joined_on - 1);

-- ---------- 內部共用（一般使用者不能直接呼叫） ----------
create function private.require_desk() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if private.my_role() is distinct from 'desk' then
    raise exception '只有櫃台可以維護班級、學生與家長' using errcode = '42501';
  end if;
end
$$;

-- 去掉前後空白；空的或太長就拒絕
create function private.clean(p_value text, p_label text, p_max int) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text := btrim(coalesce(p_value, ''), E' \t\r\n　');
begin
  if v = '' then
    raise exception '請填寫%', p_label;
  end if;
  if char_length(v) > p_max then
    raise exception '%最多 % 個字', p_label, p_max;
  end if;
  return v;
end
$$;

-- BR-14 的檢查；回傳整理好的上課日
create function private.check_class(
  p_class_id uuid, p_name text, p_teacher_id uuid, p_start time, p_end time, p_weekdays int[]
) returns int[]
language plpgsql security definer set search_path = '' as $$
declare
  v_days int[];
begin
  if exists (select 1 from public.classes where name = p_name and id is distinct from p_class_id) then
    raise exception '已經有「%」這個班級名稱，請換一個', p_name;
  end if;
  if not exists (select 1 from public.teachers where id = p_teacher_id) then
    raise exception '請選擇授課老師';
  end if;
  if p_start is null or p_end is null then
    raise exception '請填寫開始與結束時間';
  end if;
  if p_end <= p_start then
    raise exception '結束時間要晚於開始時間';
  end if;

  select array_agg(distinct d order by d) into v_days from unnest(p_weekdays) as d where d is not null;
  if v_days is null then
    raise exception '至少要選一個上課日';
  end if;
  if exists (select 1 from unnest(v_days) as d where d not between 1 and 7) then
    raise exception '上課日只能是週一到週日';
  end if;
  return v_days;
end
$$;

-- 電話格式與通知管道
create function private.check_guardian(p_phone text, p_contact_pref text) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if coalesce(p_phone, '') !~ '^09[0-9]{2}-[0-9]{3}-[0-9]{3}$' then
    raise exception '電話格式要像 0912-345-678';
  end if;
  if coalesce(p_contact_pref, '') not in ('line', 'sms', 'web') then
    raise exception '請選擇通知管道';
  end if;
end
$$;

-- 讓學生的班級等於 p_class_ids（只動未停用的班級；停用班級的紀錄維持原狀）
create function private.set_enrollments(p_student_id uuid, p_class_ids uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_ids uuid[];
begin
  select coalesce(array_agg(distinct c), '{}') into v_ids
  from unnest(p_class_ids) as c where c is not null;

  if exists (
    select 1 from unnest(v_ids) as x(id)
    where not exists (select 1 from public.classes c where c.id = x.id and c.is_active)
  ) then
    raise exception '選到的班級不存在或已停用，請重新整理後再選';
  end if;

  -- 和點名、請假用同一把鎖，避免同時修改；依 id 順序鎖，避免互相卡住
  perform 1 from public.classes c
  where c.id = any (v_ids)
     or exists (select 1 from public.enrollments e where e.class_id = c.id and e.student_id = p_student_id)
  order by c.id for update;

  -- 退班：今天起不在點名單上
  update public.enrollments e
  set left_on = greatest(private.today() - 1, e.joined_on - 1)
  from public.classes c
  where c.id = e.class_id and c.is_active
    and e.student_id = p_student_id and e.left_on is null
    and not (e.class_id = any (v_ids));

  -- 加回退過的班：沿用原本的入班日
  update public.enrollments set left_on = null
  where student_id = p_student_id and class_id = any (v_ids) and left_on is not null;

  insert into public.enrollments (class_id, student_id, joined_on)
  select x.id, p_student_id, private.today() from unnest(v_ids) as x(id)
  on conflict (class_id, student_id) do nothing;
end
$$;

revoke all on function private.require_desk() from public;
revoke all on function private.clean(text, text, int) from public;
revoke all on function private.check_class(uuid, text, uuid, time, time, int[]) from public;
revoke all on function private.check_guardian(text, text) from public;
revoke all on function private.set_enrollments(uuid, uuid[]) from public;

-- ---------- 班級 ----------
create function public.create_class(
  p_name text, p_teacher_id uuid, p_room text, p_start time, p_end time, p_weekdays int[]
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_room text;
  v_days int[];
  v_id uuid;
begin
  perform private.require_desk();
  v_name := private.clean(p_name, '班級名稱', 20);
  v_room := private.clean(p_room, '教室', 20);
  v_days := private.check_class(null, v_name, p_teacher_id, p_start, p_end, p_weekdays);

  insert into public.classes (name, teacher_id, room, start_time, end_time)
  values (v_name, p_teacher_id, v_room, p_start, p_end)
  returning id into v_id;
  insert into public.class_weekdays (class_id, weekday) select v_id, d from unnest(v_days) as d;
  return v_id;
end
$$;

create function public.update_class(
  p_class_id uuid, p_name text, p_teacher_id uuid, p_room text, p_start time, p_end time, p_weekdays int[]
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_room text;
  v_days int[];
begin
  perform private.require_desk();
  perform 1 from public.classes where id = p_class_id for update;
  if not found then
    raise exception '找不到這個班級';
  end if;
  v_name := private.clean(p_name, '班級名稱', 20);
  v_room := private.clean(p_room, '教室', 20);
  v_days := private.check_class(p_class_id, v_name, p_teacher_id, p_start, p_end, p_weekdays);

  update public.classes
  set name = v_name, teacher_id = p_teacher_id, room = v_room, start_time = p_start, end_time = p_end
  where id = p_class_id;
  delete from public.class_weekdays where class_id = p_class_id;
  insert into public.class_weekdays (class_id, weekday) select p_class_id, d from unnest(v_days) as d;
end
$$;

-- 停用或重新啟用。待審核的請假單不動，由櫃台自己處理
create function public.set_class_active(p_class_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_desk();
  update public.classes set is_active = p_active where id = p_class_id;
  if not found then
    raise exception '找不到這個班級';
  end if;
end
$$;

-- ---------- 學生與家長 ----------
-- p_guardian_id 有值：用現有家長（家長欄位不看）；沒有值：用家長欄位建立新家長
create function public.create_student_with_guardian(
  p_name text,
  p_grade text,
  p_class_ids uuid[],
  p_guardian_id uuid default null,
  p_guardian_name text default null,
  p_relation text default null,
  p_phone text default null,
  p_contact_pref text default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_grade text;
  v_guardian uuid := p_guardian_id;
  v_phone text := btrim(coalesce(p_phone, ''));
  v_id uuid;
begin
  perform private.require_desk();
  v_name := private.clean(p_name, '學生姓名', 20);
  v_grade := private.clean(p_grade, '年級', 10);
  if coalesce(cardinality(p_class_ids), 0) = 0 then
    raise exception '至少要選一個班級';
  end if;

  if v_guardian is null then
    perform private.check_guardian(v_phone, p_contact_pref);
    insert into public.guardians (name, relation, phone, contact_pref)
    values (private.clean(p_guardian_name, '家長姓名', 20), private.clean(p_relation, '關係', 10),
      v_phone, p_contact_pref)
    returning id into v_guardian;
  elsif not exists (select 1 from public.guardians where id = v_guardian) then
    raise exception '找不到選擇的家長，請重新整理後再選';
  end if;

  insert into public.students (name, grade, guardian_id, enrolled_date)
  values (v_name, v_grade, v_guardian, private.today())
  returning id into v_id;
  perform private.set_enrollments(v_id, p_class_ids);
  return v_id;
end
$$;

-- 修改學生、換家長（只能換成現有家長），並更新所選家長的資料
create function public.update_student(
  p_student_id uuid,
  p_name text,
  p_grade text,
  p_class_ids uuid[],
  p_guardian_id uuid,
  p_guardian_name text,
  p_relation text,
  p_phone text,
  p_contact_pref text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
  v_grade text;
  v_phone text := btrim(coalesce(p_phone, ''));
begin
  perform private.require_desk();
  perform 1 from public.students where id = p_student_id for update;
  if not found then
    raise exception '找不到這位學生';
  end if;
  v_name := private.clean(p_name, '學生姓名', 20);
  v_grade := private.clean(p_grade, '年級', 10);
  -- 原本有可選的班，就不能全部拿掉（要整個停用請按「停用」）
  if coalesce(cardinality(p_class_ids), 0) = 0 and exists (
    select 1 from public.enrollments e join public.classes c on c.id = e.class_id
    where e.student_id = p_student_id and e.left_on is null and c.is_active
  ) then
    raise exception '至少要選一個班級；如果學生不上課了，請改按「停用」';
  end if;

  perform private.check_guardian(v_phone, p_contact_pref);
  update public.guardians
  set name = private.clean(p_guardian_name, '家長姓名', 20),
      relation = private.clean(p_relation, '關係', 10),
      phone = v_phone, contact_pref = p_contact_pref
  where id = p_guardian_id;
  if not found then
    raise exception '找不到選擇的家長，請重新整理後再選';
  end if;

  update public.students set name = v_name, grade = v_grade, guardian_id = p_guardian_id
  where id = p_student_id;
  perform private.set_enrollments(p_student_id, p_class_ids);
end
$$;

create function public.set_student_active(p_student_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_desk();
  update public.students set is_active = p_active where id = p_student_id;
  if not found then
    raise exception '找不到這位學生';
  end if;
end
$$;

-- ---------- 執行權：未登入者一律不能呼叫 ----------
revoke all on function public.create_class(text, uuid, text, time, time, int[]) from public, anon;
revoke all on function public.update_class(uuid, text, uuid, text, time, time, int[]) from public, anon;
revoke all on function public.set_class_active(uuid, boolean) from public, anon;
revoke all on function public.create_student_with_guardian(text, text, uuid[], uuid, text, text, text, text)
  from public, anon;
revoke all on function public.update_student(uuid, text, text, uuid[], uuid, text, text, text, text)
  from public, anon;
revoke all on function public.set_student_active(uuid, boolean) from public, anon;

grant execute on function public.create_class(text, uuid, text, time, time, int[]) to authenticated;
grant execute on function public.update_class(uuid, text, uuid, text, time, time, int[]) to authenticated;
grant execute on function public.set_class_active(uuid, boolean) to authenticated;
grant execute on function public.create_student_with_guardian(text, text, uuid[], uuid, text, text, text, text)
  to authenticated;
grant execute on function public.update_student(uuid, text, text, uuid[], uuid, text, text, text, text)
  to authenticated;
grant execute on function public.set_student_active(uuid, boolean) to authenticated;
