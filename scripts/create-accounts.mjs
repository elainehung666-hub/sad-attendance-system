// 建立測試帳號，並連到 seed.sql 的老師與家長資料。重複執行沒有問題。
// 使用伺服器金鑰，只能在自己的電腦執行，不可放進前端。
import { ACCOUNTS, env } from './accounts.mjs';

const url = env('SUPABASE_URL');
const key = env('SUPABASE_SERVICE_ROLE_KEY');

// 目標不是本機時，先說明對象，要加 --yes 才會真的執行
if (!/^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url) && !process.argv.includes('--yes')) {
  console.log(`目標是雲端：${url}\n確認無誤請加上 --yes，例如：npm run cloud:accounts -- --yes`);
  process.exit(1);
}

async function call(method, path, body, prefer) {
  // 剛重建完資料庫時服務可能還沒就緒，遇到 5xx 稍等再試
  for (let attempt = 1; ; attempt += 1) {
    const res = await fetch(url + path, {
      method,
      headers: {
        apikey: key,
        // 新版金鑰（sb_secret_…）只放 apikey；舊版 JWT 金鑰仍需 Authorization
        ...(key.startsWith('sb_') ? {} : { Authorization: `Bearer ${key}` }),
        'Content-Type': 'application/json',
        ...(prefer && { Prefer: prefer }),
      },
      body: body && JSON.stringify(body),
    });
    const text = await res.text();
    if (res.ok) return text ? JSON.parse(text) : null;
    if (res.status < 500 || attempt >= 15) throw new Error(`${method} ${path} → ${res.status} ${text}`);
    await new Promise((done) => setTimeout(done, 1000));
  }
}

const existing = (await call('GET', '/auth/v1/admin/users?per_page=200')).users;
const userIds = {};

for (const account of ACCOUNTS) {
  const body = { email: account.email, password: env(account.passwordEnv), email_confirm: true };
  const found = existing.find((user) => user.email === account.email);
  const user = found
    ? await call('PUT', `/auth/v1/admin/users/${found.id}`, body)
    : await call('POST', '/auth/v1/admin/users', body);
  userIds[account.key] = user.id;

  await call('POST', '/rest/v1/profiles',
    { id: user.id, role: account.role, display_name: account.name },
    'resolution=merge-duplicates');
  if (account.link) {
    await call('PATCH', `/rest/v1/${account.link.table}?id=eq.${account.link.id}`, { user_id: user.id });
  }
}

// 虛構的歷史紀錄在 seed 時還沒有帳號，這裡補上「是誰做的」
for (const account of ACCOUNTS.filter((a) => a.link?.table === 'teachers')) {
  const userId = userIds[account.key];
  const classes = await call('GET', `/rest/v1/classes?select=id&teacher_id=eq.${account.link.id}`);
  const classIds = classes.map((c) => c.id).join(',');
  await call('PATCH', `/rest/v1/attendance?class_id=in.(${classIds})&marked_by=is.null`, { marked_by: userId });
  const records = await call('GET', `/rest/v1/attendance?select=id&class_id=in.(${classIds})`);
  // 分批送出，避免網址太長
  for (let i = 0; i < records.length; i += 100) {
    const ids = records.slice(i, i + 100).map((r) => r.id).join(',');
    await call('PATCH', `/rest/v1/attendance_changes?attendance_id=in.(${ids})&changed_by=is.null`, { changed_by: userId });
  }
}

for (const account of ACCOUNTS.filter((a) => a.link?.table === 'guardians')) {
  const students = await call('GET', `/rest/v1/students?select=id&guardian_id=eq.${account.link.id}`);
  await call('PATCH',
    `/rest/v1/leave_requests?student_id=in.(${students.map((s) => s.id).join(',')})&submitted_by=is.null`,
    { submitted_by: userIds[account.key] });
}
await call('PATCH', '/rest/v1/leave_requests?status=in.(approved,rejected)&reviewed_by=is.null',
  { reviewed_by: userIds.desk });

console.log(`已建立 ${ACCOUNTS.length} 個測試帳號：${ACCOUNTS.map((a) => a.email).join('、')}`);
