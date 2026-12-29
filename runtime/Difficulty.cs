// Easy runs only on a fresh, verified Regular mission in the player's
// private staging directory. The two archives used for research are never
// opened by the launcher. No campaign objects or instructions are removed.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

internal static partial class MapTool {
    static readonly string[][] AiLevels = {
        new[] { "LOf", "MED", "HIf", "SUP" },
        new[] { "LOx", "MEx", "HIx", "SUx" }
    };
    static readonly HashSet<int> Defenders = new HashSet<int> {
        0, 1, 2, 3, 5, 8, 30, 32, 37, 38, 39, 43, 44, 47, 58, 62, 65, 66, 70, 83,
        124, 125, 144, 146, 162
    };

    static int LowerCampaignAI(byte[] data, int pos, int end) {
        if ((end - pos) % 2400 != 0) throw new InvalidDataException("Partial trigger.");
        int count = 0;
        for (; pos < end; pos += 2400) {
            for (int i = pos + 320; i < pos + 2368 && data[i+26] != 0; i += 32) {
                if ((data[i+28] & 2) != 0 || (data[i+26] != 15 && data[i+26] != 16)) continue;
                string script = Encoding.ASCII.GetString(data, i+20, 4);
                if ("TPZ".IndexOf(script[0]) < 0) continue;
                foreach (var family in AiLevels) {
                    int rating = Array.IndexOf(family, script.Substring(1));
                    if (rating <= 0) continue;
                    // Only the generic rating changes. Utility orders,
                    // story AI, race and expansion stay as supplied.
                    Encoding.ASCII.GetBytes(family[rating - 1], 0, 3, data, i+21);
                    ++count;
                    break;
                }
            }
        }
        return count;
    }

    static void EasePlacements(byte[] data, int start, int end, string[] map, string[] entry, int[] counts) {
        if ((end - start) % 36 != 0) throw new InvalidDataException("Partial placement.");
        int first = int.Parse(map[2]), second = int.Parse(map[3]);
        var eligible = new HashSet<int>();
        if (entry[2].Length > 0) {
            foreach (string value in entry[2].Split(',')) {
                int slot = int.Parse(value);
                if (slot < 1 || slot > 8 || slot == first || slot == second)
                    throw new InvalidDataException("Invalid enemy slot.");
                eligible.Add(slot);
            }
        }
        var hubs = new List<int>();
        for (int i = start; i < end; i += 36) {
            int unit = Number(data, i+8, 2);
            if (unit == 106 || unit == 154 || (unit >= 131 && unit <= 133)) hubs.Add(i);
        }
        for (int i = start; i < end; i += 36) {
            int unit = Number(data, i+8, 2);
            if (Defenders.Contains(unit) && eligible.Contains(1 + data[i+16]) &&
                (data[i+14] & 2) != 0 && (data[i+26] & 24) == 0 && data[i+17] > 75) {
                data[i+17] = 75;
                ++counts[1];
            }
            bool gas = unit == 188;
            if ((!gas && (unit < 176 || unit > 178)) || (data[i+14] & 16) == 0 || map[0] == "BZ03") continue;
            int amount = Number(data, i+20, 4), target = gas ? 7500 : 1750;
            if (amount < 100 || amount >= target) continue;
            bool friendly = false;
            foreach (int hub in hubs) {
                long dx = Number(data, i+4, 2) - Number(data, hub+4, 2);
                long dy = Number(data, i+6, 2) - Number(data, hub+6, 2);
                if (dx*dx + dy*dy > 384*384) continue;
                int owner = 1 + data[hub+16];
                friendly = owner == first || owner == second;
                if (!friendly) break;
            }
            if (!friendly) continue;
            Buffer.BlockCopy(BitConverter.GetBytes(target), 0, data, i+20, 4);
            ++counts[gas ? 3 : 2];
        }
    }

    static void Easy(byte[] data, string[] map, string[] entry) {
        var counts = new int[4];
        for (int pos = 0; pos < data.Length; ) {
            int size = Number(data, pos+4, 4);
            if (size < 0 || size > data.Length - pos - 8) throw new InvalidDataException("Section size.");
            int end = pos + 8 + size;
            string section = Encoding.ASCII.GetString(data, pos, 4);
            if (section == "TRIG") counts[0] += LowerCampaignAI(data, pos+8, end);
            if (section == "UNIT") EasePlacements(data, pos+8, end, map, entry, counts);
            pos = end;
        }
        if (counts[0] + counts[1] < 1 || !counts.SequenceEqual(entry.Skip(3).Take(4).Select(int.Parse)))
            throw new InvalidDataException("Unexpected difficulty changes for " + map[0]);
    }
}
