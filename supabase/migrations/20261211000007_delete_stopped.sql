-- 步驟 5C：刪除已停用的學生與班級。
-- 沒有任何點名、請假紀錄的真的刪掉；有紀錄的只標記 is_deleted（名單上看不到，統計照算）。

alter table public.students add column is_deleted boolean not null default false;
alter table public.students add constraint students_deleted_inactive check (not (is_deleted and is_active));
alter table public.classes add column is_deleted boolean not null default false;
alter table public.classes add constraint classes_deleted_inactive check (not (is_deleted and is_active));

-- 已刪除班級的名稱可以重新使用
alter table public.classes drop constraint classes_name_key;
create unique index classes_name_unique on public.classes (name) where not is_deleted;

create or replace function private.check_class(
  p_class_id uuid, p_name text, p_teacher_id uuid, p_start time, p_end time, p_weekdays int[]
) returns int[]
language plpgsql security definer set search_path = '' as $$
declare
  v_days int[];
begin
  if exists (
    select 1 from public.classes where name = p_name and not is_deleted and id is distinct from p_class_id
  ) then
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

-- 已刪除的學生不算重複，同一人可以重新建立
create or replace function private.guard_student_duplicate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if not new.is_active
       or (new.name = old.name and new.guardian_id = old.guardian_id and old.is_active) then
      return new;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('student-duplicate'));
  if exists (
    select 1
    from public.students s
    join public.guardians theirs on theirs.id = s.guardian_id
    join public.guardians mine on mine.id = new.guardian_id
    where s.id <> new.id and not s.is_deleted and s.name = new.name and theirs.phone = mine.phone
      and (tg_op = 'INSERT' or new.name <> old.name or new.guardian_id <> old.guardian_id or s.is_active)
  ) then
    raise exception '「%」已經建立過了（家長電話相同），請在名單上修改原本那一筆；若已停用，請按「重新啟用」', new.name;
  end if;
  return new;
end
$$;

-- 回傳 'removed'（真的刪掉）或 'hidden'（保留紀錄）
create function public.delete_student(p_student_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_student public.students;
begin
  perform private.require_desk();
  select * into v_student from public.students where id = p_student_id for update;
  if v_student.id is null or v_student.is_deleted then
    raise exception '找不到這位學生';
  end if;
  if v_student.is_active then
    raise exception '要先停用才能刪除';
  end if;

  if exists (select 1 from public.attendance where student_id = p_student_id)
     or exists (select 1 from public.leave_requests where student_id = p_student_id) then
    update public.students set is_deleted = true where id = p_student_id;
    return 'hidden';
  end if;

  delete from public.enrollments where student_id = p_student_id;
  delete from public.students where id = p_student_id;
  -- 家長沒有其他孩子、沒有登入帳號、也沒有任何通知或 LINE 資料時，一起刪掉
  delete from public.guardians g
  where g.id = v_student.guardian_id and g.user_id is null
    and not exists (select 1 from public.students where guardian_id = g.id)
    and not exists (select 1 from public.notifications where guardian_id = g.id)
    and not exists (select 1 from public.line_links where guardian_id = g.id)
    and not exists (select 1 from public.binding_codes where guardian_id = g.id);
  return 'removed';
end
$$;

create function public.delete_class(p_class_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_class public.classes;
begin
  perform private.require_desk();
  select * into v_class from public.classes where id = p_class_id for update;
  if v_class.id is null or v_class.is_deleted then
    raise exception '找不到這個班級';
  end if;
  if v_class.is_active then
    raise exception '要先停用才能刪除';
  end if;

  if exists (select 1 from public.attendance where class_id = p_class_id)
     or exists (select 1 from public.leave_requests where class_id = p_class_id) then
    update public.classes set is_deleted = true where id = p_class_id;
    return 'hidden';
  end if;

  delete from public.enrollments where class_id = p_class_id;
  delete from public.classes where id = p_class_id; -- 上課日跟著刪除
  return 'removed';
end
$$;

revoke all on function public.delete_student(uuid) from public, anon;
revoke all on function public.delete_class(uuid) from public, anon;
grant execute on function public.delete_student(uuid) to authenticated;
grant execute on function public.delete_class(uuid) to authenticated;
