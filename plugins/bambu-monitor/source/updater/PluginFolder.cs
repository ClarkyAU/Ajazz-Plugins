// Puts a plugin into the Ajazz software's plugins folder, or takes it out. Shared by update.exe (the Update button)
// and the Ajazz Plugin Store. Built with the C# compiler that comes with Windows, so this is C# 5.
// Edit it in shared/updater and run `node shared/updater/sync.js`.
using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

namespace AjazzPlugins
{
    // A problem that is shown to the user as it is.
    public class PluginException : Exception
    {
        public PluginException(string message) : base(message) { }
    }

    // plugin.json, which is next to the plugin folder in every release.
    // A release can also be a patch: files that are added to a plugin from the Ajazz store, and text in that plugin's own files.
    public sealed class Package
    {
        static readonly Regex SafePath = new Regex(@"^[A-Za-z0-9][A-Za-z0-9._-]*(/[A-Za-z0-9][A-Za-z0-9._-]*)*$");
        static readonly Encoding EveryByte = Encoding.GetEncoding(28591);   // Latin-1: reads and writes any file unchanged

        // Text to add to a file, before or after a text that is there already. File can have one folder that is *: all of them.
        sealed class Change { public string File, Before, After, Add, Not; }

        public string Dir, Folder, VersionFile;
        public string[] Needs, Keep;
        string patched;         // a patch: what the plugin from the Ajazz store is called
        string[] own;           // what is the patch's in that plugin's folder, also of earlier versions
        List<Change> changes;

        public static Dictionary<string, object> Json(string file)
        {
            return (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(File.ReadAllText(file).TrimStart('\uFEFF'));
        }

        // dir: an unpacked release. Some have everything in one folder.
        public static Package Read(string dir)
        {
            var inner = Directory.GetDirectories(dir);
            if (!File.Exists(Path.Combine(dir, "plugin.json")) && inner.Length == 1) dir = inner[0];
            var file = Path.Combine(dir, "plugin.json");
            if (!File.Exists(file)) throw new PluginException("The download is not a plugin.");
            var j = Json(file);
            var p = new Package { Dir = dir, Folder = Text(j, "folder"), VersionFile = Text(j, "versionFile"), Needs = List(j, "needs"), Keep = List(j, "keep") };
            object patch;
            if (j.TryGetValue("patch", out patch))
            {
                var d = (Dictionary<string, object>)patch;
                p.patched = Text(d, "plugin");
                p.own = List(d, "own");
                p.changes = ((IEnumerable)d["changes"]).Cast<Dictionary<string, object>>().Select(c => new Change { File = Text(c, "file"), Before = Text(c, "before"), After = Text(c, "after"), Add = Text(c, "add"), Not = Text(c, "not") }).ToList();
            }
            if (!Safe(p.Folder) || p.Folder.Contains("/") || !p.Folder.EndsWith(".sdPlugin") || !Safe(p.VersionFile) || !p.Needs.All(Safe) || !p.Keep.All(Safe)
                || (patch != null && !(p.patched != null && p.own.All(Safe) && p.changes.All(c => c.File != null && c.Add != null && (c.Before ?? c.After) != null && Safe(c.File.Replace("/*/", "/x/")))))) throw new PluginException("The download is not a plugin.");
            return p;
        }
        static string Text(Dictionary<string, object> j, string key) { object v; return j.TryGetValue(key, out v) ? v as string : null; }
        static string[] List(Dictionary<string, object> j, string key) { object v; return j.TryGetValue(key, out v) && v is IEnumerable ? ((IEnumerable)v).OfType<string>().ToArray() : new string[0]; }
        static bool Safe(string path) { return path != null && SafePath.IsMatch(path) && !path.Contains(".."); }

        public string VersionIn(string dir)
        {
            try { return Text(Json(Path.Combine(dir, VersionFile)), "Version"); } catch (Exception) { return null; }
        }
        // Is this folder a complete copy? What it lacks, or null.
        public string Missing(string dir)
        {
            return Needs.FirstOrDefault(n => !File.Exists(Path.Combine(dir, n)) && !Directory.Exists(Path.Combine(dir, n)));
        }

        // The new version with the plugin's saved files.
        public void Install(string pluginsDir)
        {
            var from = Path.Combine(Dir, Folder);
            var lacks = Missing(from);
            if (lacks != null) throw new PluginException("The download is not complete (" + lacks + ").");
            Swap(pluginsDir, (dest, fresh) =>
            {
                if (patched != null) Unpatched(dest, fresh);
                Files.Copy(from, fresh);
                foreach (var k in Keep)
                {
                    string mine = Path.Combine(dest, k), to = Path.Combine(fresh, k);
                    if (Directory.Exists(mine)) Files.Copy(mine, to);
                    else if (File.Exists(mine)) File.Copy(mine, to, true);
                }
                if (patched != null) Edit(fresh, true);
                if (Missing(fresh) != null) throw new IOException("not every file was copied");
            });
        }

        // Makes the new folder next to the old one and then swaps the two, so a failure at any point leaves the old one working.
        void Swap(string pluginsDir, Action<string, string> make)
        {
            var dest = Path.Combine(pluginsDir, Folder);
            string fresh = dest + ".new", previous = dest + ".old";
            // An earlier install was cut off between the two renames: put the old version back first.
            if (Directory.Exists(previous) && !Directory.Exists(dest)) Files.Move(previous, dest);
            foreach (var d in new[] { fresh, previous }) if (!Files.Delete(d)) throw new PluginException("Could not remove " + d + ". A file is still in use. Restart your PC and try again.");
            try { make(dest, fresh); }
            catch (Exception e)
            {
                Files.Delete(fresh);
                if (e is PluginException) throw;
                throw new PluginException("Could not copy the plugin: " + e.Message);
            }
            var update = Directory.Exists(dest);
            if (update && !Files.Move(dest, previous))
            {
                Files.Delete(fresh);
                throw new PluginException("A file in " + dest + " is still in use. Restart your PC and try again.");
            }
            if (!Files.Move(fresh, dest))
            {
                if (update) Files.Move(previous, dest);
                Files.Delete(fresh);
                throw new PluginException("Could not put the new version in place.");
            }
            Files.Delete(previous);   // if a file is still in use, the next install does it
        }

        // A copy of the plugin from the Ajazz store as it is without the patch.
        void Unpatched(string dest, string fresh)
        {
            if (!File.Exists(Path.Combine(dest, "manifest.json"))) throw new PluginException("The " + patched + " is not installed. Get it from the Ajazz store first.");
            Files.Copy(dest, fresh);
            foreach (var o in own.Select(o => Path.Combine(fresh, o))) if (File.Exists(o)) File.Delete(o); else Files.Delete(o);
            Edit(fresh, false);
        }
        void Edit(string dir, bool add)
        {
            foreach (var c in changes)
            {
                var star = c.File.IndexOf("/*/");
                var files = star < 0 ? new[] { Path.Combine(dir, c.File) }
                    : Directory.GetDirectories(Path.Combine(dir, c.File.Substring(0, star))).Select(d => Path.Combine(d, c.File.Substring(star + 3))).Where(File.Exists);
                foreach (var file in files)
                {
                    var text = EveryByte.GetString(File.ReadAllBytes(file));
                    var more = text.Contains("\r\n") ? c.Add.Replace("\n", "\r\n") : c.Add;
                    var at = add ? text.LastIndexOf(c.Before ?? c.After, StringComparison.Ordinal) : text.IndexOf(more, StringComparison.Ordinal);
                    if (add && (at < 0 || (c.Not != null && text.Contains(c.Not))))
                    {
                        if (star >= 0) continue;
                        throw new PluginException("This version of the " + patched + " is different from the one the patch was made for. Nothing was changed.");
                    }
                    if (at >= 0) File.WriteAllBytes(file, EveryByte.GetBytes(add ? text.Insert(c.Before != null ? at : at + c.After.Length, more) : text.Remove(at, more.Length)));
                }
            }
        }

        public void Remove(string pluginsDir)
        {
            if (patched != null) { Swap(pluginsDir, Unpatched); return; }
            var dest = Path.Combine(pluginsDir, Folder);
            if (!Files.Delete(dest)) throw new PluginException("Could not remove every file in " + dest + ". Quit the Ajazz software from its icon near the clock and try again.");
        }
    }

    // Folders, also when a saved file's path is longer than the 260 characters Windows normally allows.
    static class Files
    {
        static string Long(string path) { return path.StartsWith(@"\\") ? path : @"\\?\" + Path.GetFullPath(path); }

        public static void Copy(string from, string to)
        {
            from = Long(from); to = Long(to);
            Directory.CreateDirectory(to);
            foreach (var f in Directory.GetFiles(from)) File.Copy(f, to + "\\" + Path.GetFileName(f), true);
            foreach (var d in Directory.GetDirectories(from)) Copy(d, to + "\\" + Path.GetFileName(d));
        }
        // All of it moves or, if a file is in use, none of it.
        public static bool Move(string from, string to) { return Try(() => Directory.Move(Long(from), Long(to))); }
        public static bool Delete(string dir) { return Try(() => { if (Directory.Exists(Long(dir))) Clear(Long(dir)); }); }
        static void Clear(string dir)
        {
            if ((File.GetAttributes(dir) & FileAttributes.ReparsePoint) == 0)   // a link: only the link itself goes
            {
                foreach (var f in Directory.GetFiles(dir)) { File.SetAttributes(f, FileAttributes.Normal); File.Delete(f); }
                foreach (var d in Directory.GetDirectories(dir)) Clear(d);
            }
            Directory.Delete(dir);
        }
        // Files stay in use for a moment after a program ends.
        static bool Try(Action act)
        {
            for (var i = 0; ; i++)
            {
                try { act(); return true; }
                catch (Exception) { if (i == 10) return false; Thread.Sleep(500); }
            }
        }
    }

    // The Ajazz software and the programs its plugins run.
    public sealed class Software
    {
        sealed class Running { public int Id; public string Name, Exe, Line; }

        readonly Regex name;
        string exe;      // set while the software is closed

        public Software(string name) { this.name = new Regex(name, RegexOptions.IgnoreCase); }
        public Software() : this("^Stream ?Dock( |$)") { }

        static List<Running> Processes()
        {
            var list = new List<Running>();
            using (var search = new ManagementObjectSearcher("SELECT ProcessId, Name, ExecutablePath, CommandLine FROM Win32_Process"))
            using (var results = search.Get())
                foreach (ManagementObject o in results)
                    using (o) list.Add(new Running { Id = Convert.ToInt32(o["ProcessId"]), Name = (string)o["Name"] ?? "", Exe = (string)o["ExecutablePath"] ?? "", Line = (string)o["CommandLine"] ?? "" });
            return list;
        }
        List<Running> Main(List<Running> all) { return all.Where(p => p.Exe != "" && name.IsMatch(Path.GetFileNameWithoutExtension(p.Name))).ToList(); }

        // Everything started from this folder: programs in it, and node or PowerShell running a script there.
        static List<Running> From(List<Running> all, string folder)
        {
            var inside = folder.TrimEnd('\\') + "\\";
            return all.Where(p => p.Exe.StartsWith(inside, StringComparison.OrdinalIgnoreCase)
                || (Regex.IsMatch(p.Name, @"^(node\d*|powershell)\.exe$", RegexOptions.IgnoreCase) && p.Line.Replace('/', '\\').IndexOf(inside, StringComparison.OrdinalIgnoreCase) >= 0)).ToList();
        }
        static void Kill(IEnumerable<Running> list)
        {
            foreach (var p in list) try { using (var x = Process.GetProcessById(p.Id)) x.Kill(); } catch (Exception) { }   // gone already, or not allowed
        }

        // Closes the software and waits for its plugins to stop, so their files can be replaced.
        public void Close(string pluginsDir)
        {
            var main = Main(Processes());
            if (main.Count > 0)
            {
                exe = main[0].Exe;
                foreach (var p in main) try { using (var x = Process.GetProcessById(p.Id)) x.CloseMainWindow(); } catch (Exception) { }
                Thread.Sleep(1500);
            }
            for (var i = 0; ; i++)
            {
                var all = Processes();
                main = Main(all);
                var rest = From(all, pluginsDir);
                if (main.Count == 0 && rest.Count == 0) return;
                if (i == 20)
                {
                    if (main.Count == 0) return;   // the install says so if a file is really in use
                    throw new PluginException("The Ajazz software could not be closed. Quit it from its icon near the clock, then try again.");
                }
                Kill(main);
                if (main.Count == 0 && i > 1) Kill(rest);   // most stop by themselves
                Thread.Sleep(400);
            }
        }
        // Only one plugin's programs.
        public static void StopPlugin(string folder) { Kill(From(Processes(), folder)); }

        // Opens the software again if Close closed it.
        public void Open(bool wanted = true)
        {
            var was = exe;
            exe = null;
            if (was == null || !wanted || Main(Processes()).Count > 0) return;
            Process.Start(new ProcessStartInfo { FileName = was, WorkingDirectory = Path.GetDirectoryName(was), UseShellExecute = true });
        }
    }
}
