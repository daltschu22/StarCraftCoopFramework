// Integration exercise for the extracted application. No simulated worker,
// profile reuse, clipboard access or interaction with the user's desktop.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

static partial class WindowAudit {
    static IEnumerable<Control> All(Control parent) {
        foreach (Control c in parent.Controls) {
            yield return c;
            foreach (var child in All(c)) yield return child;
        }
    }

    static void WaitFor(Func<bool> ready, string stage, int seconds = 75) {
        var watch = Stopwatch.StartNew();
        while (!ready()) {
            Application.DoEvents();
            Thread.Sleep(25);
            if (watch.Elapsed.TotalSeconds > seconds) throw new Exception("Timed out at " + stage);
        }
    }

    [STAThread]
    public static int Main(string[] args) {
        try {
            string root = AppDomain.CurrentDomain.BaseDirectory;
            // The portable audit already nests the EXE under a cache and a build ID.
            // A profile inside it can exceed .NET Framework's path limit staging T07.
            string profile = Path.Combine(Path.GetTempPath(), "Coop UI " + Guid.NewGuid().ToString("N"));
            Environment.SetEnvironmentVariable("COOP_TEST_PROFILE", null);
            Environment.SetEnvironmentVariable("LOCALAPPDATA", profile);
            // The outer EXE passes its own directory to the unpacked app.
            var campaign = Path.GetFullPath(args[0]);
            var folder = Directory.Exists(campaign);
            var adjacent = folder || Path.GetFileName(campaign).Equals("CoopCampaign_v1.2.3.35.zip", StringComparison.OrdinalIgnoreCase);
            Environment.SetEnvironmentVariable("CAMPAIGN_COOP_FOLDER", folder ? campaign : Path.GetDirectoryName(campaign));
            Directory.CreateDirectory(profile);
            try {
                var exe = Assembly.LoadFrom(Path.Combine(root, "Campaign Co-op.exe"));
                var type = exe.GetType("CampaignWindow", true);
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var view = (Form)Activator.CreateInstance(type, true)) {
                    view.StartPosition = FormStartPosition.Manual;
                    view.Location = new System.Drawing.Point(-12000, -12000);
                    view.Opacity = 0;
                    view.ShowInTaskbar = false;
                    view.Show();
                    var flags = BindingFlags.Instance | BindingFlags.NonPublic;
                    type.GetMethod("StartLauncher", flags).Invoke(view, null);
                    Func<string, Button> button = text => All(view).OfType<Button>().FirstOrDefault(b => b.Text == text);
                    Func<string, TextBox> box = name => All(view).OfType<TextBox>().First(b => b.AccessibleName == name);
                    WaitFor(() => button("Open story campaigns") != null, "home");
                    if (button("Open file…") == null || button("Open folder…") == null ||
                        button("Join private room").Enabled || button("Home").Visible)
                        throw new Exception("Missing first-run actions");
                    button("Library").PerformClick();
                    if (button("Resume campaign") != null || button("Open story campaigns") == null)
                        throw new Exception("Empty library must offer a new game");
                    button("Back to Home").PerformClick();
                    var menu = (ContextMenuStrip)type.GetField("logsMenu", flags).GetValue(view);
                    if (!menu.Items.Cast<ToolStripItem>().Select(i => i.Text).SequenceEqual(new[] { "Game logs", "Open latest log" }))
                        throw new Exception("Missing log commands");
                    var log = button("Logs  ▾");
                    button("Open story campaigns").PerformClick();
                    if (log == null || !log.Visible || !log.Enabled) throw new Exception("Missing home log button");
                    var logFile = (string)type.GetMethod("ConnectionLogPath", flags).Invoke(view, null);
                    if (!File.Exists(logFile) || !File.ReadAllText(logFile).Contains("setup opened"))
                        throw new Exception("Missing startup log");
                    // Match the exact location even when another ZIP exists elsewhere.
                    var foundGame = type.GetField("install", flags);
                    var foundPack = type.GetField("archive", flags);
                    Func<bool> discovered = () =>
                        File.Exists(Path.Combine((string)foundGame.GetValue(view), "x86_64", "StarCraft.exe")) &&
                        (!adjacent || String.Equals((string)foundPack.GetValue(view), campaign, StringComparison.OrdinalIgnoreCase));
                    if (!discovered()) throw new Exception("First-run discovery failed");
                    if (All(view).OfType<TextBox>().Any(b => b.AccessibleName == "StarCraft folder") ||
                        button("Browse…") != null || button("Find StarCraft") != null)
                        throw new Exception("Game location belongs in Game settings only");
                    box("Campaign ZIP or folder").Clear();
                    if (button("Choose story maps") == null) throw new Exception("Missing setup guidance");
                    button("Game settings").PerformClick();
                    box("StarCraft folder").Clear();
                    button("Find StarCraft").PerformClick();
                    if (String.IsNullOrEmpty((string)foundGame.GetValue(view)) || button("Browse…") == null)
                        throw new Exception("Missing game location controls");
                    button("Cancel").PerformClick();
                    if (box("Campaign ZIP or folder").Text != "") throw new Exception("Settings changed the map selection");
                    button("Find maps").PerformClick();
                    if (!discovered()) throw new Exception("Rediscovery failed");
                    if (adjacent && !folder) {
                        box("Campaign ZIP or folder").Clear();
                        button("Home").PerformClick();
                        type.GetMethod("SelectSource", flags).Invoke(view, new object[] { campaign });
                        if (button("Choose map ZIP…") == null || !discovered())
                            throw new Exception("The community ZIP should open story setup from Home");
                    }
                    var menus = All(view).OfType<ComboBox>().ToArray();
                    var episodes = menus.Single(m => m.AccessibleName == "Episode");
                    var missions = menus.Single(m => m.AccessibleName == "Starting mission");
                    var names = new HashSet<string>();
                    for (int i = 0; i < episodes.Items.Count; ++i) {
                        episodes.SelectedIndex = i;
                        for (int n = 0; n < missions.Items.Count; ++n) {
                            missions.SelectedIndex = n;
                            if (!names.Add(missions.Text)) throw new Exception("Repeated mission");
                        }
                    }
                    if (episodes.Items.Count != 6 || names.Count != 78) throw new Exception("Missing missions");
                    button("Join a friend").PerformClick();
                    if (button("Join private room").Enabled) throw new Exception("Empty invitation accepted");
                    box("Private invitation").Text = "local input only";
                    if (!button("Join private room").Enabled) throw new Exception("Invitation field failed");
                    button("Join private room").PerformClick();
                    WaitFor(() => All(view).OfType<Label>().Any(l => l.Text.StartsWith("Paste the full invitation")), "inline error");
                    if (!button("Join private room").Enabled || box("Private invitation").SelectedText != "local input only")
                        throw new Exception("Invitation correction lost the input");
                    box("Private invitation").Clear();
                    button("Host campaign").PerformClick();
                    box("Campaign ZIP or folder").Text = profile;
                    button("Check files").PerformClick();
                    WaitFor(() => button("Back to setup") != null, "bad ZIP");
                    if (!button("Open connection log").Visible) throw new Exception("Missing failure log button");
                    button("Back to setup").PerformClick();
                    WaitFor(() => button("Check files") != null, "return");
                    box("Campaign ZIP or folder").Text = Directory.Exists(args[0]) ?
                        Path.Combine(args[0], "CoopCampaignbw") : args[0];
                    Func<string, CheckBox> option = text => All(view).OfType<CheckBox>().Single(x => x.Text == text);
                    const string camera = "Move the camera to story scenes";
                    const string zoom = "Allow extended zoom out";
                    button("Game settings").PerformClick();
                    box("StarCraft folder").Text = Path.Combine(args[1], "x86_64", "StarCraft.exe");
                    if (!option(camera).Checked) throw new Exception("Missing story cameras");
                    if (option(zoom).Checked) throw new Exception("Extended zoom should start off");
                    option(zoom).Checked = true;
                    option(camera).Checked = false;
                    option("Mute briefing and game audio").Checked = true;
                    option("Animate the Home screen").Checked = false;
                    option("3 seconds to cancel Ready in co-op").Checked = true;
                    All(view).OfType<ComboBox>().Single(c => c.AccessibleName == "Frame limit").SelectedIndex = 0;
                    button("Save settings").PerformClick();
                    button("Check files").PerformClick();
                    WaitFor(() => All(view).OfType<Label>().Any(l => l.Text.Contains("78 maps verified")), "verified inputs");
                    if (!String.Equals((string)foundGame.GetValue(view), args[1], StringComparison.OrdinalIgnoreCase))
                        throw new Exception("Executable path was not converted to the installation folder");
                    if (!String.Equals((string)foundPack.GetValue(view), args[0], StringComparison.OrdinalIgnoreCase))
                        throw new Exception("Incorrect campaign folder or ZIP path");
                    button("Game settings").PerformClick();
                    if (!option("Mute briefing and game audio").Checked || option(camera).Checked || !option(zoom).Checked ||
                        option("Animate the Home screen").Checked || !option("3 seconds to cancel Ready in co-op").Checked ||
                        All(view).OfType<ComboBox>().Single(c => c.AccessibleName == "Frame limit").Text != "60 FPS")
                        throw new Exception("Setup preferences were reset");
                    option(zoom).Checked = false;
                    button("Cancel").PerformClick();
                    button("Game settings").PerformClick();
                    if (!option(zoom).Checked) throw new Exception("Cancel changed extended zoom");
                    button("Cancel").PerformClick();
                    if (args.Length == 2) {
                        Func<string, ComboBox> pick = label => All(view).OfType<ComboBox>().Single(c => c.AccessibleName == label);
                        pick("Episode").SelectedIndex = 0;
                        pick("Starting mission").SelectedIndex = 1;
                        button("Map preview").PerformClick();
                        WaitFor(() => All(view).OfType<TextBox>().Any(b => b.AccessibleName == "Preview objectives"), "map preview");
                        if (box("Preview objectives").Text.Length == 0 ||
                            !All(view).OfType<Label>().Any(l => l.Text.Contains("64 × 64 tiles")) ||
                            !All(view).OfType<Label>().Any(l => l.Text.Contains("Host  P1") && l.Text.Contains("Guest  P2")))
                            throw new Exception("Missing T02 terrain, player starts or briefing");
                        button("Back to setup").PerformClick();
                        if (!pick("Starting mission").Text.StartsWith("T02 ")) throw new Exception("Preview changed selection");
                    }
                    if (args.Length == 3 && (args[2] == "--host" || args[2] == "--guest"))
                        PlayTogether(view, button, box, args[2] == "--host");
                    if (args.Length > 2 && args[2] == "--report") {
                        var read = type.GetMethod("Read", flags);
                        var report = type.GetField("matchReport", flags);
                        var save = button("Save match report…");
                        if (save.Visible) throw new Exception("Unexpected previous report");
                        string message;
                        while ((message = Console.ReadLine()) != null) {
                            read.Invoke(view, new object[] { message });
                        }
                        Application.DoEvents();
                        if (!save.Visible || !save.Enabled) throw new Exception("Missing report");
                        Console.Write(report.GetValue(view).ToString());
                    }
                    view.Close();
                    var appName = File.Exists(Path.Combine(root, "custom", "preview.txt")) ?
                        "StarCraft Co-op Preview" : "StarCraft Co-op";
                    WaitFor(() => !File.Exists(Path.Combine(profile, appName, "campaigns.sqlite3-wal")), "worker exit");
                }
            } finally {
                // Only this window’s disposable profile.
                Directory.Delete(profile, true);
            }
            if (args.Length == 2)
                Console.WriteLine("PASS Home, library, settings, invitation correction, 78 selections, T02 preview and file checks");
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e);
            return 1;
        }
    }
}
