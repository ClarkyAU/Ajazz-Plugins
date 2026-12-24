// Tests helper/moza.cs with a pretend base and a pretend Pit House. The real ones are left alone.
//   MozaTest.exe <pretend Pit House program>
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

static class MozaTest
{
    static int failed;
    static void Check(bool ok, string what, string more = "") { if (!ok) failed++; Console.WriteLine((ok ? "  ok   " : "  FAIL ") + what + (ok ? "" : "  [" + more + "]")); }

    // Answers like the real base: the answer comes in pieces, with log lines around it.
    sealed class Base : Stream
    {
        public int Mode, Late;
        public bool Silent, Stuck;
        public readonly List<string> Asked = new List<string>();
        bool set;
        readonly Queue<byte[]> parts = new Queue<byte[]>();
        static byte[] Hex(string h) { return Enumerable.Range(0, h.Length / 2).Select(i => Convert.ToByte(h.Substring(i * 2, 2), 16)).ToArray(); }
        public override void Write(byte[] b, int at, int n)
        {
            Asked.Add(BitConverter.ToString(b, at, n).Replace("-", ""));
            if (Silent) return;
            parts.Enqueue(Hex("7E050E0103002A0001CD7E9F21"));
            if (b[4] == 0x33) { if (!Stuck) Mode = b[5]; set = true; }
            var shown = b[4] == 0x33 ? b[5] : set && Late-- > 0 ? 1 - Mode : Mode;
            var a = Hex(b[4] == 0x33 ? (shown == 1 ? "7E029F21330181" : "7E029F21330080") : shown == 1 ? "7E029F21340182" : "7E029F21340081");
            parts.Enqueue(Hex("7E029F2134FF00"));       // damaged: wrong checksum
            parts.Enqueue(a.Take(3).ToArray());
            parts.Enqueue(a.Skip(3).Concat(Hex("7E2A0E21055B494E")).ToArray());
        }
        public override int Read(byte[] b, int at, int n)
        {
            if (parts.Count == 0) { Thread.Sleep(20); throw new TimeoutException(); }
            var p = parts.Dequeue();
            p.CopyTo(b, at);
            return p.Length;
        }
        public override bool CanRead { get { return true; } }
        public override bool CanWrite { get { return true; } }
        public override bool CanSeek { get { return false; } }
        public override long Length { get { return 0; } }
        public override long Position { get; set; }
        public override void Flush() { }
        public override long Seek(long a, SeekOrigin b) { return 0; }
        public override void SetLength(long a) { }
    }

    static string Try(Base b, int? target, out Result r)
    {
        r = new Result();
        try { Moza.Switch(b, target, r); return "ok " + r.before + r.after; } catch (Exception e) { return e.Message; }
    }

    static int Main(string[] args)
    {
        Result r;
        var b = new Base();
        var said = Try(b, null, out r);
        Check(said == "ok 01" && b.Mode == 1, "toggle: Work becomes Standby", said);
        Check(b.Asked[0] == "7E021F123400F2" && b.Asked[1] == "7E021F123301F2", "with the bytes that were confirmed on a real base", string.Join(" ", b.Asked));
        said = Try(b, null, out r);
        Check(said == "ok 10" && b.Mode == 0, "and back", said);
        said = Try(b, 0, out r);
        Check(said == "ok 00" && b.Mode == 0, "a fixed mode stays when it is already on", said);
        said = Try(new Base { Mode = 1 }, 0, out r);
        Check(said == "ok 10", "a fixed mode is set", said);
        said = Try(new Base { Late = 2 }, 1, out r);
        Check(said == "ok 01", "a base that takes a moment is asked again", said);
        said = Try(new Base { Stuck = true }, 1, out r);
        Check(said == "The base did not take the new mode" && r.replies.Contains("7E029F21340081"), "a base that stays in its mode is an error, with what it said", said);
        said = Try(new Base { Silent = true }, 1, out r);
        Check(said == "The base did not answer", "so is a base that says nothing", said);

        // Pit House
        PitHouse.Names = new[] { "Fake Pit House" };
        var program = args[0];
        var other = Path.Combine(Path.GetDirectoryName(program), "Fake Pit House Editor.exe");
        var worker = Path.Combine(Path.GetDirectoryName(program), @"bin\Fake Pit House.exe");
        Directory.CreateDirectory(Path.GetDirectoryName(worker));
        File.Copy(program, other, true);
        File.Copy(program, worker, true);
        PitHouse.Exe = @"C:\nothing\there.exe";
        PitHouse.Open();
        Check(true, "a PC without Pit House is fine");
        using (var neighbour = Process.Start(other))
        {
            Process.Start(worker); Process.Start(program);
            Thread.Sleep(500);
            PitHouse.Close();
            neighbour.Refresh();
            Check(Process.GetProcessesByName("Fake Pit House").Length == 0, "Pit House and its worker are closed");
            Check(!neighbour.HasExited, "a program with a similar name is left alone");
            Check(PitHouse.Exe == program, "it knows which of the two to start again", PitHouse.Exe);
            PitHouse.Open(); PitHouse.Open();
            Thread.Sleep(300);
            Check(Process.GetProcessesByName("Fake Pit House").Length == 1, "and starts it once");
            PitHouse.Close();
            neighbour.Kill();
        }
        return failed == 0 ? 0 : 1;
    }
}
