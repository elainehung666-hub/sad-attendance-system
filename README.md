# 補習班出缺席與親師通知系統

系統分析與設計期末專題。單一分校的補習班／才藝教室，三種角色：櫃台、老師、家長。
老師線上點名，缺席時家長收到通知並可回覆或申請請假，請假由櫃台審核，櫃台可看儀表板並匯出月報表。

> 本專案所有人名、電話、班級與出缺席資料皆為虛構。

## 線上展示

- 系統網址：https://elainehung666-hub.github.io/sad-attendance-system/
- 測試帳號的**密碼**寫在繳交的報告第一頁，不放在這個倉庫。

| 角色 | 帳號（信箱） |
|---|---|
| 櫃台 | `desk@example.com` |
| 老師甲、老師乙 | `teacher.a@example.com`、`teacher.b@example.com` |
| 家長甲、家長乙 | `parent.a@example.com`、`parent.b@example.com` |

## 技術

- 前端：原生 HTML／CSS／JavaScript（`web/`），部署在 GitHub Pages
- 後端：Supabase（PostgreSQL、Auth、Row Level Security、資料庫函式、Edge Functions）
- 通知：站內訊息中心、LINE Messaging API（家長用綁定碼連結自己的 LINE）
- 權限由資料庫的 RLS 與函式決定，前端不持有任何伺服器端金鑰

## 資料夾

| 路徑 | 內容 |
|---|---|
| `web/` | 前端網頁 |
| `supabase/migrations/` | 資料表、權限規則、函式（依序套用） |
| `supabase/functions/` | LINE 伺服器端程式：`line-webhook`（綁定）、`line-push`（推播） |
| `supabase/seed.sql` | 虛構資料 |
| `scripts/` | 建立測試帳號、本機網頁伺服器、建置腳本 |
| `tests/` | 權限、登入、函式、LINE、統計等自動測試 |
| `docs/` | 分析與設計文件、圖表 |
| `.github/workflows/` | 自動發佈到 GitHub Pages |

## 在自己的電腦執行

需要 Docker Desktop、Node.js 22 以上。

```powershell
npm install
npx supabase start     # 啟動本機 Supabase
npm run setup:env      # 產生 .env（含測試密碼，不進 git）
npm run db:reset       # 建立資料表、虛構資料與測試帳號
npm run web            # 開啟 http://127.0.0.1:3000
npm test               # 執行自動測試
```

## 部署

- 資料庫：`npx supabase link --project-ref <專案代號>` 後 `npx supabase db push --remote`
- 前端：推送到 `main` 後由 GitHub Actions 發佈（`scripts/build-pages.mjs` 產生 `dist/`）
- LINE：`npm run line:secrets` 送密鑰，`npx supabase functions deploy <函式名> --use-api` 部署；LINE 後台步驟見 `docs/04-工具與環境.md`
- 金鑰：`.env`、`.env.cloud` 只存在本機，已列入 `.gitignore`

## 未來展望

- 一位學生對應多位聯絡家長、邀請信開通帳號
- 新增註冊多位櫃台、老師、家長帳號的功能
