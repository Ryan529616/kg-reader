// The few words of the window program itself. The language is the one of the page: the setting, or, when that says "auto", the one of Windows.
using System.Globalization;
using System.Text.Json;
namespace KgReader;

static class Words
{
    /// <summary>Looked up each time: the setting may have been changed since.</summary>
    internal static bool English => Read();
    static bool Read()
    {
        var want = Environment.GetEnvironmentVariable("KGR_LANGUAGE");
        try { if (string.IsNullOrEmpty(want)) want = JsonDocument.Parse(File.ReadAllText(Path.Combine(Program.Data, "settings.json"))).RootElement.TryGetProperty("ui", out var v) ? v.GetString() : null; } catch (Exception e) when (e is IOException or UnauthorizedAccessException or JsonException or InvalidOperationException) { }
        return want == "en" || (want != "zh" && !CultureInfo.CurrentUICulture.Name.StartsWith("zh", StringComparison.OrdinalIgnoreCase));
    }
    internal static string T(string zh, string en) => English ? en : zh;
}
