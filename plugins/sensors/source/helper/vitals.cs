// vitals.exe: reads this PC and prints one line of JSON a second, plus a line of its own when something that rarely
// changes did (the PC itself, network adapters, drives, the list of sensors). It only reads, it never changes anything.
//  - Counters: Windows' performance counters, by their English names, so any Windows language works.
//  - Gpus: the graphics card list and temperature Task Manager uses, and the NVIDIA or AMD driver for the rest.
//  - Sensors: HWiNFO's shared memory, LibreHardwareMonitor or OpenHardwareMonitor through WMI, the AMD driver.
// A PC without one of these still gets everything else. Reads one command, and stops when the plugin is gone:
//   need gpu cores ...   what the keys show now: cores drives gpu procs top sensors hwinfo wmi apps
// What the graphs need is always read, so that they have no gaps.
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Management;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using Microsoft.Win32;

[assembly: AssemblyTitle("System Vitals for the Ajazz Stream Dock")]
[assembly: AssemblyCompany("ClarkyAU")]
[assembly: DefaultDllImportSearchPaths(DllImportSearchPath.System32)]     // never a DLL that lies next to the program

static class Program
{
    static readonly Stopwatch clock = Stopwatch.StartNew();
    static readonly ManualResetEvent quit = new ManualResetEvent(false);
    static readonly HashSet<string> logged = new HashSet<string>();
    static readonly Dictionary<string, string> said = new Dictionary<string, string>();
    static volatile HashSet<string> needs = new HashSet<string>();
    static int samples;

    public static double Now { get { return clock.Elapsed.TotalSeconds; } }
    // The first samples have everything, so that a key that comes later has something to show at once.
    public static bool Need(string what) { return samples < 3 || Wanted(what); }
    public static bool Wanted(string what) { return needs.Contains(what); }

    [MTAThread]
    static void Main()
    {
        Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true });
        new Thread(ReadCommands, 256 * 1024) { IsBackground = true }.Start();
        Try("cpu", Cpu.Open);
        Counters.Main.Collect();
        // Speeds and loads need two looks, so the first sample comes a moment later.
        for (var next = Now + 0.3; !quit.WaitOne((int)Math.Max(1, (next - Now) * 1000)); next = Math.Max(next + 1, Now))
        {
            samples++;
            Sample();
        }
    }

    static void ReadCommands()
    {
        var input = new StreamReader(Console.OpenStandardInput());
        for (string line; (line = input.ReadLine()) != null; )
            if (line.StartsWith("need")) needs = new HashSet<string>(line.Split(' ').Skip(1));
        quit.Set();
    }

    static void Sample()
    {
        Counters.Main.Collect();
        var sample = new List<object> { "type", "sample" };
        Action<string, Func<string>> add = (name, read) => Try(name, () => { sample.Add(name); sample.Add(Json.Raw(read())); });
        add("cpu", Cpu.Read);
        add("mem", Memory.Read);
        add("disks", Disks.Read);
        Try("drives", Disks.ReadDrives);
        add("net", Network.Read);
        if (Need("gpu") || Wanted("sensors")) add("gpus", Gpus.Read);
        Try("info", () => SayNew("info", "cpu", Json.Raw(Cpu.Info), "gpus", Json.Raw(Gpus.Info), "nvml", Nvidia.State));
        add("bat", Battery.Read);
        if (Need("procs")) add("procs", Processes.Count);
        add("top", Processes.Top);
        if (Wanted("apps") || Wanted("wmi")) add("apps", Processes.SensorApps);
        if (Wanted("sensors")) { add("therm", Cpu.WarmestZone); add("values", Sensors.Read); }
        Console.Out.WriteLine(Json.Of(sample.ToArray()));
    }

    // One reading that fails must not stop the others.
    static void Try(string name, Action read)
    {
        try { read(); }
        catch (Exception e) { Log("warn", "Reading " + name + " failed: " + e.GetType().Name + ": " + e.Message); }
    }

    // Says something that rarely changes, but only when it did.
    public static void SayNew(string type, params object[] pairs)
    {
        var json = Json.Of(new object[] { "type", type }.Concat(pairs).ToArray());
        string last;
        if (said.TryGetValue(type, out last) && last == json) return;
        said[type] = json;
        Console.Out.WriteLine(json);
    }

    // Every message only once, because most would come back every second.
    public static void Log(string level, string text)
    {
        if (logged.Count < 100 && logged.Add(text)) Console.Out.WriteLine(Json.Of("type", "log", "level", level, "msg", text));
    }
}

static class Json
{
    public sealed class Ready { public string Text; }

    public static Ready Raw(string json) { return json == null ? null : new Ready { Text = json }; }
    public static string List(IEnumerable<string> items) { return "[" + string.Join(",", items) + "]"; }
    public static string Number(double v) { return double.IsNaN(v) || double.IsInfinity(v) ? "null" : v.ToString("0.###", CultureInfo.InvariantCulture); }

    // An object from name, value, name, value... What is not known (null or NaN) is left out.
    public static string Of(params object[] pairs)
    {
        var b = new StringBuilder("{", 1024);
        for (var i = 0; i < pairs.Length; i += 2)
        {
            var v = pairs[i + 1];
            if (v == null || (v is double && double.IsNaN((double)v))) continue;
            if (b.Length > 1) b.Append(',');
            b.Append('"').Append(pairs[i]).Append("\":");
            if (v is Ready) b.Append(((Ready)v).Text);
            else if (v is string) Text(b, (string)v);
            else if (v is bool) b.Append((bool)v ? "true" : "false");
            else b.Append(Number(Convert.ToDouble(v)));
        }
        return b.Append('}').ToString();
    }

    public static string Text(string s) { var b = new StringBuilder(); Text(b, s); return b.ToString(); }
    static void Text(StringBuilder b, string s)
    {
        b.Append('"');
        foreach (var c in s)
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else b.Append(c < 32 ? ' ' : c);
        b.Append('"');
    }
}

// ------------------------------------------------------------------ Windows' performance counters
sealed class Counters
{
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhOpenQueryW(string source, IntPtr user, out IntPtr query);
    [DllImport("pdh.dll", CharSet = CharSet.Unicode)] static extern uint PdhAddEnglishCounterW(IntPtr query, string path, IntPtr user, out IntPtr counter);
    [DllImport("pdh.dll")] static extern uint PdhCollectQueryData(IntPtr query);
    [DllImport("pdh.dll")] static extern uint PdhGetFormattedCounterArrayW(IntPtr counter, uint format, ref uint size, out uint count, IntPtr items);
    [DllImport("pdh.dll")] static extern uint PdhCloseQuery(IntPtr query);
    const uint AsDouble = 0x8200, TooSmall = 0x800007D2;     // a double that may go above 100

    static IntPtr buffer;
    static uint room;

    readonly IntPtr query;
    readonly Dictionary<string, IntPtr> counters = new Dictionary<string, IntPtr>();

    // Cheap, and most of it is for graphs, so it is read all the time.
    public static readonly Counters Main = new Counters(
        "cpu", @"\Processor Information(*)\% Processor Utility",
        "speed", @"\Processor Information(_Total)\% Processor Performance",
        "idle", @"\PhysicalDisk(*)\% Idle Time",
        "read", @"\PhysicalDisk(*)\Disk Read Bytes/sec",
        "write", @"\PhysicalDisk(*)\Disk Write Bytes/sec",
        "zones", @"\Thermal Zone Information(*)\Temperature");

    // Name, path, name, path... A (*) follows programs, disks and cards that come and go by itself.
    public Counters(params string[] named)
    {
        var error = PdhOpenQueryW(null, IntPtr.Zero, out query);
        for (var i = 0; i < named.Length; i += 2)
        {
            IntPtr counter;
            if (error == 0 && PdhAddEnglishCounterW(query, named[i + 1], IntPtr.Zero, out counter) == 0) counters[named[i]] = counter;
            else Program.Log("info", "Windows does not have the counter " + named[i + 1]);
        }
    }

    public void Collect() { PdhCollectQueryData(query); }
    public void Close() { PdhCloseQuery(query); }

    // Speeds and loads are left out until they were collected twice.
    public List<KeyValuePair<string, double>> Read(string name, bool zeros = true)
    {
        var list = new List<KeyValuePair<string, double>>();
        IntPtr counter;
        if (!counters.TryGetValue(name, out counter)) return list;
        uint size = room, count;
        var error = PdhGetFormattedCounterArrayW(counter, AsDouble, ref size, out count, buffer);
        if (error == TooSmall)
        {
            Marshal.FreeHGlobal(buffer);
            buffer = Marshal.AllocHGlobal((int)(room = size + size / 2));
            size = room;
            error = PdhGetFormattedCounterArrayW(counter, AsDouble, ref size, out count, buffer);
        }
        if (error != 0) return list;
        for (var i = 0; i < count; i++)     // each: name, status at 8, value at 16
        {
            var at = i * 24;
            if ((Marshal.ReadInt32(buffer, at + 8) & ~1) != 0) continue;
            var value = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(buffer, at + 16));
            if (value != 0 || zeros) list.Add(new KeyValuePair<string, double>(Marshal.PtrToStringUni(Marshal.ReadIntPtr(buffer, at)), value));
        }
        return list;
    }
}

// ------------------------------------------------------------------ processor, memory, drives, battery
static class Cpu
{
    [DllImport("kernel32.dll")] static extern int GetActiveProcessorCount(ushort group);
    const ushort AllGroups = 0xFFFF;

    public static readonly int Threads = Math.Max(1, GetActiveProcessorCount(AllGroups));
    public static string Info = "{}";
    static double baseMhz = double.NaN;
    static readonly Dictionary<string, double> firstZone = new Dictionary<string, double>();

    public static void Open()
    {
        using (var key = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0"))
        {
            baseMhz = Convert.ToDouble(key.GetValue("~MHz", double.NaN));
            var name = Convert.ToString(key.GetValue("ProcessorNameString"));
            Info = Json.Of("name", string.Join(" ", name.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries)), "threads", Threads, "baseMhz", baseMhz);
        }
    }

    // Named "group,core", with "group,_Total" and "_Total" between them.
    public static string Read()
    {
        var total = double.NaN;
        var cores = new SortedDictionary<int, double>();
        foreach (var v in Counters.Main.Read("cpu"))
        {
            int group, core;
            var at = v.Key.IndexOf(',');
            if (v.Key == "_Total") total = v.Value;
            else if (at > 0 && int.TryParse(v.Key.Substring(0, at), out group) && int.TryParse(v.Key.Substring(at + 1), out core)) cores[group * 1000 + core] = v.Value;
        }
        if (double.IsNaN(total)) return null;
        var speed = Counters.Main.Read("speed").Select(v => v.Value).DefaultIfEmpty(double.NaN).First();
        return Json.Of("load", Percent(total), "mhz", Math.Round(baseMhz * speed / 100),
            "cores", Program.Need("cores") ? Json.Raw(Json.List(cores.Values.Select(v => Json.Number(Math.Round(Percent(v), 1))))) : null);
    }

    public static double Percent(double v) { return Math.Max(0, Math.Min(100, v)); }     // NaN stays NaN

    // Many PCs report a made-up temperature that never moves, so a zone only counts after it has changed once.
    public static string WarmestZone()
    {
        var warmest = 0.0;
        foreach (var v in Counters.Main.Read("zones"))
        {
            var c = v.Value - 273.15;
            double first;
            if (!firstZone.TryGetValue(v.Key, out first)) firstZone[v.Key] = first = c;
            if (Math.Abs(first - c) > 0.01) firstZone[v.Key] = double.NegativeInfinity;
            if (double.IsNegativeInfinity(firstZone[v.Key]) && c > 15 && c < 115) warmest = Math.Max(warmest, c);
        }
        return warmest > 0 ? Json.Number(Math.Round(warmest, 1)) : null;
    }
}

static class Memory
{
    [DllImport("kernel32.dll")] static extern bool GlobalMemoryStatusEx([In, Out] ulong[] status);

    public static string Read()
    {
        var m = new ulong[8];     // size and load (32 bits each), memory total and free, page file limit and free, the program's own
        m[0] = 64;
        return GlobalMemoryStatusEx(m) ? Json.Of("total", m[1], "avail", m[2], "commitLimit", m[3], "commit", m[3] - m[4]) : null;
    }
}

static class Disks
{
    static double readAt;

    public static string Read()
    {
        var disks = new SortedDictionary<string, double[]>(StringComparer.Ordinal);
        var names = new[] { "idle", "read", "write" };
        for (var i = 0; i < 3; i++)
            foreach (var v in Counters.Main.Read(names[i]))
            {
                if (v.Key == "_Total") continue;
                if (!disks.ContainsKey(v.Key)) disks[v.Key] = new[] { double.NaN, double.NaN, double.NaN };
                disks[v.Key][i] = v.Value;
            }
        if (disks.Count == 0) return null;
        return Json.List(disks.Select(d => Json.Of("id", d.Key, "act", Cpu.Percent(100 - d.Value[0]), "rd", Math.Round(d.Value[1]), "wr", Math.Round(d.Value[2]))));
    }

    // Letters, names and space. Says it itself, because it changes rarely.
    public static void ReadDrives()
    {
        if (!Program.Need("drives") || Program.Now < readAt) return;
        readAt = Program.Now + 10;
        var list = new List<string>();
        foreach (var d in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed || d.DriveType == DriveType.Removable))
            try { if (d.IsReady) list.Add(Json.Of("id", d.Name.TrimEnd('\\'), "label", d.VolumeLabel, "kind", d.DriveType.ToString(), "total", d.TotalSize, "free", d.AvailableFreeSpace)); }
            catch (IOException) { }                     // taken out right now
            catch (UnauthorizedAccessException) { }     // locked
        Program.SayNew("drives", "list", Json.Raw(Json.List(list)));
    }
}

static class Battery
{
    [DllImport("kernel32.dll")] static extern bool GetSystemPowerStatus([Out] byte[] status);

    public static string Read()
    {
        var s = new byte[12];     // plugged in, flags, percent, saver, seconds left, seconds when full
        if (!GetSystemPowerStatus(s) || s[1] == 128 || s[1] == 255 || s[2] > 100) return null;
        var left = BitConverter.ToInt32(s, 4);
        return Json.Of("pct", (int)s[2], "ac", s[0] == 1, "charging", (s[1] & 8) != 0, "secs", left >= 0 ? left : double.NaN);
    }
}

// ------------------------------------------------------------------ network adapters
static class Network
{
    [DllImport("iphlpapi.dll")] static extern int ConvertInterfaceGuidToLuid(ref Guid id, out long luid);
    [DllImport("iphlpapi.dll")] static extern int GetIfEntry2([In, Out] byte[] row);
    [DllImport("iphlpapi.dll")] static extern int GetUnicastIpAddressTable(ushort family, out IntPtr table);
    [DllImport("iphlpapi.dll")] static extern void FreeMibTable(IntPtr table);
    const int RowSize = 1352, Status = 1156, Received = 1208, Sent = 1280;     // places in MIB_IF_ROW2

    // Names that belong to virtual adapters: the automatic choice prefers a real one.
    static readonly string[] Virtual = { "Hyper-V", "vEthernet", "VirtualBox", "VMware", "Virtual", "Loopback", "TAP-", "TAP ", "Npcap", "WireGuard", "Tailscale", "ZeroTier",
        "OpenVPN", "Wintun", "WAN Miniport", "Bluetooth", "Teredo", "isatap", "Pseudo", "Kernel Debug", "VPN", "Docker", "WSL" };

    sealed class Adapter { public string Id; public long Luid, Received = -1, Sent = -1; public int Status = -1; }

    static List<Adapter> adapters = new List<Adapter>();
    static long addresses;
    static bool changed;
    static double listedAt, countedAt;

    // The list is slow (2.5 ms), the byte counters are not (0.03 ms for each adapter).
    static void List()
    {
        changed = false;
        listedAt = Program.Now;
        var list = new List<Adapter>();
        var json = new List<string>();
        foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback || ni.NetworkInterfaceType == NetworkInterfaceType.Tunnel) continue;
            var id = new Guid(ni.Id);
            var adapter = adapters.Find(x => x.Id == ni.Id) ?? new Adapter { Id = ni.Id };
            ConvertInterfaceGuidToLuid(ref id, out adapter.Luid);
            list.Add(adapter);
            var p = ni.GetIPProperties();
            var address = p.UnicastAddresses.Select(a => a.Address).FirstOrDefault(a => a.AddressFamily == AddressFamily.InterNetwork);
            var words = ni.Description + " " + ni.Name + " ";
            json.Add(Json.Of("id", ni.Id, "name", ni.Name, "desc", ni.Description, "kind", ni.NetworkInterfaceType.ToString(), "up", ni.OperationalStatus == OperationalStatus.Up, "speed", ni.Speed,
                "ip", address == null ? "" : address.ToString(), "gw", p.GatewayAddresses.Any(g => !g.Address.Equals(System.Net.IPAddress.Any) && !g.Address.Equals(System.Net.IPAddress.IPv6Any)),
                "virt", Virtual.Any(v => words.IndexOf(v, StringComparison.OrdinalIgnoreCase) >= 0)));
        }
        adapters = list;
        Program.SayNew("adapters", "list", Json.Raw(Json.List(json)));
    }

    // Bytes a second for each adapter: {"id":[in,out]}
    public static string Read()
    {
        var now = Addresses();
        if (changed || now != addresses || Program.Now > listedAt + 60) List();
        addresses = now;
        var seconds = Program.Now - countedAt;
        countedAt = Program.Now;
        var rates = new List<object>();
        foreach (var a in adapters)
        {
            var row = new byte[RowSize];
            BitConverter.GetBytes(a.Luid).CopyTo(row, 0);
            if (GetIfEntry2(row) != 0) { changed = true; continue; }
            if (a.Status >= 0 && a.Status != row[Status]) changed = true;
            a.Status = row[Status];
            long received = BitConverter.ToInt64(row, Received), sent = BitConverter.ToInt64(row, Sent);
            if (a.Received >= 0)
            {
                rates.Add(a.Id);
                rates.Add(Json.Raw("[" + Rate(received - a.Received, seconds) + "," + Rate(sent - a.Sent, seconds) + "]"));
            }
            a.Received = received;
            a.Sent = sent;
        }
        return Json.Of(rates.ToArray());
    }
    // A number that is different once an address came or went: a cable, Wi-Fi or a VPN.
    static long Addresses()
    {
        IntPtr table;
        if (GetUnicastIpAddressTable((ushort)AddressFamily.InterNetwork, out table) != 0) return 0;
        var sum = 1L;
        for (var i = 0; i < Marshal.ReadInt32(table); i++)     // each: the address at 4, the adapter at 32
            sum = unchecked(sum * 31 + Marshal.ReadInt32(table, 8 + i * 80 + 4) + Marshal.ReadInt64(table, 8 + i * 80 + 32));
        FreeMibTable(table);
        return sum;
    }
    static string Rate(long bytes, double seconds) { return Json.Number(Math.Round(Math.Max(0, bytes) / seconds)); }
}

// ------------------------------------------------------------------ running programs
static class Processes
{
    [DllImport("psapi.dll")] static extern bool GetPerformanceInfo([Out] byte[] info, int size);
    static Counters apps;
    static double lookedAt = -10;
    static string sensorApps;
    public static bool Libre, Open;     // these sensor apps are running

    public static string Count()
    {
        var p = new byte[104];     // PERFORMANCE_INFORMATION ends with the number of handles, processes and threads
        return GetPerformanceInfo(p, p.Length) ? Json.Of("procs", BitConverter.ToInt32(p, 92), "threads", BitConverter.ToInt32(p, 96)) : null;
    }

    // The busiest program and the one with the most memory, all processes of one name added up.
    public static string Top()
    {
        if (!Program.Wanted("top"))
        {
            if (apps != null) apps.Close();
            apps = null;
            return null;
        }
        if (apps == null) apps = new Counters("cpu", @"\Process(*)\% Processor Time", "mem", @"\Process(*)\Working Set - Private");
        apps.Collect();
        return Json.Of("cpu", Biggest("cpu", Cpu.Threads), "mem", Biggest("mem", 1));
    }
    static Json.Ready Biggest(string counter, int threads)
    {
        var top = apps.Read(counter, false).GroupBy(v => v.Key.Split('#')[0], v => v.Value).Where(g => g.Key != "_Total" && g.Key != "Idle")
            .Select(g => new { g.Key, Sum = g.Sum() }).OrderByDescending(v => v.Sum).FirstOrDefault();
        return top == null ? null : Json.Raw("[" + Json.Text(top.Key) + "," + Json.Number(top.Sum / threads) + "]");
    }

    // Which sensor apps are running.
    public static string SensorApps()
    {
        if (Program.Now < lookedAt + 5) return sensorApps;
        lookedAt = Program.Now;
        var hwinfo = Libre = Open = false;
        foreach (var p in Process.GetProcesses())
            using (p)
            {
                var name = p.ProcessName;
                if (name == "LibreHardwareMonitor") Libre = true;
                else if (name == "OpenHardwareMonitor") Open = true;
                else if (name.StartsWith("HWiNFO", StringComparison.OrdinalIgnoreCase)) hwinfo = true;
            }
        return sensorApps = Json.Of("lhm", Libre, "ohm", Open, "hwinfo", hwinfo);
    }
}

// ------------------------------------------------------------------ graphics cards
sealed class Gpu
{
    public string Id, Name, Vendor, From;     // Id: as in the counters' names, "HIGH_LOW". From: who said the temperature
    public int Bus = -1;
    public bool Integrated, NoTemperature;
    public uint Handle;
    public double Dedicated = double.NaN, Shared = double.NaN;
    public double Temp, Hot, Power, PowerLimit, PowerPct, Fan, FanPct, Clock, MemClock;
    public void Clear() { From = null; Temp = Hot = Power = PowerLimit = PowerPct = Fan = FanPct = Clock = MemClock = double.NaN; }
}

static class Gpus
{
    [StructLayout(LayoutKind.Sequential)] struct AdapterList { public int Count; public IntPtr Items; }
    [StructLayout(LayoutKind.Sequential)] struct AdapterInfo { public uint Handle; public int Kind; public IntPtr Data; public int Size; }
    [DllImport("gdi32.dll")] static extern int D3DKMTEnumAdapters2(ref AdapterList list);
    [DllImport("gdi32.dll")] static extern int D3DKMTQueryAdapterInfo(ref AdapterInfo info);
    [DllImport("gdi32.dll")] static extern int D3DKMTCloseAdapter(ref uint handle);
    const int MemorySizes = 3, Address = 6, RegistryNames = 8, Type = 15, DeviceIds = 31, Performance = 62;     // kinds of AdapterInfo
    const int Renders = 1, IsSoftware = 4, IsIndirect = 64, HybridIntegrated = 32;     // Type's bits
    const double GB = 1073741824;

    public static List<Gpu> All = new List<Gpu>();
    public static string Info = "[]";
    static Counters counters;
    static double listedAt = double.NegativeInfinity;

    public static string Read()
    {
        if (counters == null) counters = new Counters("load", @"\GPU Engine(*)\Utilization Percentage", "dedicated", @"\GPU Adapter Memory(*)\Dedicated Usage", "shared", @"\GPU Adapter Memory(*)\Shared Usage");
        counters.Collect();
        if (Program.Now > listedAt + 300) List();
        foreach (var g in All) g.Clear();
        Nvidia.Read();
        Amd.Read();
        foreach (var g in All) AskWindows(g);

        // Like Task Manager: every engine's load over all programs, then the busiest engine.
        var engines = counters.Read("load", false).Where(v => v.Key.Contains("luid_0x"))
            .GroupBy(v => v.Key.Substring(v.Key.IndexOf("luid_0x"), v.Key.IndexOf("_engtype") - v.Key.IndexOf("luid_0x")), v => v.Value).ToDictionary(e => e.Key, e => e.Sum());
        var dedicated = ByCard("dedicated");
        var shared = ByCard("shared");
        return Json.List(All.Select(g => Json.Of("id", g.Id,
            "util", dedicated.ContainsKey(g.Id) ? Cpu.Percent(engines.Where(e => Card(e.Key) == g.Id).Select(e => e.Value).DefaultIfEmpty(0).Max()) : double.NaN,
            "ded", dedicated.ContainsKey(g.Id) ? dedicated[g.Id] : double.NaN, "shr", shared.ContainsKey(g.Id) ? shared[g.Id] : double.NaN,
            "temp", g.Temp, "hot", g.Hot, "power", g.Power, "powerLimit", g.PowerLimit, "powerPct", g.PowerPct,
            "fan", g.Fan, "fanPct", g.FanPct, "clock", g.Clock, "memClock", g.MemClock, "src", g.From)));
    }
    static Dictionary<string, double> ByCard(string counter) { return counters.Read(counter).GroupBy(v => Card(v.Key), v => v.Value).ToDictionary(c => c.Key, c => c.Sum()); }

    // "...luid_0x00000000_0x0000D3E8_phys_0..." -> "00000000_0000D3E8"
    static string Card(string counter)
    {
        var at = counter.IndexOf("luid_0x");
        return at < 0 ? "" : (counter.Substring(at + 7, 8) + "_" + counter.Substring(at + 18, 8)).ToUpperInvariant();
    }

    static void List()
    {
        listedAt = Program.Now;
        foreach (var g in All) D3DKMTCloseAdapter(ref g.Handle);
        var silent = All.Where(g => g.NoTemperature).Select(g => g.Id).ToList();
        All = new List<Gpu>();
        var list = new AdapterList();
        var error = D3DKMTEnumAdapters2(ref list);
        if (error == 0 && list.Count > 0)
        {
            list.Items = Marshal.AllocHGlobal(list.Count * 20);     // each: handle, id low, id high, 8 more bytes
            error = D3DKMTEnumAdapters2(ref list);
            for (var i = 0; error == 0 && i < list.Count; i++)
            {
                var handle = (uint)Marshal.ReadInt32(list.Items, i * 20);
                var g = Describe(handle, Marshal.ReadInt32(list.Items, i * 20 + 8).ToString("X8") + "_" + Marshal.ReadInt32(list.Items, i * 20 + 4).ToString("X8"));
                if (g == null) D3DKMTCloseAdapter(ref handle);
                else All.Add(g);
            }
            Marshal.FreeHGlobal(list.Items);
        }
        if (error != 0) Program.Log("warn", "Windows did not list the graphics cards (0x" + error.ToString("X8") + ")");
        foreach (var g in All) g.NoTemperature = silent.Contains(g.Id);
        Info = Json.List(All.Select(g => Json.Of("id", g.Id, "name", g.Name, "vendor", g.Vendor, "bus", g.Bus, "integrated", g.Integrated, "dedTotal", g.Dedicated, "shrTotal", g.Shared)));
    }

    // The answer, or null if Windows does not know.
    static byte[] Ask(uint handle, int kind, int size)
    {
        var q = new AdapterInfo { Handle = handle, Kind = kind, Size = size, Data = Marshal.AllocHGlobal(size) };
        try
        {
            var answer = new byte[size];
            Marshal.Copy(answer, 0, q.Data, size);
            if (D3DKMTQueryAdapterInfo(ref q) != 0) return null;
            Marshal.Copy(q.Data, answer, 0, size);
            return answer;
        }
        finally { Marshal.FreeHGlobal(q.Data); }
    }

    // null for everything that is not a real card, such as remote and software displays
    static Gpu Describe(uint handle, string id)
    {
        var g = new Gpu { Id = id, Handle = handle, Name = "" };
        var answer = Ask(handle, Type, 4);
        var type = answer == null ? 0 : BitConverter.ToInt32(answer, 0);
        if (type != 0 && ((type & Renders) == 0 || (type & (IsSoftware | IsIndirect)) != 0)) return null;
        if ((answer = Ask(handle, RegistryNames, 2080)) != null) g.Name = Encoding.Unicode.GetString(answer, 0, 520).Split('\0')[0].Trim();
        if (g.Name.Contains("Microsoft Basic") || g.Name.Contains("Remote Display")) return null;
        if ((answer = Ask(handle, Address, 12)) != null) g.Bus = BitConverter.ToInt32(answer, 0);
        if ((answer = Ask(handle, MemorySizes, 24)) != null) { g.Dedicated = BitConverter.ToUInt64(answer, 0); g.Shared = BitConverter.ToUInt64(answer, 16); }
        var maker = (answer = Ask(handle, DeviceIds, 28)) == null ? 0 : BitConverter.ToInt32(answer, 4);
        if (maker == 0x1414) return null;     // Microsoft
        g.Vendor = maker == 0x10DE || g.Name.Contains("NVIDIA") ? "nvidia"
            : maker == 0x1002 || maker == 0x1022 || g.Name.Contains("AMD") || g.Name.Contains("Radeon") ? "amd"
            : maker == 0x8086 || g.Name.Contains("Intel") ? "intel"
            : g.Name.Contains("Qualcomm") || g.Name.Contains("Adreno") ? "qualcomm" : "other";
        g.Integrated = (type & HybridIntegrated) != 0 || (g.Dedicated < 1.1 * GB && g.Vendor != "nvidia");
        if (g.Name == "") g.Name = "GPU";
        return g;
    }

    // What the driver's own library did not say. D3DKMT_ADAPTER_PERFDATA: memory speed at 8, fan at 48, power in 0.1 % at 52, temperature in 0.1 degrees at 56
    static void AskWindows(Gpu g)
    {
        if (g.NoTemperature || (!double.IsNaN(g.Temp) && !double.IsNaN(g.Fan))) return;
        var p = Ask(g.Handle, Performance, 64);
        if (p == null)
        {
            g.NoTemperature = true;
            Program.Log("info", "Windows has no temperature for " + g.Name);
            return;
        }
        double memory = BitConverter.ToUInt64(p, 8), fan = BitConverter.ToUInt32(p, 48), power = BitConverter.ToUInt32(p, 52), temp = BitConverter.ToUInt32(p, 56);
        if (double.IsNaN(g.Temp) && temp > 0 && temp < 1500) { g.Temp = temp / 10; g.From = "windows"; }
        if (double.IsNaN(g.Fan) && fan > 0 && fan < 20000) g.Fan = fan;
        if (double.IsNaN(g.PowerPct) && power > 0 && power <= 2000) g.PowerPct = power / 10;
        if (double.IsNaN(g.MemClock) && memory > 0) g.MemClock = memory / 1e6;
    }
}

// Not every version of a driver has every function.
static class Driver
{
    static readonly HashSet<string> missing = new HashSet<string>();
    public static bool Did(string name, Func<int> call)
    {
        if (missing.Contains(name)) return false;
        try { return call() == 0; }
        catch (EntryPointNotFoundException) { missing.Add(name); return false; }
    }
}

static class Nvidia
{
    const string Nvml = "nvml.dll";
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryExW(string path, IntPtr zero, uint flags);
    [DllImport(Nvml)] static extern int nvmlInit_v2();
    [DllImport(Nvml)] static extern int nvmlDeviceGetCount_v2(out uint count);
    [DllImport(Nvml)] static extern int nvmlDeviceGetHandleByIndex_v2(uint index, out IntPtr card);
    [DllImport(Nvml)] static extern int nvmlDeviceGetPciInfo_v3(IntPtr card, [Out] byte[] info);
    [DllImport(Nvml)] static extern int nvmlDeviceGetTemperature(IntPtr card, int sensor, out uint degrees);
    [DllImport(Nvml)] static extern int nvmlDeviceGetPowerUsage(IntPtr card, out uint milliwatts);
    [DllImport(Nvml)] static extern int nvmlDeviceGetEnforcedPowerLimit(IntPtr card, out uint milliwatts);
    [DllImport(Nvml)] static extern int nvmlDeviceGetFanSpeed(IntPtr card, out uint percent);
    [DllImport(Nvml)] static extern int nvmlDeviceGetClockInfo(IntPtr card, int kind, out uint mhz);
    const uint OnlySystem32 = 0x800, WithItsFolder = 8;
    const int Graphics = 0, MemoryClock = 2;

    // "" = not needed so far, "ok", or "missing": then the plugin uses nvidia-smi.
    public static string State = "";
    static readonly List<KeyValuePair<int, IntPtr>> cards = new List<KeyValuePair<int, IntPtr>>();     // bus, card

    // The driver puts its library in System32; older ones in Program Files or only in their own folder.
    static bool Load()
    {
        if (LoadLibraryExW(Nvml, IntPtr.Zero, OnlySystem32) != IntPtr.Zero) return true;
        var folders = new List<string> { Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"NVIDIA Corporation\NVSMI") };
        try { folders.AddRange(Directory.GetDirectories(Path.Combine(Environment.SystemDirectory, @"DriverStore\FileRepository"), "nv*")); }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        return folders.Select(f => Path.Combine(f, Nvml)).Any(f => File.Exists(f) && LoadLibraryExW(f, IntPtr.Zero, WithItsFolder) != IntPtr.Zero);
    }

    static void Open()
    {
        State = "missing";
        if (!Load()) { Program.Log("info", "The NVIDIA driver's library (nvml.dll) was not found"); return; }
        uint count;
        var error = nvmlInit_v2();
        if (error != 0 || (error = nvmlDeviceGetCount_v2(out count)) != 0) { Program.Log("warn", "The NVIDIA driver's library did not start (code " + error + ")"); return; }
        for (uint i = 0; i < count; i++)
        {
            IntPtr card;
            if (nvmlDeviceGetHandleByIndex_v2(i, out card) != 0) continue;
            var pci = new byte[128];     // the bus number is at 20
            cards.Add(new KeyValuePair<int, IntPtr>(Driver.Did("bus", () => nvmlDeviceGetPciInfo_v3(card, pci)) ? BitConverter.ToInt32(pci, 20) : -1, card));
        }
        State = "ok";
    }

    public static void Read()
    {
        var gpus = Gpus.All.Where(g => g.Vendor == "nvidia").ToList();
        if (gpus.Count > 0 && State == "")
            try { Open(); }
            catch (Exception e) { Program.Log("warn", "The NVIDIA driver's library could not be used: " + e.Message); }
        if (State != "ok") return;
        for (var i = 0; i < gpus.Count; i++)
        {
            var g = gpus[i];
            var at = cards.FindIndex(c => c.Key == g.Bus);
            if (at < 0 && cards.Count == gpus.Count) at = i;
            if (at < 0) continue;
            var card = cards[at].Value;
            uint v = 0;
            if (Driver.Did("temperature", () => nvmlDeviceGetTemperature(card, 0, out v)) && v > 0 && v < 150) { g.Temp = v; g.From = "nvidia"; }
            if (Driver.Did("power", () => nvmlDeviceGetPowerUsage(card, out v))) g.Power = v / 1000.0;
            if (Driver.Did("limit", () => nvmlDeviceGetEnforcedPowerLimit(card, out v)) && v > 0) g.PowerLimit = v / 1000.0;
            if (Driver.Did("fan", () => nvmlDeviceGetFanSpeed(card, out v)) && v <= 100) g.FanPct = v;
            if (Driver.Did("clock", () => nvmlDeviceGetClockInfo(card, Graphics, out v)) && v > 0) g.Clock = v;
            if (Driver.Did("clock", () => nvmlDeviceGetClockInfo(card, MemoryClock, out v)) && v > 0) g.MemClock = v;
            g.PowerPct = g.Power / g.PowerLimit * 100;
        }
    }
}

static class Amd
{
    const string Adl = "atiadlxx.dll";
    [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate IntPtr Allocate(int size);
    [DllImport(Adl)] static extern int ADL2_Main_Control_Create(Allocate allocate, int onlyConnected, out IntPtr context);
    [DllImport(Adl)] static extern int ADL2_Adapter_NumberOfAdapters_Get(IntPtr context, out int count);
    [DllImport(Adl)] static extern int ADL2_Adapter_AdapterInfo_Get(IntPtr context, [In, Out] byte[] info, int size);
    [DllImport(Adl)] static extern int ADL2_New_QueryPMLogData_Get(IntPtr context, int adapter, [In, Out] int[] log);
    [DllImport(Adl)] static extern int ADL2_OverdriveN_Temperature_Get(IntPtr context, int adapter, int kind, out int temperature);
    [DllImport(Adl)] static extern int ADL2_Overdrive5_Temperature_Get(IntPtr context, int adapter, int sensor, [In, Out] int[] temperature);
    const int InfoSize = 1572;      // AdapterInfo: own size at 0, number at 4, bus at 264, vendor at 276, present at 792
    const int LogSize = 513;        // ADLPMLogDataOutput: own size, then supported and value for each of 256 sensors
    enum Sensor { Clock = 1, MemClock = 2, EdgeTemp = 8, Fan = 14, FanPct = 15, SocPower = 17, AsicPower = 23, HotSpot = 27, GfxTemp = 28, GfxPower = 30, CpuTemp = 32, CpuPower = 33, CpuClock = 34, HotSpotNew = 50, BoardPower = 73 }

    static readonly Allocate allocate = size => Marshal.AllocCoTaskMem(size);     // kept here, or it would be cleaned up
    static readonly List<KeyValuePair<int, int>> cards = new List<KeyValuePair<int, int>>();     // bus, adapter number
    static readonly HashSet<int> old = new HashSet<int>();      // cards without the sensor log: only a temperature
    static IntPtr context;
    static bool tried;
    // Some Ryzen chips with built-in graphics also tell about the processor.
    public static double CpuTemp, CpuPower, CpuClock;

    static void Open()
    {
        int count, error = ADL2_Main_Control_Create(allocate, 1, out context);
        if (error != 0) { Program.Log("warn", "The AMD driver's library did not start (code " + error + ")"); return; }
        if (ADL2_Adapter_NumberOfAdapters_Get(context, out count) != 0 || count <= 0) return;
        var info = new byte[InfoSize * count];
        for (var i = 0; i < count; i++) BitConverter.GetBytes(InfoSize).CopyTo(info, i * InfoSize);
        if ((error = ADL2_Adapter_AdapterInfo_Get(context, info, info.Length)) != 0) { Program.Log("warn", "The AMD driver did not list its cards (code " + error + ")"); return; }
        for (var at = 0; at < info.Length; at += InfoSize)     // one for each display output, so the same card comes back
        {
            int bus = BitConverter.ToInt32(info, at + 264), vendor = BitConverter.ToInt32(info, at + 276);
            if ((vendor == 1002 || vendor == 0x1002) && BitConverter.ToInt32(info, at + 792) != 0 && cards.All(c => c.Key != bus)) cards.Add(new KeyValuePair<int, int>(bus, BitConverter.ToInt32(info, at + 4)));
        }
    }

    public static void Read()
    {
        CpuTemp = CpuPower = CpuClock = double.NaN;
        var gpus = Gpus.All.Where(g => g.Vendor == "amd").ToList();
        if (gpus.Count > 0 && !tried)
        {
            tried = true;
            try { Open(); }
            catch (Exception e) { Program.Log("warn", "The AMD driver's library could not be used: " + e.Message); }
        }
        for (var i = 0; i < gpus.Count; i++)
        {
            var g = gpus[i];
            var at = cards.FindIndex(c => c.Key == g.Bus);
            if (at < 0 && cards.Count == gpus.Count) at = i;
            if (at < 0) continue;
            var card = cards[at].Value;
            var log = new int[LogSize];
            log[0] = LogSize * 4;
            if (!old.Contains(card) && Driver.Did("log", () => ADL2_New_QueryPMLogData_Get(context, card, log)))
            {
                Func<double, double, Sensor[], double> first = (low, high, sensors) => sensors.Select(s => log[1 + 2 * (int)s] != 0 ? log[2 + 2 * (int)s] : double.NaN).Where(v => v >= low && v <= high).DefaultIfEmpty(double.NaN).First();
                CpuTemp = first(1, 125, new[] { Sensor.CpuTemp });
                CpuPower = first(0.1, 1000, new[] { Sensor.CpuPower });
                CpuClock = first(100, 10000, new[] { Sensor.CpuClock });
                g.Temp = first(1, 150, new[] { Sensor.EdgeTemp, Sensor.GfxTemp, Sensor.HotSpotNew });
                g.Hot = first(1, 150, new[] { Sensor.HotSpot, Sensor.HotSpotNew });
                var powers = new[] { Sensor.BoardPower, Sensor.AsicPower, Sensor.GfxPower, Sensor.SocPower };
                g.Power = first(1, 2000, powers);
                if (double.IsNaN(g.Power)) g.Power = first(0, 0, powers);
                g.Fan = first(0, 20000, new[] { Sensor.Fan });
                g.FanPct = first(0, 100, new[] { Sensor.FanPct });
                g.Clock = first(0, 10000, new[] { Sensor.Clock });
                g.MemClock = first(1, 30000, new[] { Sensor.MemClock });
            }
            else
            {
                old.Add(card);
                var t = 0;
                var older = new[] { 8, 0 };     // own size, temperature
                if (Driver.Did("newer", () => ADL2_OverdriveN_Temperature_Get(context, card, 1, out t)) && t > 0) g.Temp = t > 1000 ? t / 1000.0 : t;
                else if (Driver.Did("older", () => ADL2_Overdrive5_Temperature_Get(context, card, 0, older)) && older[1] > 0) g.Temp = older[1] / 1000.0;
            }
            if (!double.IsNaN(g.Temp)) g.From = "amd";
        }
    }
}

// ------------------------------------------------------------------ sensor apps
static class Sensors
{
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr OpenFileMappingW(uint access, bool inherit, string name);
    [DllImport("kernel32.dll")] static extern IntPtr MapViewOfFile(IntPtr map, uint access, uint high, uint low, UIntPtr size);
    [DllImport("kernel32.dll")] static extern bool UnmapViewOfFile(IntPtr view);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    const uint ReadOnly = 4;
    static readonly string[] HwinfoTypes = { "other", "temp", "volt", "fan", "current", "power", "clock", "usage", "other" };

    static readonly List<string> names = new List<string>();       // JSON of what stays the same: id, hardware, name, unit
    static readonly List<double> values = new List<double>();
    static IntPtr map, view;
    static double readAt, hwinfoAt, wmiAt;
    static List<string> wmiNames = new List<string>();
    static List<double> wmiValues = new List<double>();

    // The values, in the order of the list that was said before. The apps themselves measure every 2 seconds.
    public static string Read()
    {
        if (Program.Now < readAt) return null;
        readAt = Program.Now + 1.9;
        names.Clear();
        values.Clear();
        if (Program.Wanted("hwinfo")) ReadHwinfo(); else CloseHwinfo();
        if (Program.Wanted("wmi")) ReadWmi();
        else { wmiNames.Clear(); wmiValues.Clear(); }
        names.AddRange(wmiNames);
        values.AddRange(wmiValues);
        AddAmd("temp", "CPU Temperature", "\u00B0C", Amd.CpuTemp);
        AddAmd("power", "CPU Power", "W", Amd.CpuPower);
        AddAmd("clock", "CPU Clock", "MHz", Amd.CpuClock);
        Program.SayNew("sensors", "list", Json.Raw(Json.List(names)));
        return Json.List(values.Select(Json.Number));
    }

    static void AddAmd(string type, string name, string unit, double value)
    {
        if (double.IsNaN(value)) return;
        names.Add(Json.Of("id", "amd:cpu-" + type, "hw", "CPU (AMD driver)", "name", name, "type", type, "unit", unit));
        values.Add(value);
    }

    // HWiNFO shares its readings while "Shared Memory Support" is ticked in its settings.
    static void ReadHwinfo()
    {
        if (view == IntPtr.Zero)
        {
            if (Program.Now < hwinfoAt) return;
            hwinfoAt = Program.Now + 10;
            map = OpenFileMappingW(ReadOnly, false, @"Global\HWiNFO_SENS_SM2");
            if (map != IntPtr.Zero) view = MapViewOfFile(map, ReadOnly, 0, 0, UIntPtr.Zero);
        }
        if (view == IntPtr.Zero || Marshal.ReadInt32(view) != 0x53695748) { CloseHwinfo(); return; }     // "HWiS", or "DEAD" once HWiNFO has closed
        // Two tables, each: where, size of an entry, number of entries. First the hardware, then the readings.
        int hwAt = Marshal.ReadInt32(view, 20), hwSize = Marshal.ReadInt32(view, 24), hwCount = Marshal.ReadInt32(view, 28);
        int at = Marshal.ReadInt32(view, 32), size = Marshal.ReadInt32(view, 36), count = Marshal.ReadInt32(view, 40);
        if (hwCount < 0 || hwCount > 4096 || count < 0 || count > 65536 || hwSize < 264 || size < 316) return;
        for (var i = 0; i < count; i++, at += size)
        {
            int type = Marshal.ReadInt32(view, at), hw = Marshal.ReadInt32(view, at + 4);
            var value = BitConverter.Int64BitsToDouble(Marshal.ReadInt64(view, at + 284));
            if (hw < 0 || hw >= hwCount || double.IsNaN(value)) continue;
            hw = hwAt + hw * hwSize;
            var id = "hwi:" + Marshal.ReadInt32(view, hw).ToString("X") + "-" + (uint)Marshal.ReadInt32(view, hw + 4) + "-" + Marshal.ReadInt32(view, at + 8).ToString("X");
            // names the user gave come first
            names.Add(Json.Of("id", id, "hw", String(hw + 136) ?? String(hw + 8) ?? "", "name", String(at + 140) ?? String(at + 12) ?? "",
                "type", type >= 0 && type < HwinfoTypes.Length ? HwinfoTypes[type] : "other", "unit", (String(at + 268) ?? "").Replace("\u00C2", "")));
            values.Add(value);
        }
    }
    static string String(int at)
    {
        var s = Marshal.PtrToStringAnsi(IntPtr.Add(view, at));
        return s == "" ? null : s;
    }
    static void CloseHwinfo()
    {
        if (view != IntPtr.Zero) UnmapViewOfFile(view);
        if (map != IntPtr.Zero) CloseHandle(map);
        view = map = IntPtr.Zero;
    }

    // OpenHardwareMonitor and older versions of LibreHardwareMonitor share their readings through Windows (WMI).
    static void ReadWmi()
    {
        if (Program.Now < wmiAt) return;
        wmiNames = new List<string>();
        wmiValues = new List<double>();
        foreach (var app in new[] { "LibreHardwareMonitor", "OpenHardwareMonitor" })
        {
            if (wmiNames.Count > 0 || !(app[0] == 'L' ? Processes.Libre : Processes.Open)) continue;
            try
            {
                var hardware = Ask(app, "SELECT Identifier, Name FROM Hardware").ToDictionary(h => (string)h["Identifier"], h => (string)h["Name"]);
                foreach (var s in Ask(app, "SELECT Identifier, Parent, Name, SensorType, Value FROM Sensor"))
                {
                    string hw, parent = Convert.ToString(s["Parent"]);
                    if (s["Value"] == null) continue;
                    wmiNames.Add(Json.Of("id", (app[0] == 'L' ? "lhm:" : "ohm:") + s["Identifier"], "hw", hardware.TryGetValue(parent, out hw) ? hw : parent, "name", s["Name"], "kind", s["SensorType"]));
                    wmiValues.Add(Convert.ToDouble(s["Value"]));
                }
            }
            catch (ManagementException) { }     // newer versions do not share them this way
        }
        wmiAt = Program.Now + (wmiNames.Count > 0 ? 1.5 : 30);
    }
    static List<ManagementBaseObject> Ask(string app, string question)
    {
        using (var search = new ManagementObjectSearcher(@"root\" + app, question, new EnumerationOptions { Timeout = TimeSpan.FromSeconds(2), Rewindable = false }))
        using (var answer = search.Get()) return answer.Cast<ManagementBaseObject>().ToList();
    }
}
