// update.exe: installs an update of one plugin. update.js starts a copy of it in a temporary folder that also holds
// update.zip (the download) and job.json (which plugin, which version, where).
//   update.exe check     unpacks update.zip and checks it is that plugin and version
//   update.exe install   closes the Ajazz software, swaps the plugin folder and opens the software again.
//                        If that fails, the old version stays. How it went is left in the plugin folder.
// Edit it in shared/updater and run `node shared/updater/sync.js`.
using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.Versioning;
using System.Text;
using System.Web.Script.Serialization;
using AjazzPlugins;

[assembly: AssemblyTitle("Ajazz plugin update")]
[assembly: AssemblyCompany("ClarkyAU")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: TargetFramework(".NETFramework,Version=v4.6.2")]   // for paths over 260 characters

static class Update
{
    static int Main(string[] args)
    {
        var work = AppDomain.CurrentDomain.BaseDirectory;
        var package = Path.Combine(work, "new");
        var job = Package.Json(Path.Combine(work, "job.json"));
        var version = (string)job["version"];
        if (args.Length != 1) return 2;
        try
        {
            if (args[0] == "check")
            {
                ZipFile.ExtractToDirectory(Path.Combine(work, "update.zip"), package);
                var p = Package.Read(package);
                if (p.Folder != (string)job["folder"]) throw new PluginException("the download is another plugin");
                var dir = Path.Combine(p.Dir, p.Folder);
                if (p.Missing(dir) != null || p.VersionIn(dir) != version) throw new PluginException("the download is not a complete version " + version);
                return 0;
            }
            if (args[0] != "install") return 2;
        }
        catch (Exception e) { Console.Out.WriteLine(e.Message); return 1; }

        var plugins = (string)job["pluginsDir"];
        var dest = Path.Combine(plugins, (string)job["folder"]);
        var software = new Software();
        var problem = "";
        try
        {
            if (true.Equals(job["noRestart"])) Software.StopPlugin(dest); else software.Close(plugins);
            Package.Read(package).Install(plugins);
        }
        catch (Exception e) { problem = e.Message; }
        try
        {
            // The plugin deletes the temporary folder: this program can't delete itself.
            var result = new { ok = problem == "", version = version, message = problem, work = work.TrimEnd('\\') };
            File.WriteAllText(Path.Combine(dest, (string)job["result"]), new JavaScriptSerializer().Serialize(result), new UTF8Encoding(false));
        }
        catch (Exception) { }
        try { software.Open(); } catch (Exception) { }
        return problem == "" ? 0 : 1;
    }
}
