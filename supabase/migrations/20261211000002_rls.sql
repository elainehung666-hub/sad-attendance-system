-- 步驟 2：權限規則（依 docs/03 權限矩陣）
-- 兩道關卡：grant 決定「能不能碰這張表」，RLS 決定「看得到哪幾列」。

-- ---------- 判斷身分用的函式 ----------
-- 放在 private（不對外開放的 schema）。用 security definer 查表，避免規則互相遞迴。
create schema private;

create function private.my_role() returns text
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid()
$$;

create function private.my_teacher_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.teachers where user_id = auth.uid()
$$;

create function private.my_guardian_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.guardians where user_id = auth.uid()
$$;

-- 這個班是不是我教的
create function private.teaches_class(p_class_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.classes
    where id = p_class_id and teacher_id = private.my_teacher_id())
$$;

-- 這位學生有沒有在我的班
create function private.teaches_student(p_student_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.enrollments e
    join public.classes c on c.id = e.class_id
    where e.student_id = p_student_id and c.teacher_id = private.my_teacher_id())
$$;

-- 這位學生是不是我的孩子
create function private.my_child(p_student_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.students
    where id = p_student_id and guardian_id = private.my_guardian_id())
$$;

-- 我的孩子有沒有在這個班
create function private.child_in_class(p_class_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.enrollments e
    join public.students s on s.id = e.student_id
    where e.class_id = p_class_id and s.guardian_id = private.my_guardian_id())
$$;

-- 這位老師有沒有教我的孩子
create function private.teaches_my_child(p_teacher_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.classes c
    where c.teacher_id = p_teacher_id and private.child_in_class(c.id))
$$;

-- 這則通知是不是來自我的班
create function private.teaches_notification(p_change_id uuid, p_leave_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.attendance_changes ch
    join public.attendance a on a.id = ch.attendance_id
    where ch.id = p_change_id and private.teaches_class(a.class_id))
  or exists (
    select 1 from public.leave_requests l
    where l.id = p_leave_id and private.teaches_class(l.class_id))
$$;

revoke all on all functions in schema private from public;
grant usage on schema private to authenticated;
grant execute on all functions in schema private to authenticated;

-- ---------- 資料表權限（先全部收回，再逐項開放） ----------
revoke all on all tables in schema public from anon, authenticated;
grant all on all tables in schema public to service_role;

-- binding_codes 不開放讀取（步驟 7 用函式產生）
grant select on
  public.profiles, public.teachers, public.guardians, public.students,
  public.classes, public.class_weekdays, public.enrollments, public.attendance,
  public.attendance_changes, public.leave_requests, public.notifications,
  public.deliveries, public.line_links
to authenticated;

-- 櫃台的寫入（實際能寫的人由下面的 RLS 限制為櫃台）
grant insert, update on public.classes, public.students, public.enrollments to authenticated;
grant insert, update, delete on public.class_weekdays to authenticated;
-- 不開放 user_id：帳號與老師／家長的連結只由伺服器端設定
grant insert (name, subject), update (name, subject) on public.teachers to authenticated;
grant insert (name, relation, phone, contact_pref), update (name, relation, phone, contact_pref)
  on public.guardians to authenticated;

-- ---------- RLS ----------
alter table public.profiles           enable row level security;
alter table public.teachers           enable row level security;
alter table public.guardians          enable row level security;
alter table public.students           enable row level security;
alter table public.classes            enable row level security;
alter table public.class_weekdays     enable row level security;
alter table public.enrollments        enable row level security;
alter table public.attendance         enable row level security;
alter table public.attendance_changes enable row level security;
alter table public.leave_requests     enable row level security;
alter table public.notifications      enable row level security;
alter table public.deliveries         enable row level security;
alter table public.line_links         enable row level security;
alter table public.binding_codes      enable row level security;

-- profiles：讀自己；櫃台讀全部。沒有任何寫入權限，所以改不了 role
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or private.my_role() = 'desk');

-- teachers
create policy teachers_select on public.teachers for select to authenticated
  using (private.my_role() = 'desk' or user_id = auth.uid() or private.teaches_my_child(id));
create policy teachers_insert on public.teachers for insert to authenticated
  with check (private.my_role() = 'desk');
create policy teachers_update on public.teachers for update to authenticated
  using (private.my_role() = 'desk') with check (private.my_role() = 'desk');

-- guardians：老師不能直接讀（D5），改用 class_guardian_contacts()
create policy guardians_select on public.guardians for select to authenticated
  using (private.my_role() = 'desk' or user_id = auth.uid());
create policy guardians_insert on public.guardians for insert to authenticated
  with check (private.my_role() = 'desk');
create policy guardians_update on public.guardians for update to authenticated
  using (private.my_role() = 'desk') with check (private.my_role() = 'desk');

-- students
create policy students_select on public.students for select to authenticated
  using (private.my_role() = 'desk'
         or private.teaches_student(id)
         or guardian_id = private.my_guardian_id());
create policy students_insert on public.students for insert to authenticated
  with check (private.my_role() = 'desk');
create policy students_update on public.students for update to authenticated
  using (private.my_role() = 'desk') with check (private.my_role() = 'desk');

-- classes
create policy classes_select on public.classes for select to authenticated
  using (private.my_role() = 'desk'
         or teacher_id = private.my_teacher_id()
         or private.child_in_class(id));
create policy classes_insert on public.classes for insert to authenticated
  with check (private.my_role() = 'desk');
create policy classes_update on public.classes for update to authenticated
  using (private.my_role() = 'desk') with check (private.my_role() = 'desk');

-- class_weekdays：看得到班級就看得到上課日
create policy class_weekdays_select on public.class_weekdays for select to authenticated
  using (exists (select 1 from public.classes c where c.id = class_id));
create policy class_weekdays_desk on public.class_weekdays for all to authenticated
  using (private.my_role() = 'desk') with check (private.my_role() = 'desk');

-- enrollments
create policy enrollments_select on public.enrollments for select to authenticated
  using (private.my_role() = 'desk'
         or private.teaches_class(class_id)
         or private.my_child(student_id));
create policy enrollments_insert on public.enrollments for insert to authenticated
  with check (private.my_role() = 'desk');
create policy enrollments_update on public.enrollments for update to authenticated
  using (private.my_role() = 'desk') with check (private.my_role() = 'desk');

-- attendance、leave_requests：只讀。寫入由步驟 4 的函式處理
create policy attendance_select on public.attendance for select to authenticated
  using (private.my_role() = 'desk'
         or private.teaches_class(class_id)
         or private.my_child(student_id));
create policy leave_requests_select on public.leave_requests for select to authenticated
  using (private.my_role() = 'desk'
         or private.teaches_class(class_id)
         or private.my_child(student_id));

-- attendance_changes：櫃台、老師（自己班）；家長看不到
create policy attendance_changes_select on public.attendance_changes for select to authenticated
  using (private.my_role() in ('desk', 'teacher')
         and exists (select 1 from public.attendance a where a.id = attendance_id));

-- notifications：已讀與回覆由步驟 4 的函式處理
create policy notifications_select on public.notifications for select to authenticated
  using (private.my_role() = 'desk'
         or guardian_id = private.my_guardian_id()
         or private.teaches_notification(attendance_change_id, leave_request_id));

-- deliveries：櫃台、老師（自己班）
create policy deliveries_select on public.deliveries for select to authenticated
  using (private.my_role() in ('desk', 'teacher')
         and exists (select 1 from public.notifications n where n.id = notification_id));

-- line_links：家長讀自己的綁定狀態
create policy line_links_select on public.line_links for select to authenticated
  using (guardian_id = private.my_guardian_id());

-- binding_codes：啟用 RLS 但沒有任何規則 = 一般使用者完全碰不到

-- ---------- 老師查詢家長稱呼（只回傳允許的欄位） ----------
create function public.class_guardian_contacts(p_class_id uuid)
returns table (student_id uuid, guardian_name text, relation text, contact_pref text)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.teaches_class(p_class_id) then
    raise exception '只能查詢自己班級的家長' using errcode = '42501';
  end if;

  return query
    select s.id, g.name, g.relation, g.contact_pref
    from public.enrollments e
    join public.students s on s.id = e.student_id
    join public.guardians g on g.id = s.guardian_id
    where e.class_id = p_class_id and e.left_on is null and s.is_active;
end
$$;

revoke all on function public.class_guardian_contacts(uuid) from public, anon;
grant execute on function public.class_guardian_contacts(uuid) to authenticated;
