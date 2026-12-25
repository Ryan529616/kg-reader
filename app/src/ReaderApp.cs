// The tray icon and the windows. The server and the browser part start with the first window, so waiting in the tray costs almost nothing.
using Microsoft.Web.WebView2.Core;
using System.Text.Json;
using static KgReader.Words;
namespace KgReader;

sealed class ReaderApp : ApplicationContext
{
    readonly NotifyIcon tray; readonly Control ui = new(); readonly List<ReaderWindow> windows = [];
    readonly ToolStripMenuItem atLogin;
    Task<CoreWebView2Environment>? web; bool ending;
    internal readonly Server Server = new();
    internal readonly State State = State.Load();
    internal static readonly Icon Icon = Icon.ExtractAssociatedIcon(Environment.ProcessPath!)!;

    internal ReaderApp()
    {
        _ = ui.Handle;
        var menu = new ContextMenuStrip();
        ToolStripItem open = new ToolStripMenuItem("", null, (_, _) => Show()) { Font = new Font(menu.Font, FontStyle.Bold) }, pick, fresh, end; menu.Items.Add(open);
        pick = menu.Items.Add("", null, (_, _) => { if (ReaderWindow.PickFile(null) is { } f) Open(f); });
        fresh = menu.Items.Add("", null, (_, _) => Add(new ReaderWindow(this, null, false)));
        menu.Items.Add(new ToolStripSeparator());
        atLogin = new ToolStripMenuItem("", null, (_, _) => Try(() => Setup.AtLogin = !Setup.AtLogin));
        menu.Items.Add(atLogin);
        menu.Items.Add(new ToolStripSeparator());
        end = menu.Items.Add("", null, async (_, _) => await End());
        void Name() { open.Text = T("打開 KG Reader", "Open KG Reader"); pick.Text = T("選檔…", "Open a file…"); fresh.Text = T("新視窗", "New window"); atLogin.Text = T("登入 Windows 時先待命", "Keep ready when I sign in to Windows"); end.Text = T("結束", "Quit"); }
        Name(); menu.Opening += (_, _) => { Name(); atLogin.Checked = Setup.AtLogin; };
        tray = new NotifyIcon { Icon = Icon, Text = "KG Reader", ContextMenuStrip = menu, Visible = Program.Tray };
        tray.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Show(); };
        Server.Back += a => On(() => { foreach (var w in windows.ToArray()) w.Go(a); });
        Server.Gone += m => On(() => { foreach (var w in windows.ToArray()) w.Say(m, true); });
        Server.Waiting += () => On(() => { foreach (var w in windows.ToArray()) w.Say(Other); });
        On(() => { try { Setup.Follow(); } catch (Exception e) { Program.Log("setup: " + e); } });
    }

    internal static string Other => T("另一個 KG Reader 還開著，可能是黑色視窗，或右下角的圖示。\n把它關掉，這裡會自動接上。", "Another KG Reader is still open: a black window, or an icon at the bottom right.\nClose it, and this window goes on by itself.");

    void On(Action a) { if (!ending) ui.BeginInvoke(a); }
    static void Try(Action a) { try { a(); } catch (Exception e) { Program.Log("setup: " + e); MessageBox.Show(T("沒有改成功：", "That could not be changed: ") + e.Message, "KG Reader"); } }

    /// <summary>What the command line asked for; may come from another thread.</summary>
    internal void Do(string[] args) => ui.BeginInvoke(async () =>
    {
        if (args.Contains("--quit")) { await End(); return; }
        var files = args.Where(a => !a.StartsWith("--")).Select(Path.GetFullPath).ToArray();
        foreach (var f in files) Open(f);
        if (files.Length == 0 && !args.Contains("--tray")) Show();
    });

    void Show()
    {
        var w = windows.LastOrDefault();
        if (w == null) Add(new ReaderWindow(this, null, true)); else w.Front();
    }

    /// <summary>A file goes to the window that has it, to one with nothing open, or to a new one.</summary>
    internal void Open(string path)
    {
        if (Bring(path, null)) return;
        var w = windows.FirstOrDefault(x => x.File == null && x.Ready);
        if (w != null) { w.Front(); w.Open(path); } else Add(new ReaderWindow(this, path, false));
    }
    /// <summary>One file is never open in two windows: both would write its highlights.</summary>
    internal bool Bring(string path, ReaderWindow? but)
    {
        var w = windows.FirstOrDefault(x => x != but && string.Equals(x.File, path, StringComparison.OrdinalIgnoreCase)); w?.Front(); return w != null;
    }
    internal void NewWindow() => Add(new ReaderWindow(this, null, false));

    void Add(ReaderWindow w)
    {
        windows.Add(w);
        w.Activated += (_, _) => { windows.Remove(w); windows.Add(w); }; // the last one is the one used last
        w.FormClosed += (_, _) => { windows.Remove(w); if (windows.Count == 0) GC.Collect(); };
        w.Place(windows.Count > 1 ? windows[^2] : null); w.Show();
    }

    internal Task<CoreWebView2Environment> Web() => web ??= CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.Data, "webview"), new CoreWebView2EnvironmentOptions { Language = English ? "en-US" : "zh-TW" });

    /// <summary>Every window gets to ask about its highlights first; one "stay" keeps the program running.</summary>
    internal async Task End()
    {
        foreach (var w in windows.ToArray()) if (!await w.MayGo(true)) return;
        ending = true; tray.Visible = false; ExitThread();
    }

    protected override void Dispose(bool all)
    {
        if (all) { ending = true; tray.Visible = false; tray.Dispose(); foreach (var w in windows.ToArray()) w.Dispose(); Server.Dispose(); ui.Dispose(); }
        base.Dispose(all);
    }
}

/// <summary>Where the window was and the colours it had, so the next one starts the same way.</summary>
sealed class State
{
    public int X { get; set; } public int Y { get; set; } public int W { get; set; } public int H { get; set; } public bool Max { get; set; }
    public string Bar { get; set; } = "#fbfcfd"; public string Desk { get; set; } = "#e3e6ea"; public string Ink { get; set; } = "#1a1d21"; public bool Dark { get; set; }
    static string Name => Path.Combine(Program.Data, "app.json");
    internal static State Load() { try { return JsonSerializer.Deserialize<State>(System.IO.File.ReadAllText(Name)) ?? new(); } catch { return new(); } }
    internal void Save() { try { Directory.CreateDirectory(Program.Data); System.IO.File.WriteAllText(Name + ".tmp", JsonSerializer.Serialize(this)); System.IO.File.Move(Name + ".tmp", Name, true); } catch (Exception e) { Program.Log("state: " + e.Message); } }
}
