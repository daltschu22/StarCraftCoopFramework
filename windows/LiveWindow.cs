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
        Func<string, bool> has = name => All(view).OfType<Label>().Any(l => l.Text == name);
        Action<string, Func<bool>, int> until = (name, done, timeout) => WaitFor(() => {
            if ((string)get("screen") == "failure") throw new Exception("Room failed during " + name);
            return done();
        }, name, timeout);

        if (host) {
            button("Host campaign").PerformClick();
            var menus = All(view).OfType<ComboBox>().ToArray();
            var missions = menus.Single(c => c.AccessibleName == "Starting mission");
            menus.Single(c => c.AccessibleName == "Episode").SelectedIndex = 0;
            missions.SelectedIndex = Enumerable.Range(0, missions.Items.Count)
                .Single(i => missions.Items[i].ToString().StartsWith("T07 "));
            view.GetType().GetField("selectedNetwork", flags).SetValue(view, "127.0.0.1");
            var open = button("Open private room");
            if (open == null) throw new Exception("A private network adapter is required by the window.");
            open.PerformClick();
            until("invitation", () => button("Copy invitation") != null, 90);
            Console.WriteLine("room " + box("Private invitation to copy").Text);
        } else {
            button("Join a friend").PerformClick();
            string code = Console.ReadLine();
            if (String.IsNullOrEmpty(code)) throw new Exception("Missing room invitation");
            box("Private invitation").Text = code;
            button("Join private room").PerformClick();
        }
        until("briefing", () => button("Ready to play") != null, 120);
        string firstRound = (string)get("round");
        if ((int)get("role") != (host ? 0 : 1) || !has("T07    /    MISSION BRIEFING") ||
            !box("Mission objectives").Text.StartsWith(host ? "Your SCV carries" : "P1 has the emitter"))
            throw new Exception("Wrong T07 briefing or role hint");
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
        if (Console.ReadLine() != "retry") throw new Exception("Interrupted during retry");
        if (host) button("Retry mission").PerformClick();
        until("second briefing", () => button("Ready to play") != null, 90);
        if (firstRound == (string)get("round") || !has("T07    /    MISSION BRIEFING") ||
            !button("Save match report…").Visible) throw new Exception("Wrong second briefing");
        Console.WriteLine("briefed");
        if (Console.ReadLine() != "close") throw new Exception("Interrupted after retry");
    }
}
