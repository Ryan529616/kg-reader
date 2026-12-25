# KG Reader

[English](README.md) | 繁體中文

讀論文用的 PDF 閱讀器。看不懂的公式、圖、電路或表格，框起來就能問，解釋寫在旁邊。也可以問整篇，回答裡的頁碼點一下就跳到原文。

用的是你自己的 Claude、ChatGPT 或 Gemini 帳號，不用 API key。

![框起一條公式，右邊寫出讀到的式子和解釋](docs/reader.png)

（圖裡的文件是示範用的，回答是 Claude 當場給的。）

## 下載

1. 到 [Releases](https://github.com/Ryan529616/kg-reader/releases/latest) 下載檔名結尾是 `setup.exe` 的那個檔案。瀏覽器如果提醒這個檔案不常見，選「保留」。
2. 打開它。第一次會出現「Windows 已保護您的電腦」，因為我沒有買數位簽章。按「其他資訊」，再按「仍要執行」。
3. 按「安裝」。只裝給你這個帳號，不用系統管理員權限。

需要 64 位元的 Windows 11，不必另外安裝 Node.js 或 .NET。Windows 10 應該也能用，但我沒試過。開著 Smart App Control（智慧型應用程式控制）的電腦會直接擋下來，連「仍要執行」都沒有，目前沒有辦法。

不想安裝的話，改下載 `windows-x64.zip`，按右鍵選「解壓縮全部」，再打開資料夾裡的 `KGReader.exe`。要先解壓縮，直接在 zip 裡打開不會動。

介面有繁體中文和英文，跟著 Windows 的語言，也可以在設定裡換。回答要用哪種語言也在那裡選。

## 連上 AI

三家選一家就好，開始頁會帶你裝、帶你登入。

| | 官方程式 | 需要的帳號 |
|---|---|---|
| Claude | [Claude Code](https://code.claude.com/docs/en/setup) | 付費方案，Pro 以上 |
| ChatGPT | [Codex](https://github.com/openai/codex) | 付費方案，Plus 以上 |
| Gemini | [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli) | 有 Google 帳號就好，免費也行 |

閱讀器會啟動你電腦上的官方程式，把問題交給它。登入都在官方程式裡完成，閱讀器不讀也不存你的密碼和登入憑證，用掉的是你自己方案的額度。

## 可以做什麼

- 框公式、圖、電路或表格來問。它會先寫出讀到什麼，再解釋，你可以先看它有沒有讀對。
- 選一段文字來問、翻譯或畫線。
- 問整篇的重點、方法、數字和限制。
- 把論文畫成心智圖，挑幾個節點往下問。
- 螢光筆和註記可以存回 PDF。
- 回答可以存成 Markdown 筆記。選好筆記資料夾（例如 Obsidian 的 vault）之後，提問時會一起參考。
- 也有工作區、雙頁、橫向捲動、夜間底色，還能備份到雲端資料夾。

## 用之前先看一下

問的內容會送到你選的那一家。框選送的是框起來的圖和相關幾頁的文字。問整篇、選字來問、翻譯和畫心智圖，送的都是整份文字，太長的文件只挑相關的頁；除了心智圖，也會附上目前那一頁的畫面。檔名也會一起送。掃描檔沒有文字，送的是頁面的圖。同一段對話前面問過的會一起送，選了筆記資料夾的話，也會附上找到的幾則筆記。所以**有保密協定的文件不要問**。我沒有架伺服器，不會收到任何東西。

各家怎麼用這些內容，要看你帳號的設定。Gemini 要多留意，Google 可能拿問答去改進產品，也可能由人員查看。在終端機執行 `agy`，輸入 `/config`，可以關掉 Enable Telemetry，但我沒辦法保證關了就完全不會用到。

答案會錯，重要的數字和公式記得對照原頁。

平常的「一般」模式，等於是你自己的 Claude Code、Codex 或 Antigravity 在幫你讀，它們能用的檔案、記憶和工具，在這裡也能用。預設是要改東西之前先問你，但你在那些程式裡已經設成允許的，就不會再問。Gemini 在系統的暫存資料夾裡改檔案也不會問。

只想單純問答，就按對話右上角的圖示切到「匿名」。那裡沒有工具。問答、框起來的圖和心智圖在關掉視窗後就清掉，不留在這台電腦上，你自己存成筆記的才會留下。檔名、讀到哪一頁、畫線和畫線上的註記還是會留著，方便下次接著讀。用 ChatGPT 時，Codex 還是會附上你自己寫的 `~/.codex/AGENTS.md`（有的話），閱讀器只能請它不要理會。

各家的規定以後可能會改。哪天有一家不能用了，就換另一家。

## 資料放在哪

問答、畫線和設定都在 `%LOCALAPPDATA%\KG Reader`，和程式分開。「一般」模式的對話也會留在 Claude Code、Codex 或 Antigravity 自己的紀錄裡。

關掉視窗後，程式還在工作列右邊的圖示裡待命。

- **更新**：下載新的安裝檔執行，它會自己關掉 KG Reader。紀錄都還在。
- **移除**：到 Windows 的「設定 > 應用程式 > 已安裝的應用程式」。它會問要不要連紀錄一起刪，沒有選「是」就留著。你的 PDF 不會被刪。
- **用 zip 的話**：先在圖示上按右鍵，選「結束」。更新是解壓縮新的 zip，再刪掉舊的資料夾。移除是先到設定裡關掉「登入 Windows 時先待命」和「開啟檔案」清單，再刪掉程式資料夾。紀錄也不要的話，再刪掉 `%LOCALAPPDATA%\KG Reader`。
- **從 zip 換成安裝檔**：先結束 KG Reader，執行安裝檔，再刪掉舊的資料夾。紀錄會自己接上。

## 從原始碼執行

裝好 Node.js 22.13 以上的版本，執行 `start.cmd`，會在瀏覽器打開。

要自己做下載檔，另外需要 .NET 10 以上的 SDK，做安裝檔還要 [Inno Setup 6](https://jrsoftware.org/isinfo.php)：

```
npm ci
node tools/pack.mjs
```

介面文字在程式碼裡是中文，英文放在 `locales/en.json`。`node tools/locale.mjs` 會列出還沒翻的。

遇到問題可以開 [issue](https://github.com/Ryan529616/kg-reader/issues)，中文英文都可以。

## 授權

[MIT](LICENSE)。用到的 pdf.js（內含 core-js）、KaTeX、acorn、WebView2、.NET 和 Node.js 各有自己的授權，下載檔的 `licenses` 和 `node_modules` 裡都有原文。

這是我自己做的獨立專案，和 Anthropic、OpenAI、Google 沒有關係。Claude、ChatGPT、Codex、Gemini 和 Antigravity 是各公司的商標。
