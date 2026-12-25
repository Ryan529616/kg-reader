# KG Reader

English | [繁體中文](README.zh-TW.md)

A PDF reader for papers. When you get stuck on a formula, a figure, a circuit or a table, draw a box around it and ask. The explanation appears next to the page. You can also ask about the whole paper, and select a page number in an answer to jump to that place in it.

It uses the Claude, ChatGPT or Gemini account you already have. You don't need an API key.

![Drawing a box around a formula, reading the explanation, asking about the paper, and jumping to the sentence behind the answer](docs/demo.gif)

(The document was made for this demo. The answers are Claude's, recorded once and played back faster.)

## Download

1. Go to [Releases](https://github.com/Ryan529616/kg-reader/releases/latest) and download the file that ends in `setup.exe`. If your browser says it isn't commonly downloaded, choose **Keep**.
2. Open it. The first time, Windows shows "Windows protected your PC", because I haven't paid for a code signing certificate. Choose **More info**, then **Run anyway**.
3. Choose **Install**. It installs for your account only and doesn't ask for administrator rights.

You need 64-bit Windows 11. You don't need to install Node.js or .NET. Windows 10 should work too, but I haven't tried it. If Smart App Control is turned on, Windows blocks the file and there is no **Run anyway**. I don't have a way around that yet.

If you'd rather not install anything, download the `windows-x64.zip` file instead, choose **Extract all**, and open `KGReader.exe` in the extracted folder. It doesn't work from inside the zip.

The interface is in English or Traditional Chinese and follows Windows. You can change it in the settings, and you can choose another language for the answers there too.

## Connect your AI

One of the three is enough. The start page helps you install it and sign in.

| | Official program | Account you need |
|---|---|---|
| Claude | [Claude Code](https://code.claude.com/docs/en/setup) | A paid plan, Pro or higher |
| ChatGPT | [Codex](https://github.com/openai/codex) | A paid plan, Plus or higher |
| Gemini | [Antigravity CLI](https://antigravity.google/docs/getting-started?tab=cli) | Any Google account, free is fine |

The reader starts the official program on your computer and hands your question to it. You sign in inside that program. The reader never reads or stores your password or sign-in, and your questions count against your own plan.

## What you can do

- Box a formula, figure, circuit or table and ask about it. It first writes down what it read and then explains it, so you can check that it read it correctly.
- Select text to ask about it, translate it or highlight it.
- Ask for the main points, the method, the numbers or the limitations of the whole paper.
- Turn the paper into a mind map, and ask about one point or several together.
- Save your highlights and notes back into the PDF.
- Save answers as Markdown notes. If you choose a notes folder, such as an Obsidian vault, your notes are used as reference when you ask.
- Group papers into workspaces, read two pages side by side, scroll sideways, switch to a dark page, and back up to a cloud folder.

![The mind map of a paper, with one branch selected](docs/mindmap.png)

![The start page, with recent files on the left and a preview on the right](docs/start.png)

## Before you use it

What you ask goes to the company you chose. For a box, that is the boxed image and the text of the related pages. For a question about the whole paper, a question about selected text, a translation or a mind map, it is the text of the whole document, or only the relevant pages if the document is very long. Except for mind maps, a picture of the current page goes along. The file name is sent too. Scanned files have no text, so pictures of the pages are sent. Earlier questions in the same conversation are sent again, and if you chose a notes folder, so are the few notes that match. So **don't ask about documents under a non-disclosure agreement**. I don't run a server, and nothing comes to me.

How each company uses this content depends on your account settings. Be careful with Gemini: Google may use your questions and answers to improve its products, and people may review them. You can run `agy` in a terminal, type `/config` and turn off Enable Telemetry, but I can't promise that this stops every use.

Answers can be wrong. Check important numbers and formulas against the page.

In the default Normal mode, it is your own Claude Code, Codex or Antigravity that reads with you, and it can use the same files, memory and tools as it does elsewhere. By default it asks you before it changes anything, but it won't ask about things you have already allowed in that program. Gemini also doesn't ask before it changes files in the system's temporary folder.

If you only want questions and answers, select the icon at the top right of the conversation to switch to Private. There are no tools there. The questions, the boxed images and the mind map are cleared when you close the window, and only what you saved as a note stays on this computer. The file name, the page you stopped at, and your highlights with their notes are still kept, so you can continue later. With ChatGPT, Codex still sends your own `~/.codex/AGENTS.md` if you have one. The reader can only ask it to ignore that file.

These companies may change their rules. If one of them stops working here, switch to another.

## Where your data is

Questions, highlights and settings are in `%LOCALAPPDATA%\KG Reader`, away from the program. Conversations in Normal mode are also kept in the history of Claude Code, Codex or Antigravity.

After you close the window, the program waits as an icon at the right end of the taskbar.

- **Update**: download the new setup and run it. It closes KG Reader by itself, and your records stay.
- **Remove**: go to **Settings > Apps > Installed apps** in Windows. It asks whether to delete your records as well, and keeps them unless you say yes. Your PDF files are never deleted.
- **If you use the zip**: right-click the icon and choose **Quit** first. To update, extract the new zip and delete the old folder. To remove it, turn off **Start in the background when you sign in to Windows** and the **Open with** entry in the settings, then delete the program folder. To delete your records as well, also delete `%LOCALAPPDATA%\KG Reader`.
- **From the zip to the setup**: quit KG Reader, run the setup, and delete the old folder. Your records are found again.

## Run it from source

Install Node.js 22.13 or later and run `start.cmd`. It opens in your browser.

To build the downloads yourself, you also need the .NET 10 SDK or later, and [Inno Setup 6](https://jrsoftware.org/isinfo.php) for the setup file:

```
npm ci
node tools/pack.mjs
```

The interface text in the code is in Traditional Chinese, and the English is in `locales/en.json`. `node tools/locale.mjs` lists what isn't translated yet.

If something doesn't work, open an [issue](https://github.com/Ryan529616/kg-reader/issues), in English or Chinese.

## License

[MIT](LICENSE). pdf.js (with core-js), KaTeX, acorn, WebView2, .NET and Node.js have their own licenses. Their texts are in the `licenses` and `node_modules` folders of the download.

This is my own independent project and has no connection with Anthropic, OpenAI or Google. Claude, ChatGPT, Codex, Gemini and Antigravity are trademarks of their owners.
