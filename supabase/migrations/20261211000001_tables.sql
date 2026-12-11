-- 步驟 2：資料表（依 docs/03 資料字典）

-- 登入帳號的角色。id 等於 auth.users.id；使用者不可自行修改（見 rls.sql）
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('desk', 'teacher', 'guardian')),
  display_name text not null
);

create table public.teachers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles (id) on delete set null,
  name text not null,
  subject text not null
);

create table public.guardians (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references public.profiles (id) on delete set null,
  name text not null,
  relation text not null,
  phone text not null check (phone ~ '^09[0-9]{2}-[0-9]{3}-[0-9]{3}$'),
  contact_pref text not null default 'web' check (contact_pref in ('line', 'sms', 'web'))
);

create table public.students (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  grade text not null,
  guardian_id uuid not null references public.guardians (id),
  enrolled_date date not null,
  is_active boolean not null default true
);

create table public.classes (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  teacher_id uuid not null references public.teachers (id),
  room text not null,
  start_time time not null,
  end_time time not null,
  is_active boolean not null default true,
  check (end_time > start_time)
);

-- weekday：1 = 週一 … 7 = 週日
create table public.class_weekdays (
  class_id uuid not null references public.classes (id) on delete cascade,
  weekday int not null check (weekday between 1 and 7),
  primary key (class_id, weekday)
);

create table public.enrollments (
  class_id uuid not null references public.classes (id),
  student_id uuid not null references public.students (id),
  joined_on date not null,
  left_on date,
  primary key (class_id, student_id),
  check (left_on is null or left_on >= joined_on)
);

create table public.attendance (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null,
  student_id uuid not null,
  class_date date not null,
  status text not null check (status in ('present', 'absent', 'leave', 'late')),
  marked_by uuid references public.profiles (id) on delete set null,
  marked_at timestamptz not null default now(),
  modified_at timestamptz,
  note text,
  unique (class_id, student_id, class_date),
  foreign key (class_id, student_id) references public.enrollments (class_id, student_id)
);

-- 修改歷程：一般使用者沒有寫入權限，只由資料庫函式新增
create table public.attendance_changes (
  id uuid primary key default gen_random_uuid(),
  attendance_id uuid not null references public.attendance (id),
  old_status text check (old_status in ('present', 'absent', 'leave', 'late')),
  new_status text not null check (new_status in ('present', 'absent', 'leave', 'late')),
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now(),
  source text not null check (source in ('roll_call', 'leave_approval'))
);

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  class_id uuid not null,
  student_id uuid not null,
  class_date date not null,
  reason text check (reason in ('生病', '家庭事務', '學校活動')),
  detail text,
  source text not null check (source in ('advance', 'reply')),
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  submitted_by uuid references public.profiles (id) on delete set null,
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  foreign key (class_id, student_id) references public.enrollments (class_id, student_id),
  -- BR-05：原因與說明至少一項
  check (reason is not null or btrim(coalesce(detail, '')) <> ''),
  -- BR-12：退回須填理由
  check (status <> 'rejected' or btrim(coalesce(review_note, '')) <> '')
);

-- 同班、同生、同日最多一筆待審核或已核准
create unique index leave_requests_one_active
  on public.leave_requests (class_id, student_id, class_date)
  where status in ('pending', 'approved');

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  guardian_id uuid not null references public.guardians (id),
  attendance_change_id uuid references public.attendance_changes (id),
  leave_request_id uuid references public.leave_requests (id),
  type text not null check (type in
    ('absent', 'late', 'leave_confirm', 'correction', 'leave_approved', 'leave_rejected')),
  content text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  reply_kind text check (reply_kind in ('acknowledged', 'leave')),
  reply_text text,
  replied_at timestamptz,
  -- 兩個來源欄位恰有一個有值
  check (num_nonnulls(attendance_change_id, leave_request_id) = 1),
  -- 同一來源同一類型只一筆
  unique (attendance_change_id, type),
  unique (leave_request_id, type)
);

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null references public.notifications (id) on delete cascade,
  channel text not null check (channel in ('line', 'sms', 'web')),
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'failed', 'skipped')),
  error text,
  sent_at timestamptz
);

create table public.line_links (
  guardian_id uuid primary key references public.guardians (id),
  line_user_id text not null unique,
  linked_at timestamptz not null default now()
);

create table public.binding_codes (
  id uuid primary key default gen_random_uuid(),
  guardian_id uuid not null references public.guardians (id),
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz
);

-- 常用查詢與權限判斷會用到的索引
create index on public.students (guardian_id);
create index on public.classes (teacher_id);
create index on public.enrollments (student_id);
create index on public.attendance (class_id, class_date);
create index on public.attendance (student_id);
create index on public.attendance_changes (attendance_id);
create index on public.leave_requests (student_id);
create index on public.notifications (guardian_id);
create index on public.deliveries (notification_id);
create index on public.binding_codes (guardian_id);
