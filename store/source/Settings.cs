// The user's settings, and the repos the store shows. Kept in %APPDATA%\AjazzPluginStore\settings.json.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;

namespace AjazzPluginStore
{
    public sealed class Repo
    {
        public const string DefaultKey = "ClarkyAU/Ajazz-Plugins";
        static readonly Regex Address = new Regex(@"^(?:https?://)?(?:www\.)?(?:github\.com/)?([A-Za-z0-9][A-Za-z0-9-]*)/([A-Za-z0-9_-][A-Za-z0-9._-]*?)(?:\.git)?(?:/tree/([A-Za-z0-9][A-Za-z0-9._-]*))?/?$", RegexOptions.IgnoreCase);

        public string Key;       // owner/name
        public string Branch;    // null: the repo's own default
        public bool On = true;
        // From the last time the list was loaded
        public string Error;
        public int Count, Skipped;

        public bool IsDefault { get { return Same(DefaultKey); } }
        public string Web { get { return "https://github.com/" + Key; } }
        public string Path { get { return Key + "/" + (Branch ?? (IsDefault ? "main" : "HEAD")) + "/"; } }
        public bool Same(string key) { return string.Equals(Key, key, StringComparison.OrdinalIgnoreCase); }

        // "owner/name" or a GitHub address; null when it is neither.
        public static Repo Parse(string text)
        {
            var m = Address.Match((text ?? "").Trim());
            if (!m.Success || m.Groups[2].Value.Contains("..")) return null;
            return new Repo { Key = m.Groups[1].Value + "/" + m.Groups[2].Value, Branch = m.Groups[3].Success ? m.Groups[3].Value : null };
        }
    }

    public sealed class Settings
    {
        public static readonly string DefaultPluginsDir = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"HotSpot\StreamDock\plugins");
        public static readonly string DefaultFile = System.IO.Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), @"AjazzPluginStore\settings.json");

        public readonly List<Repo> Repos = new List<Repo>();   // the default repo is always there, and first
        public string PluginsDir;                              // null: the usual folder
        public bool Reopen = true, BigTiles;
        // Which repo offers which plugin folder, so another repo cannot pass its own off as an update.
        public readonly Dictionary<string, string> Owners = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        readonly string file;
        public Settings(string file)
        {
            this.file = file;
            try
            {
                var data = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(File.ReadAllText(file));
                foreach (var item in List(data, "repos").OfType<Dictionary<string, object>>())
                {
                    var repo = Repo.Parse(Get(item, "name") as string);
                    if (repo == null || Repos.Any(r => r.Same(repo.Key))) continue;
                    var branch = Get(item, "branch") as string;
                    if (branch != null) { var full = Repo.Parse(repo.Key + "/tree/" + branch); if (full != null) repo.Branch = full.Branch; }
                    repo.On = !(Get(item, "on") is bool) || (bool)Get(item, "on");
                    Repos.Add(repo);
                }
                PluginsDir = PluginsFolder(Get(data, "pluginsDir") as string);
                if (Get(data, "reopen") is bool) Reopen = (bool)Get(data, "reopen");
                if (Get(data, "bigTiles") is bool) BigTiles = (bool)Get(data, "bigTiles");
                var owners = Get(data, "owners") as Dictionary<string, object>;
                if (owners != null) foreach (var o in owners) if (o.Value is string) Owners[o.Key] = (string)o.Value;
            }
            catch (Exception) { }   // no settings yet, or not readable: the defaults
            var first = Repos.FirstOrDefault(r => r.IsDefault) ?? new Repo { Key = Repo.DefaultKey };
            Repos.Remove(first);
            Repos.Insert(0, first);
        }

        // The folder itself or the "plugins" folder in it; null when it is something else. Programs running from this
        // folder are closed before installing, so it must never be a whole drive or a folder with other things.
        public static string PluginsFolder(string path)
        {
            try
            {
                path = System.IO.Path.GetFullPath(path).TrimEnd('\\');
                if (!"plugins".Equals(System.IO.Path.GetFileName(path), StringComparison.OrdinalIgnoreCase)) path = System.IO.Path.Combine(path + "\\", "plugins");
                return Directory.Exists(path) ? path : null;
            }
            catch (Exception) { return null; }
        }

        public void Save()
        {
            var data = new Dictionary<string, object>
            {
                { "repos", Repos.Select(r => new Dictionary<string, object> { { "name", r.Key }, { "branch", r.Branch }, { "on", r.On } }).ToList() },
                { "pluginsDir", PluginsDir }, { "reopen", Reopen }, { "bigTiles", BigTiles }, { "owners", Owners }
            };
            Directory.CreateDirectory(System.IO.Path.GetDirectoryName(file));
            File.WriteAllText(file + ".new", new JavaScriptSerializer().Serialize(data));
            if (File.Exists(file)) File.Replace(file + ".new", file, null); else File.Move(file + ".new", file);
        }

        static object Get(Dictionary<string, object> data, string key) { object v; return data.TryGetValue(key, out v) ? v : null; }
        static IEnumerable<object> List(Dictionary<string, object> data, string key) { return Get(data, key) as object[] ?? new object[0]; }
    }
}
