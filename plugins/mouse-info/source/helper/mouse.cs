// mouse.exe: tells the plugin which Glorious mice are connected, what they report, and the battery level Windows has
// of Bluetooth devices. It only listens: it never sends a mouse anything.
//  - Glorious wireless mice (PixArt, VID 093A): reads their vendor collection (usage page FF00, usage FF00). Windows
//    gives every program its own copy of each report, so this runs side by side with Glorious Core. The battery comes as
//    [06 FB level charging ...]. The consumer collection (000C / 0001) is where the Model I 2 announces profile
//    switches as [04 F1 profile]; nothing else from it (volume keys and so on) is passed on.
//  - Bluetooth: the battery property Windows keeps (DEVPKEY_Bluetooth_Battery).
// Prints one line of JSON per event. Reads "rescan" and "quit", and stops when the plugin is gone.
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("Mouse Info for the Ajazz Stream Dock")]
[assembly: AssemblyCompany("ClarkyAU")]

static class MouseInfo
{
    [DllImport("hid.dll")] static extern bool HidD_GetPreparsedData(IntPtr h, out IntPtr p);
    [DllImport("hid.dll")] static extern bool HidD_FreePreparsedData(IntPtr p);
    [DllImport("hid.dll")] static extern int HidP_GetCaps(IntPtr p, ushort[] caps);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevsW(ref Guid g, string e, IntPtr w, uint f);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevsW(IntPtr g, string e, IntPtr w, uint f);
    [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInterfaces(IntPtr h, IntPtr d, ref Guid g, int i, ref Interface x);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr h, ref Interface x, ref Detail det, int size, IntPtr req, IntPtr d);
    [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInfo(IntPtr h, int i, ref Device d);
    [DllImport("setupapi.dll")] static extern bool SetupDiGetDevicePropertyW(IntPtr h, ref Device d, ref PropertyKey k, out uint type, byte[] buf, int size, out int req, uint flags);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInstanceIdW(IntPtr h, ref Device d, StringBuilder sb, int size, IntPtr req);
    [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr h);
    [DllImport("cfgmgr32.dll")] static extern int CM_Register_Notification(ref Filter filter, IntPtr context, Changed callback, out IntPtr handle);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadFile(IntPtr h, byte[] b, int n, out int read, IntPtr o);
    [DllImport("kernel32.dll")] static extern bool CancelIoEx(IntPtr h, IntPtr o);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    delegate int Changed(IntPtr handle, IntPtr context, int action, IntPtr data, int size);

    [StructLayout(LayoutKind.Sequential)] struct Interface { public int Size; public Guid Class; public int Flags; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Detail { public int Size; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 1024)] public string Path; }
    [StructLayout(LayoutKind.Sequential)] struct Device { public int Size; public Guid Class; public int Instance; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential)] struct PropertyKey { public Guid Id; public uint Number; }
    [StructLayout(LayoutKind.Sequential, Size = 416)] struct Filter { public int Size, Flags, Type, Reserved; public Guid Class; }

    static readonly IntPtr Invalid = new IntPtr(-1);
    static Guid hid = new Guid("4D1E55B2-F16F-11CF-88CB-001111000030");

    // Glorious mice of the "MouseV2" family in Glorious Core. The product number is the model (3 digits) and the connection.
    static readonly Dictionary<string, string> Models = new Dictionary<string, string> { { "821", "Model I 2" }, { "822", "Model O 2" }, { "824", "Model D 2" }, { "826", "Model O 2 Mini" } };
    static readonly Dictionary<char, string> Connections = new Dictionary<char, string> { { 'A', "cable" }, { 'D', "receiver" }, { 'B', "bluetooth" } };

    sealed class Mouse
    {
        public string Path, Pid, About;     // About: the start of its JSON
        public IntPtr Handle;
        public int Length;
        public bool Consumer;
        public volatile bool Stopped;
    }

    // Only the main thread touches these.
    static readonly Dictionary<string, Mouse> open = new Dictionary<string, Mouse>();
    static readonly HashSet<string> notOurs = new HashSet<string>(), refused = new HashSet<string>();
    static readonly Dictionary<string, string> said = new Dictionary<string, string>();
    static readonly AutoResetEvent wake = new AutoResetEvent(false);
    static readonly Changed changed = (handle, context, action, data, size) => { wake.Set(); return 0; };   // kept here, or it would be cleaned up
    static volatile bool quit, rescan;

    static int Main()
    {
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        new Thread(ReadCommands, 128 * 1024) { IsBackground = true }.Start();
        IntPtr notification;
        var filter = new Filter { Size = 416, Class = hid };
        var error = CM_Register_Notification(ref filter, IntPtr.Zero, changed, out notification);
        if (error != 0) Log("warn", "Windows does not tell when a mouse is connected (error " + error + "), looking once a minute");
        Say("{\"type\":\"ready\"}");
        while (!quit)
        {
            if (rescan) { rescan = false; notOurs.Clear(); refused.Clear(); said.Clear(); }
            try { FindMice(); FindBluetooth(); }
            catch (Exception e) { Log("error", e.Message); }
            // A connected mouse shows up in several parts, one after the other. The minute is for Bluetooth battery levels.
            if (wake.WaitOne(60000) && !quit && !rescan) Thread.Sleep(300);
        }
        return 0;
    }

    static void ReadCommands()
    {
        var input = new StreamReader(Console.OpenStandardInput());
        for (string line; (line = input.ReadLine()) != null && line != "quit"; )
            if (line == "rescan") { rescan = true; wake.Set(); }
        quit = true;
        wake.Set();
    }

    // ---- output ----
    static string Json(string s)
    {
        var b = new StringBuilder("\"");
        foreach (var c in s ?? "")
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < 32) b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        return b.Append('"').ToString();
    }
    static void Say(string json) { Console.Out.WriteLine(json); }       // Console.Out lets one thread in at a time
    static void Log(string level, string text) { Say("{\"type\":\"log\",\"level\":" + Json(level) + ",\"msg\":" + Json(text) + "}"); }
    static void SayList(string type, List<string> items)
    {
        items.Sort(StringComparer.Ordinal);
        var json = "{\"type\":\"" + type + "\",\"list\":[" + string.Join(",", items) + "]}";
        string before;
        if (said.TryGetValue(type, out before) && before == json) return;
        said[type] = json;
        Say(json);
    }

    // ---- Glorious mice ----
    static IEnumerable<string> HidPaths()
    {
        var h = SetupDiGetClassDevsW(ref hid, null, IntPtr.Zero, 0x12);     // present, interfaces
        if (h == Invalid) yield break;
        try
        {
            var x = new Interface { Size = Marshal.SizeOf(typeof(Interface)) };
            for (var i = 0; SetupDiEnumDeviceInterfaces(h, IntPtr.Zero, ref hid, i, ref x); i++)
            {
                var d = new Detail { Size = 8 };
                if (SetupDiGetDeviceInterfaceDetailW(h, ref x, ref d, Marshal.SizeOf(typeof(Detail)), IntPtr.Zero, IntPtr.Zero)) yield return d.Path;
            }
        }
        finally { SetupDiDestroyDeviceInfoList(h); }
    }

    // The product number of a known mouse, from the path, so nothing else is opened. USB: VID_093A&PID_821D, Bluetooth: VID&02093A_PID&821B
    static string Pid(string path)
    {
        var p = path.ToUpperInvariant();
        if (!p.Contains("VID_093A") && !p.Contains("VID&01093A") && !p.Contains("VID&02093A")) return null;
        var i = Math.Max(p.IndexOf("PID_"), p.IndexOf("PID&"));
        if (i < 0 || i + 8 > p.Length) return null;
        var pid = p.Substring(i + 4, 4);
        return Models.ContainsKey(pid.Substring(0, 3)) ? pid : null;
    }

    static void FindMice()
    {
        var paths = new HashSet<string>(HidPaths().Where(p => Pid(p) != null));
        foreach (var m in open.Values.Where(m => m.Stopped || !paths.Contains(m.Path)).ToList()) Close(m);
        notOurs.IntersectWith(paths);
        refused.IntersectWith(paths);
        foreach (var p in paths) if (!open.ContainsKey(p) && !notOurs.Contains(p)) Open(p);
        SayList("devices", open.Values.Where(m => !m.Consumer).Select(m => "{" + m.About + "}").ToList());
    }

    static void Open(string path)
    {
        var caps = new ushort[32];      // usage, usage page, length of an input report, ...
        var look = CreateFileW(path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (look == Invalid) return;
        IntPtr data;
        if (HidD_GetPreparsedData(look, out data)) { HidP_GetCaps(data, caps); HidD_FreePreparsedData(data); }
        CloseHandle(look);
        var consumer = caps[1] == 0x000C && caps[0] == 1;
        if (caps[2] == 0 || !consumer && !(caps[1] == 0xFF00 && caps[0] == 0xFF00)) { notOurs.Add(path); return; }

        string pid = Pid(path), model = Models[pid.Substring(0, 3)], connection;
        if (!Connections.TryGetValue(pid[3], out connection)) connection = "";
        var h = CreateFileW(path, 0x80000000, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
        if (h == Invalid)       // tried again each time
        {
            var error = Marshal.GetLastWin32Error();
            if (refused.Add(path)) Log("warn", "Cannot listen to " + model + " (" + connection + "): error " + error);
            return;
        }
        var m = new Mouse { Path = path, Pid = pid, Handle = h, Length = caps[2], Consumer = consumer, About = "\"pid\":" + Json(pid) + ",\"model\":" + Json(model) + ",\"conn\":" + Json(connection) };
        open[path] = m;
        new Thread(() => Listen(m), 128 * 1024) { IsBackground = true }.Start();
    }

    static void Listen(Mouse m)
    {
        var b = new byte[m.Length];
        int n;
        while (!m.Stopped && ReadFile(m.Handle, b, b.Length, out n, IntPtr.Zero))
            if (n >= 3 && (!m.Consumer || b[0] == 4 && b[1] == 0xF1))
                Say("{\"type\":\"report\"," + m.About + ",\"hex\":\"" + BitConverter.ToString(b, 0, n).Replace("-", "").ToLowerInvariant() + "\"}");
        if (m.Stopped) return;
        m.Stopped = true;       // disconnected
        wake.Set();
    }

    static void Close(Mouse m)
    {
        m.Stopped = true;
        CancelIoEx(m.Handle, IntPtr.Zero);
        CloseHandle(m.Handle);
        open.Remove(m.Path);
    }

    // ---- Bluetooth ----
    static byte[] Property(IntPtr h, ref Device d, string id, uint number, uint type)
    {
        var k = new PropertyKey { Id = new Guid(id), Number = number };
        uint got;
        int n;
        var b = new byte[1024];
        return SetupDiGetDevicePropertyW(h, ref d, ref k, out got, b, b.Length, out n, 0) && got == type && n > 0 ? b.Take(n).ToArray() : null;
    }

    static void FindBluetooth()
    {
        const string name = "A45C254E-DF1C-4EFD-8020-67D146A850E0";
        var found = new List<string>();
        foreach (var kind in new[] { "BTHLE", "BTHENUM" })
        {
            var h = SetupDiGetClassDevsW(IntPtr.Zero, kind, IntPtr.Zero, 0x6);      // present, all classes
            if (h == Invalid) continue;
            var d = new Device { Size = Marshal.SizeOf(typeof(Device)) };
            for (var i = 0; SetupDiEnumDeviceInfo(h, i, ref d); i++)
            {
                var level = Property(h, ref d, "104EA319-6EE2-4701-BD47-8DDBF425BBE5", 2, 3);
                if (level == null) continue;
                var id = new StringBuilder(512);
                SetupDiGetDeviceInstanceIdW(h, ref d, id, id.Capacity, IntPtr.Zero);
                var text = Property(h, ref d, name, 14, 0x12) ?? Property(h, ref d, name, 2, 0x12);      // its own name, or its description
                found.Add("{\"id\":" + Json(id.ToString()) + ",\"name\":" + Json(text == null ? "Bluetooth device" : Encoding.Unicode.GetString(text).TrimEnd('\0')) + ",\"level\":" + level[0] + "}");
            }
            SetupDiDestroyDeviceInfoList(h);
        }
        SayList("bt", found);
    }
}
