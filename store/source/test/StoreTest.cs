// Runs the real window code against this repo served from a local web server, a pretend plugins folder and a
// pretend Ajazz software. Nothing on the PC is changed. Pictures of the window go to %TEMP%\AjazzPluginStoreTest.
using System;
using System.CodeDom.Compiler;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using AjazzPluginStore;

static class StoreTest
{
    static string repo, work, plugins, starts, url;
    static readonly Dictionary<string, byte[]> changed = new Dictionary<string, byte[]>();
    static int failed;

    static void Check(bool ok, string what, string more = "")
    {
        if (!ok) failed++;
        Console.WriteLine((ok ? "  ok   " : "  FAIL ") + what + (ok || more == "" ? "" : "  [" + more + "]"));
    }

    static void Serve()
    {
        var listener = new HttpListener();
        var port = new Random().Next(20000, 60000);
        url = "http://localhost:" + port + "/";
        listener.Prefixes.Add(url);
        listener.Start();
        new Thread(() =>
        {
            while (true)
            {
                var c = listener.GetContext();
                var path = c.Request.Url.AbsolutePath.TrimStart('/');
                byte[] body;
                if (!changed.TryGetValue(path, out body)) { var f = Path.Combine(repo, path); body = File.Exists(f) ? File.ReadAllBytes(f) : null; }
                if (body == null) c.Response.StatusCode = 404; else c.Response.OutputStream.Write(body, 0, body.Length);
                c.Response.Close();
            }
        }) { IsBackground = true }.Start();
    }

    // "Fake Dock.exe" starts a plugin program that does not stop by itself, like some store plugins.
    static string MakeSoftware()
    {
        var exe = Path.Combine(work, @"app\Fake Dock.exe");
        Directory.CreateDirectory(Path.GetDirectoryName(exe));
        var code = @"using System.Diagnostics; using System.IO; using System.Threading; class P { static void Main(string[] a) { if (a.Length == 0) {
            File.AppendAllText(@""" + starts + @""", ""x""); var h = @""" + plugins + @"\other.sdPlugin\helper.exe""; if (File.Exists(h)) Process.Start(new ProcessStartInfo(h, ""child"") { UseShellExecute = false }); }
            Thread.Sleep(300000); } }";
        var options = new CompilerParameters(new[] { "System.dll" }, exe) { GenerateExecutable = true, CompilerOptions = "/target:winexe" };
        var result = new Microsoft.CSharp.CSharpCodeProvider().CompileAssemblyFromSource(options, code);
        if (result.Errors.HasErrors) throw new Exception(result.Errors[0].ToString());
        Directory.CreateDirectory(Path.Combine(plugins, "other.sdPlugin"));
        File.Copy(exe, Path.Combine(plugins, @"other.sdPlugin\helper.exe"), true);
        return exe;
    }
    static int Starts { get { return File.Exists(starts) ? File.ReadAllText(starts).Length : 0; } }
    static int Count(string name) { return Process.GetProcessesByName(name).Count(p => { try { return p.MainModule.FileName.StartsWith(work, StringComparison.OrdinalIgnoreCase); } catch (Exception) { return false; } }); }

    static void CopyTree(string from, string to)
    {
        foreach (var f in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
        {
            var t = to + f.Substring(from.Length);
            Directory.CreateDirectory(Path.GetDirectoryName(t));
            File.Copy(f, t, true);
        }
    }
    static string Snapshot(string dir)
    {
        return string.Join("\n", Directory.GetFiles(dir, "*", SearchOption.AllDirectories).OrderBy(f => f, StringComparer.Ordinal).Select(f => f.Substring(dir.Length) + " " + Convert.ToBase64String(System.Security.Cryptography.SHA256.Create().ComputeHash(File.ReadAllBytes(f)))));
    }
    static void InstallOld(string id, string zip, string folder)
    {
        using (var z = ZipFile.OpenRead(Path.Combine(repo, "plugins", id, "releases", zip)))
            foreach (var e in z.Entries)
            {
                var n = e.FullName.Replace('\\', '/');
                var i = n.IndexOf(folder + "/", StringComparison.Ordinal);
                if (i < 0 || n.EndsWith("/")) continue;
                var t = Path.Combine(plugins, n.Substring(i));
                Directory.CreateDirectory(Path.GetDirectoryName(t));
                e.ExtractToFile(t, true);
            }
    }

    static Window window;
    static void Picture(StoreModel model, string name)
    {
        if (window == null)
        {
            window = Program.MakeWindow(model);
            window.WindowStartupLocation = WindowStartupLocation.Manual; window.Left = -5000; window.Top = 0; window.ShowActivated = false; window.ShowInTaskbar = false;
            window.MaxHeight = 2000; window.Height = 1010;
            window.Show();
        }
        window.DataContext = model;
        window.Dispatcher.Invoke(() => { }, DispatcherPriority.ApplicationIdle);
        var root = (FrameworkElement)window.Content;
        var size = new Size(root.ActualWidth + root.Margin.Left + root.Margin.Right, root.ActualHeight + root.Margin.Top + root.Margin.Bottom);
        var visual = new DrawingVisual();
        using (var d = visual.RenderOpen())
        {
            d.DrawRectangle(window.Background, null, new Rect(size));
            d.DrawRectangle(new VisualBrush(root) { Stretch = Stretch.None, AlignmentX = AlignmentX.Left, AlignmentY = AlignmentY.Top }, null, new Rect(new Point(root.Margin.Left, root.Margin.Top), new Size(root.ActualWidth, root.ActualHeight)));
        }
        var image = new RenderTargetBitmap((int)(size.Width * 1.25), (int)(size.Height * 1.25), 120, 120, PixelFormats.Pbgra32);
        image.Render(visual);
        var png = new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(image));
        using (var f = File.Create(Path.Combine(work, name + ".png"))) png.Save(f);
    }

    static StoreModel New(string source = null, string dir = null) { return new StoreModel(new Store(source ?? url, dir ?? plugins, "^Fake Dock$")); }
    static string All(StoreModel m) { return string.Join("; ", m.Rows.Select(r => r.Name + "=" + (r.Plugin.Installed ?? "-") + (r.Failed ? "(" + r.Line + ")" : ""))); }

    static async Task Run()
    {
        var json = new JavaScriptSerializer();
        var m = New(null, Path.Combine(work, @"nothing\StreamDock\plugins"));
        await m.LoadAsync();
        Check(m.Rows.Count == 9 && m.HasNotice && m.Rows.All(r => !r.Act.CanExecute(null)), "without the Ajazz software it says so and installs nothing", m.Notice);

        // The list has to match the plugins themselves.
        var wrong = new List<string>();
        foreach (var r in m.Rows)
        {
            var p = r.Plugin;
            if (p.Latest == null || !File.Exists(Path.Combine(repo, "plugins", p.Id, "releases", p.Zip + "-" + p.Latest + ".zip"))) wrong.Add(p.Id + " release");
            if (r.Icon == null) wrong.Add(p.Id + " picture");
            var own = Path.Combine(repo, "plugins", p.Id, @"source\updater\plugin.json");
            if (File.Exists(own) && ((Dictionary<string, object>)json.DeserializeObject(File.ReadAllText(own)))["folder"] as string != p.Folder) wrong.Add(p.Id + " folder");
        }
        var listed = m.Rows.Select(r => r.Plugin.Id).ToList();
        wrong.AddRange(Directory.GetDirectories(Path.Combine(repo, "plugins")).Select(Path.GetFileName).Where(n => File.Exists(Path.Combine(repo, "plugins", n, "latest.json")) && !listed.Contains(n)).Select(n => n + " missing from the list"));
        Check(wrong.Count == 0, "the list matches the plugins, releases and pictures in the repo", string.Join(", ", wrong));

        var exe = Path.Combine(repo, @"store\AjazzPluginStore.exe");
        var version = File.Exists(exe) ? FileVersionInfo.GetVersionInfo(exe).FileVersion : "no program";
        var listVersion = ((Dictionary<string, object>)json.DeserializeObject(File.ReadAllText(Path.Combine(repo, @"store\catalog.json"))))["storeVersion"] as string;
        Check(version == Store.Version + ".0" && listVersion == Store.Version, "the program, its source and the list have the same store version", version + ", " + Store.Version + ", " + listVersion);

        Directory.CreateDirectory(plugins);
        m = New();
        await m.LoadAsync();
        var soundpad = m.Rows.First(r => r.Plugin.Id == "soundpad");
        Check(m.Summary == "9 plugins, 0 installed" && !m.HasUpdates && !soundpad.Act.CanExecute(null) && soundpad.Line.Contains("Soundpad Integration"), "an empty PC: all can be installed, except Soundpad without the store plugin", m.Summary + " " + soundpad.Line);
        Picture(m, "1-nothing-installed");

        // Two old plugins, one with saved files, and the software running.
        InstallOld("mouse-info", "com.clarkyau.mouseinfo-1.3.0.zip", "com.clarkyau.mouseinfo.sdPlugin");
        InstallOld("sensors", "com.clarkyau.sysvitals-1.2.0.zip", "com.clarkyau.sysvitals.sdPlugin");
        var saved = Path.Combine(plugins, @"com.clarkyau.mouseinfo.sdPlugin\data\mice.json");
        Directory.CreateDirectory(Path.GetDirectoryName(saved));
        File.WriteAllText(saved, "mine");
        var store = Path.Combine(plugins, "com.hotspot.soundpad.sdPlugin");
        CopyTree(Path.Combine(repo, @"plugins\soundpad\source\test\fixtures\store-plugin"), store);
        var original = Snapshot(store);
        var software = MakeSoftware();
        Process.Start(software);
        Thread.Sleep(1500);
        Check(Starts == 1 && Count("helper") == 1, "(the pretend software and its plugin program run)", Starts + " " + Count("helper"));
        await m.LoadAsync();
        m.Rows.First(r => r.Plugin.Id == "sensors").Remove.Execute(null);
        Check(m.UpdateAllText == "Update all 2" && m.Rows.First(r => r.Plugin.Id == "mouse-info").ActText == "Update", "old versions get an Update button", m.UpdateAllText);
        Picture(m, "2-updates");
        m.Rows.First(r => r.Plugin.Id == "sensors").Cancel.Execute(null);

        var watch = Stopwatch.StartNew();
        m.UpdateAll.Execute(null);
        foreach (var r in m.Rows.Where(r => r.Plugin.Installed == null).ToList()) r.Act.Execute(null);
        while (m.Rows.Count(r => r.WorkText == "Installing") == 0 && m.Busy) await Task.Delay(50);
        Picture(m, "3-working");
        Check(m.Busy && m.Rows.All(r => r.Working || r.Plugin.Installed == r.Plugin.Latest), "the window shows what it is doing");
        await m.Current;
        Check(m.Rows.All(r => !r.Failed && r.Plugin.Installed == r.Plugin.Latest), "two updates and seven installs in one go (" + watch.Elapsed.Seconds + " s)", All(m));
        Check(File.ReadAllText(saved) == "mine", "saved files are kept by an update");
        Thread.Sleep(1500);
        Check(Starts == 2 && Count("Fake Dock") == 1, "the software was closed and opened once for all nine", Starts + " starts, " + Count("Fake Dock") + " running");
        Check(Count("helper") == 1, "the plugin program that did not stop was stopped", Count("helper") + " running");
        Check(Directory.GetDirectories(Path.GetTempPath(), "AjazzPluginStore-*").Length == 0, "downloads are cleaned up");
        Picture(m, "4-done");
        var again = New();
        await again.LoadAsync();
        Check(again.Summary == "9 plugins, 9 installed, all up to date", "opened again, it sees all nine", again.Summary);

        // Remove.
        m = again;
        foreach (var r in m.Rows.Where(r => r.Plugin.Id != "bambu-monitor").ToList()) { r.Remove.Execute(null); r.RemoveNow.Execute(null); }
        await m.Current;
        var left = Directory.GetDirectories(plugins).Select(Path.GetFileName).OrderBy(n => n, StringComparer.Ordinal).ToList();
        Check(m.Rows.All(r => !r.Failed) && string.Join(" ", left) == "com.clarkyau.bambumonitor.sdPlugin com.hotspot.soundpad.sdPlugin other.sdPlugin", "removing eight leaves the others alone", All(m) + " | " + string.Join(" ", left));
        Check(Snapshot(store) == original, "removing the Soundpad patch gives the store plugin back exactly");
        Thread.Sleep(1500);
        Check(Starts == 3, "the software was closed and opened once for that", Starts + " starts");

        // Things that go wrong.
        var truenas = m.Rows.First(r => r.Plugin.Id == "truenas");
        changed["plugins/truenas/releases/" + truenas.Plugin.Zip + "-" + truenas.Plugin.Latest + ".zip"] = new byte[1000];
        truenas.Act.Execute(null);
        File.WriteAllText(Path.Combine(store, "manifest.json"), File.ReadAllText(Path.Combine(store, "manifest.json")).Replace("\"SoundpadPlugin.exe\"", "\"SomethingNew.exe\""));
        soundpad = m.Rows.First(r => r.Plugin.Id == "soundpad");
        soundpad.Act.Execute(null);
        await m.Current;
        Check(truenas.Failed && truenas.Line.Contains("damaged") && !Directory.Exists(Path.Combine(plugins, truenas.Plugin.Folder)), "a damaged download is not installed", truenas.Line);
        Check(soundpad.Failed && soundpad.Line.StartsWith("This version of the Soundpad plugin is different"), "when an installer refuses, its reason is shown", soundpad.Line);
        Thread.Sleep(1500);
        Check(Starts == 4 && Count("Fake Dock") == 1, "the software is opened again after a failure", Starts + " starts");
        Picture(m, "5-problems");
        changed.Clear();
        truenas.Act.Execute(null);
        await m.Current;
        Check(!truenas.Failed && truenas.Plugin.Installed == truenas.Plugin.Latest, "Try again works", All(m));

        var list = File.ReadAllText(Path.Combine(repo, @"store\catalog.json"));
        changed["store/catalog.json"] = Encoding.UTF8.GetBytes(list.Replace("com.clarkyau.truenas.sdPlugin", "../../outside").Replace("\"storeVersion\": \"" + Store.Version, "\"storeVersion\": \"9.0.0"));
        m = New();
        await m.LoadAsync();
        Check(m.Rows.Count == 8 && m.Rows.All(r => r.Plugin.Id != "truenas"), "an entry that points outside the plugins folder is ignored");
        Check(m.HasNoticeButton && m.Notice.Contains("9.0.0"), "a newer store is offered", m.Notice);
        changed.Clear();
        m = New("http://localhost:9/");
        await m.LoadAsync();
        Check(m.Rows.Count == 0 && m.NoticeButton == "Try again", "without internet it says so", m.Notice);
        Picture(m, "6-no-internet");
    }

    [STAThread]
    static int Main(string[] args)
    {
        repo = Path.GetFullPath(args[0]);
        work = Path.Combine(Path.GetTempPath(), "AjazzPluginStoreTest");
        if (Directory.Exists(work)) Directory.Delete(work, true);
        plugins = Path.Combine(work, @"StreamDock\plugins");
        starts = Path.Combine(work, "starts.txt");
        Directory.CreateDirectory(work);
        Serve();
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        app.Startup += async (s, e) =>
        {
            try { await Run(); }
            catch (Exception x) { failed++; Console.WriteLine("  FAIL " + x); }
            app.Shutdown();
        };
        app.Run();
        foreach (var n in new[] { "Fake Dock", "helper" })
            foreach (var p in Process.GetProcessesByName(n)) try { if (p.MainModule.FileName.StartsWith(work, StringComparison.OrdinalIgnoreCase)) p.Kill(); } catch (Exception) { }
        Console.WriteLine(failed == 0 ? "All store checks passed" : failed + " check(s) FAILED");
        return failed == 0 ? 0 : 1;
    }
}
