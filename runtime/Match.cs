using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Media;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    Message missionInfo;
    Message[] cues;
    int cue;
    string liveObjective, partnerObjective, openingOrder;
    TextBox transcript, objectiveText;
    Label cueNumber, readyMark, sync, audio;
    ComboBox difficulty;
    Button previous, playAgain, nextCue, ready;
    SoundPlayer voice;
    Timer timing;

    void StopVoice() {
        if (timing != null) {
            timing.Stop();
            timing.Dispose();
            timing = null;
        }
        if (voice != null) {
            voice.Stop();
            voice.Dispose();
            voice = null;
        }
    }

    void Briefing(Message data) {
        Page("briefing", "BOTH CONNECTED");
        missionInfo = data;
        var brief = (Message)data["brief"];
        var slots = (object[])data["slots"];
        liveObjective = Str(brief, "objectives");
        partnerObjective = "";
        openingOrder = Str(data, "id") != "BZ02" ? "" : role == 1 ?
            "After the battle, move your SCV with the psi emitter west to the two drones. Each of you gets one." :
            "P4 gets the first SCV after the battle. When P4 takes the psi emitter west to the two drones, you each get one.";
        cues = Items(brief, "cues").ToArray();
        Caption(body, Str(data, "id") + "    /    MISSION BRIEFING" +
            (Yes(data, "resumed") ? "    /    FROM AUTOSAVE" : "") +
            (Yes(data, "views") ? "    /    STORY CAMERAS" : ""), 0, 0, 574, 23, 15, Accent, true, true);
        Caption(body, Str(data, "title"), 0, 22, 670, 48, 29, Title, true);
        var label = Caption(body, (role == 0 ? "Host" : "Guest") + "   ·   You  P" + slots[role] +
            "     /     Friend  P" + slots[1 - role], 640, 11, 276, 42, 15, Dim, true);
        label.TextAlign = ContentAlignment.MiddleRight;
        var pane = Box(body, 0, 84, 546, 298, Surface);
        cueNumber = Caption(pane, "", 24, 15, 278, 31, 14, Accent, true, true);
        audio = Caption(pane, "", 275, 15, 244, 31, 14, Dim);
        audio.TextAlign = ContentAlignment.MiddleRight;
        transcript = CopyText(pane, "", 26, 60, 498, 152, Title, 17);
        transcript.AccessibleName = "Mission dialogue";
        previous = ActionButton(pane, "Previous", 25, 235, 119, 40, false, () => ShowCue(cue - 1));
        playAgain = ActionButton(pane, "Replay", 155, 235, 113, 40, false,
            () => ShowCue(cue == cues.Length ? 0 : cue));
        nextCue = ActionButton(pane, "Next", 279, 235, 119, 40, false, () => ShowCue(cue + 1));
        ActionButton(pane, "Skip", 410, 235, 111, 40, false, EndBriefing);
        var objectives = Box(body, 566, 84, 350, 298, Surface);
        Caption(objectives, "Objectives", 23, 13, 290, 36, 19, Gold, true);
        var goal = CopyText(objectives, BriefingObjectives(Str(data, "id")), 26, 63, 303, 211, Title, 16);
        goal.AccessibleName = "Mission objectives";
        Caption(body, "Difficulty", 0, 414, 85, 50, 15, Dim, true);
        difficulty = Options(body, "Mission difficulty", 87, 421, 125);
        bool easy = !data.ContainsKey("easyAvailable") || Yes(data, "easyAvailable");
        difficulty.Items.AddRange(easy ? new[] { "Regular", "Easy" } : new[] { "Regular" });
        difficulty.SelectedIndex = Str(data, "difficulty") == "easy" ? 1 : 0;
        difficulty.Enabled = role == 0 && easy && !Yes(data, "resumed");
        tips.SetToolTip(difficulty, Yes(data, "resumed") ? "An autosave keeps its original difficulty." : !easy ? "This map has one difficulty." :
            Custom ? "The host can select the map author's Easy variant." :
            "Easy reduces enemy pressure and adds resources near starting bases. " +
            "The host can change difficulty before each mission or retry. Both players must confirm again.");
        readyMark = Caption(body, "Ready when you are", 232, 406, 235, 65, 15, Dim);
        ActionButton(body, "Leave room", 484, 414, 164, 50, false, LeaveRoom);
        ready = ActionButton(body, "Ready to play", 666, 414, 250, 50, true, () => {
            StopVoice();
            ready.Enabled = false;
            Send(new { action = "ready", round });
        });
        difficulty.SelectedIndexChanged += delegate {
            if (role != 0 || !difficulty.Enabled || screen != "briefing") return;
            string choice = difficulty.SelectedIndex == 1 ? "easy" : "regular";
            if (choice == Str(missionInfo, "difficulty")) return;
            difficulty.Enabled = ready.Enabled = false;
            Send(new { action = "difficulty", round, difficulty = choice });
        };
        ShowCue(0);
        BringToFront();
    }

    void ShowCue(int number) {
        StopVoice();
        if (screen != "briefing" || number < 0) return;
        if (number >= cues.Length) { EndBriefing(); return; }
        cue = number;
        Message entry = cues[cue];
        previous.Enabled = cue > 0;
        playAgain.Text = "Replay";
        nextCue.Enabled = true;
        nextCue.Text = cue < cues.Length - 1 ? "Next" : "Finish";
        cueNumber.Text = "TRANSMISSION     " + (cue + 1).ToString("00") + "  /  " + cues.Length.ToString("00");
        transcript.Text = Lines(Str(entry, "text"));
        transcript.Select(0, 0);
        transcript.ScrollToCaret();
        string sound = Str(entry, "sound");
        audio.Text = mute ? "Muted" : "Text";
        if (!mute && sound.Length > 0) {
            try {
                voice = new SoundPlayer(Path.Combine(Str(missionInfo, "folder"), sound));
                voice.Load();
                voice.Play();
                audio.Text = "Voice on";
            } catch (Exception) {
                StopVoice();
                audio.Text = "Text only";
            }
        }
        int pause = entry.ContainsKey("pause") ? Num(entry, "pause") : 0;
        timing = new Timer { Interval = Math.Max(1500, Math.Min(150000, Num(entry, "ms") + pause)) };
        timing.Tick += delegate { ShowCue(cue + 1); };
        timing.Start();
    }

    void EndBriefing() {
        if (screen != "briefing") return;
        StopVoice();
        cue = cues.Length;
        cueNumber.Text = "BRIEFING COMPLETE";
        transcript.Text = "Both commanders can start when ready. Use Previous to review a transmission.";
        audio.Text = "";
        previous.Enabled = true;
        playAgain.Text = "Restart";
        nextCue.Enabled = false;
        nextCue.Text = "Next";
    }

    void SetDifficulty(Message data, bool complete) {
        if (screen != "briefing") return;
        // Leave the current voice cue and its progress alone while the
        // two players independently check their new copy of the map.
        difficulty.Enabled = false;
        difficulty.SelectedIndex = Str(data, "difficulty") == "easy" ? 1 : 0;
        ready.Enabled = complete;
        ready.Text = "Ready to play";
        readyMark.Text = complete ? "Difficulty changed. Ready up." : "Checking mission…";
        readyMark.ForeColor = complete ? Gold : Dim;
        if (complete) {
            round = Str(data, "round");
            missionInfo["round"] = round;
            missionInfo["difficulty"] = Str(data, "difficulty");
            if (role == 0) startDifficulty = Str(data, "difficulty");
            difficulty.Enabled = role == 0;
        }
    }

    void UpdateReady(bool local, bool peer) {
        if (screen != "briefing") return;
        if (local && peer) difficulty.Enabled = false;
        readyMark.Text = local ? (peer ? "Both ready" : "Waiting for your friend…") :
            (peer ? "Your friend is ready." : "Ready when you are");
        readyMark.ForeColor = peer ? Accent : Dim;
        if (local) {
            ready.Enabled = false;
            ready.Text = "Ready";
        }
    }

    void UpdateObjectives(Message data) {
        liveObjective = Str(data, "text");
        partnerObjective = Str(data, "partner");
        if (screen == "match") DisplayObjectives();
    }

    string BriefingObjectives(string id) {
        string tip;
        if (id == "T07") {
            tip = role == 0 ?
                "Your SCV carries the emitter. Get the hero to safety early and coordinate the delivery with P8." :
                "P1 has the emitter. Send your Wraith to help cover the carrier while the hero gets to safety.";
        } else if (id == "BT04") {
            tip = "Agree on one target group. Leave the other group standing until victory to keep your chosen route.";
        } else return WithOpeningOrder(liveObjective);
        return tip + "\n\n" + liveObjective;
    }

    string WithOpeningOrder(string text) {
        return String.IsNullOrEmpty(openingOrder) ? text : openingOrder + "\n\n" + text;
    }

    void DisplayObjectives() {
        string content = liveObjective;
        if (!String.IsNullOrEmpty(partnerObjective)) content += "\n\nYour friend’s objective\n" + partnerObjective;
        objectiveText.Text = Lines(WithOpeningOrder(content));
        objectiveText.Select(0, 0);
        objectiveText.ScrollToCaret();
    }

    void Playing() {
        Page("match", "GAME IN PROGRESS");
        string title = MissionName(Str(missionInfo, "id"));
        Caption(body, title, 0, 0, 910, 57, 29, Title, true);
        var goals = Box(body, 0, 80, 540, 302, Surface);
        string level = Str(missionInfo, "difficulty") == "easy" ? "Easy" : "Regular";
        Caption(goals, "Current objectives   ·   " + level, 26, 20, 480, 40, 20, Gold, true);
        objectiveText = CopyText(goals, "", 29, 76, 482, 198, Title, 17);
        objectiveText.AccessibleName = "Current objectives";
        DisplayObjectives();
        var detail = Box(body, 560, 80, 356, 302, Surface);
        CommanderPanel(detail);
        Caption(body, "Keep this window open. Alt+Tab switches between the game and your objectives.",
            0, 411, 680, 55, 15, Dim);
        ActionButton(body, "Leave match", 711, 413, 205, 49, false, LeaveRoom);
    }

    void Synced(int frame) {
        lastSync = frame;
        if (screen == "match") sync.Text = "In sync through frame " + frame.ToString("N0");
    }

    void Result(Message data) {
        Page("result", "RESULT RECEIVED");
        string trace = Str(data, "trace");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        Caption(panel, MissionName(Str(missionInfo, "id")), 39, 53, 830, 50, 21, Accent, true);
        Caption(panel, trace.StartsWith("win", StringComparison.Ordinal) ? "Victory" :
            trace == "loss" ? "Defeat" : "Result needs review", 36, 128, 825, 63, 35, Title, true);
        Caption(panel, "Finish the game’s result screen or return here. The host advances only when both games agree.",
            40, 203, 797, 86, 18, Dim);
        AcceptButton = ActionButton(panel, "Return to room", 42, 343, 281, 51, true,
            () => Send(new { action = "return" }));
    }

    void Recovery(Message data) {
        Page("recovery", "MISSION AUTOSAVE");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        bool waiting = Yes(data, "guest");
        Caption(panel, waiting ? "Your host has an autosave" : "Continue this mission?",
            36, 49, 836, 58, 31, Title, true);
        if (!waiting) {
            string level = Str(data, "difficulty") == "easy" ? "Easy" : "Regular";
            Caption(panel, MissionName(Str(data, "id")) + "    /    " + level + "    /    Frame " +
                Num(data, "frame").ToString("N0"), 38, 121, 836, 44, 17, Accent, true);
        }
        Caption(panel, waiting ? "Waiting for the host to choose whether to continue from the autosave or restart the mission." :
            "The mod rebuilds the battle from your last shared autosave. Exact unit positions may change. " +
            "Restarting uses the original mission setup and clears the autosave when the game starts.",
            38, 173, 823, 116, 19, Dim);
        ActionButton(panel, "Leave room", 40, 370, 161, 50, false, LeaveRoom);
        if (!waiting) {
            Action<bool> recover = resume => {
                body.Enabled = false;
                Send(new {action = "recover", check = Str(data, "check"), resume});
            };
            ActionButton(panel, "Restart mission", 389, 370, 195, 50, false, () => recover(false));
            AcceptButton = ActionButton(panel, "Continue from autosave", 603, 370, 271, 50, true, () => recover(true));
        }
    }

    void Complete(Message data) {
        string kind = Str(data, "kind"), next = Str(data, "next");
        bool held = kind == "HOLD", end = kind == "END", retry = kind == "RETRY";
        Page("complete", held ? "PROGRESS HELD" : "CHECKPOINT SAVED");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        var report = (Message)data["report"];
        Caption(panel, MissionName(Str(data, "id")), 37, 28, 840, 40, 20, Accent, true);
        Caption(panel, end ? "Episode complete" : held ? "Mission held" : retry ? "Mission failed" : "Victory",
            34, 85, 840, 63, 36, Title, true);
        string description = end ? "Both commanders reached the end of the episode." :
            held ? "The two games could not confirm the same result. The host can retry this mission." :
            retry && Yes(context, "campaignValues") ? "Both commanders can try again. The host can use a shared autosave if available." :
            retry ? "Both commanders can try again from the start of this mission." :
            "Next mission     " + next + "    /    " + Str(data, "nextTitle");
        Caption(panel, description, 38, 158, 818, 77, 20, held ? Gold : Title, true);
        var note = held ? Str(data, "reason") : Str(report, "samples") + " matching simulation samples     /     " +
            Str(report, "events") + " trigger changes";
        Caption(panel, note, 39, 240, 818, 49, 15, Dim);
        Box(panel, 40, 312, 836, 1, Hairline);
        Caption(panel, end ? "Return to setup to choose another episode." :
            role == 1 ? "Waiting for the host to continue…" : "Your friend stays in the room.",
            39, 349, 406, 65, 16, Dim);
        ActionButton(panel, "Back to setup", 450, 353, 179, 49, false, LeaveRoom);
        if (!end && role == 0) {
            AcceptButton = ActionButton(panel, retry || held ? "Retry mission" : "Continue to " + next,
                646, 353, 230, 49, true, () => Send(new { action = "advance", round }));
        }
        WindowState = FormWindowState.Normal;
        BringToFront();
    }
}
