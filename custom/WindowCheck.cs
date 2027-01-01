// Run in an isolated extraction. Use the real worker, never start the game.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

static class CustomWindowCheck {
    static IEnumerable<Control> Children(Control parent) {
        foreach (Control child in parent.Controls) {
            yield return child;
            foreach (var item in Children(child)) yield return item;
        }
    }

    // No file picker, DLL execution or consent. The fixture requires the
    // ordinary client whose hash we compute independently of the pack.
    static void CheckDeveloperOptions(Form window, string hash, bool downloaded) {
        Func<string, Button> button = name => Children(window).OfType<Button>().FirstOrDefault(b => b.Text == name);
        if (button("Developer options…") == null || button("Choose game client…") != null ||
            button("Allow scripts") != null || window.AcceptButton != null)
            throw new Exception("An external client must require a deliberate developer action");
        button("Developer options…").PerformClick();
        var input = Children(window).OfType<TextBox>().Single(c => c.AccessibleName == "Trusted client SHA-256");
        var choose = button("Choose game client…");
        if (input.Text != "" || choose == null || choose.Enabled || window.AcceptButton != null ||
            (downloaded && button("Leave room") == null)) throw new Exception("Missing external client checks");
        input.Text = hash.Substring(0, 10);
        if (choose.Enabled) throw new Exception("Short hash accepted");
        input.Text = new string('0', 64);
        if (choose.Enabled) throw new Exception("Incorrect hash accepted");
        input.Text = hash.ToUpperInvariant();
        if (!choose.Enabled) throw new Exception("Matching developer hash rejected");
        input.Clear();
        if (choose.Enabled) throw new Exception("Cleared hash accepted");
        button("Back").PerformClick();
        if (button("Developer options…") == null || button("Choose game client…") != null ||
            (downloaded && button("Leave room") == null)) throw new Exception("Lost pack permission page");
    }

    [STAThread]
    static int Main(string[] args) {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        // Keep SQLite files below MAX_PATH even in a nested test extraction.
        var profile = Path.Combine(Path.GetDirectoryName(args[0]), "ui-" + Guid.NewGuid().ToString("N"));
        Environment.SetEnvironmentVariable("COOP_TEST_PROFILE", null);
        Environment.SetEnvironmentVariable("LOCALAPPDATA", profile);
        try {
            var type = Assembly.LoadFrom(Path.Combine(root, "Campaign Co-op.exe")).GetType("CampaignWindow", true);
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var window = (Form)Activator.CreateInstance(type, true)) {
                window.StartPosition = FormStartPosition.Manual;
                window.Location = new System.Drawing.Point(-12000, -12000);
                window.Opacity = 0;
                window.ShowInTaskbar = false;
                window.Show();
                var flags = BindingFlags.Instance | BindingFlags.NonPublic;
                var worker = type.GetMethod("StartLauncher", flags);
                var select = type.GetMethod("SelectSource", flags);
                Func<string, Button> button = name => Children(window).OfType<Button>().FirstOrDefault(b => b.Text == name);
                Func<string, ComboBox> menu = name => Children(window).OfType<ComboBox>().First(m => m.AccessibleName == name);
                Action<string, Func<bool>> until = (label, test) => {
                    var watch = Stopwatch.StartNew();
                    while (!test()) {
                        Application.DoEvents();
                        Thread.Sleep(30);
                        if (watch.Elapsed.TotalSeconds > 60 || (button("Back to setup") != null &&
                            !Children(window).OfType<Button>().Any(c => c.Text == "Revoke access")))
                            throw new Exception("Failure during " + label + " " +
                                String.Join(" ", Children(window).OfType<TextBox>().Select(c => c.Text).Take(2)));
                    }
                };
                worker.Invoke(window, null);
                until("first screen", () => button("Open file…") != null);
                var join = button("Join private room");
                if (join == null || join.Enabled || window.AcceptButton != null || button("Open private room") != null ||
                    button("Check files") != null || button("Open folder…") == null || button("Choose map ZIP…") != null ||
                    Children(window).OfType<ComboBox>().Any() || !button("Open file…").Parent.AllowDrop)
                    throw new Exception("Missing first-run picker or invitation controls");
                var invitation = Children(window).OfType<TextBox>().Single(c => c.AccessibleName == "Private invitation");
                invitation.Text = "invitation";
                if (!join.Enabled || window.AcceptButton != join) throw new Exception("Cannot enter a private invitation");
                invitation.Clear();
                if (join.Enabled || window.AcceptButton != null) throw new Exception("Accepted an empty invitation");
                Console.WriteLine("PASS join from the first screen without a local pack");
                button("Open story campaigns").PerformClick();
                if (menu("Episode").Items.Count != 6) throw new Exception("Missing reference episodes");
                if (button("Choose map ZIP…") == null || button("Installed maps…") == null ||
                    button("Open folder…") != null || menu("Starting difficulty").Text != "Regular" ||
                    !button("Home").Visible)
                    throw new Exception("Mixed reference and custom controls");
                button("Home").PerformClick();
                if (button("Open file…") == null) throw new Exception("Missing home actions");
                select.Invoke(window, new object[] { args[0] });
                until("custom catalog", () => button("Reload maps") != null);
                if (Children(window).OfType<ComboBox>().Any(m => m.AccessibleName == "Episode" || m.AccessibleName == "Campaign") ||
                    menu("Starting mission").Items.Count != 2 ||
                    !menu("Starting mission").Items[0].ToString().StartsWith("C01")) throw new Exception("Missing custom missions");
                var level = menu("Starting difficulty");
                if (!level.Enabled || level.Items.Count != 2 || level.SelectedIndex != 0)
                    throw new Exception("Missing Easy choice");
                level.SelectedIndex = 1;
                Func<CheckBox> sharing = () => Children(window).OfType<CheckBox>().SingleOrDefault(c => c.Text.StartsWith("Offer this pack"));
                bool hasNetwork = button("Open private room") != null;
                if (hasNetwork) {
                    if (sharing() == null || sharing().Checked) throw new Exception("Pack sharing must be opt-in");
                    sharing().Checked = true;
                }
                button("Join a friend").PerformClick();
                button("Host campaign").PerformClick();
                if (menu("Starting difficulty").Text != "Easy") throw new Exception("Lost host difficulty");
                button("Game settings").PerformClick();
                if (Children(window).OfType<CheckBox>().Any(c => c.Text.Contains("camera")))
                    throw new Exception("Shown a reference camera setting on custom maps");
                button("Cancel").PerformClick();
                if (menu("Starting difficulty").Text != "Easy") throw new Exception("Settings changed host difficulty");
                menu("Starting mission").SelectedIndex = 1;
                if (menu("Starting difficulty").Enabled || menu("Starting difficulty").Text != "Regular")
                    throw new Exception("Easy offered without a second variant");
                if (args.Length > 1) {
                    button("Game settings").PerformClick();
                    Children(window).OfType<TextBox>().Single(c => c.AccessibleName == "StarCraft folder").Text = args[1];
                    button("Save settings").PerformClick();
                    button("Check files").PerformClick();
                    until("custom inputs", () => Children(window).OfType<Label>().Any(c => c.Text.Contains("selected campaign verified")));
                }
                button("Join a friend").PerformClick();
                if (button("Join private room").Enabled) throw new Exception("Accepted blank invitation");
                button("Host campaign").PerformClick();
                if (menu("Starting mission").SelectedIndex != 1) throw new Exception("Mission changed on tab switch");
                if (hasNetwork && !sharing().Checked) throw new Exception("Lost explicit sharing choice during setup");
                var exercise = Path.GetDirectoryName(args[0]);
                select.Invoke(window, new object[] { Path.Combine(exercise, "pilot.zip") });
                until("solo mod", () => button("Play solo") != null);
                if (button("Join a friend") != null || button("Host campaign") != null ||
                    button("Mod details") == null || !Children(window).OfType<Label>().Any(c => c.Text.StartsWith("P3 ")))
                    throw new Exception("Wrong solo controls or player slot");
                button("Mod details").PerformClick();
                if (!Children(window).OfType<Label>().Any(c => c.Text.Contains("80 minerals, 20 gas")))
                    throw new Exception("Missing mod rules");
                button("Back to setup").PerformClick();
                if (button("Play solo") == null) throw new Exception("Lost solo setup");
                select.Invoke(window, new object[] { Path.Combine(exercise, "story.zip") });
                until("solo campaign", () => button("Play solo") != null &&
                    Children(window).OfType<ComboBox>().Any(m => m.AccessibleName == "Starting mission"));
                if (button("Join a friend") != null || button("Host campaign") != null || sharing() != null ||
                    menu("Starting mission").Items.Count != 2 || !menu("Starting difficulty").Enabled)
                    throw new Exception("Wrong solo campaign controls");
                menu("Starting difficulty").SelectedIndex = 1;
                menu("Starting mission").SelectedIndex = 1;
                if (menu("Starting difficulty").Enabled || menu("Starting difficulty").Text != "Regular" ||
                    !Children(window).OfType<Label>().Any(c => c.Text.Contains("P1")))
                    throw new Exception("Solo campaign kept the previous slot or difficulty");
                Console.WriteLine("PASS solo campaign selection, P3 to P1 and Easy fallback without room controls");
                var script = Path.Combine(exercise, "lua.zip");
                if (File.Exists(script)) {
                    select.Invoke(window, new object[] { script });
                    until("Lua setup without a prompt", () => button("Host campaign") != null);
                    button("Mod details").PerformClick();
                    button("Revoke access").PerformClick();
                    until("permission revoked with prompts off", () => button("Allow scripts") != null);
                    button("Reload maps").PerformClick();
                    until("automatic Lua approval on reload", () => button("Host campaign") != null);
                    button("Game settings").PerformClick();
                    var ask = Children(window).OfType<CheckBox>().Single(c => c.Text == "Ask before running Lua scripts");
                    if (ask.Checked) throw new Exception("Lua prompt should default to off");
                    ask.Checked = true;
                    button("Save settings").PerformClick();
                    until("Lua prompt", () => button("Allow scripts") != null);
                    if (button("Host campaign") != null || button("Choose game client…") != null || button("Developer options…") != null ||
                        button("Check files").Enabled || window.AcceptButton != null || button("Allow scripts").Focused)
                        throw new Exception("Lua permission must require an explicit action");
                    button("Allow scripts").PerformClick();
                    until("Lua authorized", () => button("Host campaign") != null);
                    if (!button("Check files").Enabled || (hasNetwork && sharing().Checked))
                        throw new Exception("Wrong approved pack or sharing state");
                    button("Mod details").PerformClick();
                    button("Revoke access").PerformClick();
                    until("permission revoked", () => button("Allow scripts") != null);
                    button("Allow scripts").PerformClick();
                    until("Lua reauthorized", () => button("Host campaign") != null);
                    button("Reload maps").PerformClick();
                    until("reload clears permission", () => button("Allow scripts") != null);
                    type.GetMethod("Read", flags).Invoke(window, new object[] { "{\"type\":\"packClient\"}" });
                    if (button("Allow scripts") == null || button("Leave room") == null ||
                        button("Choose game client…") != null || button("Developer options…") != null || window.AcceptButton != null)
                        throw new Exception("Downloaded Lua permission must be separate from accepting the ZIP");
                    button("Leave room").PerformClick();
                    until("back to setup", () => button("Reload maps") != null);
                    button("Game settings").PerformClick();
                    ask = Children(window).OfType<CheckBox>().Single(c => c.Text == "Ask before running Lua scripts");
                    if (!ask.Checked) throw new Exception("Lost Lua prompt preference on reload");
                    ask.Checked = false;
                    button("Save settings").PerformClick();
                    until("Lua prompt disabled", () => button("Host campaign") != null);
                    Console.WriteLine("PASS packaged Lua default, optional prompt, revocation, reload and downloaded prompt");
                }
                string choices = Path.Combine(exercise, "choices.zip");
                bool values = File.Exists(choices);
                select.Invoke(window, new object[] { values ? choices : Path.Combine(exercise, "client.zip") });
                until("client approval", () => button("Developer options…") != null);
                if (button("Play solo") != null || button("Host campaign") != null ||
                    button("Join a friend") != null || button("Check files").Enabled)
                    throw new Exception("Client approval was bypassed");
                if (values) {
                    button("Mod details").PerformClick();
                    if (!Children(window).OfType<Label>().Any(c => c.Text.Contains("Host saves shared choices")))
                        throw new Exception("Missing shared choice indicator");
                    button("Back to setup").PerformClick();
                    if (button("Developer options…") == null) throw new Exception("Lost client approval");
                    Console.WriteLine("PASS co-op choices indicator before client approval");
                }
                string hash;
                using (var sha = SHA256.Create())
                using (var file = File.OpenRead(Path.Combine(root, "bin", "shieldbattery_64.dll")))
                    hash = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
                CheckDeveloperOptions(window, hash, false);
                type.GetMethod("Read", flags).Invoke(window, new object[] { "{\"type\":\"packClient\"}" });
                CheckDeveloperOptions(window, hash, true);
                Console.WriteLine("PASS developer access requires independent verification for local and downloaded packs");
                select.Invoke(window, new object[] { Path.Combine(exercise, "scenario.zip") });
                until("co-op mod", () => button("Join a friend") != null && button("Mod details") != null);
                if (button("Play solo") != null || menu("Starting mission").Items.Count != 2)
                    throw new Exception("Wrong co-op mod controls");
                if (hasNetwork && sharing().Checked) throw new Exception("Sharing persisted across projects");
                button("Home").PerformClick();
                until("back to home", () => button("Open story campaigns") != null);
                button("Library").PerformClick();
                if (Children(window).OfType<ListBox>().Single().Items.Count < 3 || button("Open game") == null)
                    throw new Exception("Missing recent games");
                button("Open game").PerformClick();
                until("reopen recent co-op mod", () => button("Mod details") != null);
                if (hasNetwork && sharing().Checked) throw new Exception("Recent game restored sharing");
                button("Home").PerformClick();
                until("library home", () => button("Open story campaigns") != null);
                button("Library").PerformClick();
                int before = Children(window).OfType<ListBox>().Single().Items.Count;
                button("Remove from list").PerformClick();
                until("remove recent game", () => Children(window).OfType<ListBox>().Any(l => l.Items.Count == before - 1));
                if (!File.Exists(Path.Combine(exercise, "scenario.zip"))) throw new Exception("Removed source game");
                button("Back to Home").PerformClick();
                button("Open story campaigns").PerformClick();
                int count = 0;
                for (int i = 0; i < 6; ++i) {
                    menu("Episode").SelectedIndex = i;
                    count += menu("Starting mission").Items.Count;
                }
                if (count != 78) throw new Exception("Missing reference maps");
                var receive = type.GetMethod("Read", flags);
                Action<string> show = json => receive.Invoke(window, new object[] { json });
                show("{\"type\":\"packOffer\",\"digest\":\"0123456789\",\"size\":901120,\"title\":\"Signal\",\"script\":true}");
                if (button("Decline and leave") == null || button("Download and join") == null || window.AcceptButton != null ||
                    !Children(window).OfType<Label>().Any(c => c.Text.Contains("Lua scripts")))
                    throw new Exception("The guest must actively accept a scripted download.");
                show("{\"type\":\"packProgress\",\"guest\":true,\"percent\":12,\"position\":1200,\"size\":10000}");
                show("{\"type\":\"packProgress\",\"guest\":true,\"percent\":96,\"position\":9600,\"size\":10000}");
                if (Children(window).OfType<ProgressBar>().Single().Value != 96 || button("Cancel") == null)
                    throw new Exception("Missing transfer progress or cancellation.");
                Console.WriteLine("PASS transfer prompt, explicit consent, progress and cancellation");
                // Controlled messages exercise the transition from a settled
                // mission to the other player leaving, with no game launched.
                for (int role = 0; role < 2; ++role) {
                    show(@"{""type"":""briefing"",""id"":""T02"",""slots"":[1,2],""difficulty"":""regular"",
                        ""brief"":{""objectives"":""Test"",""cues"":[]},""role"":" + role + "}");
                    show(@"{""type"":""starting"",""id"":""T02"",""difficulty"":""regular"",""slots"":[1,2]}");
                    show(@"{""type"":""playing""}");
                    show(@"{""type"":""synced"",""frame"":240}");
                    show(@"{""type"":""result"",""trace"":""win"",""frame"":245}");
                    show(@"{""type"":""complete"",""id"":""T02"",""kind"":""NEXT"",""next"":""T03"",
                        ""nextTitle"":""Desperate Alliance"",""report"":{""frame"":245,""samples"":1,""events"":0}}");
                    var next = role == 0 ? "You  P2" : "You  P3";
                    if (!Children(window).OfType<Label>().Any(c => c.Text.Contains("Next mission") && c.Text.Contains(next)) ||
                        (button("Continue to T03") != null) != (role == 0)) throw new Exception("Wrong next mission or role");
                    show(@"{""type"":""departed""}");
                    if (button("Continue to T03") != null || button(role == 0 ? "Set up a new room" : "Enter new invitation") == null)
                        throw new Exception("Stale room controls after departure");
                    var report = type.GetField("matchReport", flags).GetValue(window).ToString();
                    if (!report.Contains("T02\t245\tNEXT\t") || report.Contains("Test"))
                        throw new Exception("Match report was lost or included briefing text");
                }
                Console.WriteLine("PASS both role changes, room closure and retained match reports");
                // A fresh win should return to the exact host save, even with
                // a newer unused room or a different save on the same mission.
                show(@"{""type"":""home"",""missions"":[{""id"":""T01"",""title"":""Wasteland""},
                    {""id"":""T03"",""title"":""Desperate Alliance"",""easyAvailable"":true}],""interfaces"":[],""returnedSave"":""won"",
                    ""campaigns"":[{""id"":""empty"",""mission"":""T01"",""attempt"":0,""updated"":300},
                    {""id"":""other"",""mission"":""T03"",""attempt"":3,""updated"":200,""difficulty"":""regular""},
                    {""id"":""won"",""mission"":""T03"",""attempt"":1,""updated"":100,""difficulty"":""easy""}]}");
                if (menu("Campaign").Items.Count != 3 || menu("Campaign").SelectedIndex != 2 ||
                    menu("Starting difficulty").Text != "Easy" || !menu("Starting mission").Text.StartsWith("T03"))
                    throw new Exception("Wrong checkpoint after returning from a win");
                Console.WriteLine("PASS recent game reopening, removal, and exact host checkpoint selection");
                var process = (Process)type.GetField("worker", flags).GetValue(window);
                using (var child = Process.GetProcessById(process.Id)) {
                    window.Close();
                    if (!child.WaitForExit(20000)) throw new Exception("The launcher did not close.");
                }
                Console.WriteLine("PASS desktop mod details, solo, co-op, difficulty, guest tab, settings and 78 reference maps");
            }
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
