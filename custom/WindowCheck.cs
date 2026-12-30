// Run in an isolated extraction. Use the real worker, never start the game.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;

static class CustomWindowCheck {
    static IEnumerable<Control> Children(Control parent) {
        foreach (Control child in parent.Controls) {
            yield return child;
            foreach (var item in Children(child)) yield return item;
        }
    }

    [STAThread]
    static int Main(string[] args) {
        var root = AppDomain.CurrentDomain.BaseDirectory;
        // Keep SQLite files below MAX_PATH even in a nested test extraction.
        var profile = Path.Combine(Path.GetDirectoryName(args[0]), "ui-" + Guid.NewGuid().ToString("N"));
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
                        if (watch.Elapsed.TotalSeconds > 60 || button("Back to setup") != null)
                            throw new Exception("Failure during " + label + " " +
                                String.Join(" ", Children(window).OfType<TextBox>().Select(c => c.Text).Take(2)));
                    }
                };
                worker.Invoke(window, null);
                until("reference catalog", () => button("Custom maps") != null);
                if (menu("Episode").Items.Count != 6) throw new Exception("Missing reference episodes");
                if (button("Choose map ZIP…") == null || button("Installed maps…") == null ||
                    button("Open folder…") != null || menu("Starting difficulty").Text != "Regular")
                    throw new Exception("Mixed reference and custom controls");
                button("Custom maps").PerformClick();
                if (button("Open private room") != null || button("Check files").Enabled ||
                    button("Choose map ZIP…") != null || button("Open folder…") == null)
                    throw new Exception("Unselected custom campaign could open the reference room");
                button("Join a friend").PerformClick();
                var join = button("Join private room");
                if (join == null || join.Enabled || window.AcceptButton != join || button("Open private room") != null ||
                    button("Check files").Enabled || button("Open file…") == null)
                    throw new Exception("Cannot join from Custom maps without a local pack");
                var invitation = Children(window).OfType<TextBox>().Single(c => c.AccessibleName == "Private invitation");
                invitation.Text = "invitation";
                if (!join.Enabled) throw new Exception("Cannot enter a private invitation");
                invitation.Clear();
                button("Back to maps").PerformClick();
                if (window.AcceptButton != button("Open file…")) throw new Exception("Lost the map picker after joining");
                Console.WriteLine("PASS join from Custom maps without a local pack");
                button("StarCraft campaigns").PerformClick();
                if (button("Choose map ZIP…") == null) throw new Exception("Did not return to campaigns");
                button("Custom maps").PerformClick();
                select.Invoke(window, new object[] { args[0] });
                until("custom catalog", () => button("Reload maps") != null);
                if (menu("Episode").Items.Count != 1 || menu("Starting mission").Items.Count != 2 ||
                    !menu("Starting mission").Items[0].ToString().StartsWith("C01")) throw new Exception("Missing custom missions");
                var level = menu("Starting difficulty");
                if (!level.Enabled || level.Items.Count != 2 || level.SelectedIndex != 0)
                    throw new Exception("Missing Easy choice");
                level.SelectedIndex = 1;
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
                    Children(window).OfType<TextBox>().Single(c => c.AccessibleName == "StarCraft folder").Text = args[1];
                    button("Check files").PerformClick();
                    until("custom inputs", () => Children(window).OfType<Label>().Any(c => c.Text.Contains("selected campaign verified")));
                }
                button("Join a friend").PerformClick();
                if (button("Join private room").Enabled) throw new Exception("Accepted blank invitation");
                button("Host campaign").PerformClick();
                if (menu("Starting mission").SelectedIndex != 1) throw new Exception("Mission changed on tab switch");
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
                string choices = Path.Combine(exercise, "choices.zip");
                bool values = File.Exists(choices);
                select.Invoke(window, new object[] { values ? choices : Path.Combine(exercise, "client.zip") });
                until("client approval", () => button("Choose game client…") != null);
                if (button("Play solo") != null || button("Host campaign") != null ||
                    button("Join a friend") != null || button("Check files").Enabled)
                    throw new Exception("Client approval was bypassed");
                if (values) {
                    button("Mod details").PerformClick();
                    if (!Children(window).OfType<Label>().Any(c => c.Text.Contains("Host saves shared choices")))
                        throw new Exception("Missing shared choice indicator");
                    button("Back to setup").PerformClick();
                    if (button("Choose game client…") == null) throw new Exception("Lost client approval");
                    Console.WriteLine("PASS co-op choices indicator before client approval");
                }
                select.Invoke(window, new object[] { Path.Combine(exercise, "scenario.zip") });
                until("co-op mod", () => button("Join a friend") != null && button("Mod details") != null);
                if (button("Play solo") != null || menu("Starting mission").Items.Count != 2)
                    throw new Exception("Wrong co-op mod controls");
                button("StarCraft campaigns").PerformClick();
                until("back to reference", () => button("Choose map ZIP…") != null);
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
                show("{\"type\":\"packClient\"}");
                if (button("Choose game client…") == null || button("Leave room") == null)
                    throw new Exception("Missing downloaded client approval.");
                Console.WriteLine("PASS transfer prompt, explicit consent, progress, cancel and client approval controls");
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
