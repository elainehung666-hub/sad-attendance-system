-- 步驟 7：LINE 綁定與推播用的資料庫函式（依 docs/02、03）
-- 只新增欄位與函式，不改動既有資料；用 `supabase migration up` 套用即可，不必重建資料庫。

-- claimed_at：推播程式正在處理這一則（避免兩次呼叫重複發送）
alter table public.deliveries
  add column attempts int not null default 0,
  add column claimed_at timestamptz;

create index on public.deliveries (status) where status = 'pending';

-- ---------- 產生綁定碼（家長產生自己的；櫃台可指定家長） ----------
-- 回傳的明碼只出現這一次，資料庫只存雜湊
create function public.create_binding_code(p_guardian_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  c_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; -- 去掉 0 O 1 I L
  v_role text := private.my_role();
  v_id uuid;
  v_pref text;
  v_bytes bytea;
  v_code text := '';
  v_expires timestamptz := now() + interval '24 hours';
begin
  if v_role = 'guardian' then
    v_id := private.my_guardian_id();
    if p_guardian_id is not null and p_guardian_id is distinct from v_id then
      raise exception '只能產生自己的綁定碼' using errcode = '42501';
    end if;
  elsif v_role = 'desk' then
    v_id := p_guardian_id;
  else
    raise exception '只有櫃台或家長可以產生綁定碼' using errcode = '42501';
  end if;

  -- 鎖住這位家長，同時按兩次只會留下最後一組碼
  select contact_pref into v_pref from public.guardians where id = v_id for update;
  if v_pref is null then
    raise exception '找不到這位家長';
  end if;
  if v_pref <> 'line' then
    raise exception '通知管道不是 LINE，請先請櫃台改成 LINE';
  end if;

  v_bytes := extensions.gen_random_bytes(8);
  for i in 0..7 loop
    v_code := v_code || substr(c_alphabet, get_byte(v_bytes, i) % length(c_alphabet) + 1, 1);
  end loop;

  -- 舊的未使用碼作廢
  delete from public.binding_codes where guardian_id = v_id and used_at is null;
  insert into public.binding_codes (guardian_id, code_hash, expires_at)
  values (v_id, encode(sha256(convert_to(v_code, 'UTF8')), 'hex'), v_expires);

  return jsonb_build_object('code', v_code, 'expires_at', v_expires);
end
$$;

-- ---------- 以下只給伺服器端的 Edge Function（service_role） ----------

-- 用綁定碼建立綁定。回傳 'linked' 或 'invalid'（錯誤、過期、已使用都算）
create function public.redeem_binding_code(p_code text, p_line_user_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_code public.binding_codes;
begin
  if coalesce(p_line_user_id, '') = '' then
    raise exception '缺少 LINE 使用者代號';
  end if;

  select * into v_code from public.binding_codes
  where code_hash = encode(sha256(convert_to(
      upper(regexp_replace(coalesce(p_code, ''), '[\s-]', '', 'g')), 'UTF8')), 'hex')
    and used_at is null and expires_at > now()
  for update;

  if v_code.id is null then
    return 'invalid';
  end if;

  -- 一個 LINE 帳號只綁一位家長、一位家長只綁一個 LINE 帳號：舊的先解除
  delete from public.line_links
  where line_user_id = p_line_user_id or guardian_id = v_code.guardian_id;
  insert into public.line_links (guardian_id, line_user_id)
  values (v_code.guardian_id, p_line_user_id);
  update public.binding_codes set used_at = now() where id = v_code.id;
  return 'linked';
end
$$;

-- 家長封鎖或刪除官方帳號時解除綁定
create function public.unlink_line(p_line_user_id text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.line_links where line_user_id = p_line_user_id;
  return found;
end
$$;

-- 認領待發送的紀錄。已解除綁定的改為略過；超過 5 分鐘沒回寫結果的可再認領
create function public.claim_line_deliveries(p_limit int default 50)
returns table (delivery_id uuid, line_user_id text, content text)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
begin
  update public.deliveries d set status = 'skipped', claimed_at = null
  from public.notifications n
  where n.id = d.notification_id and d.channel = 'line' and d.status = 'pending'
    and not exists (select 1 from public.line_links l where l.guardian_id = n.guardian_id);

  return query
  with picked as (
    select d.id, l.line_user_id, n.content
    from public.deliveries d
    join public.notifications n on n.id = d.notification_id
    join public.line_links l on l.guardian_id = n.guardian_id
    where d.channel = 'line' and d.status = 'pending'
      and (d.claimed_at is null or d.claimed_at < now() - interval '5 minutes')
    order by n.created_at, d.id
    limit p_limit
    for update of d skip locked
  )
  update public.deliveries d set claimed_at = now()
  from picked p
  where d.id = p.id
  returning d.id, p.line_user_id, p.content;
end
$$;

-- 回寫發送結果
create function public.finish_line_delivery(
  p_delivery_id uuid, p_ok boolean, p_attempts int, p_error text default null
) returns void
language sql security definer set search_path = '' as $$
  update public.deliveries
  set status = case when p_ok then 'sent' else 'failed' end,
      sent_at = case when p_ok then now() end,
      error = case when p_ok then null else left(coalesce(p_error, '未知錯誤'), 500) end,
      attempts = attempts + p_attempts,
      claimed_at = null
  where id = p_delivery_id and status = 'pending'
$$;

-- ---------- 櫃台重送失敗的紀錄 ----------
create function public.retry_delivery(p_delivery_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_guardian_id uuid;
begin
  if private.my_role() is distinct from 'desk' then
    raise exception '只有櫃台可以重送通知' using errcode = '42501';
  end if;

  select d.status, n.guardian_id into v_status, v_guardian_id
  from public.deliveries d
  join public.notifications n on n.id = d.notification_id
  where d.id = p_delivery_id and d.channel = 'line'
  for update of d;

  if v_status is null then
    raise exception '找不到這筆發送紀錄';
  end if;
  if v_status <> 'failed' then
    raise exception '只有發送失敗的通知可以重送';
  end if;
  if not exists (select 1 from public.line_links where guardian_id = v_guardian_id) then
    raise exception '家長目前沒有綁定 LINE';
  end if;

  update public.deliveries set status = 'pending', error = null, claimed_at = null
  where id = p_delivery_id;
end
$$;

-- ---------- 執行權限 ----------
-- Supabase 預設會把新函式開給 anon、authenticated，要先全部撤銷
revoke all on function public.create_binding_code(uuid) from public, anon;
revoke all on function public.retry_delivery(uuid) from public, anon;
revoke all on function public.redeem_binding_code(text, text) from public, anon, authenticated;
revoke all on function public.unlink_line(text) from public, anon, authenticated;
revoke all on function public.claim_line_deliveries(int) from public, anon, authenticated;
revoke all on function public.finish_line_delivery(uuid, boolean, int, text) from public, anon, authenticated;

grant execute on function public.create_binding_code(uuid) to authenticated;
grant execute on function public.retry_delivery(uuid) to authenticated;
grant execute on function public.redeem_binding_code(text, text) to service_role;
grant execute on function public.unlink_line(text) to service_role;
grant execute on function public.claim_line_deliveries(int) to service_role;
grant execute on function public.finish_line_delivery(uuid, boolean, int, text) to service_role;
