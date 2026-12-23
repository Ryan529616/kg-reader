// What the program changes in Windows, and only when the user switches it on: starting with Windows, and the "open with" list of PDF files.
using Microsoft.Win32;
namespace KgReader;

static class Setup
{
    static string Exe => Environment.ProcessPath!;
    static string StartupLink => Path.Combine(Environment.GetEnvironmentVariable("KGR_APP_STARTUP") is { Length: > 0 } t ? t : Environment.GetFolderPath(Environment.SpecialFolder.Startup), "KG Reader.lnk");
    static string Classes => Environment.GetEnvironmentVariable("KGR_APP_CLASSES") is { Length: > 0 } t ? t : @"Software\Classes";
    const string Id = "KGReader.Document";
    static readonly string[] Types = [".pdf"];

    static dynamic Shortcut() { dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true)!)!; return shell.CreateShortcut(StartupLink); }
    /// <summary>The program that starts with Windows now: this one, or a KG Reader in another folder.</summary>
    static string? Linked => File.Exists(StartupLink) ? (string)Shortcut().TargetPath : null;
    static string? Listed { get { using var k = Registry.CurrentUser.OpenSubKey($@"{Classes}\{Id}\shell\open\command"); return k?.GetValue(null) as string; } }

    /// <summary>A new version is unpacked into a folder of its own. What was switched on for the old one goes on with this one, once the old one is gone.</summary>
    internal static void Follow()
    {
        if (Linked is { } old && !File.Exists(old)) AtLogin = true;
        if (Listed?.Split('"') is [_, var exe, ..] && !File.Exists(exe)) OpenWith = true;
    }

    internal static bool AtLogin
    {
        get => string.Equals(Linked, Exe, StringComparison.OrdinalIgnoreCase);
        set
        {
            if (!value) { File.Delete(StartupLink); return; }
            var link = Shortcut();
            link.TargetPath = Exe; link.Arguments = "--tray"; link.WorkingDirectory = Path.GetDirectoryName(Exe); link.IconLocation = Exe + ",0"; link.Description = "KG Reader"; link.Save();
        }
    }

    /// <summary>Adds the reader to "open with". Which program opens a PDF on a double click stays as it is.</summary>
    internal static bool OpenWith
    {
        get => Listed == Command;
        set
        {
            if (value)
            {
                using (var k = Registry.CurrentUser.CreateSubKey($@"{Classes}\{Id}")) k.SetValue(null, "PDF");
                using (var k = Registry.CurrentUser.CreateSubKey($@"{Classes}\{Id}\shell\open")) k.SetValue("FriendlyAppName", "KG Reader");
                using (var k = Registry.CurrentUser.CreateSubKey($@"{Classes}\{Id}\shell\open\command")) k.SetValue(null, Command);
                foreach (var t in Types) { using var k = Registry.CurrentUser.CreateSubKey($@"{Classes}\{t}\OpenWithProgids"); k.SetValue(Id, "", RegistryValueKind.String); }
            }
            else
            {
                foreach (var t in Types) { using var k = Registry.CurrentUser.OpenSubKey($@"{Classes}\{t}\OpenWithProgids", true); k?.DeleteValue(Id, false); }
                Registry.CurrentUser.DeleteSubKeyTree($@"{Classes}\{Id}", false);
            }
            Native.SHChangeNotify(0x08000000, 0, 0, 0);
        }
    }
    static string Command => $"\"{Exe}\" \"%1\"";
}
