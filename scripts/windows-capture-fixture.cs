// Synthetic foreground chat used only by the Windows packaging smoke test.
using System;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class CaptureFixture : Form {
    delegate IntPtr WindowProc(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
    [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
    struct WindowClass {
        public uint style;
        public WindowProc callback;
        public int classExtra, windowExtra;
        public IntPtr instance, icon, cursor, background;
        public string menu, name;
    }
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern ushort RegisterClass(ref WindowClass value);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr DefWindowProc(IntPtr hwnd, uint message, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)] static extern IntPtr LoadLibrary(string name);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern IntPtr CreateWindowEx(uint exStyle,
        string cls, string name, uint style, int x, int y, int width, int height, IntPtr parent, IntPtr id, IntPtr instance, IntPtr data);
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    readonly static WindowProc callback = DefWindowProc;
    readonly string node, client, helper, mode;
    int saves;
    internal int ResultCode = 1;
    CaptureFixture(string[] args) {
        node = args[0]; client = args[1]; helper = args[2]; mode = args[3];
        Text = "Fixture room - " + mode;
        Width = 400; Height = 200;
        KeyPreview = true;
    }
    void MakeChild(string cls, int y) {
        var handle = CreateWindowEx(0, cls, "", 0x50000000, 5, y, 340, 35, Handle,
            IntPtr.Zero, GetModuleHandle(null), IntPtr.Zero);
        if (handle == IntPtr.Zero) throw new Exception("Could not create synthetic control " + cls);
    }
    protected override void OnShown(EventArgs args) {
        base.OnShown(args);
        var wc = new WindowClass { name = "EVA_VH_ListControl_Dblclk", callback = callback, instance = GetModuleHandle(null) };
        if (RegisterClass(ref wc) == 0) throw new Exception("Could not register synthetic control class");
        MakeChild(wc.name, 10);
        if (mode != "list") {
            if (LoadLibrary("Msftedit.dll") == IntPtr.Zero) throw new Exception("Missing standard rich edit control");
            MakeChild("RichEdit50W", 60);
        }
        Activate();
        SetForegroundWindow(Handle);
        BeginInvoke((Action)StartTest);
    }
    async void StartTest() {
        try {
            await Task.Delay(200);
            if (GetForegroundWindow() != Handle) throw new Exception("Runner could not give the mock chat focus.");
            string args = "\"" + client + "\" \"" + helper + "\" " + mode;
            var info = new ProcessStartInfo(node, args) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardError = true, RedirectStandardOutput = true };
            using (var process = Process.Start(info)) {
                var stderr = process.StandardError.ReadToEndAsync();
                var stdout = process.StandardOutput.ReadToEndAsync();
                await Task.Run(delegate { process.WaitForExit(); });
                Console.Error.Write(await stderr);
                Console.Write(await stdout);
                if (process.ExitCode != 0 || saves != (mode == "room" ? 1 : 0)) {
                    throw new Exception("Client exit " + process.ExitCode + ", synthetic save dialog activations " + saves);
                }
            }
            ResultCode = 0;
        } catch (Exception e) { Console.Error.WriteLine(e.Message); }
        finally { Close(); }
    }
    protected override bool ProcessCmdKey(ref Message message, Keys keys) {
        if (keys == (Keys.Control | Keys.S)) {
            saves++;
            using (var dialog = new SaveFileDialog { Filter = "Text|*.txt", FileName = "Fixture-conversation.txt" }) {
                dialog.FileOk += delegate {
                    Console.WriteLine("Synthetic file picker FileOk: name=" + Path.GetFileName(dialog.FileName) +
                        ", expected directory=" + (Path.GetFileName(Path.GetDirectoryName(dialog.FileName)) ?? "").StartsWith("pocket-relay-room-"));
                };
                var result = dialog.ShowDialog(this);
                Console.WriteLine("Synthetic file picker result: " + result);
                if (result == DialogResult.OK) {
                    var parent = Path.GetFileName(Path.GetDirectoryName(dialog.FileName)) ?? "";
                    if (Path.GetFileName(dialog.FileName) == "conversation.txt" && parent.StartsWith("pocket-relay-room-")) {
                        File.WriteAllText(dialog.FileName, "[테스트] [오전 9:00] synthetic-export-fixture", Encoding.Unicode);
                        Console.WriteLine("Synthetic file written in the expected capture directory.");
                    }
                }
            }
            return true;
        }
        return base.ProcessCmdKey(ref message, keys);
    }
    [STAThread]
    static int Main(string[] args) {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        using (var form = new CaptureFixture(args)) {
            Application.Run(form);
            return form.ResultCode;
        }
    }
}
