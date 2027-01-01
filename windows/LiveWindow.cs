// Two isolated, real desktop workers. The host uses loopback so a local
// audit never exposes a room to other computers. The invitation travels
// through an anonymous pipe, never through the clipboard or a log file.
using System;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;

static partial class WindowAudit {
    static void PlayTogether(Form view, Func<string, Button> button, Func<string, TextBox> box, bool host) {
        var flags = BindingFlags.Instance | BindingFlags.NonPublic;
        Func<string, object> get = name => view.GetType().GetField(name, flags).GetValue(view);
        Func<string> report = () => get("matchReport").ToString();
        Func<ComboBox> level = () => All(view).OfType<ComboBox>().Single(c => c.AccessibleName == "Mission difficulty");
        Func<string, bool> has = name => All(view).OfType<Label>().Any(l => l.Text == name);
        Action<string, Func<bool>, int> until = (name, done, timeout) => WaitFor(() => {
            if ((string)get("screen") == "failure") throw new Exception("Room failed during " + name);
            return done();
        }, name, timeout);

        bool setupDifficulty = button("Game settings") != null;
        if (host) {
            button("Host campaign").PerformClick();
            var menus = All(view).OfType<ComboBox>().ToArray();
            var missions = menus.Single(c => c.AccessibleName == "Starting mission");
            menus.Single(c => c.AccessibleName == "Episode").SelectedIndex = 0;
            missions.SelectedIndex = Enumerable.Range(0, missions.Items.Count)
                .Single(i => missions.Items[i].ToString().StartsWith("T07 "));
            if (setupDifficulty) {
                var setup = menus.Single(m => m.AccessibleName == "Starting difficulty");
                if (!setup.Enabled || setup.Text != "Regular") throw new Exception("Wrong T07 default");
                setup.SelectedIndex = 1;
            }
            view.GetType().GetField("selectedNetwork", flags).SetValue(view, "127.0.0.1");
            var open = button("Open private room");
            if (open == null) throw new Exception("A private network adapter is required by the window.");
            open.PerformClick();
            until("invitation", () => button("Copy invitation") != null, 90);
            if (setupDifficulty) {
                if (box("Private invitation to copy").Visible || !has("Waiting for your friend"))
                    throw new Exception("Invitation should stay private");
                button("Show invitation").PerformClick();
                if (!box("Private invitation to copy").Visible) throw new Exception("Invitation not shown");
                button("Hide invitation").PerformClick();
            }
            Console.WriteLine("room " + box("Private invitation to copy").Text);
        } else {
            button("Join a friend").PerformClick();
            string code = Console.ReadLine();
            if (String.IsNullOrEmpty(code)) throw new Exception("Missing room invitation");
            box("Private invitation").Text = code;
            button("Join private room").PerformClick();
        }
        until("briefing", () => button("Ready to play") != null, 120);
        if (button("Pause").Enabled) {
            button("Pause").PerformClick();
            if (((Timer)get("timing")).Enabled) throw new Exception("Briefing timer did not pause");
            button("Resume").PerformClick();
        }
        button("Ready to play").PerformClick();
        button("Cancel ready  ·  3").PerformClick();
        if (get("readyTimer") != null || !button("Ready to play").Enabled)
            throw new Exception("Ready vote was not cancelled");
        if (level().Enabled != host || level().SelectedItem.ToString() != (setupDifficulty ? "Easy" : "Regular") ||
            !level().Items.Cast<string>().SequenceEqual(new[] { "Regular", "Easy" }))
            throw new Exception("Wrong initial difficulty choices or role");
        Console.WriteLine("difficulty " + level().SelectedItem);
        string start = Console.ReadLine();
        if (start != "regular" && start != "briefing") throw new Exception("Interrupted before initial briefing");
        if (setupDifficulty) {
            if (host) level().SelectedIndex = 0;
            until("Regular after setup", () => level().SelectedIndex == 0 && button("Ready to play") != null &&
                button("Ready to play").Enabled && level().Enabled == host, 90);
        }
        string firstRound = (string)get("round");
        if ((int)get("role") != (host ? 0 : 1) || !has("T07    /    MISSION BRIEFING") ||
            !box("Mission objectives").Text.StartsWith(host ? "Your SCV carries" : "P1 has the emitter"))
            throw new Exception("Wrong T07 briefing or role hint");
        if (start == "briefing") {
            Console.WriteLine("verified " + level().SelectedItem);
            if (Console.ReadLine() != "close") throw new Exception("Unexpected game launch");
            return;
        }
        button("Skip").PerformClick();
        button("Ready to play").PerformClick();
        until("joint sample", () => (string)get("screen") == "match" && (int)get("lastSync") >= 240 &&
            report().Contains("T07\t240\tsample\t8\t"), 240);
        if (String.IsNullOrEmpty(box("Current objectives").Text) || !button("Save match report…").Visible)
            throw new Exception("Missing live data");
        foreach (string entry in new[] { "P1 Workers=5", "P8 Workers=4", "P1 Minerals=170", "P8 Minerals=170" }) {
            var pair = entry.Split('=');
            if (!All(view).OfType<Label>().Any(l => l.AccessibleName == pair[0] && l.Text == pair[1]))
                throw new Exception("Wrong initial economy");
        }
        Console.WriteLine("playing");
        until("natural T07 ending", () => button("Return to room") != null, 540);
        if (!has("Defeat") || !report().Contains("\tdefeat\t")) throw new Exception("Expected a natural loss");
        Console.WriteLine("defeat");
        if (Console.ReadLine() != "return") throw new Exception("Interrupted during return");
        button("Return to room").PerformClick();
        until("checkpoint", () => has("Mission failed"), 120);
        string last = report().TrimEnd().Split('\n').Last();
        var fields = last.Split('\t');
        if (fields[0] != "T07" || fields[2] != "RETRY" || !report().Contains("\ttrigger\t"))
            throw new Exception("Missing retry report");
        Console.WriteLine("saved " + Int32.Parse(fields[1]));
        string previous = report();
        Console.WriteLine("export " + Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(previous)));
        if (Console.ReadLine() != "retry") throw new Exception("Interrupted during retry");
        if (host) button("Retry mission").PerformClick();
        until("second briefing", () => button("Ready to play") != null, 90);
        if (firstRound == (string)get("round") || !has("T07    /    MISSION BRIEFING") ||
            !button("Save match report…").Visible || report() != previous)
            throw new Exception("Wrong second briefing or retained report");
        Console.WriteLine("briefed");
        if (Console.ReadLine() != "change") throw new Exception("Interrupted before changing difficulty");
        string retry = (string)get("round");
        if (host) {
            until("guest retry vote", () => has("Your friend is ready."), 60);
            level().SelectedIndex = 1;
        } else button("Ready to play").PerformClick();
        until("Easy retry", () => retry != (string)get("round") && level().SelectedIndex == 1 &&
            button("Ready to play") != null && button("Ready to play").Enabled, 90);
        if (level().Enabled != host || !has("Difficulty changed. Ready up.") || report() != previous)
            throw new Exception("The new difficulty lost the report or kept old votes");
        Console.WriteLine("easy");
        if (Console.ReadLine() != "close") throw new Exception("Interrupted after retry");
    }
}
