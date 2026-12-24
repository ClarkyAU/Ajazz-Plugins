// Ajazz Plugin Store: reads the plugin list from GitHub, and installs, updates and removes plugins.
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Management;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

namespace AjazzPluginStore
{
    // A problem that is shown to the user as it is.
    public sealed class StoreException : Exception
    {
        public StoreException(string message) : base(message) { }
    }

    public sealed class Plugin
    {
        // From catalog.json
        public string Id, Name, What, Folder, VersionFile, InstalledFile, Zip, NeedsFolder, NeedsName;
        // From the plugin's latest.json
        public string Latest, Sha256, Notes;
        // From this PC: null when it is not installed, "" when it is but has no version
        public string Installed;
        public bool Blocked;     // what it needs is missing

        public bool UpdateAvailable { get { return Installed != null && Latest != null && Store.Newer(Latest, Installed); } }
    }

    public sealed class Catalog
    {
        public List<Plugin> Plugins = new List<Plugin>();
        public string StoreVersion;
    }

    public sealed class Store
    {
        public const string Version = "1.0.0";
        public const string Repo = "https://github.com/ClarkyAU/Ajazz-Plugins";
        public const string Source = "https://raw.githubusercontent.com/ClarkyAU/Ajazz-Plugins/main/";

        static readonly Regex SafeName = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]*$");
        static readonly Regex SafePath = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$");
        static readonly Regex VersionNumber = new Regex(@"^\d+(\.\d+){1,3}$");

        readonly string source, pluginsDir, tempDir, logFile;
        readonly Regex softwareName;
        readonly HttpClient http;
        string softwareExe;      // set while the store has the Ajazz software closed

        public Store() : this(Source, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"HotSpot\StreamDock\plugins"), "^Stream ?Dock( |$)") { }

        // Tests use their own source, plugins folder and software name.
        public Store(string source, string pluginsDir, string softwareName)
        {
            this.source = source;
            this.pluginsDir = pluginsDir.TrimEnd('\\');
            this.softwareName = new Regex(softwareName, RegexOptions.IgnoreCase);
            tempDir = Path.Combine(Path.GetTempPath(), "AjazzPluginStore-" + Path.GetRandomFileName().Substring(0, 6));
            logFile = Path.Combine(Path.GetTempPath(), "AjazzPluginStore.log");
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            http = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
            http.DefaultRequestHeaders.Add("User-Agent", "AjazzPluginStore/" + Version);
            try { File.Delete(logFile); } catch (Exception) { }
        }

        public string LogFile { get { return logFile; } }

        public void Log(string text)
        {
            try { File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + text + Environment.NewLine); } catch (Exception) { }
        }

        // The software makes this folder the first time it runs.
        public bool SoftwareFound { get { return Directory.Exists(Path.GetDirectoryName(pluginsDir)); } }

        // ---- the list ----

        public async Task<Catalog> LoadAsync()
        {
            var data = Parse(await TextAsync("store/catalog.json"));
            var catalog = new Catalog { StoreVersion = Text(data, "storeVersion") };
            foreach (var item in ((System.Collections.IEnumerable)data["plugins"]).Cast<Dictionary<string, object>>())
            {
                var p = new Plugin
                {
                    Id = Text(item, "id"), Name = Text(item, "name"), What = Text(item, "what"), Folder = Text(item, "folder"), Zip = Text(item, "zip"),
                    VersionFile = Text(item, "versionFile") ?? "manifest.json", InstalledFile = Text(item, "installedFile"),
                    NeedsFolder = Text(item, "needsFolder"), NeedsName = Text(item, "needsName")
                };
                if (p.InstalledFile == null) p.InstalledFile = p.VersionFile;
                // These become file paths, so nothing may point outside the plugins folder.
                if (p.Name == null || !Safe(SafeName, p.Id, p.Folder, p.Zip) || !Safe(SafePath, p.VersionFile, p.InstalledFile) || (p.NeedsFolder != null && !Safe(SafeName, p.NeedsFolder)))
                {
                    Log("Skipped an entry of the list that is not valid: " + p.Id);
                    continue;
                }
                catalog.Plugins.Add(p);
            }
            await Task.WhenAll(catalog.Plugins.Select(LatestAsync));
            foreach (var p in catalog.Plugins) Look(p);
            return catalog;
        }

        async Task LatestAsync(Plugin p)
        {
            try
            {
                var data = Parse(await TextAsync("plugins/" + p.Id + "/latest.json"));
                string version = Text(data, "version"), sha = Text(data, "sha256");
                if (version == null || !VersionNumber.IsMatch(version) || sha == null || !Regex.IsMatch(sha, "^[0-9a-fA-F]{64}$")) throw new StoreException("latest.json is not valid");
                p.Latest = version; p.Sha256 = sha; p.Notes = Text(data, "notes");
            }
            catch (Exception e) { Log(p.Id + ": no version from GitHub: " + e.Message); }
        }

        public async Task<byte[]> IconAsync(Plugin p) { return await http.GetByteArrayAsync(source + "store/icons/" + p.Id + ".png"); }

        // What is on this PC now.
        public void Look(Plugin p)
        {
            p.Blocked = p.NeedsFolder != null && !File.Exists(Path.Combine(pluginsDir, p.NeedsFolder, "manifest.json"));
            var dir = Path.Combine(pluginsDir, p.Folder);
            p.Installed = null;
            if (!File.Exists(Path.Combine(dir, p.InstalledFile.Replace('/', '\\')))) return;
            p.Installed = "";
            try { p.Installed = Text(Parse(File.ReadAllText(Path.Combine(dir, p.VersionFile.Replace('/', '\\')))), "Version") ?? ""; }
            catch (Exception) { }   // an old copy without a version: offer the update
        }

        public static bool Newer(string a, string b)
        {
            Version x, y;
            if (!System.Version.TryParse(a, out x)) return false;
            if (!System.Version.TryParse(b, out y)) return true;
            return x > y;
        }

        // ---- install, update and remove ----

        // Downloads the newest version, checks it, and unpacks it. Returns the folder with its installer.
        public async Task<string> DownloadAsync(Plugin p)
        {
            if (p.Latest == null) throw new StoreException("GitHub has no version of this plugin right now. Try again later.");
            var name = p.Zip + "-" + p.Latest + ".zip";
            byte[] zip;
            try { zip = await http.GetByteArrayAsync(source + "plugins/" + p.Id + "/releases/" + name); }
            catch (Exception e) { Log(name + ": " + e); throw new StoreException("The download did not work. Check your internet connection and try again."); }
            string sha;
            using (var algorithm = SHA256.Create()) sha = BitConverter.ToString(algorithm.ComputeHash(zip)).Replace("-", "");
            if (!sha.Equals(p.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                Log(name + ": checksum " + sha + ", expected " + p.Sha256);
                throw new StoreException("The download was damaged, so it was not installed. Try again in 5 minutes.");
            }
            return await Task.Run(() =>
            {
                var dir = Path.Combine(tempDir, Path.GetRandomFileName().Substring(0, 6));
                using (var archive = new ZipArchive(new MemoryStream(zip))) archive.ExtractToDirectory(dir);
                // Some zips have everything in one folder.
                if (!File.Exists(Path.Combine(dir, "install.bat")))
                {
                    var inner = Directory.GetDirectories(dir);
                    if (inner.Length == 1) dir = inner[0];
                }
                if (!File.Exists(Path.Combine(dir, "install.bat"))) throw new StoreException("This download has no installer.");
                return dir;
            });
        }

        // Runs what the plugin's install.bat or uninstall.bat runs, without a window, and leaves the software to the store.
        public void Run(Plugin p, string dir, bool remove)
        {
            var bat = Path.Combine(dir, remove ? "uninstall.bat" : "install.bat");
            var line = File.Exists(bat) ? Regex.Match(File.ReadAllText(bat), "-File\\s+\"%~dp0([A-Za-z0-9._-]+\\.ps1)\"([^\\r\\n&|<>]*)") : Match.Empty;
            if (!line.Success) throw new StoreException("This version cannot be " + (remove ? "removed" : "installed") + " by the store. Use the .bat file from its zip.");
            var start = new ProcessStartInfo
            {
                FileName = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe"),
                Arguments = "-NoProfile -ExecutionPolicy Bypass -File \"" + Path.Combine(dir, line.Groups[1].Value) + "\" " + line.Groups[2].Value.Trim() + " -PluginsDir \"" + pluginsDir + "\" -NoRestart",
                WorkingDirectory = dir, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            var output = new StringBuilder();
            int code;
            using (var process = new Process { StartInfo = start })
            {
                DataReceivedEventHandler add = (s, e) => { if (e.Data != null) lock (output) output.AppendLine(e.Data); };
                process.OutputDataReceived += add;
                process.ErrorDataReceived += add;
                process.Start();
                process.StandardInput.Close();   // nobody can answer a question
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                if (!process.WaitForExit(180000))
                {
                    try { process.Kill(); } catch (Exception) { }
                    throw new StoreException("The installer took too long and was stopped.");
                }
                process.WaitForExit();   // the last output
                code = process.ExitCode;
            }
            string text;
            lock (output) text = output.ToString();
            Log(p.Id + (remove ? " remove" : " install " + p.Latest) + ", exit code " + code + Environment.NewLine + text);
            Look(p);
            if (code != 0)
            {
                var last = text.Split('\n').Select(l => l.Trim()).LastOrDefault(l => l.Length > 0);
                if (last != null && last.StartsWith("Problem: ")) last = last.Substring(9);
                throw new StoreException(last ?? "The installer stopped with code " + code + ".");
            }
            if (remove ? p.Installed != null : p.Installed != p.Latest) throw new StoreException("The installer finished, but the plugin " + (remove ? "is still there." : "is not there."));
        }

        public void CleanUp()
        {
            for (var i = 0; i < 5 && Directory.Exists(tempDir); i++)
            {
                try { Directory.Delete(tempDir, true); } catch (Exception) { Thread.Sleep(300); }
            }
        }

        // ---- the Ajazz software ----

        sealed class Running { public int Id; public string Name, Exe, Line; }

        static List<Running> Processes()
        {
            var list = new List<Running>();
            using (var search = new ManagementObjectSearcher("SELECT ProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process"))
            using (var results = search.Get())
                foreach (ManagementObject o in results)
                    using (o) list.Add(new Running { Id = Convert.ToInt32(o["ProcessId"]), Name = (string)o["Name"] ?? "", Exe = (string)o["ExecutablePath"] ?? "", Line = (string)o["CommandLine"] ?? "" });
            return list;
        }

        List<Running> Software(List<Running> all) { return all.Where(p => p.Exe != "" && softwareName.IsMatch(Path.GetFileNameWithoutExtension(p.Name))).ToList(); }

        // Everything a plugin started: programs in the plugins folder, and node or PowerShell running a script there.
        List<Running> PluginPrograms(List<Running> all)
        {
            var inside = pluginsDir + "\\";
            return all.Where(p => p.Exe.StartsWith(inside, StringComparison.OrdinalIgnoreCase)
                || (Regex.IsMatch(p.Name, @"^(node\d*|powershell)\.exe$", RegexOptions.IgnoreCase) && p.Line.Replace('/', '\\').IndexOf(inside, StringComparison.OrdinalIgnoreCase) >= 0)).ToList();
        }

        static void Kill(IEnumerable<Running> list)
        {
            foreach (var p in list) try { using (var x = Process.GetProcessById(p.Id)) x.Kill(); } catch (Exception) { }   // gone already, or not allowed
        }

        // Closes the software and waits for its plugins to stop, so their files can be replaced.
        public void CloseSoftware()
        {
            var all = Processes();
            var main = Software(all);
            if (main.Count > 0)
            {
                softwareExe = main[0].Exe;
                foreach (var p in main) try { using (var x = Process.GetProcessById(p.Id)) x.CloseMainWindow(); } catch (Exception) { }
                Thread.Sleep(1500);
            }
            for (var i = 0; ; i++)
            {
                all = Processes();
                main = Software(all);
                var rest = PluginPrograms(all);
                if (main.Count == 0 && rest.Count == 0) return;
                if (i == 20)
                {
                    if (main.Count == 0) return;   // the installer says so if a file is really in use
                    throw new StoreException("The Ajazz software could not be closed. Quit it from its icon near the clock, then try again.");
                }
                Kill(main);
                if (main.Count == 0 && i > 1) Kill(rest);   // most stop by themselves
                Thread.Sleep(400);
            }
        }

        // Opens the software again if the store closed it.
        public void OpenSoftware()
        {
            var exe = softwareExe;
            softwareExe = null;
            if (exe == null || Software(Processes()).Count > 0) return;
            Process.Start(new ProcessStartInfo { FileName = exe, WorkingDirectory = Path.GetDirectoryName(exe), UseShellExecute = true });
        }

        // ---- helpers ----

        async Task<string> TextAsync(string path) { return await http.GetStringAsync(source + path); }
        static Dictionary<string, object> Parse(string json) { return (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(json.TrimStart('\uFEFF')); }
        static string Text(Dictionary<string, object> data, string key) { object v; return data.TryGetValue(key, out v) ? v as string : null; }
        static bool Safe(Regex rule, params string[] values) { return values.All(v => v != null && rule.IsMatch(v) && !v.Contains("..")); }
    }
}
