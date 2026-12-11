-- 步驟 5：通知改成完整句子（網頁訊息中心與步驟 7 的 LINE 訊息共用）
-- 只換掉 private.notify 組文字的部分；呼叫它的函式不用改，執行權維持原樣。
create or replace function private.notify(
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
  values (v_guardian.id, p_change_id, p_leave_id, p_type,
    '【點名系統】' || p_content || case p_type
      when 'absent' then '，請回覆是否請假。'
      when 'late' then '，請家長留意。'
      when 'leave_confirm' then '，如資訊有誤請聯絡櫃台。'
      when 'correction' then '。'
      when 'leave_approved' then '。'
      else '' end)  -- 退回通知以櫃台填的理由結尾，不另加標點
  returning id into v_id;

  if v_guardian.contact_pref = 'line' then
    insert into public.deliveries (notification_id, channel, status)
    values (v_id, 'line',
      case when exists (select 1 from public.line_links where guardian_id = v_guardian.id)
        then 'pending' else 'skipped' end);
  end if;
end
$$;
