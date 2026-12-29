// Author kit only. Only touch a fresh copy in the CLI's scratch directory.
using System;
using System.IO;

internal static partial class MapTool {
    internal static void WriteNewMap(string source, string scenario, string target) {
        using (var dll = File.OpenRead(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "StormLib.dll")))
            if (Sha(dll) != StormDigest) throw new InvalidDataException();
        long length = new FileInfo(scenario).Length;
        if (length < 8 || length > 32 * 1024 * 1024) throw new InvalidDataException();
        File.Copy(source, target, false);
        ReplaceStagedScenario(target, File.ReadAllBytes(scenario));
    }
}

internal static class EditCopy {
    static int Main(string[] args) {
        if (args.Length != 3) return 1;
        try {
            MapTool.WriteNewMap(args[0], args[1], args[2]);
            return 0;
        } catch (Exception) {
            Console.Error.WriteLine("Cannot save and reopen the new map.");
            return 1;
        }
    }
}
