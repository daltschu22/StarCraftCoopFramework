// The single-file edition contains the exact portable ZIP and its manifest.
// It needs no system installer, downloads, elevated rights or registry writes.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: AssemblyTitle("Campaign Co-op")]
[assembly: AssemblyProduct("Campaign Co-op")]
[assembly: AssemblyDescription("Private two-player campaign launcher for StarCraft Remastered, build 13515")]

internal static class Portable {
    const string App = "Campaign Co-op.exe";
    const string Manifest = "build.json";

    static string Digest(Stream stream) {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static string Destination(string root, string name) {
        if (name.Length == 0 || name.IndexOfAny(new[] { '\\', ':' }) >= 0 ||
            name.Split('/').Any(part => part == "" || part == "." || part == ".." ||
                part.EndsWith(".") || part.EndsWith(" ")))
            throw new InvalidDataException("Unexpected archive path.");
        var full = Path.GetFullPath(Path.Combine(root, name));
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("Unexpected destination.");
        return full;
    }

    static bool Plain(string path) {
        return (File.GetAttributes(path) & FileAttributes.ReparsePoint) == 0;
    }

    // Verify the complete folder before launching any program from it.
    // In particular, do not reuse an earlier unpacking with extra modules.
    static bool Complete(string folder, Dictionary<string, string> files) {
        if (!Directory.Exists(folder) || !Plain(folder)) return false;
        int checkedFiles = 0;
        var queue = new Stack<string>();
        queue.Push(folder);
        while (queue.Count > 0) {
            foreach (var entry in Directory.EnumerateFileSystemEntries(queue.Pop())) {
                var name = entry.Substring(folder.Length + 1).Replace('\\', '/');
                if (!Plain(entry)) return false;
                if (Directory.Exists(entry)) {
                    if (!files.Keys.Any(n => n.StartsWith(name + "/", StringComparison.Ordinal))) return false;
                    queue.Push(entry);
                    continue;
                }
                string expected;
                if (!files.TryGetValue(name, out expected)) return false;
                using (var stream = File.OpenRead(entry))
                    if (Digest(stream) != expected) return false;
                ++checkedFiles;
            }
        }
        return checkedFiles == files.Count;
    }

    internal static string Prepare(string cache) {
        var assembly = typeof(Portable).Assembly;
        string version;
        Dictionary<string, string> files;
        using (var manifest = assembly.GetManifestResourceStream(Manifest)) {
            version = Digest(manifest);
            manifest.Position = 0;
            using (var reader = new StreamReader(manifest))
                files = new JavaScriptSerializer().Deserialize<Dictionary<string, string>>(reader.ReadToEnd());
        }
        files.Add(Manifest, version);
        if (!files.ContainsKey(App)) throw new InvalidDataException("Missing launcher.");
        Directory.CreateDirectory(cache);
        if (!Plain(cache)) throw new IOException("Invalid build folder.");
        var key = version.Substring(0, 16);
        string destination = Path.Combine(cache, key);
        // A failed update or a changed file must never erase the player's
        // other files. Use an unused sibling if a repair is needed.
        for (int i = 1; Directory.Exists(destination) || File.Exists(destination); ++i) {
            if (Complete(destination, files)) return Path.Combine(destination, App);
            destination = Path.Combine(cache, key + "-" + i);
        }
        string staging = Path.Combine(cache, "prepare-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(staging);
        try {
            using (var payload = assembly.GetManifestResourceStream("campaign.zip"))
            using (var zip = new ZipArchive(payload, ZipArchiveMode.Read)) {
                if (zip.Entries.Count != files.Count) throw new InvalidDataException("Incomplete archive.");
                foreach (var entry in zip.Entries) {
                    if (!files.ContainsKey(entry.FullName)) throw new InvalidDataException("Unexpected file.");
                    string path = Destination(staging, entry.FullName);
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    using (var input = entry.Open()) input.CopyTo(output);
                }
            }
            if (!Complete(staging, files)) throw new InvalidDataException("Incomplete copy.");
            Directory.Move(staging, destination);
        } finally {
            if (Directory.Exists(staging) && Plain(staging)) Directory.Delete(staging, true);
        }
        return Path.Combine(destination, App);
    }

    [STAThread]
    public static int Main() {
        Application.EnableVisualStyles();
        try {
            var home = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (String.IsNullOrEmpty(home)) throw new IOException("No local profile.");
            var cache = Path.Combine(home, "StarCraft Co-op", "Builds");
            bool first;
            using (var lockFile = new Mutex(true, @"Local\CampaignCoopExtract", out first)) {
                if (!first) return 0;
                var exe = Prepare(cache);
                var start = new ProcessStartInfo {
                    FileName = exe, WorkingDirectory = Path.GetDirectoryName(exe), UseShellExecute = false
                };
                start.EnvironmentVariables["CAMPAIGN_COOP_FOLDER"] = AppDomain.CurrentDomain.BaseDirectory;
                using (var child = Process.Start(start)) {
                    if (child == null) throw new IOException("Launcher did not start.");
                }
            }
            return 0;
        } catch (Exception) {
            MessageBox.Show("Could not prepare Campaign Co-op. Check that your Windows profile has free space " +
                "and try a fresh download. You can also extract the portable ZIP to a new folder and open " +
                "Campaign Co-op.exe there. Your campaign saves are separate.",
                "Campaign Co-op", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }
}
