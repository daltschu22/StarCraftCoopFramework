// Suggestions only. The worker verifies the exact executable and ZIP
// digests before a room can open. No installer or game process is started.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Win32;

internal static class LocalFiles {
    const string Pack = "CoopCampaign_v1.2.3.35.zip";
    const long PackSize = 516918152;
    const string Uninstall = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\StarCraft";
    const string ShellFolders = @"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders";

    static string Setting(RegistryHive hive, RegistryView view, string key, string name) {
        try {
            using (var root = RegistryKey.OpenBaseKey(hive, view))
            using (var values = root.OpenSubKey(key, false)) {
                return values == null ? null : values.GetValue(name) as string;
            }
        } catch (Exception) { return null; }
    }

    // Limit discovery to explicit local folders. A disconnected share
    // should never make the first launcher window stop responding.
    static bool Local(string path) {
        if (String.IsNullOrWhiteSpace(path) || path.Length < 3 ||
            !Char.IsLetter(path[0]) || path[1] != ':' || (path[2] != '\\' && path[2] != '/')) return false;
        try { return new DriveInfo(path.Substring(0, 1)).DriveType == DriveType.Fixed; }
        catch (Exception) { return false; }
    }

    public static string Normalize(string input) {
        if (String.IsNullOrWhiteSpace(input)) return "";
        var folder = input.Trim().Trim('"');
        try {
            if (!String.Equals(Path.GetPathRoot(folder), folder, StringComparison.OrdinalIgnoreCase))
                folder = folder.TrimEnd('\\', '/');
            if (String.Equals(Path.GetFileName(folder), "StarCraft.exe", StringComparison.OrdinalIgnoreCase))
                folder = Path.GetDirectoryName(folder);
            if (String.Equals(Path.GetFileName(folder), "x86_64", StringComparison.OrdinalIgnoreCase))
                folder = Path.GetDirectoryName(folder);
        } catch (ArgumentException) { return input; }
        return folder ?? "";
    }

    static IEnumerable<string> Games() {
        foreach (var hive in new[] { RegistryHive.LocalMachine, RegistryHive.CurrentUser }) {
            foreach (var view in new[] { RegistryView.Registry64, RegistryView.Registry32 }) {
                yield return Setting(hive, view, Uninstall, "InstallLocation");
                yield return Setting(hive, view, @"SOFTWARE\Blizzard Entertainment\Starcraft", "InstallPath");
            }
        }
        foreach (var name in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles }) {
            var folder = Environment.GetFolderPath(name);
            if (Local(folder)) yield return Path.Combine(folder, "StarCraft");
        }
        foreach (var drive in Directory.GetLogicalDrives()) {
            if (!Local(drive)) continue;
            foreach (string folder in new[] { "Games", "", "Program Files (x86)", "Program Files" })
                yield return Path.Combine(drive, folder, "StarCraft");
        }
    }

    public static bool GameFound(string path) {
        try { return Local(path) && File.Exists(Path.Combine(path, "x86_64", "StarCraft.exe")); }
        catch (Exception) { return false; }
    }

    public static string Game(string suggested) {
        var initial = Normalize(suggested);
        if (GameFound(initial)) return initial;
        try { return Games().Select(Normalize).Distinct(StringComparer.OrdinalIgnoreCase).FirstOrDefault(GameFound) ?? ""; }
        catch (Exception) { return ""; }
    }

    public static bool PackFound(string path) {
        try { return Local(path) && new FileInfo(path).Length == PackSize; }
        catch (Exception) { return false; }
    }

    public static string MapFolder(string path) {
        if (!Local(path) || !Directory.Exists(path)) return "";
        try {
            var parent = new DirectoryInfo(path);
            if (parent.Name.Equals("CoopCampaign", StringComparison.OrdinalIgnoreCase) ||
                parent.Name.Equals("CoopCampaignbw", StringComparison.OrdinalIgnoreCase)) parent = parent.Parent;
            if (parent == null) return "";
            foreach (var root in new[] { parent.FullName, Path.Combine(parent.FullName, "CoopCampaign_v1.2.3") }) {
                if (Directory.Exists(Path.Combine(root, "CoopCampaign")) &&
                    Directory.Exists(Path.Combine(root, "CoopCampaignbw"))) return root;
            }
        } catch (Exception) { return ""; }
        return "";
    }

    public static string Archive(string suggested, string game) {
        if (PackFound(suggested)) return suggested;
        var prior = MapFolder(suggested);
        if (prior.Length > 0) return prior;
        var downloads = Setting(RegistryHive.CurrentUser, RegistryView.Default, ShellFolders,
            "{374DE290-123F-4565-9164-39C4925E467B}");
        var locations = new[] {
            downloads, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"),
            Environment.GetEnvironmentVariable("CAMPAIGN_COOP_FOLDER"), AppDomain.CurrentDomain.BaseDirectory,
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)
        };
        foreach (var folder in locations.Where(Local).Distinct(StringComparer.OrdinalIgnoreCase)) {
            try {
                var candidate = Path.Combine(folder, Pack);
                if (PackFound(candidate)) return candidate;
                // Browsers often append a copy number to a repeat download.
                var other = Directory.EnumerateFiles(folder, "CoopCampaign_v1.2.3.35*.zip",
                    SearchOption.TopDirectoryOnly).FirstOrDefault(PackFound);
                if (other != null) return other;
            } catch (Exception) { continue; }
        }
        var documents = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments);
        foreach (var dir in locations.Concat(new[] { Path.Combine(documents, "StarCraft", "Maps"),
                Path.Combine(game, "Maps") }).Where(Local).Distinct(StringComparer.OrdinalIgnoreCase)) {
            var existing = MapFolder(dir);
            if (existing.Length > 0) return existing;
        }
        return "";
    }
}
