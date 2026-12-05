// Export only the foreground chat through KakaoTalk's visible Ctrl+S and Save As UI.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

internal static class KakaoCapture {
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int processId);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr hwnd, uint kind);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder value, int count);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder value, int count);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    delegate bool EnumChildProc(IntPtr hwnd, IntPtr unused);
    [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumChildProc callback, IntPtr unused);

    [StructLayout(LayoutKind.Sequential)]
    struct KeyInput { public ushort key, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)]
    struct MouseInput { public int x, y; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)]
    struct InputData {
        [FieldOffset(0)] public KeyInput keyboard;
        [FieldOffset(0)] public MouseInput mouse;
    }
    [StructLayout(LayoutKind.Sequential)]
    struct Input { public uint type; public InputData data; }
    [DllImport("user32.dll")] static extern uint SendInput(uint count, Input[] keys, int size);
    static Input Key(ushort key, bool up) {
        var data = new InputData { keyboard = new KeyInput { key = key, flags = up ? 2u : 0u } };
        return new Input { type = 1u, data = data };
    }

    const int MaxBytes = 10 * 1024 * 1024;
    class CaptureError : Exception {
        public readonly int Code;
        public CaptureError(int code) { Code = code; }
    }
    static string ClassName(IntPtr hwnd) {
        var s = new StringBuilder(256);
        GetClassName(hwnd, s, s.Capacity);
        return s.ToString();
    }
    static string Title(IntPtr hwnd) {
        var s = new StringBuilder(513);
        GetWindowText(hwnd, s, s.Capacity);
        return s.ToString().Trim();
    }
    static int ProcessId(IntPtr hwnd) {
        int pid;
        GetWindowThreadProcessId(hwnd, out pid);
        return pid;
    }
    static bool IsChatWindow(IntPtr hwnd) {
        // The composer and the transcript together distinguish a room from the contacts list and media windows.
        bool composer = false, transcript = false;
        EnumChildWindows(hwnd, delegate(IntPtr child, IntPtr unused) {
            if (IsWindowVisible(child)) {
                string name = ClassName(child);
                composer |= name.Equals("RichEdit50W", StringComparison.OrdinalIgnoreCase);
                transcript |= name.Equals("EVA_VH_ListControl_Dblclk", StringComparison.OrdinalIgnoreCase)
                    || name.Equals("EVA_VH_ListControl", StringComparison.OrdinalIgnoreCase);
            }
            return !(composer && transcript);
        }, IntPtr.Zero);
        return composer && transcript;
    }
    static void RequireForeground(IntPtr hwnd) {
        if (GetForegroundWindow() != hwnd) throw new CaptureError(3);
    }
    static bool ModifiersDown() {
        foreach (var key in new[] {0x10, 0x11, 0x12, 0x5b, 0x5c}) {
            if ((GetAsyncKeyState(key) & 0x8000) != 0) return true;
        }
        return false;
    }
    static void SendExportShortcut(IntPtr room) {
        var time = Stopwatch.StartNew();
        while (ModifiersDown()) {
            RequireForeground(room);
            if (time.ElapsedMilliseconds > 2500) throw new CaptureError(3);
            Thread.Sleep(20);
        }
        var shortcut = new[] { Key(0x11, false), Key(0x53, false), Key(0x53, true), Key(0x11, true) };
        RequireForeground(room);
        if (SendInput((uint)shortcut.Length, shortcut, Marshal.SizeOf(typeof(Input))) != shortcut.Length)
            throw new CaptureError(4);
    }
    static bool OwnedBy(IntPtr dialog, IntPtr room) {
        for (int i = 0; i < 8 && dialog != IntPtr.Zero; i++) {
            dialog = GetWindow(dialog, 4); // GW_OWNER, limited to the foreground dialog's owner chain.
            if (dialog == room) return true;
        }
        return false;
    }
    static IntPtr WaitForDialog(IntPtr room, int pid) {
        var time = Stopwatch.StartNew();
        while (time.ElapsedMilliseconds < 6500) {
            var hwnd = GetForegroundWindow();
            if (hwnd != room && hwnd != IntPtr.Zero) {
                if (ProcessId(hwnd) != pid || !OwnedBy(hwnd, room)) throw new CaptureError(3);
                if (ClassName(hwnd) == "#32770") return hwnd;
                throw new CaptureError(4);
            }
            Thread.Sleep(40);
        }
        throw new CaptureError(4);
    }
    static AutomationElement ById(AutomationElement parent, string id) {
        return parent.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.AutomationIdProperty, id));
    }
    static bool IsSaveButton(string name) {
        var normalized = Regex.Replace(name.Replace("&", "").Trim(), @"\s*\([A-Za-z]\)$", "").Trim();
        return normalized.Equals("Save", StringComparison.OrdinalIgnoreCase) || normalized == "저장";
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageTimeoutW")]
    static extern IntPtr SendControl(IntPtr hwnd, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageTimeoutW")]
    static extern IntPtr SendControlText(IntPtr hwnd, uint msg, IntPtr w, string text, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] static extern bool IsChild(IntPtr parent, IntPtr child);
    static void SetFilename(IntPtr dialog, AutomationElement edit, ValuePattern value, string path) {
        edit.SetFocus();
        RequireForeground(dialog);
        var hwnd = new IntPtr(edit.Current.NativeWindowHandle);
        if (hwnd != IntPtr.Zero && IsChild(dialog, hwnd) && ClassName(hwnd).Equals("Edit", StringComparison.OrdinalIgnoreCase)) {
            // EM_REPLACESEL raises the edit-change notification used by the native file picker.
            // Address only the validated filename field, including when focus changes during the driver's call.
            IntPtr unused;
            if (SendControl(hwnd, 0x00b1, IntPtr.Zero, new IntPtr(-1), 2, 1000, out unused) == IntPtr.Zero ||
                SendControlText(hwnd, 0x00c2, IntPtr.Zero, path, 2, 1000, out unused) == IntPtr.Zero)
                throw new CaptureError(4);
        } else {
            value.SetValue(path);
        }
        if (!String.Equals(value.Current.Value, path, StringComparison.OrdinalIgnoreCase)) throw new CaptureError(4);
    }
    static void SetExportPath(IntPtr hwnd, string path) {
        var dialog = AutomationElement.FromHandle(hwnd);
        var time = Stopwatch.StartNew();
        while (time.ElapsedMilliseconds < 4000) {
            RequireForeground(hwnd);
            var button = ById(dialog, "1");
            if (button != null && button.Current.ControlType == ControlType.Button && IsSaveButton(button.Current.Name)) {
                // Modern common file dialog and the classic filename combo/edit IDs.
                var host = ById(dialog, "FileNameControlHost") ?? ById(dialog, "1148") ?? ById(dialog, "1152");
                var edit = host;
                if (host != null && host.Current.ControlType != ControlType.Edit) {
                    edit = host.FindFirst(TreeScope.Descendants,
                        new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit)) ?? host;
                }
                object valueObj, invokeObj;
                if (edit != null && edit.TryGetCurrentPattern(ValuePattern.Pattern, out valueObj)
                        && button.TryGetCurrentPattern(InvokePattern.Pattern, out invokeObj)) {
                    var value = (ValuePattern)valueObj;
                    RequireForeground(hwnd);
                    SetFilename(hwnd, edit, value, path);
                    button.SetFocus();
                    if (!String.Equals(value.Current.Value, path, StringComparison.OrdinalIgnoreCase)) throw new CaptureError(4);
                    RequireForeground(hwnd);
                    ((InvokePattern)invokeObj).Invoke();
                    return;
                }
            }
            Thread.Sleep(60);
        }
        throw new CaptureError(4);
    }
    static void WaitForFile(IntPtr dialog, string target) {
        var time = Stopwatch.StartNew();
        while (time.ElapsedMilliseconds < 16000) {
            if (!IsWindowVisible(dialog) && File.Exists(target)) {
                try {
                    // Wait for KakaoTalk to finish its write before handing off the unique file.
                    using (var file = File.Open(target, FileMode.Open, FileAccess.Read, FileShare.None)) {
                        if (file.Length > MaxBytes) throw new CaptureError(6);
                        if (file.Length > 0) return;
                    }
                } catch (IOException) { }
            }
            if (IsWindow(dialog) && IsWindowVisible(dialog)) RequireForeground(dialog);
            Thread.Sleep(80);
        }
        throw new CaptureError(IsWindowVisible(dialog) ? 50 : (File.Exists(target) ? 52 : 51));
    }
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern uint GetLongPathName(string shortPath, StringBuilder longPath, int capacity);
    static string DirectoryPath(string path) {
        var output = new StringBuilder(32768);
        uint length = GetLongPathName(Path.GetFullPath(path).TrimEnd('\\'), output, output.Capacity);
        if (length == 0 || length >= output.Capacity) throw new CaptureError(7);
        return output.ToString().TrimEnd('\\');
    }
    static void PrepareTarget(string supplied) {
        var full = Path.GetFullPath(supplied);
        var dir = new DirectoryInfo(Path.GetDirectoryName(full));
        if (!Path.IsPathRooted(supplied) || Path.GetFileName(full) != "conversation.txt" ||
                !dir.Name.StartsWith("pocket-relay-room-", StringComparison.Ordinal) ||
                !String.Equals(DirectoryPath(Path.GetTempPath()), DirectoryPath(dir.Parent.FullName), StringComparison.OrdinalIgnoreCase) ||
                !dir.Exists || (dir.Attributes & FileAttributes.ReparsePoint) != 0 || dir.GetFileSystemInfos().Length != 0)
            throw new CaptureError(7);
        var security = new DirectorySecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new FileSystemAccessRule(WindowsIdentity.GetCurrent().User, FileSystemRights.FullControl,
            InheritanceFlags.ObjectInherit | InheritanceFlags.ContainerInherit, PropagationFlags.None, AccessControlType.Allow));
        dir.SetAccessControl(security);
    }
    [MTAThread]
    static int Main(string[] args) {
        try {
            if (args.Length != 1) return 7;
            var room = GetForegroundWindow();
            if (room == IntPtr.Zero) return 20;
            var pid = ProcessId(room);
            using (var process = Process.GetProcessById(pid)) {
                if (!process.ProcessName.Equals("KakaoTalk", StringComparison.OrdinalIgnoreCase)) return 21;
                if (!IsChatWindow(room)) return 22;
                var title = Title(room);
                if (title.Length == 0 || title.Length > 511 || Regex.IsMatch(title, @"[\x00-\x1F\x7F]")) return 2;
                string identity = pid + ":" + process.StartTime.ToUniversalTime().Ticks + ":" + room.ToInt64();
                try { PrepareTarget(args[0]); }
                catch { return 7; }
                var target = Path.Combine(DirectoryPath(Path.GetDirectoryName(args[0])), "conversation.txt");
                SendExportShortcut(room);
                var dialog = WaitForDialog(room, pid);
                SetExportPath(dialog, target);
                WaitForFile(dialog, target);
                Console.WriteLine(identity + "\t" + Convert.ToBase64String(Encoding.UTF8.GetBytes(title)));
                return 0;
            }
        } catch (CaptureError e) {
            return e.Code;
        } catch {
            // Do not include user data, titles or filesystem paths in logs or error messages.
            return 4;
        }
    }
}
