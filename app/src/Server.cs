// The local server (server\server.mjs), run without a window. It ends by itself when this program ends, because its input closes.
using System.Diagnostics;
using static KgReader.Words;
namespace KgReader;

sealed class ServerError(string message) : Exception(message);

sealed class Server : IDisposable
{
    Process? p; Task<string>? start; bool stopping; readonly Queue<DateTime> falls = new();
    /// <summary>It ended although nobody asked for that, and a new one is up at this address.</summary>
    internal event Action<string>? Back;
    internal event Action<string>? Gone;
    /// <summary>A reader started from start.cmd is still open; this one waits for it.</summary>
    internal event Action? Waiting;

    /// <summary>The address, once the server answers. Starts it when needed.</summary>
    internal Task<string> Address()
    {
        if (start is { IsFaulted: false, IsCanceled: false }) return start;
        return start = Start();
    }

    /// <summary>The one that came with the program, or the one installed on this computer.</summary>
    static string Node()
    {
        if (Path.Combine(Program.Home, "runtime", "node.exe") is var ours && File.Exists(ours)) return ours;
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';', StringSplitOptions.RemoveEmptyEntries).Append(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs")))
            try { var f = Path.Combine(dir.Trim('"'), "node.exe"); if (File.Exists(f)) return f; } catch (ArgumentException) { }
        throw new ServerError(T("找不到 Node.js。請先安裝 Node.js 22.13 以上的版本，再重新打開。", "Node.js was not found. Install Node.js 22.13 or later, then open KG Reader again."));
    }

    /// <summary>Says so when files are missing. Opened inside the zip, the program stands alone, without even the loader of the browser part, so this comes before everything else.</summary>
    internal static void Whole()
    {
        if (!File.Exists(Path.Combine(Program.Home, "server", "server.mjs"))) throw new ServerError(T("其他檔案不在旁邊。\n請先把整個 zip 解壓縮，再打開裡面的 KGReader.exe。\n用安裝檔裝的，再執行一次安裝檔就好。", "The other files are not next to this one.\nUnpack the whole zip first, then open KGReader.exe in it.\nIf you used the setup, run it again."));
        if (!Directory.Exists(Path.Combine(Program.Home, "node_modules", "pdfjs-dist"))) throw new ServerError(T("需要的套件還沒安裝。請在專案資料夾執行一次 start.cmd。", "The packages it needs are not installed. Run start.cmd in the project folder once."));
    }

    async Task<string> Start()
    {
        var node = Node();
        while (true)
        {
            var (address, busy, code) = await Run(node);
            if (address != null) return address;
            if (busy == null) throw new ServerError(T($"閱讀器的伺服器沒有啟動（代碼 {code}）。細節在 ", $"The reader's server did not start (code {code}). Details are in ") + Path.Combine(Program.Data, "app.log"));
            Waiting?.Invoke();
            using var http = new HttpClient(new HttpClientHandler { UseProxy = false }) { Timeout = TimeSpan.FromSeconds(2) };
            while (!stopping) try { await Task.Delay(1000); await http.GetAsync(busy + "health"); } catch (Exception e) when (e is HttpRequestException or TaskCanceledException) { break; }
            if (stopping) throw new ServerError(T("已結束。", "Closed."));
        }
    }

    async Task<(string? address, string? busy, int code)> Run(string node)
    {
        var info = new ProcessStartInfo(node) { WorkingDirectory = Program.Home, UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = System.Text.Encoding.UTF8, StandardErrorEncoding = System.Text.Encoding.UTF8 };
        info.ArgumentList.Add(Path.Combine("server", "server.mjs")); info.Environment["KGR_APP"] = "1"; info.Environment["KGR_DATA_DIR"] = Program.Data;
        info.Environment["KGR_DOCUMENTS"] = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments); // OneDrive may have moved it
        var ready = new TaskCompletionSource<(string?, string?, int)>(TaskCreationOptions.RunContinuationsAsynchronously);
        var me = p = new Process { StartInfo = info, EnableRaisingEvents = true };
        me.OutputDataReceived += (_, e) =>
        {
            if (e.Data is not { Length: > 0 } s) return;
            if (s.StartsWith("KGR_READY ")) ready.TrySetResult((s[10..], null, 0));
            else if (s.StartsWith("KGR_BUSY ")) ready.TrySetResult((null, s[9..], 0));
            else Program.Log("server: " + s);
        };
        me.ErrorDataReceived += (_, e) => { if (e.Data is { Length: > 0 } s) Program.Log("server: " + s); };
        me.Exited += (_, _) =>
        {
            int code = -1; try { me.WaitForExit(); code = me.ExitCode; } // also waits for its last lines
            catch (InvalidOperationException) { }
            if (ready.TrySetResult((null, null, code)) || stopping || p != me || ready.Task.Result.Item1 == null) return;
            Program.Log($"server ended with {code}"); start = null; _ = Revive();
        };
        me.Start(); me.BeginOutputReadLine(); me.BeginErrorReadLine();
        return await ready.Task;
    }

    async Task Revive()
    {
        falls.Enqueue(DateTime.Now); while (falls.Peek() < DateTime.Now.AddMinutes(-5)) falls.Dequeue();
        if (falls.Count > 3) { Gone?.Invoke(T("閱讀器的伺服器一直停掉。細節在 ", "The reader's server keeps stopping. Details are in ") + Path.Combine(Program.Data, "app.log")); return; }
        try { Back?.Invoke(await Address()); } catch (Exception e) { Gone?.Invoke(e.Message); }
    }

    public void Dispose()
    {
        stopping = true; if (p == null) return;
        try { p.StandardInput.Close(); if (!p.WaitForExit(3000)) p.Kill(true); } catch (Exception e) when (e is InvalidOperationException or IOException or System.ComponentModel.Win32Exception) { }
        p.Dispose();
    }
}
