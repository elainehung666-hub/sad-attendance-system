// 畫重點：把星期、日期與時間、A／B 班、身分字樣換成醒目顏色。
// 想增減關鍵字改下面這幾行；顏色在 styles.css 的 --key。
const KEYWORDS = new RegExp([
  '星期[一二三四五六日]',
  '週[一二三四五六日](?:、[一二三四五六日])*', // 週一、每週一、三、五
  '\\d{1,2}/\\d{1,2}(?:（[一二三四五六日]）)?', // 12/9（三）
  '（[一二三四五六日]）',
  '\\d{1,2}:\\d{2}(?:–\\d{1,2}:\\d{2})?', // 18:30–20:30
  '[AB] ?班',
  '家長|櫃台|老師',
].join('|'), 'g');

// 這些地方不上色：按鈕與選單、狀態標籤、小字備註與傳送時間、有底色的區塊
const SKIP = 'button,select,input,small,.cap,.plain,.key,.pill,.meta,.day,.chat-top,.msg.me';

// 切成 [一般文字, 關鍵字, 一般文字, …]：奇數位置是關鍵字
export const splitKeywords = (text) => text.split(new RegExp(`(${KEYWORDS.source})`, 'g'));

// 在畫面上標出關鍵字。只處理文字節點，不會把內容當成 HTML。
export function highlight(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);

  for (const node of nodes) {
    if (node.parentElement.closest(SKIP)) continue;
    const parts = splitKeywords(node.data);
    if (parts.length === 1) continue;
    // 包在一個 span 裡，放在 flex 排版中才不會被拆開
    const wrapper = document.createElement('span');
    wrapper.append(...parts.map((part, i) => {
      if (!(i % 2)) return part;
      const key = document.createElement('span');
      key.className = 'key';
      key.textContent = part;
      return key;
    }));
    node.replaceWith(wrapper);
  }
}
