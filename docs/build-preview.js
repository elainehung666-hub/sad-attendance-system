// 把各章 Markdown 合成一頁 preview.html，方便直接用瀏覽器閱讀（需要網路載入繪圖套件）。
// 用法：node docs/build-preview.js
const fs = require('fs');
const path = require('path');

const files = ['00-第一頁.md', '01-緒論.md', '02-相關技術與需求.md',
  '03-系統概要設計.md', '04-工具與環境.md', '05-實作與結論.md'];

const sections = files.map(f => {
  const md = fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<script type="text/markdown">\n${md}\n</script>`;
}).join('\n');

const html = `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>專題文件預覽（階段 0 草稿）</title>
<style>
  body { font-family: 'Times New Roman', DFKai-SB, 'BiauKai', serif; line-height: 1.6; max-width: 900px; margin: 0 auto; padding: 24px 16px; color: #111; background: #fff; }
  article { border-bottom: 3px solid #ccc; padding-bottom: 32px; margin-bottom: 32px; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0; font-size: 15px; }
  th, td { border: 1px solid #888; padding: 4px 8px; vertical-align: top; text-align: left; }
  th { background: #eef2f7; }
  img, .mermaid svg { max-width: 100%; height: auto; }
  blockquote { border-left: 4px solid #d9a400; margin: 0; padding: 4px 12px; background: #fff8e1; }
  article:first-of-type { background: #fffdf5; }
</style>
</head>
<body>
${sections}
<script src="https://cdn.jsdelivr.net/npm/marked@12.0.2/marked.min.js"></script>
<script src="https://cdn.jsdelivr.net/npm/mermaid@11.4.1/dist/mermaid.min.js"></script>
<script>
  for (const src of document.querySelectorAll('script[type="text/markdown"]')) {
    const article = document.createElement('article');
    article.innerHTML = marked.parse(src.textContent);
    document.body.insertBefore(article, src);
  }
  for (const code of document.querySelectorAll('code.language-mermaid')) {
    const div = document.createElement('div');
    div.className = 'mermaid';
    div.textContent = code.textContent;
    code.parentElement.replaceWith(div);
  }
  mermaid.initialize({ startOnLoad: false, theme: 'neutral' });
  mermaid.run().finally(() => { document.body.dataset.rendered = 'done'; });
</script>
</body>
</html>
`;
fs.writeFileSync(path.join(__dirname, 'preview.html'), html, 'utf8');
console.log('已產生 docs/preview.html');
