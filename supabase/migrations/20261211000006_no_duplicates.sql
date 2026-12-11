-- 步驟 5C：避免重複建立同一位學生或家長。
-- 判斷方式：家長＝同姓名且同電話；學生＝同姓名且家長電話相同（停用的也算）。
-- 只擋之後的新增與修改，已經存在的資料不動。

create function private.guard_guardian_duplicate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- 姓名、電話都沒變就不檢查，原本就重複的舊資料仍可修改其他欄位
  if tg_op = 'UPDATE' and new.name = old.name and new.phone = old.phone then
    return new;
  end if;
  -- 同時送出兩次時排隊檢查
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('guardian-duplicate'));
  if exists (
    select 1 from public.guardians g
    where g.id <> new.id and g.name = new.name and g.phone = new.phone
  ) then
    raise exception '已經有同姓名、同電話的家長「%」，請在「家長」欄選現有的那一位', new.name;
  end if;
  return new;
end
$$;

create function private.guard_student_duplicate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    -- 停用不檢查；沒改姓名、家長，也不是重新啟用，就不檢查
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
    where s.id <> new.id and s.name = new.name and theirs.phone = mine.phone
      -- 重新啟用舊資料時，只擋「另一筆正在使用中」的重複
      and (tg_op = 'INSERT' or new.name <> old.name or new.guardian_id <> old.guardian_id or s.is_active)
  ) then
    raise exception '「%」已經建立過了（家長電話相同），請在名單上修改原本那一筆；若已停用，請按「重新啟用」', new.name;
  end if;
  return new;
end
$$;

revoke all on function private.guard_guardian_duplicate() from public;
revoke all on function private.guard_student_duplicate() from public;

create trigger guardians_no_duplicate before insert or update of name, phone on public.guardians
  for each row execute function private.guard_guardian_duplicate();
create trigger students_no_duplicate before insert or update of name, guardian_id, is_active on public.students
  for each row execute function private.guard_student_duplicate();
