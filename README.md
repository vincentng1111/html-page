# HTML 網頁庫

在同一個 GitHub 儲存庫管理多份單檔 HTML。每份網頁有自己的網址，重新命名和替換檔案時可以沿用原連結。

## 在本機試用管理介面

在解壓縮後的資料夾執行以下指令，需要 Python 3.9 或更新版本。

```bash
python3 serve_library.py
```

開啟 [http://127.0.0.1:8000/](http://127.0.0.1:8000/)。若 8000 已被使用，可加上 `--port 8001`，再開啟對應網址。停止時按 `Ctrl+C`。

## 上傳、替換與分享

1. 按「選擇檔案」，或拖放一份 `.html` 或 `.htm`。檔案需為 UTF-8，大小上限是 10 MB。網頁庫會用 HTML 的 `<title>` 當作顯示名稱，也可以在清單中重新命名。
2. 點網頁名稱預覽，或點「複製連結」。替換檔案會保留原連結，刪除網頁會讓連結失效。
3. 本機的清單和網頁內容都存放在 `.html-library/`。預覽會在隔離的框架執行 HTML 和 JavaScript，依賴 `localStorage`、表單送出或其他本機檔案的網頁可能需要調整。將所需的 CSS、JS 和圖片內嵌到 HTML，或使用瀏覽器能存取的外部資源。

## 在 GitHub Pages 開啟線上管理

線上版由 Supabase 儲存已發布的 HTML，GitHub Pages 提供介面及分享網址。管理員從網站登入後直接發布，訪客可以免登入觀看。

1. 在 Supabase 專案的 **SQL Editor** 執行 [網頁庫遷移檔](supabase/migrations/20261217000100_html_library.sql)。它會建立網頁資料表、管理員名單和 `html-library` 儲存空間。儲存空間使用私有模式，訪客只能讀取已列入發布清單的檔案。
2. 在 Supabase **Authentication → Users** 建立或選用已確認的使用者，取其 **User UID**。在 **SQL Editor** 將該使用者加入管理員名單，並把下方 UUID 換成實際值。

   ```sql
   insert into public.html_library_admins (user_id)
   values ('00000000-0000-0000-0000-000000000000')
   on conflict do nothing;
   ```

3. 在 [manager-config.js](docs/manager-config.js) 填入 Supabase 的 **Project URL** 和 `sb_publishable_` 開頭的 **Publishable Key**。前端設定檔會公開。請將 Secret Key、舊版 `service_role` 金鑰和管理員密碼留在各自的安全位置。 [Supabase API 金鑰](https://supabase.com/docs/guides/getting-started/api-keys)
4. 把 `docs/` 發布到你自己的 GitHub Pages。開啟網站，按「管理員登入」，上傳單一 HTML 即可發布。改名、替換與刪除會直接更新線上網頁庫。

## 設定 GitHub Pages 發布來源

1. 在自己的 GitHub 帳號建立儲存庫，例如 `teaching-pages`，將解壓縮後的內容放到該儲存庫的根目錄並提交到 `main` 分支，保留 `docs/` 和 `supabase/` 的結構。如果透過 GitHub 網頁上傳，請確認 `docs/.nojekyll` 也在儲存庫內。
2. 在 **Settings → Pages** 的 **Source** 選 **Deploy from a branch**，選 `main` 和 `/docs`，然後儲存。[GitHub Pages 發布設定](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)
3. 部署完成後，從 **Settings → Pages → Visit site** 打開公開網頁清單，再從那裡複製網址分享。本機 `127.0.0.1` 的網址只能在這台電腦開啟。
