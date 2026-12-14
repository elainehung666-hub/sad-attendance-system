// 畫面切換：沒登入只看得到登入頁；登入後依角色顯示分頁。
// 每次切換分頁都重新向資料庫讀資料。
import { createApi } from './api.js';
import { unreadCount } from './data.js';
import desk from './desk.js';
import { highlight } from './highlight.js';
import parent from './parent.js';
import teacher from './teacher.js';
import { h, icon, setPage } from './ui.js';

const api = createApi({ ...window.APP_CONFIG, storage: window.sessionStorage });
const ROLES = { desk, teacher, guardian: parent };

const MESSAGES = {
  credentials: '信箱或密碼不正確，請再試一次。',
  rate: '嘗試次數太多，請等幾分鐘再試。',
  expired: '登入已過期，請重新登入。',
  offline: '連不上資料庫。請確認 Docker Desktop 已開啟，並執行過 npx supabase start。',
  noprofile: '這個帳號還沒有設定角色，請洽櫃台。',
};
// 資料庫函式拒絕時（rejected），原因是中文，直接顯示
const message = (error) => (error.code === 'rejected' ? error.message
  : MESSAGES[error.code] ?? '發生錯誤，請重新整理頁面再試。');

const $ = (id) => document.getElementById(id);

const ICONS = {
  desk: { classes: 'classes', students: 'students', leaves: 'leave', dashboard: 'chart' },
  teacher: { schedule: 'calendar', rollcall: 'roll', stats: 'chart' },
  guardian: { children: 'book', inbox: 'chat', leave: 'leave' },
};
const REDUCE = matchMedia('(prefers-reduced-motion: reduce)').matches;
let lastView = '';

// 進場動效只在換頁時播放；尊重「減少動態效果」設定
function animateIn() {
  const els = [...$('content').querySelectorAll('.hero,.bt,.kpis,.filters,.bar,.pcard,.card,.rows,.summary,.chat,.empty')];
  const io = new IntersectionObserver((entries) => entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    const el = entry.target;
    io.unobserve(el);
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('rv-in')));
    el.addEventListener('transitionend', () => { el.classList.remove('rv-pre', 'rv-in'); el.style.transitionDelay = ''; }, { once: true });
  }), { rootMargin: '0px 0px -6% 0px', threshold: 0.04 });
  els.forEach((el, i) => { el.classList.add('rv-pre'); el.style.transitionDelay = `${(i % 6) * 70}ms`; io.observe(el); });
}

// 麵包屑與頁尾：只列出目前身分看得到的分頁
function chrome(current, tab, go) {
  $('crumbs').replaceChildren(h('span', null, '點名系統'), h('i', null, '›'), h('span', null, current.role.label),
    h('i', null, '›'), h('b', null, tab.label));
  $('foot').replaceChildren(h('h4', null, current.role.label),
    ...current.role.tabs.map((t) => h('button', { type: 'button', class: 'flink', onclick: () => go(t.id) }, t.label)),
    h('p', null, '展示資料中的姓名與電話皆為虛構。'));
}

let session = null; // { role, tab, state }
let drawing = 0; // 只畫最後一次要求的畫面

function flash(text, isError = false) {
  $('flash').replaceChildren(...(text
    ? [h('p', { class: isError ? 'flash err' : 'flash', role: isError ? 'alert' : 'status' }, text)] : []));
  if (!isError) highlight($('flash')); // 錯誤訊息整則紅字，不另外上色
}

function showLogin(notice = '') {
  session = null;
  drawing += 1;
  $('home').hidden = true;
  $('user').hidden = true;
  $('nav').hidden = true;
  $('crumbs').hidden = true;
  $('foot').hidden = true;
  lastView = '';
  $('content').replaceChildren();
  flash('');
  $('login').hidden = false;
  $('password').value = '';
  $('login-error').textContent = notice;
}

// 操作失敗：登入失效回登入頁，其他情況留在原畫面（填到一半的內容不會不見）
function fail(error) {
  if (error.code === 'expired') return showLogin(message(error));
  if (!error.code) console.error(error);
  return flash(message(error), true);
}

async function updateBadge() {
  const badge = $('badge');
  if (!badge) return;
  try {
    const count = await unreadCount(api);
    badge.textContent = count || '';
    badge.setAttribute('aria-label', `${count} 則未讀`);
  } catch { /* 未讀數抓不到不影響操作 */ }
}

async function draw() {
  const current = session;
  drawing += 1;
  const ticket = drawing;
  const tab = current.role.tabs.find((t) => t.id === current.tab);
  const go = (id) => { current.tab = id; delete current.state.code; flash(''); draw(); };
  setPage({ role: current.roleName, roleLabel: current.role.label, icon: ICONS[current.roleName][tab.id] });
  $('nav').replaceChildren(...current.role.tabs.map((t) => h('button', {
    type: 'button',
    'aria-current': t.id === current.tab ? 'page' : undefined,
    onclick: () => go(t.id),
  }, h('span', { class: 'nico' }, icon(ICONS[current.roleName][t.id])), t.label,
  t.unread && h('span', { class: 'badge', id: 'badge' }))));
  chrome(current, tab, go);
  updateBadge();

  const ctx = {
    api,
    state: current.state,
    flash,
    updateBadge,
    go,
    rerender: () => { flash(''); return draw(); },
    // 按鈕操作：成功就顯示訊息並重畫
    async act(button, action) {
      button.disabled = true;
      flash('');
      try {
        const done = await action();
        await draw();
        flash(done);
      } catch (error) {
        fail(error);
        button.disabled = false;
      }
    },
  };

  try {
    const nodes = await tab.render(ctx);
    if (ticket !== drawing) return;
    $('content').replaceChildren(...[nodes].flat(Infinity).filter(Boolean));
    highlight($('content'));
    const chat = $('content').querySelector('.chat-body');
    if (chat) chat.scrollTop = chat.scrollHeight; // 對話捲到最新一則
    const view = `${current.roleName}:${current.tab}`;
    if (view !== lastView) {
      lastView = view;
      window.scrollTo(0, 0);
      if (!REDUCE) animateIn();
    }
  } catch (error) {
    if (ticket !== drawing) return;
    $('content').replaceChildren();
    fail(error);
  }
}

// 登入失效或沒有角色時回登入頁；暫時連不上則保留登入狀態，重新整理即可再試
async function enter() {
  try {
    const { role, display_name: name } = await api.profile();
    const config = ROLES[role];
    session = { role: config, roleName: role, tab: config.tabs[0].id, state: {} };
    $('who').textContent = `${name}（${config.label}）`;
    highlight($('who'));
    $('login').hidden = true;
    $('user').hidden = false;
    $('nav').hidden = false;
    $('crumbs').hidden = false;
    $('foot').hidden = false;
    $('home').hidden = false;
    await draw();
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

highlight($('login'));
if (api.isLoggedIn()) enter();
else showLogin();
