// 畫面切換：沒登入只看得到登入頁；登入後依角色顯示首頁。
// 資料一律用 textContent 放進畫面，避免姓名等內容被當成 HTML。
import { createApi } from './api.js';
import { HOMES } from './home.js';

const api = createApi({ ...window.APP_CONFIG, storage: window.sessionStorage });

const MESSAGES = {
  credentials: '信箱或密碼不正確，請再試一次。',
  rate: '嘗試次數太多，請等幾分鐘再試。',
  expired: '登入已過期，請重新登入。',
  offline: '連不上資料庫。請確認 Docker Desktop 已開啟，並執行過 npx supabase start。',
  noprofile: '這個帳號還沒有設定角色，請洽櫃台。',
};
const message = (error) => MESSAGES[error.code] ?? '發生錯誤，請重新整理頁面再試。';

const $ = (id) => document.getElementById(id);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function showLogin(notice = '') {
  $('home').hidden = true;
  $('user').hidden = true;
  $('content').replaceChildren();
  $('login').hidden = false;
  $('password').value = '';
  $('login-error').textContent = notice;
}

async function showHome() {
  const { role, display_name: name } = await api.profile();
  const home = HOMES[role];
  const items = await home.load(api);

  const list = element('ul', undefined, 'cards');
  for (const item of items) {
    const card = element('li');
    card.append(element('strong', item.title), element('span', item.detail, 'mute'));
    if (item.count !== undefined) card.append(element('span', `${item.count} 位學生`, 'count'));
    list.append(card);
  }

  $('who').textContent = `${name}（${home.label}）`;
  $('content').replaceChildren(
    element('h1', home.heading),
    items.length ? list : element('p', home.empty, 'mute'),
    element('p', '點名、請假與通知等功能會在之後的步驟加入。', 'mute'),
  );
  $('login').hidden = true;
  $('user').hidden = false;
  $('home').hidden = false;
}

// 登入失效或沒有角色時回登入頁；暫時連不上則保留登入狀態，重新整理即可再試
async function enter() {
  try {
    await showHome();
  } catch (error) {
    if (error.code === 'noprofile') await api.logout();
    showLogin(message(error));
  }
}

$('login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('submit');
  button.disabled = true;
  button.textContent = '登入中…';
  $('login-error').textContent = '';
  try {
    await api.login($('email').value.trim(), $('password').value);
    await enter();
  } catch (error) {
    showLogin(message(error));
  } finally {
    button.disabled = false;
    button.textContent = '登入';
  }
});

$('logout').addEventListener('click', async () => {
  await api.logout();
  $('email').value = '';
  showLogin();
});

if (api.isLoggedIn()) enter();
else showLogin();
