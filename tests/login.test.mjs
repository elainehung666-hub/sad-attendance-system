// 登入測試：用網頁實際使用的 web/api.js 和 web/data.js，以及本機網頁伺服器。
// 執行前先 npm run db:reset。失敗訊息不會印出密碼或金鑰。
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { after, before, describe, test } from 'node:test';
import { ACCOUNTS, env } from '../scripts/accounts.mjs';
import { createWebServer } from '../scripts/dev-server.mjs';
import { createApi } from '../web/api.js';
import { loadChildren, loadClasses } from '../web/data.js';
import { rosterOn, today } from '../web/stats.js';

const url = env('SUPABASE_URL');
const anonKey = env('SUPABASE_ANON_KEY');
const KEY = 'sad-session';

// 代替瀏覽器的 sessionStorage
function newClient() {
  const data = new Map();
  const storage = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  };
  const api = createApi({ url, anonKey, storage });
  const session = () => JSON.parse(storage.getItem(KEY) ?? 'null');
  const change = (patch) => storage.setItem(KEY, JSON.stringify({ ...session(), ...patch }));
  return { api, session, change };
}

const account = (key) => ACCOUNTS.find((a) => a.key === key);
async function loginAs(key) {
  const client = newClient();
  await client.api.login(account(key).email, env(account(key).passwordEnv));
  return client;
}

const clients = {};
before(async () => {
  for (const { key } of ACCOUNTS) clients[key] = await loginAs(key);
});

describe('登入後進到正確角色的首頁', () => {
  for (const { key, role, name, email } of ACCOUNTS) {
    test(email, async () => {
      assert.deepEqual(await clients[key].api.profile(), { role, display_name: name });
    });
  }

  test('清單只有自己該看的資料', async () => {
    const classes = async (key) => (await loadClasses(clients[key].api)).map((c) => c.name).sort();
    const children = async (key) => (await loadChildren(clients[key].api)).children.map((s) => s.name);
    assert.deepEqual(await classes('desk'), ['國中數學 A 班', '國中數學 B 班', '國中英文班'].sort());
    assert.deepEqual(await classes('teacherA'), ['國中數學 A 班', '國中數學 B 班'].sort());
    assert.deepEqual(await classes('teacherB'), ['國中英文班']);
    assert.deepEqual(await children('guardianA'), ['陳小安']);
    assert.deepEqual(await children('guardianB'), ['林小宇']);
  });

  test('班級人數與家長看到的課程', async () => {
    const mathA = (await loadClasses(clients.desk.api)).find((c) => c.name === '國中數學 A 班');
    assert.equal(rosterOn(mathA.enrollments, today()).length, 15);
    const { guardian, children: [child] } = await loadChildren(clients.guardianA.api);
    assert.equal(guardian.name, '陳媽媽');
    assert.deepEqual(child.enrollments.map((e) => [e.classes.name, e.classes.teachers.name]),
      [['國中數學 A 班', '王大明']]);
  });
});

describe('登入失敗、登出與過期', () => {
  test('密碼錯誤', async () => {
    const { api, session } = newClient();
    await assert.rejects(api.login(account('desk').email, 'wrong-password'), { code: 'credentials' });
    assert.equal(session(), null);
  });

  test('沒登入時讀不到資料', async () => {
    await assert.rejects(newClient().api.profile(), { code: 'expired' });
  });

  test('登出後清掉登入資料，舊的續期憑證失效', async () => {
    const first = await loginAs('teacherA');
    const old = first.session();
    await first.api.logout();
    assert.equal(first.api.isLoggedIn(), false);

    const reuse = newClient();
    reuse.change({ ...old, expiresAt: 0 });
    await assert.rejects(reuse.api.profile(), { code: 'expired' });
  });

  test('只登出自己這個分頁', async () => {
    const other = await loginAs('teacherB');
    await other.api.logout();
    clients.teacherB.change({ expiresAt: 0 });
    assert.equal((await clients.teacherB.api.profile()).role, 'teacher');
  });

  test('憑證到期會自動續期', async () => {
    const client = clients.guardianA;
    client.change({ accessToken: 'expired-token' });
    assert.equal((await client.api.profile()).role, 'guardian');
    assert.ok(client.session().accessToken !== 'expired-token', '應該換到新的憑證');
  });

  test('續期失敗就視為登入過期並清掉資料', async () => {
    const client = await loginAs('guardianB');
    client.change({ accessToken: 'expired-token', refreshToken: 'not-valid' });
    await assert.rejects(client.api.profile(), { code: 'expired' });
    assert.equal(client.session(), null);
  });

  test('資料庫連不上時回報連線問題', async () => {
    const api = createApi({ url: 'http://127.0.0.1:1', anonKey, storage: { getItem: () => null } });
    await assert.rejects(api.login('a@example.com', 'x'), { code: 'offline' });
  });
});

describe('本機網頁伺服器', () => {
  let server;
  before(() => new Promise((done) => { server = createWebServer().listen(0, '127.0.0.1', done); }));
  after(() => server.close());

  // 用 node:http 送出原始路徑，fetch 會先把 ../ 整理掉
  const get = (path) => new Promise((done, fail) => {
    request({ host: '127.0.0.1', port: server.address().port, path }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => done({ status: res.statusCode, body }));
    }).on('error', fail).end();
  });

  test('提供網頁檔案', async () => {
    for (const path of ['/', '/styles.css', '/app.js', '/api.js', '/data.js', '/stats.js', '/ui.js', '/highlight.js',
      '/desk.js', '/manage.js', '/teacher.js', '/parent.js', '/config.js']) {
      assert.equal((await get(path)).status, 200, path);
    }
  });

  test('網頁設定只有網址和公開金鑰', async () => {
    const { body } = await get('/config.js');
    const config = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1));
    assert.deepEqual(Object.keys(config).sort(), ['anonKey', 'url']);
    for (const name of ['SUPABASE_SERVICE_ROLE_KEY', ...ACCOUNTS.map((a) => a.passwordEnv)]) {
      assert.ok(!body.includes(env(name)), `config.js 不可以包含 ${name}`);
    }
  });

  test('拿不到 web/ 以外的檔案', async () => {
    for (const path of ['/.env', '/../.env', '/%2e%2e/.env', '/..%2f.env', '/..%5c.env',
      '/..%2fpackage.json', '/..%2fscripts%2faccounts.mjs']) {
      assert.equal((await get(path)).status, 404, path);
    }
  });
});
