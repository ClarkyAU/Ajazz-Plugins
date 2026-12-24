// Runs the real window code against this repo served from a local web server, a pretend plugins folder and a
// pretend Ajazz software. Nothing on the PC is changed. Pictures of the window go to %TEMP%\AjazzPluginStoreTest.
// Two halves run at the same time: "plugins" (install, update, remove) and "repos" (other repos and settings).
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
    const string Mine = "ClarkyAU/Ajazz-Plugins/main/", Other = "Someone/More-Plugins/HEAD/";
    static string repo, work, plugins, starts, url, software, down = "?";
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
        var port = 20000 + Process.GetCurrentProcess().Id % 40000;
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
                if (!changed.TryGetValue(path, out body)) { var f = path.StartsWith(Mine) ? Path.Combine(repo, path.Substring(Mine.Length)) : "?"; body = File.Exists(f) ? File.ReadAllBytes(f) : null; }
                if (path.StartsWith(down)) c.Response.StatusCode = 500;
                else if (body == null) c.Response.StatusCode = 404; else c.Response.OutputStream.Write(body, 0, body.Length);
                c.Response.Close();
            }
        }) { IsBackground = true }.Start();
    }

    // The pretend software starts a plugin program that does not stop by itself, like some store plugins.
    static string MakeSoftware()
    {
        var exe = Path.Combine(work, @"app\" + software + ".exe");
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
    static readonly StringBuilder bindingErrors = new StringBuilder();
    sealed class Errors : TraceListener
    {
        public override void Write(string text) { }
        public override void WriteLine(string text) { if (bindingErrors.Length < 1500) bindingErrors.AppendLine(text); }
    }

    static void Picture(StoreModel model, string name)
    {
        if (window == null)
        {
            PresentationTraceSources.Refresh();
            PresentationTraceSources.DataBindingSource.Listeners.Add(new Errors());
            PresentationTraceSources.DataBindingSource.Switch.Level = SourceLevels.Error;
            window = Program.MakeWindow(model);
            window.WindowStartupLocation = WindowStartupLocation.Manual; window.Left = -5000; window.Top = 0; window.ShowActivated = false; window.ShowInTaskbar = false;
            window.Show();
        }
        window.DataContext = model;
        window.Dispatcher.Invoke(() => { }, DispatcherPriority.ApplicationIdle);
        var root = (FrameworkElement)window.Content;
        var size = new Size(root.ActualWidth, root.ActualHeight);
        var visual = new DrawingVisual();
        using (var d = visual.RenderOpen())
        {
            d.DrawRectangle(window.Background, null, new Rect(size));
            d.DrawRectangle(new VisualBrush(root) { Stretch = Stretch.None, AlignmentX = AlignmentX.Left, AlignmentY = AlignmentY.Top }, null, new Rect(size));
        }
        var image = new RenderTargetBitmap((int)(size.Width * 1.25), (int)(size.Height * 1.25), 120, 120, PixelFormats.Pbgra32);
        image.Render(visual);
        var png = new PngBitmapEncoder();
        png.Frames.Add(BitmapFrame.Create(image));
        using (var f = File.Create(Path.Combine(work, name + ".png"))) png.Save(f);
    }
    static IEnumerable<T> Visible<T>(DependencyObject from) where T : UIElement
    {
        for (var i = 0; i < VisualTreeHelper.GetChildrenCount(from); i++)
        {
            var c = VisualTreeHelper.GetChild(from, i);
            if (c is T && ((T)c).IsVisible) yield return (T)c;
            foreach (var x in Visible<T>(c)) yield return x;
        }
    }

    static string SettingsFile { get { return Path.Combine(work, @"settings\settings.json"); } }
    static StoreModel New(string source = null, string dir = null)
    {
        var settings = new Settings(SettingsFile);
        settings.PluginsDir = dir ?? plugins;
        return new StoreModel(new Store(settings, source ?? url, new AjazzPlugins.Software("^" + software + "$")));
    }
    static Row Find(StoreModel m, string id) { return m.Rows.First(r => r.Plugin.Id == id); }
    static string All(StoreModel m) { return string.Join("; ", m.Rows.Select(r => r.Name + "=" + (r.Plugin.Installed ?? "-") + (r.Failed ? "(" + r.Line + ")" : ""))); }

    static async Task Plugins()
    {
        var json = new JavaScriptSerializer();
        var m = New(null, Path.Combine(work, @"nothing\plugins"));
        await m.LoadAsync();
        Check(m.Rows.Count() == 10 && m.HasNotice && m.Rows.All(r => !r.Act.CanExecute(null) && !r.TileAct), "without the Ajazz software it says so and installs nothing", m.Notice);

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
        var soundpad = Find(m, "soundpad");
        Check(m.InstalledCount == 0 && !m.HasUpdates && !soundpad.TileAct && soundpad.Line.Contains("Soundpad Integration") && m.Rows.Count(r => r.TileAct) == 9, "an empty PC: all can be installed, except Soundpad without the store plugin", All(m) + " " + soundpad.Line);
        Picture(m, "1-nothing-installed");
        soundpad.Open.Execute(null);
        Picture(m, "2-needs-more");
        m.GoAll.Execute(null);

        // Two old plugins, one with saved files, and the software running.
        InstallOld("mouse-info", "com.clarkyau.mouseinfo-1.3.0.zip", "com.clarkyau.mouseinfo.sdPlugin");
        InstallOld("sensors", "com.clarkyau.sysvitals-1.2.0.zip", "com.clarkyau.sysvitals.sdPlugin");
        var saved = Path.Combine(plugins, @"com.clarkyau.mouseinfo.sdPlugin\data\mice.json");
        Directory.CreateDirectory(Path.GetDirectoryName(saved));
        File.WriteAllText(saved, "mine");
        var store = Path.Combine(plugins, "com.hotspot.soundpad.sdPlugin");
        CopyTree(Path.Combine(repo, @"plugins\soundpad\source\test\fixtures\store-plugin"), store);
        var original = Snapshot(store);
        Process.Start(MakeSoftware());
        Thread.Sleep(1500);
        Check(Starts == 1 && Count("helper") == 1, "(the pretend software and its plugin program run)", Starts + " " + Count("helper"));
        await m.LoadAsync();
        m.GoUpdates.Execute(null);
        Check(m.UpdateAllText == "Update all 2" && m.Shown.Count == 2 && m.Shown.All(r => r.ActText == "Update"), "old versions are on the Updates page", m.UpdateAllText + ", " + m.Shown.Count);
        m.GoAll.Execute(null);
        Picture(m, "3-updates");
        Find(m, "mouse-info").Open.Execute(null);
        Picture(m, "4-one-plugin");
        Check(m.OnAll && m.OnPlugin, "a plugin's page keeps the sidebar where it was");
        Find(m, "mouse-info").Remove.Execute(null);
        Picture(m, "5-remove-question");
        Find(m, "mouse-info").Cancel.Execute(null);
        m.Back.Execute(null);

        var watch = Stopwatch.StartNew();
        m.UpdateAll.Execute(null);
        foreach (var r in m.Rows.Where(r => r.Plugin.Installed == null).ToList()) r.Act.Execute(null);
        while (m.Rows.Count(r => r.WorkText == "Installing") == 0 && m.Busy) await Task.Delay(50);
        Picture(m, "6-working");
        Check(m.Busy && m.Rows.All(r => r.Working || r.Plugin.Installed == r.Plugin.Latest), "the window shows what it is doing");
        await m.Current;
        Check(m.Rows.All(r => !r.Failed && r.Plugin.Installed == r.Plugin.Latest), "two updates and seven installs in one go (" + watch.Elapsed.Seconds + " s)", All(m));
        Check(File.ReadAllText(saved) == "mine", "saved files are kept by an update");
        Thread.Sleep(1500);
        Check(Starts == 2 && Count(software) == 1, "the software was closed and opened once for all ten", Starts + " starts, " + Count(software) + " running");
        Check(Count("helper") == 1, "the plugin program that did not stop was stopped", Count("helper") + " running");
        Check(Directory.GetDirectories(Path.GetTempPath(), "AjazzPluginStore-*").Length == 0, "downloads are cleaned up");
        Picture(m, "7-done");
        m.GoUpdates.Execute(null);
        Check(m.Empty == "Everything is up to date.", "the Updates page is empty then", m.Empty);
        var again = New();
        await again.LoadAsync();
        Check(again.InstalledCount == 10 && !again.HasUpdates, "opened again, it sees all ten", All(again));

        // Remove, with "open the software again" switched off.
        m = again;
        m.Reopen = false;
        foreach (var r in m.Rows.Where(r => r.Plugin.Id != "bambu-monitor").ToList()) { r.Remove.Execute(null); r.RemoveNow.Execute(null); }
        await m.Current;
        var left = Directory.GetDirectories(plugins).Select(Path.GetFileName).OrderBy(n => n, StringComparer.Ordinal).ToList();
        Check(m.Rows.All(r => !r.Failed) && string.Join(" ", left) == "com.clarkyau.bambumonitor.sdPlugin com.hotspot.soundpad.sdPlugin other.sdPlugin", "removing eight leaves the others alone", All(m) + " | " + string.Join(" ", left));
        Check(Snapshot(store) == original, "removing the Soundpad patch gives the store plugin back exactly");
        Thread.Sleep(1500);
        Check(Starts == 2 && Count(software) == 0, "the software stays closed when that is the setting", Starts + " starts");
        m = New();
        await m.LoadAsync();
        Check(!m.Reopen, "that setting is remembered");
        m.Reopen = true;
        Process.Start(Path.Combine(work, @"app\" + software + ".exe"));
        Thread.Sleep(1000);

        // Things that go wrong.
        var truenas = Find(m, "truenas");
        changed[Mine + "plugins/truenas/releases/" + truenas.Plugin.Zip + "-" + truenas.Plugin.Latest + ".zip"] = new byte[1000];
        truenas.Act.Execute(null);
        File.WriteAllText(Path.Combine(store, "manifest.json"), File.ReadAllText(Path.Combine(store, "manifest.json")).Replace("\"SoundpadPlugin.exe\"", "\"SomethingNew.exe\""));
        soundpad = Find(m, "soundpad");
        soundpad.Act.Execute(null);
        // A release that holds another plugin.
        Row moza = Find(m, "moza-r5-work-mode"), mouse = Find(m, "mouse-info");
        changed[Mine + "plugins/moza-r5-work-mode/releases/" + moza.Plugin.Zip + "-" + moza.Plugin.Latest + ".zip"] = File.ReadAllBytes(Path.Combine(repo, @"plugins\mouse-info\releases\" + mouse.Plugin.Zip + "-" + mouse.Plugin.Latest + ".zip"));
        moza.Plugin.Sha256 = mouse.Plugin.Sha256;
        moza.Act.Execute(null);
        await m.Current;
        Check(moza.Failed && moza.Line.Contains("another plugin") && !Directory.Exists(Path.Combine(plugins, mouse.Plugin.Folder)) && !Directory.Exists(Path.Combine(plugins, moza.Plugin.Folder)), "a download that holds another plugin is not installed", moza.Line);
        Check(truenas.Failed && truenas.Line.Contains("damaged") && !Directory.Exists(Path.Combine(plugins, truenas.Plugin.Folder)), "a damaged download is not installed", truenas.Line);
        Check(soundpad.Failed && soundpad.Line.StartsWith("This version of the Soundpad plugin is different"), "when an installer refuses, its reason is shown", soundpad.Line);
        Thread.Sleep(1500);
        Check(Starts == 4 && Count(software) == 1, "the software is opened again after a failure", Starts + " starts");
        Picture(m, "8-problems");
        soundpad.Open.Execute(null);
        Picture(m, "9-problem-page");
        changed.Clear();
        truenas.Act.Execute(null);
        await m.Current;
        Check(!truenas.Failed && truenas.Plugin.Installed == truenas.Plugin.Latest, "Try again works", All(m));

        var list = File.ReadAllText(Path.Combine(repo, @"store\catalog.json"));
        changed[Mine + "store/catalog.json"] = Encoding.UTF8.GetBytes(list.Replace("com.clarkyau.truenas.sdPlugin", "../../outside").Replace("\"storeVersion\": \"" + Store.Version, "\"storeVersion\": \"9.0.0"));
        m = New();
        await m.LoadAsync();
        Check(m.Rows.Count() == 9 && m.Rows.All(r => r.Plugin.Id != "truenas"), "an entry that points outside the plugins folder is ignored");
        Check(m.HasNoticeButton && m.Notice.Contains("9.0.0"), "a newer store is offered", m.Notice);
        changed.Clear();
        m = New("http://localhost:9/");
        await m.LoadAsync();
        Check(!m.Rows.Any() && m.NoticeButton == "Try again", "without internet it says so", m.Notice);
        Picture(m, "10-no-internet");
    }

    static string MouseInfo { get { return Regex.Match(File.ReadAllText(Path.Combine(repo, @"plugins\mouse-info\latest.json")), "\"version\": \"([^\"]+)").Groups[1].Value; } }

    // Another repo with a plugin of its own, and one that pretends to be a newer Mouse Info.
    static void MakeOtherRepo()
    {
        byte[] zip;
        using (var from = ZipFile.OpenRead(Path.Combine(repo, @"plugins\mouse-info\releases\com.clarkyau.mouseinfo-" + MouseInfo + ".zip")))
        using (var bytes = new MemoryStream())
        {
            using (var to = new ZipArchive(bytes, ZipArchiveMode.Create, true))
                foreach (var e in from.Entries.Where(e => e.Length > 0))
                    using (var a = e.Open())
                    using (var b = to.CreateEntry(e.FullName.Replace("com.clarkyau.mouseinfo", "com.someone.hello")).Open())
                    {
                        var data = new MemoryStream();
                        a.CopyTo(data);
                        var latin1 = Encoding.GetEncoding(28591);
                        var text = latin1.GetBytes(latin1.GetString(data.ToArray()).Replace("com.clarkyau.mouseinfo", "com.someone.hello"));
                        b.Write(text, 0, text.Length);
                    }
            zip = bytes.ToArray();
        }
        var sha = BitConverter.ToString(System.Security.Cryptography.SHA256.Create().ComputeHash(zip)).Replace("-", "");
        changed[Other + "store/catalog.json"] = Encoding.UTF8.GetBytes(@"{""plugins"":[
            {""id"":""hello"",""name"":""Hello Key"",""what"":""Says hello"",""folder"":""com.someone.hello.sdPlugin"",""zip"":""com.someone.hello""},
            {""id"":""fake"",""name"":""Better Mouse Info"",""what"":""Not from ClarkyAU"",""folder"":""com.clarkyau.mouseinfo.sdPlugin"",""zip"":""fake""}]}");
        changed[Other + "plugins/hello/latest.json"] = Encoding.UTF8.GetBytes(@"{""version"":""" + MouseInfo + @""",""sha256"":""" + sha + @"""}");
        changed[Other + "plugins/hello/releases/com.someone.hello-" + MouseInfo + ".zip"] = zip;
        changed[Other + "plugins/fake/latest.json"] = Encoding.UTF8.GetBytes(@"{""version"":""99.0.0"",""sha256"":""" + sha + @"""}");
        changed[Other + "store/icons/hello.png"] = File.ReadAllBytes(Path.Combine(repo, @"store\icons\smart-home.png"));
        changed["Someone/Broken/HEAD/store/catalog.json"] = Encoding.UTF8.GetBytes("<html>");
    }

    static async Task Add(StoreModel m, string text) { m.NewRepo = text; await m.AddRepoAsync(); await m.ReposLoad; }

    static async Task Repos()
    {
        var good = new Dictionary<string, string> { { "a/b", "a/b/HEAD/" }, { " https://github.com/a/b.c/ ", "a/b.c/HEAD/" }, { "github.com/a/b.git", "a/b/HEAD/" }, { "http://www.github.com/a/b/tree/dev", "a/b/dev/" }, { "clarkyau/ajazz-plugins", "clarkyau/ajazz-plugins/main/" } };
        var bad = new[] { "", null, "hello", "https://example.com/a/b", "https://github.com/a", "a/../b", "a/..", "../a/b", "a/b/c", "a/b?x=1", "a/b/tree/../../c", "github.com.example.com/a/b" };
        var wrong = good.Where(g => Repo.Parse(g.Key) == null || Repo.Parse(g.Key).Path != g.Value).Select(g => g.Key).Concat(bad.Where(b => Repo.Parse(b) != null)).ToList();
        Check(wrong.Count == 0, "repo names and GitHub addresses are understood, others refused", string.Join(" | ", wrong));

        Directory.CreateDirectory(plugins);
        InstallOld("mouse-info", "com.clarkyau.mouseinfo-1.3.0.zip", "com.clarkyau.mouseinfo.sdPlugin");
        MakeOtherRepo();
        var m = New();
        Check(m.Repos.Count == 1 && m.Repos[0].Repo.Key == "ClarkyAU/Ajazz-Plugins" && m.Repos[0].On, "ClarkyAU/Ajazz-Plugins is the default repo");
        await m.LoadAsync();
        m.RemoveRepo(m.Repos[0].Repo);
        Check(m.Repos.Count == 1 && !m.Repos[0].CanRemove, "the default repo can't be removed");

        await Add(m, "not a repo");
        Check(m.RepoProblem != null && m.RepoProblem.Contains("owner/name") && m.Repos.Count == 1, "adding nonsense explains what to type", m.RepoProblem);
        await Add(m, "https://github.com/clarkyau/ajazz-plugins");
        Check(m.RepoProblem != null && m.RepoProblem.Contains("already") && m.Repos.Count == 1, "the same repo can't be added twice", m.RepoProblem);
        await Add(m, "Someone/Nothing");
        Check(m.RepoProblem != null && m.RepoProblem.Contains("no plugin list") && m.Repos.Count == 1, "a repo without a plugin list is refused", m.RepoProblem);
        m.GoSettings.Execute(null);
        Picture(m, "20-refused");
        await Add(m, "Someone/Broken");
        Check(m.RepoProblem != null && m.RepoProblem.Contains("can't be read") && m.Repos.Count == 1, "a repo with a broken list is refused", m.RepoProblem);

        await Add(m, "https://github.com/Someone/More-Plugins");
        Check(m.Repos.Count == 2 && m.RepoProblem == null && m.NewRepo == "" && m.Rows.Count() == 11 && Find(m, "hello").From == "Someone/More-Plugins", "another repo's plugins are added to the list", m.RepoProblem + " " + All(m));
        Check(Find(m, "mouse-info").Plugin.Latest == MouseInfo && m.Rows.All(r => r.Plugin.Id != "fake") && m.Repos[1].About.StartsWith("1 plugin, 1 left out"), "it can't pass its own plugin off as an update of yours", m.Repos[1].About);
        Picture(m, "21-settings");
        Check(Visible<System.Windows.Shapes.Path>(window).Count(p => p.Data != null && p.ActualWidth > 0) >= 4, "the sidebar has its icons");
        var boxes = Visible<System.Windows.Controls.CheckBox>(window).ToList();
        Check(boxes.Count >= 3 && boxes.All(b => b.IsEnabled), "the repo switches can be used after loading", string.Join(" ", boxes.Select(b => b.IsEnabled)));
        // Screen readers choose a page like this, without a click.
        var visited = new List<string>();
        foreach (var b in Visible<System.Windows.Controls.RadioButton>(window).ToList())
        {
            b.SetCurrentValue(System.Windows.Controls.Primitives.ToggleButton.IsCheckedProperty, true);
            window.Dispatcher.Invoke(() => { }, DispatcherPriority.ApplicationIdle);
            visited.Add(m.Title + Visible<System.Windows.Controls.RadioButton>(window).Count(x => x.IsChecked == true));
        }
        Check(string.Join(" ", visited.OrderBy(v => v, StringComparer.Ordinal)) == "All plugins1 Installed1 Settings1 Updates1", "every page can be reached without a mouse", string.Join(" ", visited));
        m.GoAll.Execute(null);
        Picture(m, "22-two-repos");

        down = Mine;
        m = New();
        await m.LoadAsync();
        Check(m.Rows.Count() == 1 && m.Rows.First().Plugin.Id == "hello" && m.Notice.Contains("ClarkyAU/Ajazz-Plugins"), "also not while your repo can't be reached", All(m) + " " + m.Notice);
        down = "?";
        await m.LoadAsync();
        Check(m.Rows.Count() == 11 && !m.HasNotice, "and it is back when your repo is", All(m));

        Find(m, "hello").Act.Execute(null);
        await m.Current;
        Check(Find(m, "hello").Plugin.Installed == MouseInfo, "a plugin from another repo installs", All(m));
        Find(m, "hello").Remove.Execute(null);
        Find(m, "hello").RemoveNow.Execute(null);
        await m.Current;
        Check(!Directory.Exists(Path.Combine(plugins, "com.someone.hello.sdPlugin")) && Find(m, "mouse-info").Plugin.Installed == "1.3.0", "and can be removed again", All(m));

        m.Repos[1].On = false;
        await m.ReposLoad;
        var next = New();
        await next.LoadAsync();
        Check(m.Rows.Count() == 10 && next.Rows.Count() == 10 && next.Repos.Count == 2 && !next.Repos[1].On, "a repo that is off stays off, and its plugins are gone");
        next.Repos[0].On = false;
        await next.ReposLoad;
        Check(!next.Rows.Any() && next.Empty != null && next.Empty.Contains("off"), "with every repo off it says so", next.Empty);
        next.Repos[0].On = true;
        await next.ReposLoad;
        next.RemoveRepo(next.Repos[1].Repo);
        await next.ReposLoad;
        m = New();
        await m.LoadAsync();
        Check(m.Repos.Count == 1 && m.Rows.Count() == 10, "a removed repo stays removed");

        m.Search = "BATTERY";
        Check(m.Shown.Any(r => r.Plugin.Id == "icue-battery") && m.Shown.Count < 5, "search finds plugins", string.Join(", ", m.Shown.Select(r => r.Name)));
        m.Search = "zzz";
        Check(m.Shown.Count == 0 && m.Empty.Contains("zzz"), "and says when there is nothing", m.Empty);
        m.Back.Execute(null);
        m.GoInstalled.Execute(null);
        Check(m.Search == "" && m.Shown.Count == 1, "the Installed page shows what is installed", m.Shown.Count + "");
        m.GoAll.Execute(null);
        m.BigTiles = true;
        Picture(m, "23-bigger-tiles");
        Check(New().BigTiles, "bigger tiles are remembered");

        // Programs running from the plugins folder get closed, so it can't be just any folder.
        m.SetFolder(@"C:\");
        Check(m.Folder == plugins && m.HasFolderProblem, "a whole drive is refused as plugins folder", m.Folder);
        m.SetFolder(work);
        Check(m.Folder == plugins && m.HasFolderProblem, "so is a folder with other things", m.Folder);
        m.SetFolder(Path.GetDirectoryName(plugins) + "\\");
        await m.ReposLoad;
        Check(m.Folder == plugins && !m.HasFolderProblem && m.Rows.Count() == 10, "the StreamDock folder leads to the plugins folder in it", m.Folder);
        File.WriteAllText(SettingsFile, File.ReadAllText(SettingsFile).Replace(new JavaScriptSerializer().Serialize(plugins), "\"C:\\\\\""));
        Check(File.ReadAllText(SettingsFile).Contains("\"C:\\\\\"") && new Settings(SettingsFile).PluginsDir == null, "also when it is written into the settings file");
        File.WriteAllText(SettingsFile, "{broken");
        m = New();
        await m.LoadAsync();
        Check(m.Repos.Count == 1 && m.Rows.Count() == 10 && m.Reopen, "a broken settings file gives the default settings");
    }

    [STAThread]
    static int Main(string[] args)
    {
        repo = Path.GetFullPath(args[0]);
        work = Path.Combine(Path.GetTempPath(), "AjazzPluginStoreTest");
        if (args.Length == 1)
        {
            if (Directory.Exists(work)) Directory.Delete(work, true);
            var halves = new[] { "plugins", "repos" }.Select(half =>
            {
                var p = Process.Start(new ProcessStartInfo(typeof(StoreTest).Assembly.Location, "\"" + repo.TrimEnd('\\') + "\" " + half) { UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true });
                return new { p, text = p.StandardOutput.ReadToEndAsync(), errors = p.StandardError.ReadToEndAsync() };
            }).ToList();
            foreach (var h in halves) { h.p.WaitForExit(); Console.Write(h.text.Result + h.errors.Result); }
            var ok = halves.All(h => h.p.ExitCode == 0);
            Console.WriteLine(ok ? "All store checks passed" : "Store checks FAILED");
            return ok ? 0 : 1;
        }
        // Each half has its own folders, temp folder and software name, so they can't touch each other.
        work = Path.Combine(work, args[1]);
        software = "Fake Dock " + args[1];
        plugins = Path.Combine(work, @"StreamDock\plugins");
        starts = Path.Combine(work, "starts.txt");
        Directory.CreateDirectory(Path.Combine(work, "temp"));
        Environment.SetEnvironmentVariable("TEMP", Path.Combine(work, "temp"));
        Environment.SetEnvironmentVariable("TMP", Path.Combine(work, "temp"));
        Serve();
        var app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
        app.Startup += async (s, e) =>
        {
            try { await (args[1] == "repos" ? Repos() : Plugins()); }
            catch (Exception x) { failed++; Console.WriteLine("  FAIL " + x); }
            Check(bindingErrors.Length == 0, "everything in the window is connected", bindingErrors.ToString());
            app.Shutdown();
        };
        app.Run();
        foreach (var n in new[] { software, "helper" })
            foreach (var p in Process.GetProcessesByName(n)) try { if (p.MainModule.FileName.StartsWith(work, StringComparison.OrdinalIgnoreCase)) p.Kill(); } catch (Exception) { }
        return failed == 0 ? 0 : 1;
    }
}
