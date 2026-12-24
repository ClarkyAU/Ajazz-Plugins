// The window: one row per plugin, and a queue so the Ajazz software closes and opens only once.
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
            Act = new Command(() => Start(false), () => store.Ready && !Plugin.Blocked);
            Remove = new Command(() => { asking = true; error = done = null; Changed(); });
            Cancel = new Command(() => { asking = false; Changed(); });
            RemoveNow = new Command(() => Start(true));
            Details = new Command(() => StoreModel.Browse(Store.Repo + "/tree/main/plugins/" + Plugin.Id + "#readme"));
        }

        public ICommand Act { get; private set; }
        public ICommand Remove { get; private set; }
        public ICommand Cancel { get; private set; }
        public ICommand RemoveNow { get; private set; }
        public ICommand Details { get; private set; }
        public ImageSource Icon { get; set; }

        public string Name { get { return Plugin.Name; } }
        public string What { get { return Plugin.What; } }
        public bool Working { get { return work != null; } }
        public string WorkText { get { return work; } }
        public bool Moving { get { return work != null && work != Waiting; } }
        public bool Asking { get { return asking && !Working; } }
        public bool IsUpdate { get { return Plugin.UpdateAvailable; } }
        public bool Failed { get { return error != null; } }
        public bool CanRemove { get { return Plugin.Installed != null && !Asking && !Working; } }
        public bool ShowAct { get { return (Plugin.Installed == null || Plugin.UpdateAvailable) && !Asking && !Working; } }
        public string ActText { get { return error != null ? "Try again" : Plugin.Installed == null ? "Install" : "Update"; } }
        public string ActLabel { get { return ActText + " " + Name; } }
        public string RemoveLabel { get { return "Remove " + Name; } }
        public string DetailsLabel { get { return "Keys and settings of " + Name; } }
        public string VersionText
        {
            get
            {
                if (Plugin.Installed == null) return Plugin.Latest;
                if (Plugin.UpdateAvailable) return (Plugin.Installed == "" ? "old version" : Plugin.Installed) + " installed";
                return Plugin.Installed + " installed";
            }
        }
        public string Line
        {
            get
            {
                if (Working) return null;
                if (asking) return "Remove " + Name + " from the Ajazz software?";
                if (error != null) return error;
                if (Plugin.Blocked) return "Needs " + Plugin.NeedsName + " first.";
                if (Plugin.UpdateAvailable) return Plugin.Latest + " is out. " + (Plugin.Notes ?? "").Replace("**", "");
                return done;
            }
        }
        public bool HasLine { get { return !string.IsNullOrEmpty(Line); } }

        public const string Waiting = "Waiting";
        public void Work(string text) { work = text; asking = false; error = done = null; Changed(); }
        public void Finish(string problem, string message) { work = null; error = problem; done = message; Changed(); }
        public void Start(bool remove) { if (!Working) store.Add(this, remove); }
    }

    public sealed class StoreModel : Model
    {
        sealed class Job { public Row Row; public bool Remove; public string Dir; }

        readonly Store store;
        readonly List<Job> queue = new List<Job>();
        string notice, noticeButton, footer = Hint;
        Command noticeAction;
        bool loading;

        const string Hint = "Installing closes the Ajazz software for a few seconds and opens it again. Your keys and settings are kept.";

        public StoreModel(Store store)
        {
            this.store = store;
            Rows = new ObservableCollection<Row>();
            Refresh = new Command(() => { var t = LoadAsync(); }, () => !loading && !Busy);
            UpdateAll = new Command(() => { foreach (var r in Rows.Where(r => r.Plugin.UpdateAvailable && !r.Plugin.Blocked).ToList()) r.Start(false); });
        }

        public ObservableCollection<Row> Rows { get; private set; }
        public ICommand Refresh { get; private set; }
        public ICommand UpdateAll { get; private set; }
        public bool Busy { get; private set; }
        public bool Ready { get { return store.SoftwareFound; } }
        public string Footer { get { return footer; } }
        public string Notice { get { return notice; } }
        public bool HasNotice { get { return notice != null; } }
        public string NoticeButton { get { return noticeButton; } }
        public bool HasNoticeButton { get { return noticeButton != null; } }
        public ICommand NoticeAction { get { return noticeAction; } }

        int Updates { get { return Rows.Count(r => r.Plugin.UpdateAvailable && !r.Plugin.Blocked && !r.Working); } }
        public bool HasUpdates { get { return Updates > 0; } }
        public string UpdateAllText { get { return Updates == 1 ? "Update 1 plugin" : "Update all " + Updates; } }
        public string Summary
        {
            get
            {
                if (loading && Rows.Count == 0) return "Loading the list from GitHub…";
                var n = Rows.Count(r => r.Plugin.Installed != null);
                return Rows.Count == 0 ? "" : Rows.Count + " plugins, " + n + " installed" + (n > 0 && Updates == 0 && !Busy ? ", all up to date" : "");
            }
        }

        public static void Browse(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch (Exception) { } }

        void Say(string text, string button, Action action)
        {
            notice = text; noticeButton = button; noticeAction = action == null ? null : new Command(action);
        }

        public async Task LoadAsync()
        {
            loading = true;
            Say(null, null, null);
            Changed();
            try
            {
                var catalog = await store.LoadAsync();
                Rows.Clear();
                foreach (var p in catalog.Plugins) Rows.Add(new Row(this, p));
                if (!store.SoftwareFound) Say("The Ajazz software isn't set up on this PC. Install it and open it once, then press Refresh.", null, null);
                else if (catalog.StoreVersion != null && Store.Newer(catalog.StoreVersion, Store.Version))
                    Say("Version " + catalog.StoreVersion + " of this store is out. Download it and use it instead of this one.", "Download", () => Browse(Store.Repo + "/raw/main/store/AjazzPluginStore.exe"));
                await Task.WhenAll(Rows.ToList().Select(IconAsync));
            }
            catch (Exception e)
            {
                store.Log("The list did not load: " + e);
                Say("The plugin list on GitHub can't be reached. Check your internet connection.", "Try again", () => { var t = LoadAsync(); });
            }
            loading = false;
            Changed();
        }

        async Task IconAsync(Row row)
        {
            try
            {
                var image = new BitmapImage();
                image.BeginInit();
                image.CacheOption = BitmapCacheOption.OnLoad;
                image.StreamSource = new MemoryStream(await store.IconAsync(row.Plugin));
                image.EndInit();
                image.Freeze();
                row.Icon = image;
                row.Changed();
            }
            catch (Exception e) { store.Log(row.Plugin.Id + ": no picture: " + e.Message); }
        }

        public Task Current = Task.FromResult(0);   // for the tests

        public void Add(Row row, bool remove)
        {
            queue.Add(new Job { Row = row, Remove = remove });
            row.Work(Row.Waiting);
            if (!Busy) Current = WorkAsync();
            Changed();
        }

        async Task WorkAsync()
        {
            Busy = true;
            footer = "Working. Leave this window open until it's done.";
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
                    foreach (var job in group.Where(j => j.Dir != null))
                    {
                        job.Row.Work(job.Remove ? "Removing" : "Installing");
                        string problem = null;
                        try
                        {
                            var j = job;
                            await Task.Run(() => { store.CloseSoftware(); store.Run(j.Row.Plugin, j.Dir, j.Remove); });
                            if (!job.Remove) installed++;
                        }
                        catch (Exception e) { problem = Problem(e); failed++; }
                        job.Row.Finish(problem, problem != null ? null : job.Remove ? "Removed." : "Installed.");
                        Changed();
                    }
                    failed += group.Count(j => j.Dir == null);
                    if (queue.Count == 0) await Task.Run(() => { store.CleanUp(); store.OpenSoftware(); });
                }
            }
            catch (Exception e) { store.Log(e.ToString()); Say("The Ajazz software did not open again. Open it from the Start menu.", null, null); }
            footer = failed > 0 ? "Not everything worked. What went wrong is shown at the plugin." : installed > 0 ? "Done. In the Ajazz software, drag the plugin's keys onto your deck." : Hint;
            Busy = false;
            Changed();
        }

        async Task DownloadAsync(Job job)
        {
            job.Row.Work("Downloading");
            string problem = null;
            try { job.Dir = await store.DownloadAsync(job.Row.Plugin); job.Row.Work(Row.Waiting); }
            catch (Exception e) { problem = Problem(e); }
            if (problem != null) job.Row.Finish(problem, null);
        }

        string Problem(Exception e)
        {
            store.Log(e.ToString());
            return e is StoreException ? e.Message : "That did not work: " + e.Message;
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
            window.MaxHeight = Math.Max(window.MinHeight, SystemParameters.WorkArea.Height);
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
