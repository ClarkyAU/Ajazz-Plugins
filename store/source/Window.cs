// The window: pages with a tile per plugin, settings, and a queue so the Ajazz software closes and opens only once.
using System;
using System.Collections.Generic;
using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using AjazzPlugins;

[assembly: AssemblyTitle("Ajazz Plugin Store")]
[assembly: AssemblyProduct("Ajazz Plugin Store")]
[assembly: AssemblyCompany("clarkyau")]
[assembly: AssemblyVersion(AjazzPluginStore.Store.Version + ".0")]
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.8", FrameworkDisplayName = ".NET Framework 4.8")]

namespace AjazzPluginStore
{
    public sealed class Command : ICommand
    {
        readonly Action run;
        readonly Func<bool> can;
        public Command(Action run, Func<bool> can = null) { this.run = run; this.can = can; }
        public bool CanExecute(object parameter) { return can == null || can(); }
        public void Execute(object parameter) { run(); }
        public event EventHandler CanExecuteChanged { add { CommandManager.RequerySuggested += value; } remove { CommandManager.RequerySuggested -= value; } }
    }

    public abstract class Model : INotifyPropertyChanged
    {
        public event PropertyChangedEventHandler PropertyChanged;
        // An empty name means everything may have changed.
        public void Changed()
        {
            if (PropertyChanged != null) PropertyChanged(this, new PropertyChangedEventArgs(""));
            CommandManager.InvalidateRequerySuggested();
        }
    }

    public sealed class Row : Model
    {
        public readonly Plugin Plugin;
        readonly StoreModel store;
        string work, error, done;
        bool asking;

        public Row(StoreModel store, Plugin plugin)
        {
            this.store = store;
            Plugin = plugin;
            Banner = StoreModel.Shade(Color.FromRgb(90, 100, 120));
            Act = new Command(() => Start(false), () => store.Ready && !Plugin.Blocked);
            Remove = new Command(() => { asking = true; error = done = null; Changed(); });
            Cancel = new Command(() => { asking = false; Changed(); });
            RemoveNow = new Command(() => Start(true));
            Open = new Command(() => store.Show(this));
            Details = new Command(() => StoreModel.Browse(Plugin.Repo.Web + "/tree/" + (Plugin.Repo.Branch ?? "HEAD") + "/plugins/" + Plugin.Id + "#readme"));
        }

        public ICommand Act { get; private set; }
        public ICommand Remove { get; private set; }
        public ICommand Cancel { get; private set; }
        public ICommand RemoveNow { get; private set; }
        public ICommand Open { get; private set; }
        public ICommand Details { get; private set; }
        public ImageSource Icon { get; set; }
        public Brush Banner { get; set; }

        public string Name { get { return Plugin.Name; } }
        public string What { get { return Plugin.What; } }
        public string From { get { return Plugin.Repo.Key; } }
        public bool Installed { get { return Plugin.Installed != null; } }
        public bool Working { get { return work != null; } }
        public string WorkText { get { return work; } }
        public bool Moving { get { return work != null && work != Waiting; } }
        public bool Asking { get { return asking && !Working; } }
        public bool IsUpdate { get { return Plugin.UpdateAvailable; } }
        public bool IsDone { get { return Installed && !IsUpdate && !Failed && !Working; } }
        public bool Failed { get { return error != null; } }
        public bool CanRemove { get { return Installed && !Asking && !Working; } }
        public bool ShowAct { get { return (!Installed || IsUpdate) && !Asking && !Working; } }
        public bool TileAct { get { return (!Installed || IsUpdate) && !Working && !Plugin.Blocked && store.Ready; } }
        public string ActText { get { return Failed ? "Try again" : Installed ? "Update" : "Install"; } }
        public string ActLabel { get { return ActText + " " + Name; } }
        public string RemoveLabel { get { return "Remove " + Name; } }
        public string TileLabel { get { return Name + ", " + TileText; } }
        public string TileText
        {
            get
            {
                if (Working) return work;
                if (Failed) return "Didn't work";
                if (Plugin.Blocked) return "Needs more";
                return Plugin.Latest ?? Plugin.Installed ?? "";
            }
        }
        public string VersionText
        {
            get
            {
                if (!Installed) return Plugin.Latest == null ? "Not available right now" : "Version " + Plugin.Latest;
                if (IsUpdate) return (Plugin.Installed == "" ? "An old version is" : "Version " + Plugin.Installed + " is") + " installed, " + Plugin.Latest + " is out";
                return "Version " + Plugin.Installed + " installed";
            }
        }
        public string Line
        {
            get
            {
                if (Working) return null;
                if (asking) return "Remove " + Name + " from the Ajazz software?";
                if (Failed) return error;
                if (Plugin.Blocked) return "Needs " + (Plugin.NeedsName ?? Plugin.NeedsFolder) + " first.";
                return done;
            }
        }
        public bool HasLine { get { return !string.IsNullOrEmpty(Line); } }
        public string NotesTitle { get { return "New in " + Plugin.Latest; } }
        public string Notes { get { return (Plugin.Notes ?? "").Replace("**", ""); } }
        public bool HasNotes { get { return Notes != "" && Plugin.Latest != null; } }

        public bool Matches(string search) { return new[] { Name, What, From }.Any(t => t != null && t.IndexOf(search, StringComparison.CurrentCultureIgnoreCase) >= 0); }

        public const string Waiting = "Waiting";
        public void Work(string text) { work = text; asking = false; error = done = null; Changed(); }
        public void Finish(string problem, string message) { work = null; error = problem; done = message; Changed(); }
        public void Start(bool remove) { if (!Working) store.Add(this, remove); }
    }

    // A repo on the settings page.
    public sealed class RepoRow : Model
    {
        public readonly Repo Repo;
        readonly StoreModel store;
        public RepoRow(StoreModel store, Repo repo)
        {
            this.store = store;
            Repo = repo;
            Remove = new Command(() => store.RemoveRepo(repo), () => !store.Locked);
            Web = new Command(() => StoreModel.Browse(repo.Web));
        }
        public ICommand Remove { get; private set; }
        public ICommand Web { get; private set; }
        public string Name { get { return Repo.Key + (Repo.Branch == null ? "" : " (" + Repo.Branch + ")"); } }
        public string RemoveLabel { get { return "Remove " + Repo.Key; } }
        public bool CanRemove { get { return !Repo.IsDefault; } }
        public bool CanSwitch { get { return !store.Locked; } }
        public bool Failed { get { return Repo.On && Repo.Error != null; } }
        public bool On { get { return Repo.On; } set { if (Repo.On != value) { Repo.On = value; store.ReposChanged(); } } }
        public string About
        {
            get
            {
                var text = !Repo.On ? "Off" : Repo.Error ?? Repo.Count + (Repo.Count == 1 ? " plugin" : " plugins") + (Repo.Skipped == 0 ? "" : ", " + Repo.Skipped + " left out because a repo above has the same");
                return (Repo.IsDefault ? "Default. " : "") + text;
            }
        }
    }

    public enum Page { All, Installed, Updates, Settings, Plugin }

    public sealed class StoreModel : Model
    {
        sealed class Job { public Row Row; public bool Remove; public Package Package; }

        readonly Store store;
        readonly List<Job> queue = new List<Job>();
        readonly List<Row> rows = new List<Row>();
        List<Row> shown = new List<Row>();
        string notice, noticeButton, footer = "", search = "", newRepo = "", repoProblem, folderProblem;
        Command noticeAction;
        bool loading, adding;
        Page page = Page.All, back = Page.All;
        Row selected;

        public StoreModel(Store store)
        {
            this.store = store;
            Repos = new ObservableCollection<RepoRow>();
            Refresh = new Command(() => { var t = LoadAsync(); }, () => !Locked);
            UpdateAll = new Command(() => { foreach (var r in rows.Where(CanUpdate).ToList()) r.Start(false); });
            GoAll = new Command(() => Go(Page.All));
            GoInstalled = new Command(() => Go(Page.Installed));
            GoUpdates = new Command(() => Go(Page.Updates));
            GoSettings = new Command(() => Go(Page.Settings));
            Back = new Command(() => { if (page == Page.Plugin) Go(back); else if (search != "") Search = ""; });
            AddRepo = new Command(() => { var t = AddRepoAsync(); }, () => !Locked && !adding && newRepo.Trim() != "");
            ChooseFolder = new Command(() =>
            {
                using (var d = new System.Windows.Forms.FolderBrowserDialog { Description = "Choose the Ajazz software's plugins folder", SelectedPath = store.PluginsDir, ShowNewFolderButton = false })
                    if (d.ShowDialog() == System.Windows.Forms.DialogResult.OK) SetFolder(d.SelectedPath);
            }, () => !Locked);
            ResetFolder = new Command(() => SetFolder(null), () => !Locked);
            ShowLog = new Command(() => Browse(store.LogFile), () => File.Exists(store.LogFile));
            ShowHome = new Command(() => Browse(Store.Home));
            MakeRepoRows();
        }

        // ---- pages ----

        public ICommand GoAll { get; private set; }
        public ICommand GoInstalled { get; private set; }
        public ICommand GoUpdates { get; private set; }
        public ICommand GoSettings { get; private set; }
        public ICommand Back { get; private set; }
        // The sidebar keeps showing where a plugin was opened from.
        Page Section { get { return page == Page.Plugin ? back : page; } }
        public bool OnAll { get { return Section == Page.All; } set { if (value && Section != Page.All) Go(Page.All); } }
        public bool OnInstalled { get { return Section == Page.Installed; } set { if (value && Section != Page.Installed) Go(Page.Installed); } }
        public bool OnUpdates { get { return Section == Page.Updates; } set { if (value && Section != Page.Updates) Go(Page.Updates); } }
        public bool OnSettings { get { return page == Page.Settings; } set { if (value && page != Page.Settings) Go(Page.Settings); } }
        public bool OnPlugin { get { return page == Page.Plugin; } }
        public bool OnTiles { get { return page <= Page.Updates; } }
        public Row Selected { get { return selected; } }

        public void Go(Page to) { page = to; if (to != Page.Plugin) selected = null; Update(); }
        public void Show(Row row) { if (page != Page.Plugin) back = page; selected = row; page = Page.Plugin; Update(); }

        public IEnumerable<Row> Rows { get { return rows; } }
        public List<Row> Shown { get { return shown; } }
        public string Search { get { return search; } set { search = value ?? ""; Update(); } }
        public string Title { get { return page == Page.Settings ? "Settings" : page == Page.Installed ? "Installed" : page == Page.Updates ? "Updates" : "All plugins"; } }
        public string Empty
        {
            get
            {
                if (!OnTiles || shown.Count > 0) return null;
                if (loading) return "Loading from GitHub\u2026";
                if (search.Trim() != "") return "Nothing found for \u201c" + search.Trim() + "\u201d.";
                if (rows.Count == 0) return store.Settings.Repos.Any(r => r.On) ? null : "Every repo is off. Turn one on in Settings.";
                return page == Page.Updates ? "Everything is up to date." : "Nothing is installed yet.";
            }
        }
        public bool IsEmpty { get { return Empty != null; } }

        // The tiles stay as they are while the same plugins are shown.
        void Update()
        {
            var text = search.Trim();
            var now = rows.Where(r => (page != Page.Installed || r.Installed) && (page != Page.Updates || r.IsUpdate || (r.Working && shown.Contains(r))) && (text == "" || r.Matches(text))).ToList();
            if (OnTiles && !now.SequenceEqual(shown)) shown = now;
            Changed();
            foreach (var r in Repos) r.Changed();
        }

        // ---- the list ----

        public ICommand Refresh { get; private set; }
        public ICommand UpdateAll { get; private set; }
        public bool Busy { get; private set; }
        public bool Locked { get { return Busy || loading; } }
        public bool Ready { get { return store.SoftwareFound; } }
        public string Footer { get { return footer; } }
        public bool HasFooter { get { return footer != ""; } }
        public string Notice { get { return notice; } }
        public bool HasNotice { get { return notice != null; } }
        public string NoticeButton { get { return noticeButton; } }
        public bool HasNoticeButton { get { return noticeButton != null; } }
        public ICommand NoticeAction { get { return noticeAction; } }

        static bool CanUpdate(Row r) { return r.IsUpdate && !r.Plugin.Blocked && !r.Working; }
        public int Updates { get { return rows.Count(CanUpdate); } }
        public bool HasUpdates { get { return Updates > 0; } }
        public bool ShowUpdateAll { get { return HasUpdates && OnTiles; } }
        public string UpdateAllText { get { return Updates == 1 ? "Update 1 plugin" : "Update all " + Updates; } }
        public int InstalledCount { get { return rows.Count(r => r.Installed); } }

        public static void Browse(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch (Exception) { } }

        void Say(string text, string button, Action action)
        {
            notice = text; noticeButton = button; noticeAction = action == null ? null : new Command(action);
        }

        public async Task LoadAsync()
        {
            loading = true;
            Say(null, null, null);
            Update();
            try
            {
                var catalog = await store.LoadAsync();
                var open = selected == null ? null : selected.Plugin.Folder;
                rows.Clear();
                foreach (var p in catalog.Plugins) rows.Add(new Row(this, p));
                selected = rows.FirstOrDefault(r => r.Plugin.Folder == open);
                if (selected == null && page == Page.Plugin) page = back;
                var bad = store.Settings.Repos.Where(r => r.On && r.Error != null).ToList();
                if (!store.SoftwareFound) Say("The Ajazz software isn't set up on this PC. Install it and open it once, then press Refresh.", null, null);
                else if (bad.Count > 0 && bad.Count == store.Settings.Repos.Count(r => r.On)) Say("The plugin list on GitHub can't be reached. Check your internet connection.", "Try again", () => { var t = LoadAsync(); });
                else if (bad.Count > 0) Say("Not every repo could be read: " + string.Join(", ", bad.Select(r => r.Key)) + ".", "Settings", () => Go(Page.Settings));
                else if (catalog.StoreVersion != null && Store.Newer(catalog.StoreVersion, Store.Version))
                    Say("Version " + catalog.StoreVersion + " of this store is out. Download it and use it instead of this one.", "Download", () => Browse(Store.Home + "/raw/main/store/AjazzPluginStore.exe"));
                MakeRepoRows();
                Update();
                await Task.WhenAll(rows.ToList().Select(IconAsync));
            }
            catch (Exception e)
            {
                store.Log("The list did not load: " + e);
                Say("The list did not load: " + e.Message, "Try again", () => { var t = LoadAsync(); });
            }
            loading = false;
            Update();
        }

        async Task IconAsync(Row row)
        {
            try
            {
                var image = new BitmapImage();
                image.BeginInit();
                image.CacheOption = BitmapCacheOption.OnLoad;
                image.DecodePixelWidth = 144;
                image.StreamSource = new MemoryStream(await store.IconAsync(row.Plugin));
                image.EndInit();
                image.Freeze();
                row.Icon = image;
                row.Banner = Shade(MainColor(image));
                row.Changed();
            }
            catch (Exception e) { store.Log(row.Plugin.Id + ": no picture: " + e.Message); }
        }

        // The tile's colour comes from its picture: the average of the colourful parts.
        static Color MainColor(BitmapSource image)
        {
            var b = new FormatConvertedBitmap(image, PixelFormats.Bgra32, null, 0);
            var data = new byte[b.PixelWidth * b.PixelHeight * 4];
            b.CopyPixels(data, b.PixelWidth * 4, 0);
            double red = 0, green = 0, blue = 0, all = 0.001;
            for (var i = 0; i < data.Length; i += 4)
            {
                int max = Math.Max(data[i], Math.Max(data[i + 1], data[i + 2])), min = Math.Min(data[i], Math.Min(data[i + 1], data[i + 2]));
                if (max < 110) continue;
                var weight = (max - min + 4) * data[i + 3] / 255.0;
                blue += data[i] * weight; green += data[i + 1] * weight; red += data[i + 2] * weight; all += weight;
            }
            return all < 1 ? Color.FromRgb(90, 100, 120) : Color.FromRgb((byte)(red / all), (byte)(green / all), (byte)(blue / all));
        }

        public static Brush Shade(Color c)
        {
            Func<double, Color> mix = k => Color.FromRgb((byte)(c.R * k + 24 * (1 - k)), (byte)(c.G * k + 27 * (1 - k)), (byte)(c.B * k + 34 * (1 - k)));
            var brush = new LinearGradientBrush(mix(0.55), mix(0.22), 60);
            brush.Freeze();
            return brush;
        }

        // ---- settings ----

        public ObservableCollection<RepoRow> Repos { get; private set; }
        public ICommand AddRepo { get; private set; }
        public ICommand ChooseFolder { get; private set; }
        public ICommand ResetFolder { get; private set; }
        public ICommand ShowLog { get; private set; }
        public ICommand ShowHome { get; private set; }
        public string NewRepo { get { return newRepo; } set { newRepo = value ?? ""; repoProblem = null; Changed(); } }
        public string RepoProblem { get { return repoProblem; } }
        public bool HasRepoProblem { get { return repoProblem != null; } }
        public string AddText { get { return adding ? "Checking\u2026" : "Add"; } }
        public string Folder { get { return store.PluginsDir; } }
        public string FolderProblem { get { return folderProblem; } }
        public bool HasFolderProblem { get { return folderProblem != null; } }
        public bool OwnFolder { get { return store.Settings.PluginsDir != null; } }
        public bool Reopen { get { return store.Settings.Reopen; } set { store.Settings.Reopen = value; Save(); } }
        public bool BigTiles { get { return store.Settings.BigTiles; } set { store.Settings.BigTiles = value; Save(); } }
        public double TileWidth { get { return BigTiles ? 200 : 152; } }
        public double BannerHeight { get { return BigTiles ? 112 : 76; } }
        public double TileIcon { get { return BigTiles ? 64 : 44; } }
        public string About { get { return "Ajazz Plugin Store " + Store.Version; } }

        void Save()
        {
            try { store.Settings.Save(); } catch (Exception e) { store.Log("Settings not saved: " + e.Message); Say("Your settings could not be saved: " + e.Message, null, null); }
            Changed();
        }

        void MakeRepoRows()
        {
            Repos.Clear();
            foreach (var r in store.Settings.Repos) Repos.Add(new RepoRow(this, r));
        }

        public Task ReposLoad = Task.FromResult(0);   // for the tests
        public void ReposChanged() { Save(); MakeRepoRows(); ReposLoad = LoadAsync(); }
        public void RemoveRepo(Repo repo) { if (repo.IsDefault) return; store.Settings.Repos.Remove(repo); ReposChanged(); }

        public async Task AddRepoAsync()
        {
            var repo = Repo.Parse(newRepo);
            if (repo == null) repoProblem = "That isn't a GitHub repo. Use owner/name or its address on github.com.";
            else if (store.Settings.Repos.Any(r => r.Same(repo.Key))) repoProblem = "That repo is in the list already.";
            if (repoProblem != null) { Changed(); return; }
            adding = true;
            Changed();
            try { await store.TryAsync(repo); }
            catch (Exception e) { store.Log(repo.Key + ": " + e); repoProblem = e is PluginException ? e.Message : "GitHub can't be reached. Check your internet connection."; }
            adding = false;
            if (repoProblem != null) { Changed(); return; }
            newRepo = "";
            store.Settings.Repos.Add(repo);
            ReposChanged();
        }

        public void SetFolder(string path)
        {
            folderProblem = null;
            if (path != null && (path = Settings.PluginsFolder(path)) == null)
            {
                folderProblem = "That isn't the Ajazz software's plugins folder. It is called \u201cplugins\u201d.";
                Changed();
                return;
            }
            store.Settings.PluginsDir = path == null || path.TrimEnd('\\').Equals(Settings.DefaultPluginsDir, StringComparison.OrdinalIgnoreCase) ? null : path;
            ReposChanged();
        }

        // ---- the work ----

        public Task Current = Task.FromResult(0);   // for the tests

        public void Add(Row row, bool remove)
        {
            queue.Add(new Job { Row = row, Remove = remove });
            row.Work(Row.Waiting);
            if (!Busy) Current = WorkAsync();
            Update();
        }

        async Task WorkAsync()
        {
            Busy = true;
            footer = "Working. The Ajazz software closes while plugins are installed.";
            int installed = 0, failed = 0;
            await Task.Yield();   // so that "Update all" starts as one group
            try
            {
                while (queue.Count > 0)
                {
                    // Download everything that waits first: the software is closed only for the installing itself.
                    var group = queue.ToList();
                    queue.Clear();
                    await Task.WhenAll(group.Select(DownloadAsync));
                    foreach (var job in group.Where(j => j.Package != null))
                    {
                        job.Row.Work(job.Remove ? "Removing" : "Installing");
                        string problem = null;
                        try
                        {
                            var j = job;
                            await Task.Run(() => { store.Run(j.Row.Plugin, j.Package, j.Remove); });
                            if (!job.Remove) installed++;
                        }
                        catch (Exception e) { problem = Problem(e); failed++; }
                        job.Row.Finish(problem, problem != null ? null : job.Remove ? "Removed." : "Installed.");
                        Update();
                    }
                    failed += group.Count(j => j.Package == null);
                    if (queue.Count == 0) await Task.Run(() => { store.CleanUp(); store.OpenSoftware(); });
                }
            }
            catch (Exception e) { store.Log(e.ToString()); Say("The Ajazz software did not open again. Open it from the Start menu.", null, null); }
            footer = failed > 0 ? "Not everything worked. Click the plugin to see why." : installed > 0 ? "Done. In the Ajazz software, drag the plugin's keys onto your deck." : "";
            Busy = false;
            Update();
        }

        async Task DownloadAsync(Job job)
        {
            job.Row.Work("Downloading");
            string problem = null;
            try { job.Package = await store.DownloadAsync(job.Row.Plugin); job.Row.Work(Row.Waiting); }
            catch (Exception e) { problem = Problem(e); }
            if (problem != null) job.Row.Finish(problem, null);
        }

        string Problem(Exception e)
        {
            store.Log(e.ToString());
            return e is PluginException ? e.Message : "That did not work: " + e.Message;
        }
    }

    public static class Program
    {
        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);

        public static Window MakeWindow(StoreModel model)
        {
            Window window;
            using (var xaml = typeof(Program).Assembly.GetManifestResourceStream("Window.xaml")) window = (Window)XamlReader.Load(xaml);
            using (var icon = typeof(Program).Assembly.GetManifestResourceStream("app.ico")) window.Icon = BitmapFrame.Create(icon, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            window.DataContext = model;
            window.SourceInitialized += (s, e) => { var dark = 1; try { DwmSetWindowAttribute(new WindowInteropHelper(window).Handle, 20, ref dark, 4); } catch (Exception) { } };
            window.Closing += (s, e) => { e.Cancel = model.Busy; };   // the Ajazz software is closed right now
            window.Height = Math.Max(window.MinHeight, Math.Min(window.Height, SystemParameters.WorkArea.Height));
            return window;
        }

        [STAThread]
        public static void Main()
        {
            bool first;
            using (var one = new Mutex(true, "AjazzPluginStore", out first))
            {
                if (!first)
                {
                    foreach (var p in Process.GetProcessesByName(Process.GetCurrentProcess().ProcessName))
                        if (p.MainWindowHandle != IntPtr.Zero) { ShowWindow(p.MainWindowHandle, 9); SetForegroundWindow(p.MainWindowHandle); }
                    return;
                }
                var model = new StoreModel(new Store());
                var window = MakeWindow(model);
                window.Loaded += (s, e) => { var t = model.LoadAsync(); };
                new Application().Run(window);
            }
        }
    }
}
