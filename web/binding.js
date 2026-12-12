// LINE 綁定碼：家長產生自己的，櫃台替指定家長產生。明碼只存在這個畫面，離開就消失。
import { timeText } from './stats.js';
import { h } from './ui.js';

const OFFICIAL_ACCOUNT = '@220aifch';

// key 用來記住要把綁定碼顯示在哪一列（櫃台名單）
export function createCodeButton(ctx, { guardianId, key } = {}) {
  const button = h('button', {
    type: 'button',
    class: 'ghost',
    onclick: () => ctx.act(button, async () => {
      const result = await ctx.api.rpc('create_binding_code', guardianId ? { p_guardian_id: guardianId } : {});
      ctx.state.code = { ...result, key };
      return '已產生綁定碼。之前還沒用掉的舊碼同時失效。';
    }),
  }, guardianId ? 'LINE 綁定碼' : '產生綁定碼');
  return button;
}

export function bindingPanel(ctx, guardianName) {
  const { code, expires_at: expires } = ctx.state.code;
  return h('div', { class: 'binding plain' },
    guardianName && h('div', null, `給 ${guardianName} 的綁定碼：`),
    h('output', null, code),
    h('small', null, `有效到 ${timeText(expires)}，只能用一次，離開這一頁就看不到了。`),
    h('small', null, `請用手機把 LINE 官方帳號 ${OFFICIAL_ACCOUNT} 加為好友，再把這 8 碼傳給它。`),
    h('div', { class: 'actions' }, h('button', {
      type: 'button',
      class: 'ghost',
      onclick: () => { delete ctx.state.code; ctx.rerender(); },
    }, '完成')));
}
