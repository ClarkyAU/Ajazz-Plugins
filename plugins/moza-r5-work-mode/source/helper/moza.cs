// moza.exe <work|standby|toggle> <open|close>
// Switches the Moza base between Work and Standby. The base is on a USB serial port that only one program can use at a
// time, so Pit House is closed first. With "open" it is started again, whatever happened. Prints one line of JSON.
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Ports;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32;

[assembly: AssemblyTitle("Moza Base for the Ajazz Stream Dock")]
[assembly: AssemblyCompany("ClarkyAU")]

public sealed class Result
{
    public bool ok;
    public string port, error, replies;
    public int? before, after;      // 0 = Work, 1 = Standby
}

public static class Moza
{
    public static int Main(string[] args)
    {
        var r = new Result();
        if (args.Length != 2) return 2;
        int? target = args[0] == "work" ? 0 : args[0] == "standby" ? 1 : (int?)null;
        var open = args[1] == "open";
        try
        {
            // Following the plug, the base may have got its power only now.
            for (var end = DateTime.UtcNow.AddSeconds(target == null ? 2 : 15); (r.port = Port()) == null && DateTime.UtcNow < end; ) Thread.Sleep(500);
            if (r.port != null || !open) PitHouse.Close();
            if (r.port == null) throw new Exception("The base was not found on USB");
            Exception problem = null;
            // On its own thread: a USB serial port that hangs must not keep Pit House closed.
            var work = new Thread(() => { try { Talk(r, target); } catch (Exception e) { problem = e; } }) { IsBackground = true };
            work.Start();
            if (!work.Join(20000)) throw new Exception("The base did not answer in time");
            if (problem != null) throw problem;
            r.ok = true;
            r.replies = null;       // only wanted when something is wrong
        }
        catch (Exception e) { r.error = e.Message; }
        try { if (open) PitHouse.Open(); } catch (Exception e) { r.error = r.error ?? "Pit House did not start: " + e.Message; r.ok = false; }
        Console.Out.WriteLine(new JavaScriptSerializer().Serialize(r));
        return 0;
    }

    // The base's serial port, when it is plugged in and on.
    public static string Port()
    {
        using (var now = Registry.LocalMachine.OpenSubKey(@"HARDWARE\DEVICEMAP\SERIALCOMM"))
        using (var usb = Registry.LocalMachine.OpenSubKey(@"SYSTEM\CurrentControlSet\Enum\USB"))
        {
            if (now == null || usb == null) return null;
            var ports = now.GetValueNames().Select(n => now.GetValue(n) as string).ToList();
            foreach (var id in usb.GetSubKeyNames().Where(n => n.StartsWith("VID_346E", StringComparison.OrdinalIgnoreCase)))
                using (var device = usb.OpenSubKey(id))
                    foreach (var one in device.GetSubKeyNames())
                        using (var settings = device.OpenSubKey(one + @"\Device Parameters"))
                        {
                            var port = settings == null ? null : settings.GetValue("PortName") as string;
                            if (port != null && ports.Contains(port)) return port;
                        }
            return null;
        }
    }

    static void Talk(Result r, int? target)
    {
        using (var port = new SerialPort(r.port, 115200, Parity.None, 8, StopBits.One) { ReadTimeout = 100, WriteTimeout = 1000, DtrEnable = true, RtsEnable = true })
        {
            for (var i = 0; ; i++)
            {
                try { port.Open(); break; }
                catch (UnauthorizedAccessException) { if (i == 5) throw new Exception("Another program is using the base (" + r.port + ")"); Thread.Sleep(500); }   // Pit House is only just gone
            }
            port.DiscardInBuffer();
            Switch(port.BaseStream, target, r);
        }
    }

    // A null target means: the other mode than the one the base is in.
    public static void Switch(Stream port, int? target, Result r)
    {
        r.before = Ask(port, r, 0x34, 0);
        if (r.before == null) throw new Exception("The base did not answer");
        var want = target ?? (r.before == 0 ? 1 : 0);
        Ask(port, r, 0x33, want);
        for (var i = 0; i < 5; i++)
        {
            Thread.Sleep(300);
            r.after = Ask(port, r, 0x34, 0);
            if (r.after == want) return;
        }
        throw new Exception(r.after == null ? "The base did not confirm the new mode" : "The base did not take the new mode");
    }

    // 7E, number of values, group, device, values, checksum. 1F 12 34 reads the mode and 1F 12 33 sets it.
    // The answer has group 9F and device 21, between other messages of the base.
    static int? Ask(Stream port, Result r, byte command, int value)
    {
        var ask = Frame(0x1F, 0x12, command, (byte)value);
        port.Write(ask, 0, ask.Length);
        var got = new List<byte>();
        var part = new byte[512];
        int? answer = null;
        for (var end = DateTime.UtcNow.AddSeconds(1); answer == null && DateTime.UtcNow < end; )
        {
            try { got.AddRange(part.Take(port.Read(part, 0, part.Length))); }
            catch (TimeoutException) { }
            for (var i = 0; answer == null && i + 7 <= got.Count; i++)
                if (got.Skip(i).Take(7).SequenceEqual(Frame(0x9F, 0x21, command, got[i + 5]))) answer = got[i + 5];
        }
        r.replies += (r.replies == null ? "" : " ") + BitConverter.ToString(got.Take(200).ToArray()).Replace("-", "");
        return answer;
    }
    public static byte[] Frame(byte group, byte device, byte command, byte value)
    {
        var f = new byte[] { 0x7E, 2, group, device, command, value, 13 };
        f[6] = (byte)f.Sum(b => b);
        return f;
    }
}

public static class PitHouse
{
    public static string[] Names = { "MOZA Pit House", "MOZADeviceService", "MOZA Dashboard Studio" };
    public static string Exe = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"MOZA Pit House\MOZA Pit House.exe");

    static List<Process> Running() { return Names.SelectMany(n => Process.GetProcessesByName(n)).ToList(); }

    public static void Close()
    {
        var all = Running();
        if (all.Count == 0) return;
        foreach (var p in all)
        {
            // It runs twice: the program itself, and a worker with the same name in its bin folder.
            try { var f = p.MainModule.FileName; if (p.ProcessName == Names[0] && Path.GetFileName(Path.GetDirectoryName(f)) != "bin") Exe = f; } catch (Exception) { }
            try { p.Kill(); } catch (Exception) { }     // gone already, or not allowed
        }
        for (var i = 0; Running().Count > 0; i++)
        {
            if (i == 40) throw new Exception("Pit House could not be closed");
            Thread.Sleep(250);
        }
        Thread.Sleep(800);
    }

    public static void Open()
    {
        if (File.Exists(Exe) && Process.GetProcessesByName(Names[0]).Length == 0)
            Process.Start(new ProcessStartInfo { FileName = Exe, WorkingDirectory = Path.GetDirectoryName(Exe), UseShellExecute = true });
    }
}
