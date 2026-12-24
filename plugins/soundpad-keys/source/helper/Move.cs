// move.exe: moves keys from one plugin to another by changing the names of their actions in the pages of the Ajazz
// software. Closes the software first and opens it again after. Either every page is changed or none.
//   move.exe <plugins folder> <profiles folder> <backup folder> <result file> <here|back> <from> <to> [<from> <to>...]
// Built with the C# compiler that comes with Windows, so this is C# 5.
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Runtime.Versioning;
using System.Text;
using System.Text.RegularExpressions;
using System.Web.Script.Serialization;
using AjazzPlugins;

[assembly: AssemblyTitle("Soundpad Keys: move keys")]
[assembly: AssemblyCompany("ClarkyAU")]
[assembly: TargetFramework(".NETFramework,Version=v4.6.2")]   // for paths over 260 characters

static class Move
{
    static readonly Encoding EveryByte = Encoding.GetEncoding(28591);   // Latin-1: reads and writes any file unchanged

    static int Main(string[] args)
    {
        if (args.Length < 7) return 2;
        var software = new Software();
        int keys = 0, pages = 0;
        var problem = "";
        try
        {
            if (Environment.GetEnvironmentVariable("AJAZZ_UPDATE_TEST_NORESTART") == null) software.Close(args[0]);
            Pages(args, ref keys, ref pages);
        }
        catch (Exception e) { problem = e.Message; }
        try
        {
            var result = new { ok = problem == "", message = problem, back = args[4] == "back", keys = keys, pages = pages };
            File.WriteAllText(args[3], new JavaScriptSerializer().Serialize(result), new UTF8Encoding(false));
        }
        catch (Exception) { }
        try { software.Open(); } catch (Exception) { }
        return problem == "" ? 0 : 1;
    }

    static void Pages(string[] args, ref int keys, ref int pages)
    {
        string profiles = @"\\?\" + Path.GetFullPath(args[1]), backup = @"\\?\" + Path.GetFullPath(Path.Combine(args[2], DateTime.Now.ToString("yyyy-MM-dd HH.mm.ss")));
        var changed = new List<KeyValuePair<string, byte[]>>();
        try
        {
            foreach (var file in Directory.GetFiles(profiles, "manifest.json", SearchOption.AllDirectories))
            {
                var bytes = File.ReadAllBytes(file);
                var text = EveryByte.GetString(bytes);
                var found = 0;
                for (var i = 5; i + 1 < args.Length; i += 2)
                {
                    var name = new Regex("(\"UUID\"\\s*:\\s*\")" + Regex.Escape(args[i]) + "(?=\")");
                    found += name.Matches(text).Count;
                    text = name.Replace(text, "${1}" + args[i + 1]);
                }
                if (found == 0) continue;
                var copy = backup + file.Substring(profiles.Length);
                Directory.CreateDirectory(Path.GetDirectoryName(copy));
                File.WriteAllBytes(copy, bytes);
                changed.Add(new KeyValuePair<string, byte[]>(file, bytes));
                File.WriteAllBytes(file, EveryByte.GetBytes(text));
                keys += found;
                pages++;
            }
        }
        catch (Exception)
        {
            foreach (var c in changed) try { File.WriteAllBytes(c.Key, c.Value); } catch (Exception) { }   // the one that could not be written
            keys = pages = 0;
            throw;
        }
    }
}
