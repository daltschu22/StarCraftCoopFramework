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
                until("reference catalog", () => button("Custom map…") != null);
                if (menu("Episode").Items.Count != 6) throw new Exception("Missing reference episodes");
                select.Invoke(window, new object[] { args[0] });
                until("custom catalog", () => button("Reload maps") != null);
                if (menu("Episode").Items.Count != 1 || menu("Starting mission").Items.Count != 2 ||
                    !menu("Starting mission").Items[0].ToString().StartsWith("C01")) throw new Exception("Missing custom missions");
                menu("Starting mission").SelectedIndex = 1;
                if (args.Length > 1) {
                    Children(window).OfType<TextBox>().Single(c => c.AccessibleName == "StarCraft folder").Text = args[1];
                    button("Check files").PerformClick();
                    until("custom inputs", () => Children(window).OfType<Label>().Any(c => c.Text.Contains("selected campaign verified")));
                }
                button("Join a friend").PerformClick();
                if (button("Join private room").Enabled) throw new Exception("Accepted blank invitation");
                button("Host campaign").PerformClick();
                if (menu("Starting mission").SelectedIndex != 1) throw new Exception("Mission changed on tab switch");
                button("ModDB").PerformClick();
                until("back to reference", () => button("Custom map…") != null);
                int count = 0;
                for (int i = 0; i < 6; ++i) {
                    menu("Episode").SelectedIndex = i;
                    count += menu("Starting mission").Items.Count;
                }
                if (count != 78) throw new Exception("Missing reference maps");
                var process = (Process)type.GetField("worker", flags).GetValue(window);
                using (var child = Process.GetProcessById(process.Id)) {
                    window.Close();
                    if (!child.WaitForExit(20000)) throw new Exception("The launcher did not close.");
                }
                Console.WriteLine("PASS desktop catalog switching, two custom missions, guest tab, 78 reference maps");
            }
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
