// icue.exe: tells the plugin what iCUE knows about the Corsair devices on this PC. It only reads, it never changes a device.
//  - Icue: Corsair's official iCUE SDK (iCUESDK.x64_2019.dll, next to this file) for devices, battery and microphone.
//  - Receiver: the headset's USB receiver, for charging and the level while charging, which the SDK does not offer.
//  - Tray: the text of iCUE's battery icon near the clock, the quickest to say that the cable went in or out.
// Prints one line of JSON when something changed. Reads commands, and stops when the plugin is gone:
//   poll <seconds>   how often to ask the receiver
//   seen <1 or 0>    whether anyone is looking: if not, everything is checked much less often
//   now              the battery value came or went, so ask the receiver at once
//   rescan           start again
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[assembly: AssemblyTitle("iCUE Battery for the Ajazz Stream Dock")]
[assembly: AssemblyCompany("ClarkyAU")]

static class Program
{
    const int Unseen = 30000;       // milliseconds between checks while nobody is looking
    public static volatile bool Quit, Seen = true;
    static volatile bool rescan;
    static readonly AutoResetEvent wake = new AutoResetEvent(false);

    [MTAThread]
    static int Main()
    {
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        foreach (ThreadStart loop in new ThreadStart[] { ReadCommands, Receiver.Loop, Tray.Loop }) new Thread(loop, 256 * 1024) { IsBackground = true }.Start();
        Icue.Connect();
        string said = null;
        while (!Quit)
        {
            if (rescan) { rescan = false; said = null; Icue.Restart(); }
            try
            {
                var now = "{\"type\":\"state\"," + Icue.State() + ",\"hid\":" + Receiver.State + ",\"tray\":" + Tray.State + "}";
                if (now != said) Say(said = now);
            }
            catch (Exception e) { Log("error", "Reading iCUE failed: " + e.Message); Pause(wake, 5000); }
            Pause(wake, 1000);
        }
        Icue.Disconnect();
        return 0;
    }

    // Something changed: look now.
    public static void Changed() { wake.Set(); }
    public static void Pause(AutoResetEvent wake, int ms) { if (!Quit) wake.WaitOne(Seen ? ms : Math.Max(ms, Unseen)); }

    static void ReadCommands()
    {
        var input = new StreamReader(Console.OpenStandardInput());
        for (string line; (line = input.ReadLine()) != null; )
        {
            var n = 0;
            if (line == "rescan") rescan = true;
            else if (line == "now") { Receiver.Hint = true; Receiver.Wake.Set(); }
            else if (line.StartsWith("poll ") && int.TryParse(line.Substring(5), out n) && n >= 2 && n <= 600) { Receiver.Seconds = n; Receiver.Wake.Set(); }
            else if (line.StartsWith("seen "))
            {
                var was = Seen;
                Seen = line == "seen 1";
                if (Seen && !was) { Receiver.Wake.Set(); Tray.Wake.Set(); }
            }
            wake.Set();
        }
        Quit = true;
        wake.Set();
    }

    public static string Json(string s)
    {
        var b = new StringBuilder("\"");
        foreach (var c in s ?? "")
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else b.Append(c < 32 ? ' ' : c);
        return b.Append('"').ToString();
    }
    static void Say(string json) { Console.Out.WriteLine(json); }       // Console.Out lets one thread in at a time
    public static void Log(string level, string text) { Say("{\"type\":\"log\",\"level\":\"" + level + "\",\"msg\":" + Json(text) + "}"); }
}

static class Icue
{
    const string Sdk = "iCUESDK.x64_2019.dll";
    [UnmanagedFunctionPointer(CallingConvention.Cdecl)] delegate void Callback(IntPtr context, IntPtr data);
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairConnect(Callback changed, IntPtr context);
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairDisconnect();
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairSubscribeForEvents(Callback happened, IntPtr context);
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairGetSessionDetails([Out] int[] versions);
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairGetDevices(ref int kinds, int max, [Out] byte[] devices, out int count);
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairReadDeviceProperty(byte[] id, int property, uint index, out Property value);
    [DllImport(Sdk, CallingConvention = CallingConvention.Cdecl)] static extern int CorsairFreeProperty(ref Property value);
    [StructLayout(LayoutKind.Explicit, Size = 64)] struct Property { [FieldOffset(0)] public int Type; [FieldOffset(8)] public int Number; [FieldOffset(8)] public byte Yes; }

    // CorsairDeviceInfo: int kind, char id[128], char serial[128], char model[128], int leds, int channels
    const int DeviceSize = 396, MaxDevices = 32, Connecting = 2, Connected = 6;
    sealed class Device { public byte[] Id; public string Name, About; }     // About: the start of its JSON

    static readonly Callback changed = (context, data) => { session = Marshal.ReadInt32(data); lookUntil = Soon(); Program.Changed(); };
    static readonly Callback happened = OnEvent;     // both kept here, or they would be cleaned up while iCUE still calls them
    static readonly Dictionary<string, bool> connected = new Dictionary<string, bool>();
    static List<Device> devices = new List<Device>();
    static volatile int session = 1;
    static bool subscribed;
    static string version = "", readings = "";
    static DateTime since = DateTime.UtcNow, nextLook;
    static long lookUntil;

    static long Soon() { return DateTime.UtcNow.AddSeconds(5).Ticks; }

    public static void Connect()
    {
        since = DateTime.UtcNow;
        var error = CorsairConnect(changed, IntPtr.Zero);
        if (error != 0) Program.Log("warn", "CorsairConnect returned " + error);
    }
    public static void Disconnect() { CorsairDisconnect(); session = 1; }
    public static void Restart() { Disconnect(); Forget(); Thread.Sleep(300); Connect(); }
    // The end of a session is also the end of its events.
    static void Forget() { subscribed = false; version = ""; devices.Clear(); lock (connected) connected.Clear(); }

    // A device was connected or disconnected, for example the headset was switched on or off.
    // CorsairEvent: int id, data pointer at 8. For id 1 the data is char deviceId[128], bool connected.
    static void OnEvent(IntPtr context, IntPtr e)
    {
        if (e == IntPtr.Zero || Marshal.ReadInt32(e) != 1) return;
        var data = Marshal.ReadIntPtr(e, 8);
        var id = new byte[128];
        Marshal.Copy(data, id, 0, 128);
        lock (connected) connected[Text(id, 0)] = Marshal.ReadByte(data, 128) != 0;
        Interlocked.Exchange(ref lookUntil, Soon());
        Program.Changed();
    }

    static string Text(byte[] b, int at) { return Encoding.UTF8.GetString(b, at, 128).Split('\0')[0]; }

    static string Read(Device d, int property)
    {
        Property p;
        if (CorsairReadDeviceProperty(d.Id, property, 0, out p) != 0) return null;
        var text = p.Type == 0 ? (p.Yes != 0 ? "true" : "false") : p.Type == 1 ? p.Number.ToString() : null;
        CorsairFreeProperty(ref p);
        return text;
    }

    static void FindDevices()
    {
        var b = new byte[DeviceSize * MaxDevices];
        int all = -1, count;
        if (CorsairGetDevices(ref all, MaxDevices, b, out count) != 0) count = 0;
        devices = Enumerable.Range(0, count).Select(i => i * DeviceSize).Select(at => new Device
        {
            Id = b.Skip(at + 4).Take(128).ToArray(),
            Name = Text(b, at + 4),
            About = "{\"id\":" + Program.Json(Text(b, at + 4)) + ",\"model\":" + Program.Json(Text(b, at + 260)) + ",\"kind\":" + BitConverter.ToInt32(b, at),
        }).ToList();
        nextLook = DateTime.UtcNow.AddSeconds(10);
    }

    public static string State()
    {
        var now = DateTime.UtcNow;
        if (session == Connected)
        {
            since = now;
            if (!subscribed) { subscribed = true; CorsairSubscribeForEvents(happened, IntPtr.Zero); }
            if (version == "") { var v = new int[9]; if (CorsairGetSessionDetails(v) == 0) version = v[6] + "." + v[7] + "." + v[8]; }
            if (now >= nextLook || now.Ticks < Interlocked.Read(ref lookUntil)) FindDevices();
        }
        else if (session != Connecting)
        {
            Forget();
            if (now - since > TimeSpan.FromSeconds(20)) Restart();      // iCUE is closed, or its SDK switched off
        }
        var list = new List<string>();
        var quick = "";
        if (session == Connected)
            foreach (var d in devices)
            {
                string battery = Read(d, 9), mic = Read(d, 2);
                bool on, known;
                lock (connected) known = connected.TryGetValue(d.Name, out on);
                quick += d.Name + (battery != null) + known + on;
                list.Add(d.About + ",\"props\":{" + string.Join(",", new[] { battery == null ? null : "\"battery\":" + battery, mic == null ? null : "\"mic\":" + mic }.Where(p => p != null)) + "}" + (known ? ",\"connected\":" + (on ? "true" : "false") : "") + "}");
            }
        if (quick != readings) { readings = quick; Tray.Look(list.Count > 0); }
        return "\"session\":" + session + ",\"icue\":" + Program.Json(version) + ",\"devices\":[" + string.Join(",", list) + "]";
    }
}

// Reads the HS80 MAX's battery (in tenths of a percent) and whether it charges, straight from its USB receiver (Corsair
// Slipstream, 1B1C:0A97, vendor HID collection FF42/0001). Only "get" requests are sent. Method documented by
// chrisingram22/hs80-battery-widget (confirmed there on an HS80 Max with iCUE running).
static class Receiver
{
    [DllImport("hid.dll")] static extern bool HidD_GetPreparsedData(IntPtr h, out IntPtr p);
    [DllImport("hid.dll")] static extern bool HidD_FreePreparsedData(IntPtr p);
    [DllImport("hid.dll")] static extern bool HidD_FlushQueue(IntPtr h);
    [DllImport("hid.dll")] static extern int HidP_GetCaps(IntPtr p, ushort[] caps);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern IntPtr SetupDiGetClassDevsW(ref Guid g, string e, IntPtr w, uint f);
    [DllImport("setupapi.dll")] static extern bool SetupDiEnumDeviceInterfaces(IntPtr h, IntPtr d, ref Guid g, int i, ref Interface x);
    [DllImport("setupapi.dll", CharSet = CharSet.Unicode)] static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr h, ref Interface x, ref Detail det, int size, IntPtr req, IntPtr d);
    [DllImport("setupapi.dll")] static extern bool SetupDiDestroyDeviceInfoList(IntPtr h);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateFileW(string n, uint a, uint s, IntPtr sa, uint d, uint f, IntPtr t);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool ReadFile(IntPtr h, IntPtr b, int n, IntPtr done, IntPtr o);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool WriteFile(IntPtr h, IntPtr b, int n, IntPtr done, IntPtr o);
    [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetOverlappedResult(IntPtr h, IntPtr o, out int n, bool wait);
    [DllImport("kernel32.dll")] static extern bool CancelIoEx(IntPtr h, IntPtr o);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [StructLayout(LayoutKind.Sequential)] struct Interface { public int Size; public Guid Class; public int Flags; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct Detail { public int Size; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 1024)] public string Path; }

    static readonly IntPtr Invalid = new IntPtr(-1);
    static readonly string[] Pids = { "0A97", "2A08", "2A02" };     // HS80 Max (confirmed), Void v2 / Virtuoso Max (same protocol, untested)

    public static readonly AutoResetEvent Wake = new AutoResetEvent(false);
    public static volatile int Seconds = 10;
    public static volatile bool Hint;       // iCUE's battery value came or went, which backs up a new answer
    public static volatile string State = "{\"ok\":false,\"pid\":\"\",\"note\":\"starting\"}";

    static IntPtr handle = Invalid;
    static readonly IntPtr buffer = Marshal.AllocHGlobal(4096), overlapped = Marshal.AllocHGlobal(32);
    static readonly ManualResetEvent done = new ManualResetEvent(false);
    static int inLength, outLength;
    static string pid = "", refused;

    static double level = -1;       // last confirmed
    static int charge, shown, rounds;      // 0 not known, 1 charging, 2 on battery

    static void Set(bool ok, string note)
    {
        var was = State;
        State = "{\"ok\":" + (ok ? "true,\"battery\":" + (int)Math.Floor(level + 0.5) + ",\"charging\":" + (shown == 1 ? "true" : shown == 2 ? "false" : "null") : "false") + ",\"pid\":" + Program.Json(pid) + ",\"note\":" + Program.Json(note) + "}";
        if (State != was) Program.Changed();
    }

    public static void Loop()
    {
        while (!Program.Quit)
        {
            var wait = Seconds * 1000;
            try
            {
                if (handle == Invalid && !Open()) Set(false, "receiver not found");
                else Check();
            }
            catch (Exception e)     // unplugged
            {
                Set(false, "receiver connection lost: " + e.Message);
                CloseHandle(handle);
                handle = Invalid;
                pid = "";
                wait = 3000;
            }
            Program.Pause(Wake, wait);
        }
    }

    static bool Open()
    {
        var hid = new Guid("4D1E55B2-F16F-11CF-88CB-001111000030");
        string best = null;
        var rank = Pids.Length;
        var list = SetupDiGetClassDevsW(ref hid, null, IntPtr.Zero, 0x12);      // present, interfaces
        if (list == Invalid) return false;
        var x = new Interface { Size = Marshal.SizeOf(typeof(Interface)) };
        for (var i = 0; SetupDiEnumDeviceInterfaces(list, IntPtr.Zero, ref hid, i, ref x); i++)
        {
            var d = new Detail { Size = 8 };
            if (!SetupDiGetDeviceInterfaceDetailW(list, ref x, ref d, Marshal.SizeOf(typeof(Detail)), IntPtr.Zero, IntPtr.Zero)) continue;
            var path = d.Path.ToUpperInvariant();
            var r = path.Contains("VID_1B1C") ? Array.FindIndex(Pids, p => path.Contains("PID_" + p)) : -1;
            if (r < 0 || r >= rank) continue;
            var h = CreateFileW(d.Path, 0, 3, IntPtr.Zero, 3, 0, IntPtr.Zero);
            if (h == Invalid) continue;
            IntPtr data;
            var caps = new ushort[32];      // usage, usage page, length of an input report, of an output report, ...
            if (HidD_GetPreparsedData(h, out data)) { HidP_GetCaps(data, caps); HidD_FreePreparsedData(data); }
            CloseHandle(h);
            if (caps[1] != 0xFF42 || caps[0] != 1 || caps[2] < 6 || caps[3] < 4) continue;
            rank = r; best = d.Path; inLength = caps[2]; outLength = caps[3];
        }
        SetupDiDestroyDeviceInfoList(list);
        if (best == null) return false;
        handle = CreateFileW(best, 0xC0000000, 3, IntPtr.Zero, 3, 0x40000000, IntPtr.Zero);     // read and write, overlapped
        if (handle == Invalid)
        {
            var error = "Cannot open the receiver: error " + Marshal.GetLastWin32Error();
            if (error != refused) Program.Log("warn", refused = error);
            return false;
        }
        pid = Pids[rank].ToLowerInvariant();
        level = -1; charge = shown = 0;
        return true;
    }

    // Reads or writes one report. Overlapped, so that a read can end when there is no answer. Fails when the receiver is gone.
    static bool Transfer(bool write, int ms)
    {
        for (var i = 0; i < 32; i += 8) Marshal.WriteInt64(overlapped, i, 0);
        Marshal.WriteIntPtr(overlapped, 24, done.SafeWaitHandle.DangerousGetHandle());
        const int Pending = 997, Cancelled = 995;
        int n;
        if (!(write ? WriteFile(handle, buffer, outLength, IntPtr.Zero, overlapped) : ReadFile(handle, buffer, inLength, IntPtr.Zero, overlapped)) && Marshal.GetLastWin32Error() != Pending)
            throw new IOException("error " + Marshal.GetLastWin32Error());
        if (!done.WaitOne(Math.Max(0, ms))) CancelIoEx(handle, overlapped);
        if (GetOverlappedResult(handle, overlapped, out n, true)) return n >= 6 || write;
        if (Marshal.GetLastWin32Error() != Cancelled) throw new IOException("error " + Marshal.GetLastWin32Error());
        return false;
    }

    // Asks the receiver (8) or the headset (9): sends "02 <to> 02 <what>", waits for "01 <from> 02 00 <low> <high>".
    // Returns low and high as one number, or -1.
    static int Request(byte to, byte what)
    {
        HidD_FlushQueue(handle);
        for (var i = 0; i < outLength; i++) Marshal.WriteByte(buffer, i, 0);
        Marshal.WriteInt32(buffer, 0x02 | to << 8 | 0x02 << 16 | what << 24);
        if (!Transfer(true, 1000)) return -1;
        var answer = 0x01 | (to == 0x09 ? 1 : 0) << 8 | 0x02 << 16;
        for (var end = DateTime.UtcNow.AddMilliseconds(500); DateTime.UtcNow < end; )
            if (Transfer(false, (int)(end - DateTime.UtcNow).TotalMilliseconds) && Marshal.ReadInt32(buffer) == answer) return (ushort)Marshal.ReadInt16(buffer, 4);
        return -1;
    }

    // The receiver also sends iCUE's own answers to us, and an answer does not say to which question it belongs.
    // So a new value only counts when two answers in a row agree.
    static bool ReadLevel()
    {
        var before = level;
        for (var i = 0; i < 4; i++)
        {
            var v = Request(0x09, 0x0F);
            if (v < 3 || v > 1000) { if (i == 0) return false; continue; }      // 1 and 2 are what an answer about charging looks like
            var now = v / 10.0;
            if (before >= 0 && Math.Abs(now - before) <= 1.5) { level = now; return true; }
            before = now;
        }
        return false;
    }

    static int ReadCharge(bool hint)
    {
        var before = 0;
        for (var i = 0; i < 5; i++)
        {
            var v = Request(0x09, 0x10);
            if (v < 0) continue;
            if (v != 1 && v != 2) { before = 0; continue; }
            if (hint || v == charge || v == before) return charge = v;
            before = v;
        }
        return 0;
    }

    static void Check()
    {
        // Every answer makes iCUE write a warning in its log, so ask no more than needed: whether it charges first, since
        // that changes, and the level only every 5th time or when charging started or stopped.
        var hint = Hint;
        Hint = false;
        var now = ReadCharge(hint);
        if (now == 0 || level < 0 || now != shown || ++rounds > 4)
        {
            rounds = 0;
            if (!ReadLevel())
            {
                Request(0x08, 0x13); Request(0x08, 0x12); Request(0x09, 0x12);      // wakes the headset up
                if (!ReadLevel()) { shown = 0; Set(false, "headset not answering (asleep or off)"); return; }
            }
        }
        shown = now;
        Set(true, "ok");
    }
}

// The text of iCUE's battery icon, "<model> Battery Status <High, Medium, Low or Charging>". It needs iCUE's "Enable Battery
// Gauge in Notification Area". Looking through the whole taskbar takes Explorer some work, so the icon is found once and
// then only its own text is read.
static class Tray
{
    [ComImport, Guid("FF48DBA4-60EF-4201-AA87-54103EEF594E")] class CUIAutomation { }
    [ComImport, Guid("30CBE57D-D9D0-452A-AB13-7AC5AC4825EE"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IAutomation
    {
        void a1(); void a2(); void a3(); IElement ElementFromHandle(IntPtr window); void a5(); void a6(); void a7(); void a8(); void a9(); void a10();
        void a11(); void a12(); void a13(); void a14(); void a15(); void a16(); void a17(); ICache CreateCacheRequest(); [return: MarshalAs(UnmanagedType.IUnknown)] object CreateTrueCondition();
    }
    [ComImport, Guid("B32A92B5-BC25-4078-9C08-D7EE95C48E03"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ICache { void AddProperty(int id); }
    [ComImport, Guid("14314595-B4BC-4055-95F2-58F2E42C9855"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IElements { int Length(); IElement GetElement(int i); }
    [ComImport, Guid("D22108AA-8AC5-49A5-837B-37BBB3D7591E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    interface IElement
    {
        void b1(); void b2(); void b3(); void b4(); void b5(); IElements FindAllBuildCache(int scope, [MarshalAs(UnmanagedType.IUnknown)] object which, ICache c); void b7();
        object GetCurrentPropertyValue(int id); void b9(); object GetCachedPropertyValue(int id);
    }
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindowW(string kind, string title);

    const int Name = 30005, Descendants = 4;

    public static readonly AutoResetEvent Wake = new AutoResetEvent(false);
    public static volatile string State = "[]";
    static volatile bool wanted;
    static volatile int looks;      // how often to look for the icon every second, before it becomes every 30 seconds

    // The devices changed, so an icon may have come or gone. It can take iCUE a moment to show it.
    public static void Look(bool any) { wanted = any; looks = 5; Wake.Set(); }

    public static void Loop()
    {
        var found = new List<IElement>();
        var next = DateTime.MinValue;
        string problem = null;
        IAutomation automation = null;
        while (!Program.Quit)
        {
            var wait = 1000;
            try
            {
                var texts = found.Select(Read).ToList();
                if (!wanted || texts.Contains(null) || looks > 0 || found.Count == 0 && DateTime.UtcNow >= next)
                {
                    foreach (var e in found) Marshal.ReleaseComObject(e);
                    found.Clear();
                    if (looks > 0) looks--;
                    if (wanted) found = Find(automation = automation ?? (IAutomation)new CUIAutomation());
                    texts = found.Select(Read).Where(t => t != null).ToList();
                    next = DateTime.UtcNow.AddSeconds(30);
                }
                var state = "[" + string.Join(",", texts.Distinct().Select(Program.Json)) + "]";
                if (state != State) { State = state; Program.Log("info", "Icon near the clock: " + state); Program.Changed(); }
            }
            catch (Exception e)     // Explorer was restarted, or is busy
            {
                if (e.Message != problem) Program.Log("warn", "Reading the icon near the clock failed: " + (problem = e.Message));
                found.Clear();
                wait = 10000;
            }
            Program.Pause(Wake, wanted ? wait : 30000);
        }
    }

    // The icon's text on one line, or null when it is not there any more or something else now.
    static string Read(IElement e)
    {
        string text;
        try { text = e.GetCurrentPropertyValue(Name) as string; } catch (COMException) { return null; }
        return Ours(text) ? string.Join(" ", text.Split(new[] { ' ', '\u00A0', '\r', '\n', '\t' }, StringSplitOptions.RemoveEmptyEntries)) : null;
    }
    static bool Ours(string text) { return text != null && text.IndexOf("Battery Status", StringComparison.OrdinalIgnoreCase) >= 0; }

    static List<IElement> Find(IAutomation automation)
    {
        var found = new List<IElement>();
        var names = automation.CreateCacheRequest();
        names.AddProperty(Name);
        var any = automation.CreateTrueCondition();
        foreach (var kind in new[] { "Shell_TrayWnd", "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland" })
        {
            var window = FindWindowW(kind, null);
            if (window == IntPtr.Zero) continue;
            var root = automation.ElementFromHandle(window);
            var all = root.FindAllBuildCache(Descendants, any, names);
            for (int i = 0, n = all.Length(); i < n; i++)
            {
                var e = all.GetElement(i);
                if (Ours(e.GetCachedPropertyValue(Name) as string)) found.Add(e); else Marshal.ReleaseComObject(e);
            }
            Marshal.ReleaseComObject(all);
            Marshal.ReleaseComObject(root);
        }
        Marshal.ReleaseComObject(names);
        Marshal.ReleaseComObject(any);
        return found;
    }
}
