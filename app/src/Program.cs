// KG Reader as a Windows program: one tray icon, any number of windows, and the local server behind them without a console window.
//   KGReader.exe [file.pdf ...]   open the reader, or these files
//   KGReader.exe --tray           only wait in the tray
//   KGReader.exe --quit           end the running one
//   KGReader.exe --forget         before it is removed: no start with Windows and no place in "open with" any more, as far as they are this program's
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
namespace KgReader;

static class Program
{
    /// <summary>The project folder: the one that holds server\server.mjs.</summary>
    internal static readonly string Home = FindHome();
    /// <summary>Questions, highlights and settings: in the user's own folder, where a new version of the program never touches them, or in `data` next to the program when there is one. server/config.mjs has the same rule.</summary>
    internal static readonly string Data = Environment.GetEnvironmentVariable("KGR_DATA_DIR") is { Length: > 0 } d ? d : Directory.Exists(Path.Combine(Home, "data")) ? Path.Combine(Home, "data") : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "KG Reader");
    /// <summary>Tests only: windows stay outside the screen and never take the keyboard.</summary>
    internal static readonly bool Test = Environment.GetEnvironmentVariable("KGR_APP_TEST") == "1";
    /// <summary>A test has no tray icon unless it asks for one.</summary>
    internal static readonly bool Tray = !Test || Environment.GetEnvironmentVariable("KGR_APP_TRAY") == "1";
    static readonly string Key = "KGReader." + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes((Home + "|" + Data).ToLowerInvariant())))[..16];

    [DllImport("user32")] static extern bool AllowSetForegroundWindow(int pid);

    static string FindHome()
    {
        for (var d = new DirectoryInfo(AppContext.BaseDirectory); d != null; d = d.Parent)
            if (File.Exists(Path.Combine(d.FullName, "server", "server.mjs"))) return d.FullName;
        return AppContext.BaseDirectory;
    }

    internal static void Log(string line)
    {
        try
        {
            Directory.CreateDirectory(Data);
            var f = Path.Combine(Data, "app.log");
            if (File.Exists(f) && new FileInfo(f).Length > 500_000) File.Move(f, f + ".old", true);
            File.AppendAllText(f, $"{DateTime.Now:yyyy-MM-dd HH:mm:ss} {line}{Environment.NewLine}");
        }
        catch { }
    }

    [STAThread]
    static int Main(string[] args)
    {
        if (args.Contains("--forget")) { try { if (Setup.AtLogin) Setup.AtLogin = false; if (Setup.OpenWith) Setup.OpenWith = false; return 0; } catch { return 1; } }
        using var mutex = new Mutex(false, @"Local\" + Key);
        bool first; try { first = mutex.WaitOne(0); } catch (AbandonedMutexException) { first = true; }
        if (!first) return Send(args) ? 0 : 2;
        try
        {
            if (args.Contains("--quit")) return 0;
            ApplicationConfiguration.Initialize();
            Application.ThreadException += (_, e) => Log("error: " + e.Exception);
            using var app = new ReaderApp();
            using var stop = new CancellationTokenSource();
            _ = Listen(app, stop.Token);
            app.Do(args);
            Application.Run(app);
            stop.Cancel();
            return 0;
        }
        catch (Exception e) { Log("failed: " + e); MessageBox.Show(Words.T("KG Reader 打不開。\n細節在 ", "KG Reader could not start.\nDetails are in ") + Path.Combine(Data, "app.log"), "KG Reader"); return 1; }
        finally { mutex.ReleaseMutex(); }
    }

    /// <summary>Hands the request to the KG Reader that is already running, and lets it come to the front.</summary>
    static bool Send(string[] args)
    {
        try
        {
            AllowSetForegroundWindow(-1);
            using var pipe = new NamedPipeClientStream(".", Key, PipeDirection.Out, PipeOptions.CurrentUserOnly);
            pipe.Connect(5000);
            pipe.Write(JsonSerializer.SerializeToUtf8Bytes(args.Select(a => a.StartsWith("--") ? a : Path.GetFullPath(a))));
            return true;
        }
        catch (Exception e) when (e is IOException or TimeoutException or UnauthorizedAccessException) { Log("could not reach the running reader: " + e.Message); return false; }
    }

    static async Task Listen(ReaderApp app, CancellationToken stop)
    {
        while (!stop.IsCancellationRequested)
            try
            {
                using var pipe = new NamedPipeServerStream(Key, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.CurrentUserOnly | PipeOptions.Asynchronous);
                await pipe.WaitForConnectionAsync(stop);
                using var all = new MemoryStream(); await pipe.CopyToAsync(all, stop);
                app.Do(JsonSerializer.Deserialize<string[]>(all.ToArray()) ?? []);
            }
            catch (OperationCanceledException) { return; }
            catch (Exception e) when (e is IOException or JsonException) { Log("request: " + e.Message); }
    }
}
