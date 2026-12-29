using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text;

static class PackCommand {
    // Pass paths straight to bundled Node, including spaces and trailing slashes.
    static string Quote(string value) {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char c in value) {
            if (c == '\\') { ++slashes; continue; }
            if (c == '"') result.Append('\\', slashes * 2 + 1);
            else result.Append('\\', slashes);
            slashes = 0;
            result.Append(c);
        }
        return result.Append('\\', slashes * 2).Append('"').ToString();
    }

    static int Main(string[] args) {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var config = new ProcessStartInfo {
            FileName = Path.Combine(root, @"bin\node.exe"),
            Arguments = "--no-warnings " + Quote(Path.Combine(root, @"custom\cli.mjs")) + " " +
                String.Join(" ", args.Select(Quote)),
            UseShellExecute = false
        };
        config.EnvironmentVariables.Remove("NODE_OPTIONS");
        config.EnvironmentVariables.Remove("NODE_PATH");
        try {
            using (var child = Process.Start(config)) {
                child.WaitForExit();
                return child.ExitCode;
            }
        } catch {
            Console.WriteLine("{\"schema\":1,\"ok\":false,\"error\":\"Extract the complete map kit.\"}");
            return 1;
        }
    }
}
