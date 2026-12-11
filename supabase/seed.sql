-- 虛構資料（人名、電話皆為杜撰）。不含任何帳號與密碼：
-- 登入帳號由 scripts/create-accounts.mjs 建立後再連到這裡的老師與家長。
-- 日期一律相對於「今天」（台北時間），之後重建仍有近期資料。

create temporary table t_today as
  select (now() at time zone 'Asia/Taipei')::date as d;

-- 固定 id，讓程式與測試找得到
create function pg_temp.id(kind int, n int) returns uuid language sql immutable as $$
  select (lpad(kind::text, 8, '0') || '-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;

-- kind：1 老師、2 家長、3 學生、4 班級
insert into public.teachers (id, name, subject) values
  (pg_temp.id(1, 1), '王大明', '數學'),   -- 老師甲
  (pg_temp.id(1, 2), '李美華', '英文');   -- 老師乙

insert into public.guardians (id, name, relation, phone, contact_pref)
select pg_temp.id(2, n), name, relation,
       '0900-000-' || lpad(n::text, 3, '0'),
       (array['line', 'line', 'sms', 'web'])[1 + (n - 1) % 4]
from (values
  (1, '陳媽媽', '母'), (2, '林爸爸', '父'), (3, '黃媽媽', '母'), (4, '張爸爸', '父'),
  (5, '吳媽媽', '母'), (6, '劉媽媽', '母'), (7, '蔡爸爸', '父'), (8, '楊媽媽', '母'),
  (9, '許奶奶', '祖母'), (10, '鄭媽媽', '母'), (11, '謝爸爸', '父'), (12, '郭媽媽', '母'),
  (13, '洪爸爸', '父'), (14, '邱媽媽', '母'), (15, '曾媽媽', '母'), (16, '廖爸爸', '父'),
  (17, '賴媽媽', '母'), (18, '周阿姨', '阿姨')
) as g(n, name, relation);
-- 家長甲 = 陳媽媽(1)、家長乙 = 林爸爸(2)

insert into public.classes (id, name, teacher_id, room, start_time, end_time) values
  (pg_temp.id(4, 1), '國中數學 A 班', pg_temp.id(1, 1), '201 教室', '18:30', '20:30'),
  (pg_temp.id(4, 2), '國中數學 B 班', pg_temp.id(1, 1), '202 教室', '18:30', '20:30'),
  (pg_temp.id(4, 3), '國中英文班',     pg_temp.id(1, 2), '101 教室', '17:00', '18:30');

insert into public.class_weekdays (class_id, weekday) values
  (pg_temp.id(4, 1), 1), (pg_temp.id(4, 1), 3), (pg_temp.id(4, 1), 5),
  (pg_temp.id(4, 2), 2), (pg_temp.id(4, 2), 4),
  (pg_temp.id(4, 3), 2), (pg_temp.id(4, 3), 6);

-- 學生 1～15：數學 A 班；16～18：數學 B 班；2、19、20：英文班
-- 學生 15 是 7 天前才入班（BR-13）
insert into public.students (id, name, grade, guardian_id, enrolled_date)
select pg_temp.id(3, s.n), s.name, s.grade, pg_temp.id(2, s.guardian),
       t.d - case when s.n = 15 then 7 else 60 end
from t_today t, (values
  (1, '陳小安', '國一', 1), (2, '林小宇', '國一', 2), (3, '黃小晴', '國一', 3),
  (4, '張小凱', '國一', 4), (5, '吳小恩', '國一', 5), (6, '劉小柔', '國一', 6),
  (7, '蔡小翔', '國一', 7), (8, '楊小庭', '國一', 8), (9, '許小樂', '國一', 9),
  (10, '鄭小宸', '國一', 10), (11, '謝小彤', '國一', 11), (12, '郭小睿', '國一', 12),
  (13, '洪小妍', '國一', 13), (14, '邱小哲', '國一', 14), (15, '曾小語', '國一', 15),
  (16, '廖小威', '國二', 16), (17, '賴小萱', '國二', 17), (18, '周小傑', '國二', 18),
  (19, '黃小寧', '國一', 3), (20, '張小薇', '國一', 4)
) as s(n, name, grade, guardian);
-- 林小宇（家長乙的孩子）只上英文班
-- 黃小晴同時上數學 A 班與英文班（可複選班級）

insert into public.enrollments (class_id, student_id, joined_on)
select pg_temp.id(4, e.class_no), s.id, s.enrolled_date
from (values
  (1, 1), (1, 3), (1, 4), (1, 5), (1, 6), (1, 7), (1, 8), (1, 9),
  (1, 10), (1, 11), (1, 12), (1, 13), (1, 14), (1, 15), (1, 19),
  (2, 16), (2, 17), (2, 18),
  (3, 2), (3, 3), (3, 20)
) as e(class_no, student_no)
join public.students s on s.id = pg_temp.id(3, e.student_no);

-- 過去 6 週（不含今天）每個上課日的點名
insert into public.attendance (class_id, student_id, class_date, status, marked_at)
select e.class_id, e.student_id, day::date,
       case (right(e.student_id::text, 2)::int * 7 + (t.d - day::date)) % 23
         when 0 then 'absent' when 5 then 'late' when 11 then 'leave' else 'present' end,
       (day::date + c.start_time) at time zone 'Asia/Taipei'
from t_today t
cross join public.enrollments e
join public.classes c on c.id = e.class_id
cross join lateral generate_series(t.d - 42, t.d - 1, interval '1 day') as day
join public.class_weekdays w
  on w.class_id = e.class_id and w.weekday = extract(isodow from day)
where day::date >= e.joined_on;

-- 讓一位學生連續缺席：張小凱最近兩堂（BR-07）
update public.attendance set status = 'absent'
where id in (
  select id from public.attendance
  where student_id = pg_temp.id(3, 4)
  order by class_date desc limit 2);

-- 兩個固定情境：家長甲、乙的孩子各有一堂最近的缺席
update public.attendance set status = 'absent'
where id in (
  select distinct on (student_id) id from public.attendance
  where student_id in (pg_temp.id(3, 1), pg_temp.id(3, 2))
  order by student_id, class_date desc);

insert into public.attendance_changes (attendance_id, new_status, changed_at, source)
select id, status, marked_at, 'roll_call' from public.attendance;

-- 請假單。上課日用「今天之後的下一個上課日」
create function pg_temp.next_class(p_class uuid, p_after int) returns date
language sql as $$
  select day::date
  from t_today t
  cross join lateral generate_series(t.d + p_after, t.d + p_after + 6, interval '1 day') as day
  join public.class_weekdays w
    on w.class_id = p_class and w.weekday = extract(isodow from day)
  order by day limit 1
$$;

insert into public.leave_requests
  (class_id, student_id, class_date, reason, detail, source, status, reviewed_at, review_note)
values
  -- 家長甲：待審核
  (pg_temp.id(4, 1), pg_temp.id(3, 1), pg_temp.next_class(pg_temp.id(4, 1), 1),
   '家庭事務', null, 'advance', 'pending', null, null),
  -- 家長乙：待審核
  (pg_temp.id(4, 3), pg_temp.id(3, 2), pg_temp.next_class(pg_temp.id(4, 3), 1),
   '生病', '腸胃不舒服', 'advance', 'pending', null, null),
  -- 已核准
  (pg_temp.id(4, 2), pg_temp.id(3, 16), pg_temp.next_class(pg_temp.id(4, 2), 1),
   '學校活動', null, 'advance', 'approved', now(), null),
  -- 已退回
  (pg_temp.id(4, 1), pg_temp.id(3, 5), pg_temp.next_class(pg_temp.id(4, 1), 1),
   null, '想去看電影', 'advance', 'rejected', now(), '非必要事由，請盡量到班');

-- 最近 14 天的缺席／遲到／請假通知（BR-01）
insert into public.notifications
  (guardian_id, attendance_change_id, type, content, created_at, read_at, reply_kind, replied_at)
select s.guardian_id, ch.id,
       case a.status when 'leave' then 'leave_confirm' else a.status end,
       '【點名系統】' || s.name || ' ' || to_char(a.class_date, 'MM/DD') || ' ' || c.name || '：'
         || case a.status when 'absent' then '缺席，請回覆是否請假。' when 'late' then '遲到，請家長留意。'
              else '請假，如資訊有誤請聯絡櫃台。' end,
       a.marked_at,
       -- 超過 3 天的視為家長已讀並回覆
       case when a.class_date < t.d - 3 then a.marked_at + interval '1 hour' end,
       case when a.class_date < t.d - 3 then 'acknowledged' end,
       case when a.class_date < t.d - 3 then a.marked_at + interval '2 hours' end
from t_today t
cross join public.attendance a
join public.attendance_changes ch on ch.attendance_id = a.id
join public.students s on s.id = a.student_id
join public.classes c on c.id = a.class_id
where a.status <> 'present' and a.class_date >= t.d - 14;

-- 審核結果通知
insert into public.notifications (guardian_id, leave_request_id, type, content)
select s.guardian_id, l.id,
       'leave_' || l.status,
       '【點名系統】' || s.name || ' ' || to_char(l.class_date, 'MM/DD') || ' ' || c.name || ' 請假'
         || case l.status when 'approved' then '已核准。' else '已退回：' || l.review_note end
from public.leave_requests l
join public.students s on s.id = l.student_id
join public.classes c on c.id = l.class_id
where l.status in ('approved', 'rejected');

-- 尚無任何 LINE 綁定（步驟 7），選 LINE 的家長記為「略過」
insert into public.deliveries (notification_id, channel, status)
select n.id, 'line', 'skipped'
from public.notifications n
join public.guardians g on g.id = n.guardian_id
where g.contact_pref = 'line';

drop table t_today;
