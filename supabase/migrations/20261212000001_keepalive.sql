-- 保活用：只回傳目前時間，不讀任何資料表。
-- 由 GitHub Actions 定期呼叫，讓免費專案持續有資料庫活動；不含任何個資。
create function public.keepalive() returns timestamptz
language sql stable
as $$ select now() $$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
