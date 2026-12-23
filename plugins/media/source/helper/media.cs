// Now Playing helper: tells the plugin what is playing and passes on key presses.
// A small program instead of a PowerShell script, because PowerShell alone takes
// about 100 MB. media.ps1 does the same job and is used if this cannot run.
// Both print one JSON object per line and read one command per line; see media.ps1.
//
// Windows reports changes as events, so this sleeps until something happens (with
// a look every 2 seconds in case an event is missed).
//
// Built by scripts/build.js with the C# 5 compiler that is part of Windows.
using System;
using System.Collections.Concurrent;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Windows.Foundation;
using Windows.Media.Control;
using Windows.Storage.Streams;
using Manager = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager;
using Session = Windows.Media.Control.GlobalSystemMediaTransportControlsSession;
using Props = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties;

[assembly: AssemblyTitle("Now Playing helper for Stream Dock")]
[assembly: AssemblyProduct("Now Playing (com.clarkyau.nowplaying)")]
[assembly: AssemblyCompany("clarkyau")]

static class Helper
{
    [DllImport("user32.dll")]
    static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    static void Tap(byte key) { keybd_event(key, 0, 1, UIntPtr.Zero); keybd_event(key, 0, 3, UIntPtr.Zero); }

    static readonly AutoResetEvent wake = new AutoResetEvent(false);
    static readonly ConcurrentQueue<string> commands = new ConcurrentQueue<string>();
    static readonly StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { NewLine = "\n" };
    static Manager manager;
    static Regex ignored;
    static Session watched;                 // the session whose events we listen to
    static volatile bool sessionsChanged = true, propsChanged;

    static T Get<T>(IAsyncOperation<T> op)
    {
        // (AsTask() would be shorter, but this compiler cannot use it.)
        var done = new ManualResetEvent(false);
        op.Completed = (o, status) => done.Set();
        if (!done.WaitOne(5000)) throw new TimeoutException("Timed out waiting for Windows media API");
        return op.GetResults(); // throws if it failed
    }

    // --- Output --------------------------------------------------------------
    static string Quote(string s)
    {
        var b = new StringBuilder("\"");
        foreach (char c in s ?? "")
            if (c == '"' || c == '\\') b.Append('\\').Append(c);
            else if (c < ' ' || char.IsSurrogate(c) || c == '\u2028' || c == '\u2029') b.Append("\\u").Append(((int)c).ToString("x4"));
            else b.Append(c);
        return b.Append('"').ToString();
    }
    static void Emit(string json) { output.WriteLine(json); output.Flush(); }
    static void Error(string message) { Emit("{\"type\":\"error\",\"message\":" + Quote(message) + "}"); }
    static void EmitArt(byte[] art) { Emit("{\"type\":\"art\",\"data\":\"" + (art == null ? "" : Convert.ToBase64String(art)) + "\"}"); }
    static string Num(double v) { return Math.Round(v, 1).ToString(CultureInfo.InvariantCulture); }

    // --- Which player ----------------------------------------------------------
    // Windows' current session if it is a player app, otherwise another player
    // app, preferring one that is playing.
    static Session PlayerSession()
    {
        var current = manager.GetCurrentSession();
        if (current == null || !ignored.IsMatch(current.SourceAppUserModelId)) return current;
        var others = manager.GetSessions().Where(s => !ignored.IsMatch(s.SourceAppUserModelId)).ToList();
        return others.FirstOrDefault(s => s.GetPlaybackInfo().PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing) ?? others.FirstOrDefault();
    }

    static void OnProps(Session s, MediaPropertiesChangedEventArgs e) { propsChanged = true; wake.Set(); }
    static void OnPlayback(Session s, PlaybackInfoChangedEventArgs e) { wake.Set(); }
    static void OnTimeline(Session s, TimelinePropertiesChangedEventArgs e) { wake.Set(); }
    static void Watch(Session s)
    {
        if (watched != null)
        {
            try { watched.MediaPropertiesChanged -= OnProps; watched.PlaybackInfoChanged -= OnPlayback; watched.TimelinePropertiesChanged -= OnTimeline; }
            catch { } // the player has closed
        }
        watched = s;
        if (s == null) return;
        s.MediaPropertiesChanged += OnProps; s.PlaybackInfoChanged += OnPlayback; s.TimelinePropertiesChanged += OnTimeline;
    }

    // --- Key presses -------------------------------------------------------------
    static void Run(string cmd)
    {
        switch (cmd)
        {
            case "volup": Tap(0xAF); return;
            case "voldown": Tap(0xAE); return;
            case "mute": Tap(0xAD); return;
        }
        var s = PlayerSession();
        if (s == null)
        {
            // Only an ignored app is open: a media key would control that instead.
            if (manager.GetCurrentSession() != null) return;
            // Nothing registered with Windows: fall back to the keyboard media keys.
            if (cmd == "playpause") Tap(0xB3); else if (cmd == "next") Tap(0xB0); else if (cmd == "prev") Tap(0xB1);
        }
        else if (cmd == "playpause") Get(s.TryTogglePlayPauseAsync());
        else if (cmd == "next") Get(s.TrySkipNextAsync());
        else if (cmd == "prev") Get(s.TrySkipPreviousAsync());
    }

    // --- Album art ---------------------------------------------------------------
    static byte[] ReadArt(Props props)
    {
        if (props.Thumbnail == null) return null;
        using (var source = Get(props.Thumbnail.OpenReadAsync()))
        using (var data = new DataReader(source.GetInputStreamAt(0)))
        {
            var bytes = new byte[Get(data.LoadAsync((uint)source.Size))];
            data.ReadBytes(bytes);
            return bytes.Length == 0 ? null : bytes;
        }
    }
    // The plugin reads JPEG and PNG; anything else Windows can open becomes PNG.
    static byte[] Convertible(byte[] b)
    {
        if (b.Length > 4 && ((b[0] == 0xFF && b[1] == 0xD8) || (b[0] == 0x89 && b[1] == 0x50))) return b;
        try { return ToPng(b); }
        catch (Exception e) { Error("Could not convert the album art: " + e.Message); return b; }
    }
    static byte[] ToPng(byte[] b) // on its own, so its large libraries only load when used
    {
        var decoder = System.Windows.Media.Imaging.BitmapDecoder.Create(new MemoryStream(b), System.Windows.Media.Imaging.BitmapCreateOptions.None, System.Windows.Media.Imaging.BitmapCacheOption.OnLoad);
        var encoder = new System.Windows.Media.Imaging.PngBitmapEncoder();
        encoder.Frames.Add(System.Windows.Media.Imaging.BitmapFrame.Create(decoder.Frames[0]));
        using (var png = new MemoryStream()) { encoder.Save(png); return png.ToArray(); }
    }
    static bool Same(byte[] a, byte[] b) { return a == b || (a != null && b != null && a.Length == b.Length && a.SequenceEqual(b)); }

    // Players often publish the new title before the new cover. So look again at
    // these moments (ms after the song changed) until a new cover has been seen
    // twice, and whenever Windows says something about the song changed.
    static readonly int[] artTimes = { 0, 400, 1000, 2500, 5000, 10000, 20000, 40000, 60000 };

    [MTAThread]
    static int Main()
    {
        try
        {
            ignored = new Regex(File.ReadAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "ignored-apps.txt")).Trim(), RegexOptions.IgnoreCase);
            manager = Get(Manager.RequestAsync());
            manager.CurrentSessionChanged += (s, e) => { sessionsChanged = true; wake.Set(); };
            manager.SessionsChanged += (s, e) => { sessionsChanged = true; wake.Set(); };
        }
        catch (Exception e) { Error("Startup failed: " + e.GetBaseException().Message); return 1; }

        var reader = new Thread(() =>
        {
            var input = new StreamReader(Console.OpenStandardInput(), Encoding.UTF8);
            try { for (string line; (line = input.ReadLine()) != null; ) { commands.Enqueue(line.Trim().ToLowerInvariant()); wake.Set(); } } catch { }
            Environment.Exit(0); // the plugin went away
        });
        reader.IsBackground = true;
        reader.Start();

        string lastState = null, lastTrack = null;
        byte[] art = null, artBefore = null;
        int artLook = artTimes.Length;
        bool artRead = false;
        var clock = System.Diagnostics.Stopwatch.StartNew();
        long trackAt = 0, lastErrorAt = -10000;

        while (true)
        {
            string cmd;
            while (commands.TryDequeue(out cmd))
            {
                try { Run(cmd); }
                catch (Exception e) { Error("Command '" + cmd + "' failed: " + e.GetBaseException().Message); }
            }

            try
            {
                var session = PlayerSession();
                string app = session == null ? "" : session.SourceAppUserModelId, track = "", state;
                if (sessionsChanged || (watched == null) != (session == null) || (watched != null && watched.SourceAppUserModelId != app))
                {
                    sessionsChanged = false;
                    Watch(session);
                }
                Props props = null;
                bool look = propsChanged;
                propsChanged = false;
                if (session == null) state = "\"status\":\"none\",\"title\":\"\",\"artist\":\"\",\"album\":\"\",\"app\":\"\",\"duration\":0,\"position\":0,\"updated\":0";
                else
                {
                    props = Get(session.TryGetMediaPropertiesAsync());
                    string artist = string.IsNullOrEmpty(props.Artist) ? props.AlbumArtist : props.Artist;
                    // Players only report the position now and then, so the plugin
                    // counts on from "updated" while playing.
                    var t = session.GetTimelineProperties();
                    double length = t == null ? 0 : (t.EndTime - t.StartTime).TotalSeconds;
                    state = "\"status\":" + Quote(session.GetPlaybackInfo().PlaybackStatus.ToString().ToLowerInvariant()) +
                        ",\"title\":" + Quote(props.Title) + ",\"artist\":" + Quote(artist) + ",\"album\":" + Quote(props.AlbumTitle) + ",\"app\":" + Quote(app) +
                        (length > 0 ? ",\"duration\":" + Num(length) + ",\"position\":" + Num((t.Position - t.StartTime).TotalSeconds) + ",\"updated\":" + t.LastUpdatedTime.ToUnixTimeMilliseconds()
                            : ",\"duration\":0,\"position\":0,\"updated\":0");
                    track = app + "|" + props.Title + "|" + artist + "|" + props.AlbumTitle;
                }
                if (state != lastState) { Emit("{\"type\":\"state\"," + state + "}"); lastState = state; }

                if (track != lastTrack)
                {
                    lastTrack = track;
                    trackAt = clock.ElapsedMilliseconds;
                    artBefore = art; artRead = false; artLook = 0;
                    if (session == null) { art = null; EmitArt(null); artLook = artTimes.Length; }
                }
                bool due = artLook < artTimes.Length && clock.ElapsedMilliseconds - trackAt >= artTimes[artLook];
                if (props != null && (due || look))
                {
                    if (due) artLook++;
                    byte[] now;
                    try { now = ReadArt(props); }
                    catch
                    {
                        // No try worked for 5 seconds: clear the cover rather than keep the last song's.
                        if (due && artLook == 5 && !artRead && art != null) { art = null; EmitArt(null); }
                        throw;
                    }
                    bool again = artRead && Same(now, art);
                    if (!Same(now, art) || (!artRead && now == null)) { art = now; EmitArt(now == null ? null : Convertible(now)); }
                    artRead = true;
                    if (again && now != null && !Same(now, artBefore)) artLook = artTimes.Length;
                }
            }
            catch (Exception e)
            {
                // Media sessions can vanish mid-call when a player closes; report at most every 10 s.
                if (clock.ElapsedMilliseconds - lastErrorAt > 10000) { lastErrorAt = clock.ElapsedMilliseconds; Error(e.GetBaseException().Message); }
            }

            long next = artLook < artTimes.Length ? trackAt + artTimes[artLook] - clock.ElapsedMilliseconds : 2000;
            // Changes come in small bursts: wait a moment so one pass handles them all.
            if (wake.WaitOne((int)Math.Max(20, Math.Min(2000, next))) && commands.IsEmpty) Thread.Sleep(40);
        }
    }
}
