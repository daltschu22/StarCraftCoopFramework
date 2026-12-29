// Load the built single-file executable and use its actual unpacker inside
// the private build directory. The normal user profile stays untouched.
using System;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;

static class PortableAudit {
    static void Check(bool ok) {
        if (!ok) throw new InvalidDataException("Portable installation did not match the expected build.");
    }

    static string Hash(Stream data) {
        using (var hash = SHA256.Create())
            return BitConverter.ToString(hash.ComputeHash(data)).Replace("-", "").ToLowerInvariant();
    }

    public static void Main(string[] args) {
        var assembly = Assembly.LoadFrom(args[0]);
        using (var zip = assembly.GetManifestResourceStream("campaign.zip")) Check(Hash(zip) == args[1]);
        using (var manifest = assembly.GetManifestResourceStream("build.json")) Check(Hash(manifest) == args[2]);
        var method = assembly.GetType("Portable", true).GetMethod("Prepare", BindingFlags.NonPublic | BindingFlags.Static);
        Func<string, string> prepare = root => (string)method.Invoke(null, new object[] { root });
        string expected = args[2].Substring(0, 16);
        var cache = Path.GetFullPath(args[3]);
        Check(!Directory.Exists(cache));
        string first = prepare(cache);
        Check(first == Path.Combine(cache, expected, "Campaign Co-op.exe") && File.Exists(first));
        var modified = File.GetLastWriteTimeUtc(first);
        Check(first == prepare(cache) && modified == File.GetLastWriteTimeUtc(first));
        var different = Path.Combine(cache, expected, "START HERE.txt");
        File.AppendAllText(different, "QA changed a file in this temporary cache");
        var second = prepare(cache);
        Check(second != first && File.Exists(second) && File.ReadAllText(different).EndsWith("temporary cache"));
        var extra = Path.Combine(Path.GetDirectoryName(second), "unknown.txt");
        File.WriteAllText(extra, "keep");
        var third = prepare(cache);
        Check(third != first && third != second && File.Exists(third) && File.ReadAllText(extra) == "keep");
        Check(third == prepare(cache));
    }
}
