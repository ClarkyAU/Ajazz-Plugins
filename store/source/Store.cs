// Ajazz Plugin Store: reads the plugin list from GitHub, and installs, updates and removes plugins.
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using AjazzPlugins;

namespace AjazzPluginStore
{
    public sealed class Plugin
    {
        public Repo Repo;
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
        public const string Version = "1.2.0";
        public const string Home = "https://github.com/" + Repo.DefaultKey;

        static readonly Regex SafeName = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]*$");
        static readonly Regex SafePath = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$");
        static readonly Regex VersionNumber = new Regex(@"^\d+(\.\d+){1,3}$");

        public readonly Settings Settings;
        readonly Software software;
        readonly string host, tempDir, logFile;
        readonly HttpClient http;

        public Store() : this(new Settings(Settings.DefaultFile), "https://raw.githubusercontent.com/", new Software()) { }

        // Tests use their own settings, web server and software.
        public Store(Settings settings, string host, Software software)
        {
            Settings = settings;
            this.host = host;
            this.software = software;
            tempDir = Path.Combine(Path.GetTempPath(), "AjazzPluginStore-" + Path.GetRandomFileName().Substring(0, 6));
            logFile = Path.Combine(Path.GetTempPath(), "AjazzPluginStore.log");
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            http = new HttpClient { Timeout = TimeSpan.FromMinutes(3) };
            http.DefaultRequestHeaders.Add("User-Agent", "AjazzPluginStore/" + Version);
            try { File.Delete(logFile); } catch (Exception) { }
        }

        public string LogFile { get { return logFile; } }
        public string PluginsDir { get { return (Settings.PluginsDir ?? Settings.DefaultPluginsDir).TrimEnd('\\'); } }

        public void Log(string text)
        {
            try { File.AppendAllText(logFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + text + Environment.NewLine); } catch (Exception) { }
        }

        // The software makes this folder the first time it runs.
        public bool SoftwareFound { get { return Directory.Exists(Settings.PluginsDir ?? Path.GetDirectoryName(PluginsDir)); } }

        // ---- the list ----

        // Every repo that is on, together. A repo that cannot be read has its Error set.
        public async Task<Catalog> LoadAsync()
        {
            var catalog = new Catalog();
            var repos = Settings.Repos.Where(r => r.On).ToList();
            foreach (var r in Settings.Repos) { r.Error = null; r.Count = r.Skipped = 0; }
            var lists = await Task.WhenAll(repos.Select(async r =>
            {
                try { return await ReadAsync(r, catalog); }
                catch (Exception e) { r.Error = e is PluginException ? e.Message : "Can't be reached right now."; Log(r.Key + ": " + e); return new List<Plugin>(); }
            }));
            // A plugin that a repo no longer offers is free for another one.
            for (var i = 0; i < repos.Count; i++)
                if (repos[i].Error == null)
                    foreach (var gone in Settings.Owners.Where(o => repos[i].Same(o.Value) && lists[i].All(p => !p.Folder.Equals(o.Key, StringComparison.OrdinalIgnoreCase))).Select(o => o.Key).ToList()) Settings.Owners.Remove(gone);
            for (var i = 0; i < repos.Count; i++)
                foreach (var p in lists[i])
                {
                    // Two repos can offer the same plugin folder. The one higher in the list has it, also when it can't be reached now.
                    string owner;
                    var other = Settings.Owners.TryGetValue(p.Folder, out owner) ? repos.FindIndex(r => r.Same(owner)) : -1;
                    if (other >= 0 && other < i) { repos[i].Skipped++; continue; }
                    Settings.Owners[p.Folder] = repos[i].Key;
                    if (catalog.Plugins.Any(x => x.Folder.Equals(p.Folder, StringComparison.OrdinalIgnoreCase))) continue;
                    repos[i].Count++;
                    catalog.Plugins.Add(p);
                }
            try { Settings.Save(); } catch (Exception e) { Log("Settings not saved: " + e.Message); }
            await Task.WhenAll(catalog.Plugins.Select(LatestAsync));
            foreach (var p in catalog.Plugins) Look(p);
            return catalog;
        }

        // Is there a plugin list in this repo? Throws the reason when there is not.
        public async Task<int> TryAsync(Repo repo) { return (await ReadAsync(repo, new Catalog())).Count; }

        async Task<List<Plugin>> ReadAsync(Repo repo, Catalog catalog)
        {
            var list = new List<Plugin>();
            string json;
            using (var answer = await http.GetAsync(host + repo.Path + "store/catalog.json"))
            {
                if (answer.StatusCode == HttpStatusCode.NotFound) throw new PluginException("There is no plugin list in this repo (store/catalog.json).");
                if (!answer.IsSuccessStatusCode) throw new PluginException("GitHub answered with an error (" + (int)answer.StatusCode + ").");
                json = await answer.Content.ReadAsStringAsync();
            }
            Dictionary<string, object> data;
            List<Dictionary<string, object>> items;
            try
            {
                data = Parse(json);
                items = ((System.Collections.IEnumerable)data["plugins"]).Cast<Dictionary<string, object>>().ToList();
            }
            catch (Exception e) { Log(repo.Key + ": " + e.Message); throw new PluginException("The plugin list of this repo can't be read."); }
            if (repo.IsDefault) catalog.StoreVersion = Text(data, "storeVersion");
            foreach (var item in items)
            {
                var p = new Plugin
                {
                    Repo = repo,
                    Id = Text(item, "id"), Name = Text(item, "name"), What = Text(item, "what"), Folder = Text(item, "folder"), Zip = Text(item, "zip"),
                    VersionFile = Text(item, "versionFile") ?? "manifest.json", InstalledFile = Text(item, "installedFile"),
                    NeedsFolder = Text(item, "needsFolder"), NeedsName = Text(item, "needsName")
                };
                if (p.InstalledFile == null) p.InstalledFile = p.VersionFile;
                // These become file paths, so nothing may point outside the plugins folder.
                if (p.Name == null || !Safe(SafeName, p.Id, p.Folder, p.Zip) || !Safe(SafePath, p.VersionFile, p.InstalledFile) || (p.NeedsFolder != null && !Safe(SafeName, p.NeedsFolder)))
                {
                    Log(repo.Key + ": skipped an entry of the list that is not valid: " + p.Id);
                    continue;
                }
                if (list.All(x => !x.Folder.Equals(p.Folder, StringComparison.OrdinalIgnoreCase))) list.Add(p);
            }
            return list;
        }

        async Task LatestAsync(Plugin p)
        {
            try
            {
                var data = Parse(await http.GetStringAsync(Url(p, "plugins/" + p.Id + "/latest.json")));
                string version = Text(data, "version"), sha = Text(data, "sha256");
                if (version == null || !VersionNumber.IsMatch(version) || sha == null || !Regex.IsMatch(sha, "^[0-9a-fA-F]{64}$")) throw new PluginException("latest.json is not valid");
                p.Latest = version; p.Sha256 = sha; p.Notes = Text(data, "notes");
            }
            catch (Exception e) { Log(p.Id + ": no version from GitHub: " + e.Message); }
        }

        public async Task<byte[]> IconAsync(Plugin p) { return await http.GetByteArrayAsync(Url(p, "store/icons/" + p.Id + ".png")); }

        // What is on this PC now.
        public void Look(Plugin p)
        {
            p.Blocked = p.NeedsFolder != null && !File.Exists(Path.Combine(PluginsDir, p.NeedsFolder, "manifest.json"));
            var dir = Path.Combine(PluginsDir, p.Folder);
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

        // Downloads the newest version, checks it, and unpacks it.
        public async Task<Package> DownloadAsync(Plugin p)
        {
            if (p.Latest == null) throw new PluginException("GitHub has no version of this plugin right now. Try again later.");
            var name = p.Zip + "-" + p.Latest + ".zip";
            byte[] zip;
            try { zip = await http.GetByteArrayAsync(Url(p, "plugins/" + p.Id + "/releases/" + name)); }
            catch (Exception e) { Log(name + ": " + e); throw new PluginException("The download did not work. Check your internet connection and try again."); }
            string sha;
            using (var algorithm = SHA256.Create()) sha = BitConverter.ToString(algorithm.ComputeHash(zip)).Replace("-", "");
            if (!sha.Equals(p.Sha256, StringComparison.OrdinalIgnoreCase))
            {
                Log(name + ": checksum " + sha + ", expected " + p.Sha256);
                throw new PluginException("The download was damaged, so it was not installed. Try again in 5 minutes.");
            }
            return await Task.Run(() =>
            {
                var dir = Path.Combine(tempDir, Path.GetRandomFileName().Substring(0, 6));
                using (var archive = new ZipArchive(new MemoryStream(zip))) archive.ExtractToDirectory(dir);
                var package = Package.Read(dir);
                if (!package.Folder.Equals(p.Folder, StringComparison.OrdinalIgnoreCase)) throw new PluginException("The download is another plugin.");
                return package;
            });
        }

        // Everything that has to happen while the software is closed.
        public void Run(Plugin p, Package package, bool remove)
        {
            software.Close(PluginsDir);
            try { if (remove) package.Remove(PluginsDir); else package.Install(PluginsDir); }
            finally { Look(p); }
            if (remove ? p.Installed != null : p.Installed != p.Latest) throw new PluginException("The installer finished, but the plugin " + (remove ? "is still there." : "is not there."));
            Log(p.Id + (remove ? " removed" : " " + p.Latest + " installed"));
        }

        // Opens the software again if the store closed it, unless the user does not want that.
        public void OpenSoftware() { software.Open(Settings.Reopen); }

        public void CleanUp()
        {
            for (var i = 0; i < 5 && Directory.Exists(tempDir); i++)
            {
                try { Directory.Delete(tempDir, true); } catch (Exception) { Thread.Sleep(300); }
            }
        }

        // ---- helpers ----

        string Url(Plugin p, string path) { return host + p.Repo.Path + path; }
        static Dictionary<string, object> Parse(string json) { return (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(json.TrimStart('\uFEFF')); }
        static string Text(Dictionary<string, object> data, string key) { object v; return data.TryGetValue(key, out v) ? v as string : null; }
        static bool Safe(Regex rule, params string[] values) { return values.All(v => v != null && rule.IsMatch(v) && !v.Contains("..")); }
    }
}
