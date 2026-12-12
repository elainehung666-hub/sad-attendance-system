// 產生 Mermaid 畫不出標準 UML 記號的四張圖：使用案例圖、兩張泳道活動圖、部署圖。
// 用法：node docs/diagrams/make-svg.js
const fs = require('fs');
const path = require('path');

const FONT = "'Microsoft JhengHei','PingFang TC',sans-serif";
const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function svg(w, h, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="${FONT}" font-size="14">
<defs>
<marker id="arrow" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0,0 L9,5 L0,10" fill="none" stroke="#222" stroke-width="1.2"/></marker>
<marker id="solid" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M0,0 L9,5 L0,10 Z" fill="#222"/></marker>
<marker id="tri" markerWidth="14" markerHeight="14" refX="12" refY="7" orient="auto"><path d="M0,0 L12,7 L0,14 Z" fill="#fff" stroke="#222"/></marker>
</defs>
<rect width="100%" height="100%" fill="#fff"/>
${body.join('\n')}
</svg>
`;
}
const text = (x, y, s, extra = '') => `<text x="${x}" y="${y}" text-anchor="middle" dominant-baseline="middle" fill="#111" ${extra}>${esc(s)}</text>`;
const lines = (x, y, arr, extra = '') => arr.map((s, i) => text(x, y + (i - (arr.length - 1) / 2) * 18, s, extra)).join('');
const poly = (pts, extra = '') => `<polyline points="${pts.map(p => p.join(',')).join(' ')}" fill="none" stroke="#222" ${extra}/>`;

/* ---------- 使用案例圖 ---------- */
function useCase() {
  const out = [];
  out.push('<rect x="230" y="40" width="640" height="800" fill="none" stroke="#222"/>');
  out.push(text(550, 58, '補習班出缺席與親師通知系統', 'font-weight="bold"'));
  const actor = (x, y, name) => out.push(
    `<g stroke="#222" fill="none"><circle cx="${x}" cy="${y - 30}" r="12"/><path d="M${x},${y - 18}V${y + 8}M${x - 20},${y - 8}H${x + 20}M${x},${y + 8}L${x - 16},${y + 30}M${x},${y + 8}L${x + 16},${y + 30}"/></g>` +
    text(x, y + 46, name));
  actor(90, 90, '使用者'); actor(90, 330, '櫃台'); actor(90, 690, '家長');
  actor(1010, 330, '老師'); actor(1010, 700, 'LINE 平台');
  const uc = {
    1: [390, 100, 'UC01 登入／登出'],
    2: [390, 180, 'UC02 管理班級'],
    3: [390, 245, 'UC03 管理學生與家長'],
    4: [390, 310, 'UC04 審核請假'],
    7: [390, 375, 'UC07 產生綁定碼'],
    5: [390, 440, 'UC05 查看儀表板'],
    6: [390, 505, 'UC06 匯出報表'],
    10: [390, 585, 'UC10 查看孩子出缺席'],
    11: [390, 655, 'UC11 讀取與回覆通知'],
    12: [390, 725, 'UC12 申請／取消請假'],
    13: [390, 795, 'UC13 綁定 LINE'],
    8: [710, 250, 'UC08 點名／補登'],
    9: [710, 330, 'UC09 查看名單與回覆'],
    14: [710, 620, 'UC14 發送 LINE 通知'],
  };
  // 關聯
  const link = (a, b) => out.push(poly([a, b]));
  link([115, 90], [285, 100]);
  [2, 3, 4, 7, 5].forEach(n => link([115, 325], [uc[n][0] - 105, uc[n][1]]));
  [7, 10, 11, 12, 13].forEach(n => link([115, 685], [uc[n][0] - 105, uc[n][1]]));
  link([985, 325], [815, 250]); link([985, 325], [815, 330]); link([985, 325], [495, 440]);
  link([985, 700], [815, 620]); link([985, 700], [495, 795]);
  // 參與者一般化
  out.push(poly([[90, 280], [90, 146]], 'marker-end="url(#tri)"'));
  out.push(poly([[62, 680], [24, 680], [24, 80], [66, 80]], 'marker-end="url(#tri)"'));
  out.push(poly([[1010, 288], [1010, 16], [90, 16], [90, 44]], 'marker-end="url(#tri)"'));
  // include / extend
  const dep = (from, to, label, lx, ly) => {
    out.push(poly([from, to], 'stroke-dasharray="6 4" marker-end="url(#arrow)"'));
    out.push(text(lx, ly, label, 'font-size="12"'));
  };
  dep([710, 278], [814, 596], '', 0, 0);
  out.pop(); out.pop();
  out.push(poly([[815, 250], [845, 250], [845, 560], [760, 595]], 'stroke-dasharray="6 4" marker-end="url(#arrow)"'));
  out.push(text(822, 470, '«include»', 'font-size="12"'));
  dep([495, 312], [640, 597], '«include»', 590, 470);
  dep([390, 477], [390, 468], '«extend»', 438, 473);
  dep([390, 697], [390, 683], '«extend»', 438, 690);
  for (const [x, y, label] of Object.values(uc)) {
    out.push(`<ellipse cx="${x}" cy="${y}" rx="105" ry="28" fill="#fff" stroke="#222"/>`);
    out.push(text(x, y, label));
  }
  return svg(1100, 860, out);
}

/* ---------- 泳道活動圖 ---------- */
function activity(laneNames, nodes, edges, height) {
  const W = 340, out = [];
  laneNames.forEach((n, i) => {
    out.push(`<rect x="${10 + i * W}" y="10" width="${W}" height="${height - 20}" fill="none" stroke="#222"/>`);
    out.push(`<rect x="${10 + i * W}" y="10" width="${W}" height="34" fill="#eef2f7" stroke="#222"/>`);
    out.push(text(10 + i * W + W / 2, 27, n, 'font-weight="bold"'));
  });
  const cx = lane => 10 + lane * W + W / 2;
  for (const e of edges) {
    out.push(poly(e.pts.map(([l, y, dx = 0]) => [cx(l) + dx, y]), 'marker-end="url(#solid)"'));
    if (e.label) out.push(text(cx(e.at[0]) + e.at[2], e.at[1], e.label, 'font-size="12"'));
  }
  for (const n of nodes) {
    const x = cx(n.lane), y = n.y;
    if (n.type === 'start') out.push(`<circle cx="${x}" cy="${y}" r="11" fill="#222"/>`);
    else if (n.type === 'end') out.push(`<circle cx="${x}" cy="${y}" r="13" fill="#fff" stroke="#222" stroke-width="1.5"/><circle cx="${x}" cy="${y}" r="7" fill="#222"/>`);
    else if (n.type === 'if') {
      out.push(`<path d="M${x},${y - 28}L${x + 60},${y}L${x},${y + 28}L${x - 60},${y}Z" fill="#fff" stroke="#222"/>`);
      out.push(text(x, y, n.text, 'font-size="12"'));
    } else {
      out.push(`<rect x="${x - 130}" y="${y - 26}" width="260" height="52" rx="16" fill="#fff" stroke="#222"/>`);
      out.push(lines(x, y, n.text));
    }
  }
  return svg(W * laneNames.length + 20, height, out);
}

function activityAttendance() {
  const nodes = [
    { type: 'start', lane: 0, y: 75 },
    { lane: 0, y: 130, text: ['選擇班級與日期'] },
    { lane: 1, y: 200, text: ['檢查權限並載入名單', '（已核准請假者預設請假）'] },
    { lane: 0, y: 270, text: ['標記出缺席並送出整班'] },
    { lane: 1, y: 340, text: ['儲存紀錄與修改歷程'] },
    { type: 'if', lane: 1, y: 430, text: '需要通知？' },
    { lane: 0, y: 430, text: ['看到送出結果'] },
    { type: 'end', lane: 0, y: 510 },
    { lane: 1, y: 530, text: ['建立通知', '（缺席／遲到／請假／更正）'] },
    { type: 'if', lane: 1, y: 630, text: 'LINE 已綁定？' },
    { lane: 1, y: 730, text: ['推播 LINE 並記錄結果'] },
    { lane: 2, y: 730, text: ['在 LINE 或訊息中心', '收到通知'] },
    { lane: 2, y: 810, text: ['打開訊息（系統標記已讀）'] },
    { lane: 2, y: 890, text: ['回覆已知悉或提出請假'] },
    { type: 'end', lane: 2, y: 960 },
  ];
  const edges = [
    { pts: [[0, 86], [0, 104]] },
    { pts: [[0, 156], [0, 200], [1, 200, -130]] },
    { pts: [[1, 226], [1, 270], [0, 270, 130]] },
    { pts: [[0, 296], [0, 340], [1, 340, -130]] },
    { pts: [[1, 366], [1, 402]] },
    { pts: [[1, 430, -60], [0, 430, 130]], label: '否', at: [1, 418, -90] },
    { pts: [[0, 456], [0, 497]] },
    { pts: [[1, 458], [1, 504]], label: '是', at: [1, 481, 16] },
    { pts: [[1, 556], [1, 602]] },
    { pts: [[1, 658], [1, 704]], label: '是', at: [1, 681, 16] },
    { pts: [[1, 630, 60], [2, 630], [2, 704]], label: '否（只留站內訊息）', at: [1, 618, 140] },
    { pts: [[1, 730, 130], [2, 730, -130]] },
    { pts: [[2, 756], [2, 784]] },
    { pts: [[2, 836], [2, 864]] },
    { pts: [[2, 916], [2, 947]] },
  ];
  return activity(['老師', '系統', '家長'], nodes, edges, 1000);
}

function activityLeave() {
  const nodes = [
    { type: 'start', lane: 0, y: 75 },
    { lane: 0, y: 130, text: ['填寫請假', '（事前申請或回覆缺席通知）'] },
    { type: 'if', lane: 1, y: 220, text: '資料有效？' },
    { lane: 0, y: 300, text: ['查看錯誤原因並修改'] },
    { lane: 1, y: 320, text: ['建立請假單（待審核）'] },
    { lane: 2, y: 400, text: ['查看待審核清單'] },
    { type: 'if', lane: 2, y: 490, text: '核准？' },
    { lane: 1, y: 580, text: ['紀錄改為請假', '（未點名則點名單預設請假）'] },
    { lane: 2, y: 580, text: ['填寫退回理由'] },
    { lane: 1, y: 680, text: ['通知家長審核結果', '（訊息中心與 LINE）'] },
    { lane: 0, y: 760, text: ['讀取審核結果'] },
    { type: 'end', lane: 0, y: 830 },
  ];
  const edges = [
    { pts: [[0, 86], [0, 104]] },
    { pts: [[0, 156], [0, 220], [1, 220, -60]] },
    { pts: [[1, 220, 60], [1, 270, 60], [0, 270, 60], [0, 274, 60]], label: '否', at: [1, 208, 80] },
    { pts: [[0, 300, -130], [0, 300, -150], [0, 130, -150], [0, 130, -130]] },
    { pts: [[1, 248], [1, 294]], label: '是', at: [1, 262, 16] },
    { pts: [[1, 346], [1, 400], [2, 400, -130]] },
    { pts: [[2, 426], [2, 462]] },
    { pts: [[2, 490, -60], [1, 490], [1, 554]], label: '是', at: [2, 478, -90] },
    { pts: [[2, 518], [2, 554]], label: '否', at: [2, 534, 16] },
    { pts: [[1, 606], [1, 654]] },
    { pts: [[2, 606], [2, 680], [1, 680, 130]] },
    { pts: [[1, 706], [1, 760], [0, 760, 130]] },
    { pts: [[0, 786], [0, 817]] },
  ];
  return activity(['家長', '系統', '櫃台'], nodes, edges, 870);
}

/* ---------- 部署圖 ---------- */
function deployment() {
  const out = [];
  const node = (x, y, w, h, stereo, name) => {
    const d = 14;
    out.push(`<path d="M${x},${y}l${d},${-d}h${w}v${h}l${-d},${d}" fill="#e9edf3" stroke="#222"/>`);
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="#fff" stroke="#222"/>`);
    out.push(`<path d="M${x + w},${y}l${d},${-d}" stroke="#222"/>`);
    out.push(text(x + w / 2, y + 18, stereo, 'font-size="12"'));
    out.push(text(x + w / 2, y + 36, name, 'font-weight="bold"'));
  };
  const artifact = (x, y, w, name) => {
    out.push(`<rect x="${x}" y="${y}" width="${w}" height="40" fill="#fff" stroke="#222"/>`);
    out.push(text(x + w / 2, y + 20, name, 'font-size="13"'));
  };
  const conn = (pts, label, lx, ly) => {
    out.push(poly(pts));
    out.push(text(lx, ly, label, 'font-size="12"'));
  };
  node(40, 60, 240, 130, '«device»', '使用者電腦／手機');
  artifact(60, 120, 200, '瀏覽器：前端網頁');
  node(480, 60, 260, 150, '«cloud»', 'GitHub Pages');
  artifact(500, 120, 220, '«artifact» HTML／CSS／JS');
  node(440, 300, 360, 300, '«cloud»', 'Supabase 專案');
  artifact(460, 360, 150, 'Auth');
  artifact(630, 360, 150, 'Data API');
  artifact(460, 420, 320, 'PostgreSQL（RLS、RPC）');
  artifact(460, 480, 150, 'Edge: line-push');
  artifact(630, 480, 150, 'Edge: line-webhook');
  artifact(460, 540, 320, 'Secrets（伺服器金鑰、LINE 密鑰）');
  node(940, 360, 200, 150, '«cloud»', 'LINE 平台');
  artifact(960, 430, 160, 'Messaging API');
  node(40, 480, 240, 120, '«device»', '家長手機');
  artifact(60, 535, 200, 'LINE App');
  conn([[280, 120], [480, 120]], 'HTTPS 下載網頁', 380, 108);
  conn([[200, 190], [200, 380], [440, 380]], 'HTTPS（登入憑證）', 320, 368);
  conn([[800, 450], [940, 450]], 'HTTPS push', 870, 438);
  conn([[940, 490], [800, 520]], 'webhook（簽章）', 872, 530);
  conn([[1040, 510], [1040, 660], [160, 660], [160, 600]], 'LINE 訊息', 600, 648);
  return svg(1170, 690, out);
}

const files = {
  'use-case.svg': useCase(),
  'activity-attendance.svg': activityAttendance(),
  'activity-leave.svg': activityLeave(),
  'deployment.svg': deployment(),
};
for (const [name, content] of Object.entries(files)) {
  fs.writeFileSync(path.join(__dirname, name), content, 'utf8');
  console.log('已產生', name);
}
