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

internal static partial class MapTool {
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
    [DllImport("StormLib.dll", CharSet=CharSet.Ansi, ExactSpelling=true)]
    [return: MarshalAs(UnmanagedType.I1)]
    static extern bool SFileCreateFile(IntPtr archive, string name, ulong time, uint length,
        uint locale, uint flags, out IntPtr file);
    [DllImport("StormLib.dll")]
    [return: MarshalAs(UnmanagedType.I1)]
    static extern bool SFileWriteFile(IntPtr file, byte[] data, uint length, uint compression);
    [DllImport("StormLib.dll")]
    [return: MarshalAs(UnmanagedType.I1)]
    static extern bool SFileFinishFile(IntPtr file);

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
        public int pause;
        public int channel;
        public string sound;
    }

    class Brief {
        public string objectives = "";
        public List<Cue> cues = new List<Cue>();
        public Dictionary<string,string> updates = new Dictionary<string,string>();
        public int voiceMs;
    }

    // Check the actual sample data, including chunk padding. SoundPlayer
    // needs PCM that fits in the transmission window before the next cue.
    static int VoiceDuration(byte[] data) {
        int rate = 0;
        for (int pos = 12; pos <= data.Length - 8; ) {
            string tag = Encoding.ASCII.GetString(data, pos, 4);
            int length = Number(data, pos + 4, 4);
            pos += 8;
            if (length < 0 || length > data.Length - pos) break;
            if (tag == "fmt ") {
                if (length < 16 || Number(data, pos, 2) != 1 || Number(data, pos + 2, 2) != 1 ||
                    Number(data, pos + 12, 2) != 2 || Number(data, pos + 14, 2) != 16)
                    throw new InvalidDataException("Unsupported briefing audio format.");
                rate = Number(data, pos + 4, 4);
                if (rate <= 0 || Number(data, pos + 8, 4) != rate * 2L)
                    throw new InvalidDataException("Invalid briefing sample rate.");
            }
            if (tag == "data" && length > 0 && (length & 1) == 0 && rate > 0)
                return checked((int)((length * 500L + rate - 1) / rate));
            pos += length + (length & 1);
        }
        throw new InvalidDataException("Incomplete briefing audio.");
    }

    static Brief Briefing(byte[] data, IntPtr archive, string dir, bool audit) {
        var parts = new Dictionary<string, byte[]>();
        var objectives = new HashSet<int>();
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
            if (key == "TRIG") {
                if (size % 2400 != 0) throw new InvalidDataException("Incomplete trigger section.");
                for (int n = pos; n < pos + size; n += 2400) {
                    if ((data[n + 2368] & 8) != 0) continue;
                    for (int i = n + 320; i < n + 2368 && data[i + 26] != 0; i += 32)
                        if (data[i + 26] == 12 && (data[i + 28] & 2) == 0)
                            objectives.Add(Number(data, i + 4, 4));
                }
            }
            pos += size;
        }
        int width = parts.ContainsKey("STRx") ? 4 : 2;
        byte[] strings = parts[width == 4 ? "STRx" : "STR "], briefing = parts["MBRF"];
        if (briefing.Length != 2400) throw new InvalidDataException("Unexpected briefing structure.");
        var result = new Brief();
        foreach (int id in objectives.OrderBy(k => k)) {
            string value = Text(strings, width, id);
            if (value.Length > 0) result.updates[id.ToString()] = value;
        }
        for (int i = 320; i < 2368; i += 32) {
            int kind = briefing[i + 26];
            if (kind == 0) break;
            if ((briefing[i + 28] & 2) != 0) continue;
            if (kind == 1 && result.cues.Count != 0)
                result.cues[result.cues.Count - 1].pause += Math.Max(0, Number(briefing, i + 12, 4));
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
                        int duration = VoiceDuration(bytes);
                        if (duration > cue.ms) throw new InvalidDataException("Short briefing cue.");
                        result.voiceMs += duration;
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

    static int TriggerSection(byte[] source, int count) {
        for (int pos = 0; pos < source.Length; ) {
            int size = Number(source, pos + 4, 4);
            if (size < 0 || size > source.Length - pos - 8) throw new InvalidDataException("Section size.");
            if (Encoding.ASCII.GetString(source, pos, 4) == "TRIG") {
                if (size != count * 2400) throw new InvalidDataException("Unexpected trigger count.");
                return pos + 8;
            }
            pos += size + 8;
        }
        throw new InvalidDataException("Missing trigger section.");
    }

    // P10 starts its introduction on the second human's turn. Give the first
    // human the same objective and intro switch before the first evaluation.
    // Only these two existing actions are mirrored. All spawns and endings
    // stay in the original records. Both output hashes are pinned independently.
    static byte[] SharedIntro(byte[] source) {
        int first = TriggerSection(source, 10);
        if (source[first + 2378] != 1 || source[first + 15] != 12 ||
            source[first + 14] != 1 || Number(source, first + 8, 4) != 0)
            throw new InvalidDataException("Unexpected P10 starting condition.");
        var mirror = new byte[2400];
        Buffer.BlockCopy(source, first, mirror, 0, 20);
        int count = 0;
        for (int i = first + 320; i < first + 2368; i += 32) {
            int action = source[i + 26];
            if (action != 12 && action != 13) continue;
            if ((source[i + 28] & 2) != 0 ||
                !(count == 0 && action == 12 && Number(source, i + 4, 4) == 34 ||
                  count == 1 && action == 13 && Number(source, i + 20, 4) == 0 && source[i + 27] == 4))
                throw new InvalidDataException("Unexpected P10 startup actions.");
            Buffer.BlockCopy(source, i, mirror, 320 + count++ * 32, 32);
        }
        if (count != 2) throw new InvalidDataException("Missing P10 startup actions.");
        mirror[2373] = 1;
        var output = new byte[source.Length + mirror.Length];
        Buffer.BlockCopy(source, 0, output, 0, first);
        Buffer.BlockCopy(BitConverter.GetBytes(Number(source, first - 4, 4) + mirror.Length), 0, output, first - 4, 4);
        Buffer.BlockCopy(mirror, 0, output, first, mirror.Length);
        Buffer.BlockCopy(source, first, output, first + mirror.Length, source.Length - first);
        return output;
    }

    // The two rescue transmissions can leave the commanders with different
    // wait queues. Disable the single 1000 ms Wait in record 49, keeping its
    // existing target condition, owners and victory action intact.
    static byte[] SharedDisruptor(byte[] source) {
        int target = TriggerSection(source, 89) + 48 * 2400;
        if (Number(source, target + 4, 4) != 19 || Number(source, target + 8, 4) != 0 ||
            Number(source, target + 12, 2) != 190 || source[target + 14] != 10 ||
            source[target + 15] != 2 || source[target + 35] != 0 || source[target + 2390] != 1 ||
            Number(source, target + 332, 4) != 1000 || source[target + 346] != 4 ||
            source[target + 348] != 4 || source[target + 378] != 1)
            throw new InvalidDataException("Unexpected BZ02 target rule.");
        var output = (byte[])source.Clone();
        output[target + 348] |= 2;
        return output;
    }

    // Both commanders must see the last Nexus fall before either starts
    // the retreat. Move record 7 just ahead of 5. Preserve all eleven
    // records, including every wait, defeat and victory action.
    static byte[] SharedRetreat(byte[] source) {
        int scene = TriggerSection(source, 11) + 4 * 2400;
        int gate = scene + 2 * 2400;
        if (Number(source, gate + 4, 4) != 18 || Number(source, gate + 8, 4) != 0 ||
            Number(source, gate + 12, 2) != 154 || source[gate + 14] != 1 ||
            source[gate + 15] != 2 || source[gate + 35] != 0 || source[gate + 2392] != 1 ||
            Number(source, gate + 340, 4) != 0 || source[gate + 346] != 13 || source[gate + 347] != 4 ||
            source[scene + 14] != 2 || source[scene + 15] != 11 ||
            source[scene + 16] != 0 || source[scene + 2392] != 1)
            throw new InvalidDataException("Unexpected P07 retreat rules.");
        var output = (byte[])source.Clone();
        Buffer.BlockCopy(source, gate, output, scene, 2400);
        Buffer.BlockCopy(source, scene, output, scene + 2400, gate - scene);
        return output;
    }

    // BP02 rules 10 through 16 scale the ambush to local zealot counts.
    // Every match clears switch 6. Keep those rules first and let the
    // computer handle only unmatched splits using the same wave actions.
    static byte[] SharedAmbush(byte[] source) {
        int first = TriggerSection(source, 44);
        int insert = first + 16 * 2400;
        int[] templates = { 13, 11, 10 };
        int added = templates.Length * 2400;
        var output = new byte[source.Length + added];
        Buffer.BlockCopy(source, 0, output, 0, insert);
        Buffer.BlockCopy(BitConverter.GetBytes(44 * 2400 + added), 0, output, first - 4, 4);
        for (int i = 0; i < templates.Length; i++) {
            int rule = first + (templates[i] - 1) * 2400;
            if (source[rule + 2375] != 1 || source[rule + 15] != 11 || source[rule + 16] != 6 ||
                Number(source, rule + 20, 4) != 23 || Number(source, rule + 32, 2) != 65 ||
                source[rule + 35] != 3 || source[rule + 55] != 3)
                throw new InvalidDataException("Unexpected BP02 ambush.");
            int dest = insert + i * 2400;
            Buffer.BlockCopy(source, rule, output, dest, 2400);
            // One Bring condition for Force 1 instead of two slot counts.
            Buffer.BlockCopy(BitConverter.GetBytes(18), 0, output, dest + 24, 4);
            Buffer.BlockCopy(BitConverter.GetBytes(i + 2), 0, output, dest + 28, 4);
            output[dest + 34] = (byte)(i == 2 ? 0 : 10);
            Array.Clear(output, dest + 40, 20);
        }
        Buffer.BlockCopy(source, insert, output, insert + added, source.Length - insert);
        return output;
    }

    // Scene cameras are optional for the pair. Retain all actors, waits,
    // victory checks and balance settings. Positions are one-based.
    static void CenterView(byte[] data, int first, int record, int action, int region, bool enable) {
        int start = first + (record - 1) * 2400 + 320;
        int pos = start + (action - 1) * 32;
        if (enable) {
            if (data[pos + 26] != 10 || (data[pos + 28] & 2) == 0 || Number(data, pos, 4) != region)
                throw new InvalidDataException("Unexpected camera action.");
            data[pos + 28] &= 0xfd;
        } else {
            int last = start + 63 * 32;
            if (data[last + 26] != 0) throw new InvalidDataException("No spare camera action.");
            Buffer.BlockCopy(data, pos, data, pos + 32, last - pos);
            Array.Clear(data, pos, 32);
            Buffer.BlockCopy(BitConverter.GetBytes(region), 0, data, pos, 4);
            data[pos + 26] = 10;
        }
    }

    static string ViewCopy(string file, string[] map, byte[] source, string[] easy) {
        byte[] data = (byte[])source.Clone();
        string expectedScenario, expectedMap;
        if (map[0] == "Z04" && map[7] == "2920f9ffa76eb61aca6f02abee8d909930f87f4c6258a39cb48a61aa185d531b") {
            int first = TriggerSection(data, 12);
            CenterView(data, first, 2, 17, 1, false);
            CenterView(data, first, 2, 8, 2, false);
            CenterView(data, first, 8, 16, 1, false);
            CenterView(data, first, 8, 8, 2, false);
            expectedScenario = "a575b645be4ae830f44cea19152062db280e216e969c184d72b795c52f6d92ab";
            expectedMap = "2880bdb43626c91b53259a11052401001c0788aeb7c2a37cf2d080c836948b91";
        } else if (map[0] == "P01" && map[7] == "cdcb253c5384a65b0290de17140d7ffd405e45f02bc8ed070a55f7bff051905d") {
            int first = TriggerSection(data, 15);
            CenterView(data, first, 2, 1, 1, false);
            CenterView(data, first, 4, 5, 3, false);
            CenterView(data, first, 8, 2, 5, false);
            expectedScenario = "dc3edc5e31e3ceca668f9f336967b1efd516e02795e0269348f8b752356bdbb5";
            expectedMap = "c2b3f63c92a7bf4f10082a696d2d7feba41a72acdaa5e50f73bfcdfdf8a305bb";
        } else if (map[0] == "P10" && map[7] == "22fd39ca202ebcab1b16143359f7dbeeb176f5652d5f0819d55ad5832f1752da") {
            int first = TriggerSection(data, 10);
            CenterView(data, first, 2, 4, 3, true);
            CenterView(data, first, 2, 2, 2, true);
            data = SharedIntro(data);
            expectedScenario = "4789d4240b063664c995534cfc244bd1586305b9728d9ec76b8803ad5f5374a3";
            expectedMap = "7d8d4dfa15846afcb3f0eccf4260b397930286d4874e41aa6a3df177831ef551";
        } else if (map[0] == "BP01" && map[7] == "09931299d9ec32b1996f74135eba159b2d422ae89c24367cba1aa292f03928bc") {
            int first = TriggerSection(data, 117);
            CenterView(data, first, 87, 9, 22, true);
            expectedScenario = "8de44e0d38e6cfa8158c35b00ae50600f279f07f8a75346dd95f88d76fea7a00";
            expectedMap = "ffe6390097267ea443f436ec0a2c48f50cfe49af448ae8169b7bd29d30c64e2d";
        } else if (map[0] == "BP04" && map[7] == "a89a2fb4cd898b66a2e5923fd6475a5cf7ad1b6604e6880ed3794b21ef2224c9") {
            int first = TriggerSection(data, 32);
            CenterView(data, first, 5, 2, 5, true);
            expectedScenario = "e8cec0a0c70c652e52f3f36ff32c99b6cc2ffc2212898c7db62330375f72472c";
            expectedMap = "b2488342cf94c86f7bb02308832395017e30868a768f29dc8958a4d133452ad4";
        } else throw new InvalidDataException("Unsupported camera correction.");
        return WriteCopy(file, map, data, expectedScenario, expectedMap, easy);
    }

    static string CompatibilityCopy(string file, string[] map, byte[] source, string[] easy) {
        byte[] data;
        string expectedScenario, expectedMap;
        if (map[0] == "P07" && map[7] == "e62f5a8171d58004ff326df160ed3642b10846d1a3f6f52168ebb0cd589eccd6") {
            data = SharedRetreat(source);
            expectedScenario = "fceec53d56328fd0cb240d4bea53b9bfc83db585f15aadfdcde15699690785cd";
            expectedMap = "f6d680bc3d592bd3ab08d71ca5a0ef64591136eee74c34883f50a2851c73c66e";
        } else if (map[0] == "P10" && map[7] == "22fd39ca202ebcab1b16143359f7dbeeb176f5652d5f0819d55ad5832f1752da") {
            data = SharedIntro(source);
            expectedScenario = "47aa96c401d36d6a0122d3c51eccfcfc8d6a8ef5c5683d4494375f92db19dd62";
            expectedMap = "7bcd734567ae702b649aef8657adda48dedfdefc56b915a4d83c51e8bb898748";
        } else if (map[0] == "BP02" && map[7] == "0279dc72bde3a36aa7aabe43ec6d84150ea736f0292de1471cd00de91d21c362") {
            data = SharedAmbush(source);
            expectedScenario = "4a8cf5ee9b548658afd4e891b86807fe7f285fa528c5310bdba48f8cdd6a209c";
            expectedMap = "291b02865a7270b4f97560ce69b443ba3d2f0872c247c5100929dac43cafb3c6";
        } else if (map[0] == "BT06" && map[7] == "fcaea66899690e6e11ac54b86461ff4f8d3910354fbbff19ad1218fa9c7edf67") {
            // Arm the original last-building defeat after the player force
            // lands, instead of waiting for a building from the air support.
            int first = TriggerSection(source, 75);
            int gate = first + 22 * 2400, defeat = first + 8 * 2400;
            if (source[gate + 4] != 21 || source[gate + 8] != 1 || source[gate + 12] != 231 ||
                source[gate + 15] != 2 || source[gate + 340] != 3 || source[gate + 346] != 13 ||
                source[gate + 347] != 4 || source[gate + 2390] != 1 ||
                source[defeat + 4] != 18 || source[defeat + 36] != 3 || source[defeat + 378] != 2)
                throw new InvalidDataException("Unexpected BT06 landing or defeat rule.");
            data = (byte[])source.Clone();
            data[gate + 4] = 18;
            expectedScenario = "49d61531a4aa92ee38ada6994dc9afc474786a8e2d43a33cae4b8d45ad7ae2e9";
            expectedMap = "f6fb6589f9d98058fcde57346a34518363a16bb0c297208bf0f35d5976758c6a";
        } else if (map[0] == "BT08" && map[7] == "3733a76902a504092014daf65863fabe5f8c40591af341096b27bab6349fa0d7") {
            // Once the medics capture all four beacons, script 44 clears
            // the enemy bases. Apply the same end-scene guard used by the
            // surrender announcements to the two computer army transfers.
            data = (byte[])source.Clone();
            int first = TriggerSection(data, 77);
            foreach (int number in new[] { 9, 71 }) {
                int rule = first + (number - 1) * 2400;
                int notice = first + (number == 9 ? 28 : 29) * 2400;
                if (data[rule + 35] != 0 || data[rule + 346] != 48 || data[rule + 378] != 48 ||
                    data[rule + 410] != 48 || data[rule + 16] != data[notice + 16] ||
                    data[notice + 34] != 3 || data[notice + 35] != 11 || data[notice + 36] != 7)
                    throw new InvalidDataException("Unexpected BT08 army transfer.");
                Buffer.BlockCopy(data, notice + 20, data, rule + 20, 20);
            }
            expectedScenario = "2bf3a7ec8204b8bf75091ea1ecbcd159d2b0d559cc9973b75a166fcd8b089cd3";
            expectedMap = "973b1034ecd17d936a0eedef484d1cb936d959cf9b5f384d5a5bd2e66b3e8155";
        } else if (map[0] == "BZ02" && map[7] == "0a5af4f3e26e5c7194147e8edb5e5cad1390b446e3129eed64a0c8082179cf35") {
            data = SharedDisruptor(source);
            expectedScenario = "d5d185156601055ed310d1a1258a31a330a7a15c6566b1942f75b3eb8781e997";
            expectedMap = "ce040fb3d386ca91e7cd9d5adba0084d77aa2c917cbc887ed18cc8316943b6bd";
        } else throw new InvalidDataException("Unsupported compatibility copy.");
        return WriteCopy(file, map, data, expectedScenario, expectedMap, easy);
    }

    static string WriteCopy(string file, string[] map, byte[] data, string expectedScenario, string expectedMap, string[] easy) {
        using (var stream = new MemoryStream(data))
            if (Sha(stream) != expectedScenario)
                throw new InvalidDataException("Unexpected corrected scenario.");
        if (easy != null) {
            if (easy.Length != 10 || easy[7] != expectedScenario)
                throw new InvalidDataException("Wrong source for Easy difficulty.");
            Easy(data, map, easy);
            using (var stream = new MemoryStream(data))
                if (Sha(stream) != easy[8]) throw new InvalidDataException("Unexpected Easy scenario.");
            expectedMap = easy[9];
        }
        ReplaceStagedScenario(file, data);
        using (var stream = File.OpenRead(file)) {
            var digest = Sha(stream);
            if (digest != expectedMap) throw new InvalidDataException("Staged map digest differs for " + map[0]);
            return digest;
        }
    }

    static void ReplaceStagedScenario(string file, byte[] data) {
        IntPtr archive, member;
        if (!SFileOpenArchive(file, 0, 0, out archive)) throw new InvalidDataException("Cannot open staged map.");
        try {
            if (!SFileCreateFile(archive, Scenario, 0, (uint)data.Length, 0, 0x80000200, out member))
                throw new InvalidDataException("Cannot prepare staged scenario.");
            try {
                if (!SFileWriteFile(member, data, (uint)data.Length, 2))
                    throw new InvalidDataException("Cannot write staged scenario.");
            } finally {
                if (!SFileFinishFile(member)) throw new InvalidDataException("Cannot finish staged scenario.");
            }
        } finally { SFileCloseArchive(archive); }
        if (!SFileOpenArchive(file, 0, 0x100, out archive)) throw new InvalidDataException("Cannot verify staged map.");
        try {
            if (!data.SequenceEqual(Read(archive, Scenario, false))) throw new InvalidDataException("Wrong scenario.");
        } finally { SFileCloseArchive(archive); }
    }

    static Stream OpenMap(ZipArchive zip, string folder, string name) {
        const int maximum = 64 * 1024 * 1024;
        if (zip != null) {
            var entry = zip.Entries.Single(e => e.FullName == "CoopCampaign_v1.2.3/" + name);
            if (entry.Length < 1 || entry.Length > maximum)
                throw new InvalidDataException("Unexpected map size.");
            return entry.Open();
        }
        string file = Path.GetFullPath(Path.Combine(folder, name));
        if (!file.StartsWith(folder, StringComparison.OrdinalIgnoreCase) ||
            name.Contains("..") || Path.IsPathRooted(name))
            throw new InvalidDataException("Unexpected map path.");
        var info = new FileInfo(file);
        if (!info.Exists || info.Length < 1 || info.Length > maximum)
            throw new InvalidDataException("Missing or incomplete map. Check the campaign folder.");
        return File.OpenRead(file);
    }

    static void Stage(ZipArchive zip, string folder, string[] map, string dir, bool audit, bool compatible = false,
                      bool views = false, string[] easy = null) {
        string id = map[0];
        string filename = "mission" + (map[8].EndsWith(".scm", StringComparison.OrdinalIgnoreCase) ? ".scm" : ".scx");
        string path = Path.Combine(dir, filename);
        using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None)) {
            using (var input = OpenMap(zip, folder, map[8])) input.CopyTo(output);
            output.Position = 0;
            if (Sha(output) != map[6]) throw new InvalidDataException("Map digest differs for " + id);
        }
        IntPtr mpq;
        if (!SFileOpenArchive(path, 0, 0x100, out mpq)) throw new InvalidDataException("Cannot open map.");
        byte[] data;
        Brief brief;
        try {
            data = Read(mpq, Scenario, false);
            using (var stream = new MemoryStream(data))
                if (Sha(stream) != map[7]) throw new InvalidDataException("Scenario digest differs for " + id);
            brief = Briefing(data, mpq, dir, audit);
        } finally { SFileCloseArchive(mpq); }
        string digest = views ? ViewCopy(path, map, data, easy) :
            compatible ? CompatibilityCopy(path, map, data, easy) :
            easy != null ? WriteCopy(path, map, data, map[7], map[6], easy) : map[6];
        if (audit) {
            Console.WriteLine("{0}\t{1}\t{2}\t{3}\t{4}\t{5}\t{6}", id, brief.objectives.Length > 0 ? 1 : 0,
                brief.cues.Count, brief.cues.Count(c => c.text.Length > 0), brief.cues.Count(c => c.sound != null),
                brief.updates.Count, brief.voiceMs);
            File.Delete(path);
        } else {
            Console.WriteLine(Json.Serialize(new { id, filename, source = map[6], sha256 = digest, brief }));
        }
    }

    static int Main(string[] args) {
        Console.OutputEncoding = new UTF8Encoding(false);
        try {
            bool easier = args.Length >= 5 && args[args.Length - 1] == "--easy";
            if (easier) Array.Resize(ref args, args.Length - 1);
            bool compatible = args.Length == 5 && (
                (args[4] == "--shared-retreat" && args[2] == "P07") ||
                (args[4] == "--shared-intro" && args[2] == "P10") ||
                (args[4] == "--shared-ambush" && args[2] == "BP02") ||
                (args[4] == "--shared-landing" && args[2] == "BT06") ||
                (args[4] == "--shared-surrender" && args[2] == "BT08") ||
                (args[4] == "--shared-disruptor" && args[2] == "BZ02"));
            bool views = args.Length == 5 && args[4] == "--story-views" && args[2] != "--audit";
            if (args.Length != 4 && !compatible && !views) throw new ArgumentException("Expected catalog, archive, mission or --audit and fresh folder.");
            using (var storm = File.OpenRead(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "StormLib.dll")))
                if (Sha(storm) != StormDigest) throw new InvalidDataException("StormLib version differs.");
            string dir = Path.GetFullPath(args[3]);
            bool audit = args[2] == "--audit";
            string[] easy = null;
            if (easier) {
                if (audit) throw new ArgumentException("Select a single mission for Easy.");
                var path = Path.Combine(Path.GetDirectoryName(Path.GetFullPath(args[0])), "difficulty.tsv");
                easy = File.ReadLines(path, Encoding.UTF8).Skip(1).Select(line => line.Split('\t'))
                    .Single(row => row[0] == args[2] && row[1] == (views ? "1" : "0"));
            }
            if (Directory.Exists(dir)) throw new ArgumentException("Use a fresh map directory.");
            var maps = File.ReadLines(args[0], Encoding.UTF8).Skip(1).Select(l => l.Split('\t')).ToList();
            if (maps.Count != 78) throw new InvalidDataException("Unexpected map catalog.");
            string folder = Directory.Exists(args[1]) ? Path.GetFullPath(args[1]).TrimEnd('\\', '/') + "\\" : null;
            using (var pack = folder == null ? File.OpenRead(args[1]) : null) {
                if (pack != null && (pack.Length != 516918152 || Sha(pack) != PackDigest))
                    throw new InvalidDataException("Select the unmodified CoopCampaign_v1.2.3.35.zip archive.");
                if (pack != null) pack.Position = 0;
                Directory.CreateDirectory(dir);
                using (var zip = pack == null ? null : new ZipArchive(pack, ZipArchiveMode.Read)) {
                    if (audit) {
                        Console.WriteLine("map\tobjectives\tcues\ttext_cues\tlocal_voices\tobjective_updates\tvoice_ms");
                        foreach (var map in maps) Stage(zip, folder, map, dir, true,
                            map[0] == "P07" || map[0] == "P10" || map[0] == "BP02" ||
                            map[0] == "BT06" || map[0] == "BT08" || map[0] == "BZ02");
                        Directory.Delete(dir);
                    } else {
                        Stage(zip, folder, maps.Single(m => m[0] == args[2]), dir, false, compatible, views, easy);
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
