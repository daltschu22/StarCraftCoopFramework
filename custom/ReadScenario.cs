// Export just the CHK from one verified private copy. No MPQ path from
// the map is used as a filesystem path, and the input opens read-only.
using System;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Collections.Generic;

internal static partial class MapTool {
    // The launcher sends the complete amended CHK over stdin. Only create
    // a new archive in its staging area. Verify the member after writing.
    internal static int Variant(string source, string target) {
        using (var dll = File.OpenRead(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "StormLib.dll")))
            if (Sha(dll) != StormDigest) throw new InvalidDataException("Unexpected StormLib.");
        using (var input = Console.OpenStandardInput())
        using (var data = new MemoryStream()) {
            byte[] chunk = new byte[65536];
            int count;
            while ((count = input.Read(chunk, 0, chunk.Length)) != 0) {
                if (data.Length + count > 32 * 1024 * 1024) throw new InvalidDataException();
                data.Write(chunk, 0, count);
            }
            if (data.Length < 8) throw new InvalidDataException();
            File.Copy(source, target, false);
            ReplaceStagedScenario(target, data.ToArray());
        }
        return 0;
    }

    internal static int Inspect(string[] args) {
        if (args.Length != 1) throw new ArgumentException("Expected one map.");
        using (var f = File.OpenRead(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "StormLib.dll")))
            if (Sha(f) != StormDigest) throw new InvalidDataException("Unexpected StormLib.");
        IntPtr handle;
        if (!SFileOpenArchive(Path.GetFullPath(args[0]), 0, 0x100, out handle))
            throw new InvalidDataException("Cannot open the map archive.");
        try {
            byte[] scenario = Read(handle, Scenario, false);
            using (var output = Console.OpenStandardOutput())
                output.Write(scenario, 0, scenario.Length);
            return 0;
        } finally {
            SFileCloseArchive(handle);
        }
    }
}

internal static class ReadScenario {
    static void Zip(string path, string target, bool write) {
        var root = Path.GetFullPath(write ? path : target).TrimEnd('\\') + "\\";
        if (write) {
            using (var output = new FileStream(target, FileMode.CreateNew))
            using (var zip = new ZipArchive(output, ZipArchiveMode.Create)) {
                foreach (string file in Directory.GetFiles(root, "*", SearchOption.AllDirectories).OrderBy(n => n, StringComparer.Ordinal)) {
                    var item = zip.CreateEntry(file.Substring(root.Length).Replace('\\', '/'), CompressionLevel.Optimal);
                    item.LastWriteTime = new DateTimeOffset(2000, 1, 1, 0, 0, 0, TimeSpan.Zero);
                    using (var from = File.OpenRead(file))
                    using (var to = item.Open()) from.CopyTo(to);
                }
            }
            return;
        }
        if (Directory.Exists(target) || File.Exists(target)) throw new IOException();
        Directory.CreateDirectory(target);
        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        using (var input = File.OpenRead(path))
        using (var zip = new ZipArchive(input, ZipArchiveMode.Read)) {
            bool mod = zip.GetEntry("mod.json") != null;
            if (zip.Entries.Count > (mod ? 4296 : 199)) throw new InvalidDataException();
            long total = 0;
            int assets = 0;
            foreach (var item in zip.Entries) {
                string name = item.FullName;
                int type = (item.ExternalAttributes >> 16) & 0xf000;
                if ((type != 0 && type != 0x8000) ||
                    (item.ExternalAttributes & (int)(FileAttributes.Directory | FileAttributes.ReparsePoint)) != 0)
                    throw new InvalidDataException();
                if (!names.Add(name) || name.Length > 220 || name.Split('/').Any(p =>
                    p.Length == 0 || p.EndsWith(".") || p.EndsWith(" ") || p.IndexOfAny(Path.GetInvalidFileNameChars()) >= 0 ||
                    System.Text.RegularExpressions.Regex.IsMatch(p, @"^(CON|PRN|AUX|NUL|COM\d|LPT\d)(\.|$)",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase))) throw new InvalidDataException();
                bool manifest = name == "campaign.json" || name == "mod.json";
                bool asset = mod && name.StartsWith("assets/", StringComparison.Ordinal);
                if (asset) {
                    if (++assets > 4096 || !System.Text.RegularExpressions.Regex.IsMatch(name,
                        @"^assets/[a-zA-Z0-9_ ./-]+\.(anim|bin|cv5|dat|dds|fol|grp|json|lo[dfgosu]|ogg|pcx|png|tbl|vf4|vr4|vx4ex|wav|webm|wpe)$",
                        System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.CultureInvariant))
                        throw new InvalidDataException();
                } else if (!manifest && !new[] { ".scm", ".scx" }.Contains(Path.GetExtension(name).ToLowerInvariant())) throw new InvalidDataException();
                if (item.Length < 1 || item.Length > (manifest ? 262144 : asset ? 134217728 : 67108864) ||
                    (total += item.Length) > 1073741824) throw new InvalidDataException();
                string file = Path.GetFullPath(Path.Combine(root, name));
                if (!file.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                Directory.CreateDirectory(Path.GetDirectoryName(file));
                using (var from = item.Open())
                using (var to = new FileStream(file, FileMode.CreateNew)) {
                    var buffer = new byte[65536];
                    int count;
                    while ((count = from.Read(buffer, 0, buffer.Length)) != 0) {
                        if (to.Length + count > item.Length) throw new InvalidDataException();
                        to.Write(buffer, 0, count);
                    }
                    if (to.Length != item.Length) throw new InvalidDataException();
                }
            }
            Console.WriteLine(zip.Entries.Count);
        }
    }

    static int Main(string[] args) {
        try {
            if (args.Length == 3 && args[0] == "--variant") return MapTool.Variant(args[1], args[2]);
            if (args.Length == 3 && (args[0] == "--write" || args[0] == "--read")) {
                Zip(args[1], args[2], args[0] == "--write");
                return 0;
            }
            return MapTool.Inspect(args);
        }
        catch (Exception) { Console.Error.WriteLine("Cannot read scenario.chk from the map."); return 1; }
    }
}
