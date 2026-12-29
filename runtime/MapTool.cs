// Local staging for the free co-op launcher. No network or game installation writes.
// Requires Windows .NET Framework 4.8 and the pinned x64 StormLib next to this tool.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;

internal static class MapTool {
    const string PackDigest = "977e0364b308d15e4b213a360f4a59dadd8552799a814d85f75e9d4a921e2953";
    const string StormDigest = "93321f6f030be5d7d79eb4cbf433d6ef7e83ce20d47d8963717f207d54afbe16";
    const string Scenario = @"staredit\scenario.chk";
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    [DllImport("StormLib.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
    [return: MarshalAs(UnmanagedType.I1)]
    static extern bool SFileOpenArchive(string path, uint priority, uint flags, out IntPtr archive);
    [DllImport("StormLib.dll", CharSet=CharSet.Ansi, ExactSpelling=true)]
    [return: MarshalAs(UnmanagedType.I1)]
    static extern bool SFileOpenFileEx(IntPtr archive, string name, uint scope, out IntPtr file);
    [DllImport("StormLib.dll")]
    static extern uint SFileGetFileSize(IntPtr file, out uint high);
    [DllImport("StormLib.dll")]
    [return: MarshalAs(UnmanagedType.I1)]
    static extern bool SFileReadFile(IntPtr file, [Out] byte[] data, uint size, out uint read, IntPtr overlapped);
    [DllImport("StormLib.dll")] static extern void SFileCloseFile(IntPtr file);
    [DllImport("StormLib.dll")] static extern void SFileCloseArchive(IntPtr archive);

    static string Sha(Stream stream) {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(stream)).Replace("-", "").ToLowerInvariant();
    }

    static byte[] Read(IntPtr mpq, string path, bool optional) {
        IntPtr file;
        if (!SFileOpenFileEx(mpq, path, 0, out file)) {
            if (optional) return null;
            throw new InvalidDataException("Missing scenario in map.");
        }
        try {
            uint high, count;
            uint size = SFileGetFileSize(file, out high);
            if (high != 0 || size == 0 || size > 32 * 1024 * 1024)
                throw new InvalidDataException("Invalid map member size.");
            var data = new byte[size];
            if (!SFileReadFile(file, data, size, out count, IntPtr.Zero) || count != size)
                throw new InvalidDataException("Could not read map member.");
            return data;
        } finally { SFileCloseFile(file); }
    }

    static int Number(byte[] data, int offset, int width) {
        if (offset < 0 || offset > data.Length - width) throw new InvalidDataException("Invalid map offset.");
        return width == 2 ? BitConverter.ToUInt16(data, offset) : BitConverter.ToInt32(data, offset);
    }

    static string Text(byte[] strings, int width, int index) {
        if (index == 0) return "";
        if (index < 1 || index > Number(strings, 0, width)) throw new InvalidDataException("Invalid briefing string.");
        int offset = Number(strings, checked(width * index), width);
        if (offset <= 0 || offset >= strings.Length) return "";
        int end = Array.IndexOf<byte>(strings, 0, offset);
        if (end < 0) throw new InvalidDataException("Unterminated briefing string.");
        string raw;
        try { raw = new UTF8Encoding(false, true).GetString(strings, offset, end - offset); }
        catch (DecoderFallbackException) { raw = Encoding.GetEncoding(1252).GetString(strings, offset, end - offset); }
        return new string(raw.Where(c => !Char.IsControl(c) || c == '\n' || c == '\t').ToArray()).Trim();
    }

    class Cue {
        public string text;
        public int ms;
        public int channel;
        public string sound;
    }

    class Brief {
        public string objectives = "";
        public List<Cue> cues = new List<Cue>();
    }

    static Brief Briefing(byte[] data, IntPtr archive, string dir, bool audit) {
        var parts = new Dictionary<string, byte[]>();
        for (int pos = 0; pos < data.Length; ) {
            int size = Number(data, pos + 4, 4);
            string key = Encoding.ASCII.GetString(data, pos, 4);
            pos += 8;
            if (size < 0 || size > data.Length - pos) throw new InvalidDataException("Invalid map section.");
            if (key == "STR " || key == "STRx" || key == "MBRF") {
                var section = new byte[size];
                Buffer.BlockCopy(data, pos, section, 0, size);
                parts[key] = section;
            }
            pos += size;
        }
        int width = parts.ContainsKey("STRx") ? 4 : 2;
        byte[] strings = parts[width == 4 ? "STRx" : "STR "], briefing = parts["MBRF"];
        if (briefing.Length != 2400) throw new InvalidDataException("Unexpected briefing structure.");
        var result = new Brief();
        for (int i = 320; i < 2368; i += 32) {
            int kind = briefing[i + 26];
            if (kind == 0) break;
            if ((briefing[i + 28] & 2) != 0) continue;
            if (kind != 3 && kind != 4 && kind != 8) continue;
            var text = Text(strings, width, Number(briefing, i + 4, 4));
            if (kind == 4) {
                result.objectives = text;
                continue;
            }
            var cue = new Cue {
                text = text, channel = Number(briefing, i + 16, 4),
                ms = Math.Max(0, Number(briefing, i + 12, 4)),
            };
            if (kind == 8) {
                string wav = Text(strings, width, Number(briefing, i + 8, 4));
                if (wav.EndsWith(".wav", StringComparison.OrdinalIgnoreCase)) {
                    byte[] bytes = Read(archive, wav, true);
                    if (bytes != null && bytes.Length >= 12 && Encoding.ASCII.GetString(bytes, 0, 4) == "RIFF"
                        && Encoding.ASCII.GetString(bytes, 8, 4) == "WAVE") {
                        cue.sound = "voice-" + result.cues.Count + ".wav";
                        // Never use the archive's member name as a filesystem path.
                        if (!audit) {
                            using (var f = new FileStream(Path.Combine(dir, cue.sound), FileMode.CreateNew))
                                f.Write(bytes, 0, bytes.Length);
                        }
                    }
                }
            }
            if (text.Length > 0 || cue.sound != null) result.cues.Add(cue);
        }
        return result;
    }

    static void Stage(ZipArchive zip, string[] map, string dir, bool audit) {
        string id = map[0];
        var entry = zip.Entries.Single(e => e.FullName == "CoopCampaign_v1.2.3/" + map[8]);
        if (entry.Length < 1 || entry.Length > 64 * 1024 * 1024)
            throw new InvalidDataException("Unexpected map size.");
        string filename = "mission" + (map[8].EndsWith(".scm", StringComparison.OrdinalIgnoreCase) ? ".scm" : ".scx");
        string path = Path.Combine(dir, filename);
        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None)) {
            using (var input = entry.Open()) input.CopyTo(output);
            output.Position = 0;
            if (Sha(output) != map[6]) throw new InvalidDataException("Map digest differs for " + id);
        }
        IntPtr mpq;
        if (!SFileOpenArchive(path, 0, 0x100, out mpq)) throw new InvalidDataException("Cannot open map.");
        try {
            byte[] data = Read(mpq, Scenario, false);
            using (var stream = new MemoryStream(data))
                if (Sha(stream) != map[7]) throw new InvalidDataException("Scenario digest differs for " + id);
            var brief = Briefing(data, mpq, dir, audit);
            if (audit) {
                Console.WriteLine("{0}\t{1}\t{2}\t{3}\t{4}", id, brief.objectives.Length > 0 ? 1 : 0,
                    brief.cues.Count, brief.cues.Count(c => c.text.Length > 0), brief.cues.Count(c => c.sound != null));
            } else {
                Console.WriteLine(Json.Serialize(new { id, filename, sha256 = map[6], brief }));
            }
        } finally { SFileCloseArchive(mpq); }
        if (audit) File.Delete(path);
    }

    static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            if (args.Length != 4) throw new ArgumentException("Expected catalog, archive, mission or --audit and fresh folder.");
            using (var storm = File.OpenRead(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "StormLib.dll")))
                if (Sha(storm) != StormDigest) throw new InvalidDataException("StormLib version differs.");
            string dir = Path.GetFullPath(args[3]);
            bool audit = args[2] == "--audit";
            if (Directory.Exists(dir)) throw new ArgumentException("Use a fresh map directory.");
            var maps = File.ReadLines(args[0], Encoding.UTF8).Skip(1).Select(l => l.Split('\t')).ToList();
            if (maps.Count != 78) throw new InvalidDataException("Unexpected map catalog.");
            using (var pack = File.OpenRead(args[1])) {
                if (pack.Length != 516918152 || Sha(pack) != PackDigest)
                    throw new InvalidDataException("Select the unmodified CoopCampaign_v1.2.3.35.zip archive.");
                pack.Position = 0;
                Directory.CreateDirectory(dir);
                using (var zip = new ZipArchive(pack, ZipArchiveMode.Read)) {
                    if (audit) {
                        Console.WriteLine("map\tobjectives\tcues\ttext_cues\tlocal_voices");
                        foreach (var map in maps) Stage(zip, map, dir, true);
                        Directory.Delete(dir);
                    } else {
                        Stage(zip, maps.Single(m => m[0] == args[2]), dir, false);
                    }
                }
            }
            return 0;
        } catch (Exception ex) {
            Console.Error.WriteLine(ex.Message);
            return 1;
        }
    }
}
