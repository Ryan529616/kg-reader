using System.Runtime.InteropServices;
namespace KgReader;

static class Native
{
    [StructLayout(LayoutKind.Sequential)] struct FlashInfo { public uint size; public nint hwnd; public uint flags, count, timeout; }
    [DllImport("user32")] static extern bool FlashWindowEx(ref FlashInfo f);
    [DllImport("user32")] internal static extern bool SetForegroundWindow(nint h);
    [DllImport("dwmapi")] static extern int DwmSetWindowAttribute(nint h, int what, ref int value, int size);
    [DllImport("shell32")] internal static extern void SHChangeNotify(int id, uint flags, nint a, nint b);
    internal static void Dwm(nint h, int what, int value) => _ = DwmSetWindowAttribute(h, what, ref value, 4);
    /// <summary>The taskbar button blinks until the window is looked at.</summary>
    internal static void Flash(nint h) { var f = new FlashInfo { hwnd = h, flags = 2 | 12, count = 3 }; f.size = (uint)Marshal.SizeOf<FlashInfo>(); FlashWindowEx(ref f); }
}
