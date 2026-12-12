// 登入、登出、續期、讀資料。不依賴任何套件，直接呼叫 Supabase 的 API。
// 能看到哪些資料由資料庫的權限規則決定，這裡的程式擋不住也不需要擋。

const SESSION_KEY = 'sad-session';

// code：credentials（帳密錯誤）、rate（嘗試太多次）、expired（登入失效）、
//       offline（連不上）、noprofile（沒有角色）、rejected（資料庫函式拒絕）、server（其他錯誤）
export class AppError extends Error {
  constructor(code, detail = '') {
    super(detail || code);
    this.code = code;
  }
}

export function createApi({ url, anonKey, storage }) {
  let refreshing = null;

  const load = () => JSON.parse(storage.getItem(SESSION_KEY) ?? 'null');
  const clear = () => storage.removeItem(SESSION_KEY);
  const save = (data) => storage.setItem(SESSION_KEY, JSON.stringify({
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + data.expires_in * 1000,
    userId: data.user.id,
  }));

  async function send(path, { method = 'GET', token, body } = {}) {
    let res;
    try {
      res = await fetch(url + path, {
        method,
        headers: {
          apikey: anonKey,
          // 新版金鑰（sb_publishable_…）不是 JWT，不能放在 Authorization；登入後才送憑證
          ...(token || !anonKey.startsWith('sb_') ? { Authorization: `Bearer ${token ?? anonKey}` } : {}),
          'Content-Type': 'application/json',
        },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new AppError('offline');
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* 錯誤頁不是 JSON */ }
    if (res.status >= 500) throw new AppError('offline', text);
    return { status: res.status, ok: res.ok, data };
  }

  async function login(email, password) {
    const { status, ok, data } = await send('/auth/v1/token?grant_type=password',
      { method: 'POST', body: { email, password } });
    if (ok) return save(data);
    if (status === 429) throw new AppError('rate');
    if (data?.error_code === 'invalid_credentials') throw new AppError('credentials');
    throw new AppError('server', `登入失敗（${status}）`);
  }

  // 用續期憑證換新的登入憑證。同時有多個請求時只換一次。
  function refresh() {
    refreshing ??= (async () => {
      const session = load();
      if (!session) throw new AppError('expired');
      const { status, ok, data } = await send('/auth/v1/token?grant_type=refresh_token',
        { method: 'POST', body: { refresh_token: session.refreshToken } });
      if (ok) return save(data);
      if (status === 429) throw new AppError('rate');
      clear();
      throw new AppError('expired');
    })().finally(() => { refreshing = null; });
    return refreshing;
  }

  // 帶登入憑證送出請求。憑證快到期先續期；被拒絕（401）就續期後再試一次。
  async function authed(path, options = {}) {
    if (!load()) throw new AppError('expired');
    if (load().expiresAt - Date.now() < 60_000) await refresh();
    let result = await send(path, { ...options, token: load().accessToken });
    if (result.status === 401) {
      await refresh();
      result = await send(path, { ...options, token: load().accessToken });
      if (result.status === 401) {
        clear();
        throw new AppError('expired');
      }
    }
    return result;
  }

  // 讀資料表
  async function get(query) {
    const result = await authed(`/rest/v1/${query}`);
    if (!result.ok) throw new AppError('server', `讀取資料失敗（${result.status}）`);
    return result.data;
  }

  // 伺服器一次最多回 1000 筆，超過就分批讀完。query 要有固定的排序。
  async function getAll(query) {
    const rows = [];
    for (;;) {
      const page = await get(`${query}&limit=1000&offset=${rows.length}`);
      rows.push(...page);
      if (page.length < 1000) return rows;
    }
  }

  // 呼叫資料庫函式。被拒絕時 message 是資料庫給的中文原因。
  async function rpc(name, args = {}) {
    const result = await authed(`/rest/v1/rpc/${name}`, { method: 'POST', body: args });
    if (!result.ok) throw new AppError('rejected', result.data?.message ?? `操作失敗（${result.status}）`);
    return result.data;
  }

  // 請伺服器把待發送的 LINE 通知送出（老師、櫃台）。推播失敗不能影響原本的操作（NFR-09），
  // 所以這裡不丟錯誤、也不動登入狀態；沒送到的紀錄會留著，下次呼叫再送。
  // 成功回 { sent, failed }，否則回 null
  async function pushLine() {
    try {
      const session = load();
      if (!session) return null;
      const { ok, data } = await send('/functions/v1/line-push', { method: 'POST', token: session.accessToken });
      return ok ? data : null;
    } catch {
      return null;
    }
  }

  async function profile() {
    const session = load();
    if (!session) throw new AppError('expired');
    // 櫃台讀得到所有人的 profiles，所以一定要指定自己
    const [mine] = await get(`profiles?select=role,display_name&id=eq.${session.userId}`);
    if (!mine) throw new AppError('noprofile');
    return mine;
  }

  // 只登出這一個分頁。即使連不上伺服器，本機的登入資料也一定清掉。
  async function logout() {
    const session = load();
    clear();
    if (!session) return;
    try {
      await send('/auth/v1/logout?scope=local', { method: 'POST', token: session.accessToken });
    } catch { /* 清掉本機資料就夠了 */ }
  }

  return { login, logout, profile, get, getAll, rpc, pushLine, isLoggedIn: () => load() !== null };
}
