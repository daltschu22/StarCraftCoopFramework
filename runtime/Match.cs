using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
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
    object[] previousSlots;
    Message resultSummary;
    Label votes;
    Button pauseCue;
    bool voice, paused;
    int began;

    [DllImport("winmm.dll", CharSet=CharSet.Unicode)]
    static extern int mciSendString(string command, IntPtr buffer, int size, IntPtr callback);

    static bool AudioCommand(string command) {
        return mciSendString(command,IntPtr.Zero,0,IntPtr.Zero) == 0;
    }

    void TogglePause() {
        if (timing == null) return;
        if (paused) {
            if (voice) AudioCommand("resume coopVoice");
            began = Environment.TickCount;
            timing.Start();
        } else {
            timing.Stop();
            timing.Interval = Math.Max(1,timing.Interval - unchecked(Environment.TickCount - began));
            if (voice) AudioCommand("pause coopVoice");
        }
        paused = !paused;
        pauseCue.Text = pauseCue.AccessibleName = paused ? "Resume" : "Pause";
    }

    Timer timing, readyTimer;

    void CancelReady() {
        if (readyTimer == null) return;
        readyTimer.Dispose();
        readyTimer = null;
        ready.Text = ready.AccessibleName = "Ready to play";
    }

    void ConfirmReady() {
        if (readyTimer != null) { CancelReady(); return; }
        Action vote = () => {
            CancelReady();
            StopVoice();
            ready.Enabled = false;
            Send(new { action = "ready", round });
        };
        if (!readyCountdown) { vote(); return; }
        int seconds = 3;
        Action show = () => ready.Text = ready.AccessibleName = "Cancel ready  ·  " + seconds;
        show();
        readyTimer = new Timer { Interval = 1000 };
        readyTimer.Tick += delegate {
            if (--seconds == 0) vote(); else show();
        };
        readyTimer.Start();
    }

    void StopVoice() {
        if (timing != null) {
            timing.Stop();
            timing.Dispose();
            timing = null;
        }
        if (voice) AudioCommand("close coopVoice");
        voice = paused = false;
        if (pauseCue != null && !pauseCue.IsDisposed) pauseCue.Enabled = false;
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
        Caption(body, Str(data, "title"), 0, 22, 625, 48, 29, Title, true);
        var label = Caption(body, (role == 0 ? "Host" : "Guest") + "   ·   You  P" + slots[role] +
            "     /     Friend  P" + slots[1 - role], 640, 11, 276, 42, 15, Dim, true);
        label.TextAlign = ContentAlignment.MiddleRight;
        if (previousSlots != null && !Equals(slots[role], previousSlots[role])) {
            var change = Caption(body,"Previously P" + previousSlots[role] + "   ·   Now P" + slots[role],
                628,49,288,28,15,Gold,true);
            change.TextAlign = ContentAlignment.MiddleRight;
        }
        previousSlots = slots;
        var pane = Box(body, 0, 84, 546, 298, Surface);
        cueNumber = Caption(pane, "", 24, 15, 278, 31, 14, Accent, true, true);
        audio = Caption(pane, "", 275, 15, 244, 31, 14, Dim);
        audio.TextAlign = ContentAlignment.MiddleRight;
        transcript = CopyText(pane, "", 26, 60, 498, 152, Title, 17);
        transcript.AccessibleName = "Mission dialogue";
        previous = ActionButton(pane, "Previous", 20, 235, 105, 40, false, () => ShowCue(cue - 1));
        playAgain = ActionButton(pane, "Replay", 132, 235, 96, 40, false,
            () => ShowCue(cue == cues.Length ? 0 : cue));
        pauseCue = ActionButton(pane,"Pause",235,235,98,40,false,TogglePause);
        nextCue = ActionButton(pane, "Next", 340, 235, 89, 40, false, () => ShowCue(cue + 1));
        ActionButton(pane, "Skip", 436, 235, 90, 40, false, EndBriefing);
        var objectives = Box(body, 566, 84, 350, 298, Surface);
        Caption(objectives, "Objectives", 23, 13, 290, 36, 19, Gold, true);
        var goal = CopyText(objectives, BriefingObjectives(Str(data, "id")), 26, 63, 303, 211, Title, 16);
        goal.AccessibleName = "Mission objectives";
        Caption(body, "Difficulty", 0, 414, 85, 50, 15, Dim, true);
        difficulty = Options(body, "Mission difficulty", 87, 421, 134);
        bool easy = !data.ContainsKey("easyAvailable") || Yes(data, "easyAvailable");
        difficulty.Items.AddRange(easy ? new[] { "Regular", "Easy" } : new[] { "Regular" });
        difficulty.SelectedIndex = Str(data, "difficulty") == "easy" ? 1 : 0;
        difficulty.Enabled = role == 0 && easy && !Yes(data, "resumed");
        tips.SetToolTip(difficulty, Yes(data, "resumed") ? "An autosave keeps its original difficulty." : !easy ? "This map has one difficulty." :
            Custom ? "The host can select the map author's Easy variant." :
            "Easy reduces enemy pressure and adds resources near starting bases. " +
            "The host can change difficulty before each mission or retry. Both players must confirm again.");
        votes = Caption(body,"You · Waiting    Friend · Waiting",236,400,243,34,14,Title,true);
        readyMark = Caption(body, "Ready when you are",236,434,243,38,15,Dim);
        ActionButton(body, "Leave room", 484, 414, 164, 50, false, LeaveRoom);
        ready = ActionButton(body, "Ready to play", 666, 414, 250, 50, true, ConfirmReady);
        difficulty.SelectedIndexChanged += delegate {
            if (role != 0 || !difficulty.Enabled || screen != "briefing") return;
            string choice = difficulty.SelectedIndex == 1 ? "easy" : "regular";
            if (choice == Str(missionInfo, "difficulty")) return;
            CancelReady();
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
        playAgain.Text = playAgain.AccessibleName = "Replay";
        pauseCue.Enabled = true;
        pauseCue.Text = pauseCue.AccessibleName = "Pause";
        nextCue.Enabled = true;
        nextCue.Text = nextCue.AccessibleName = cue < cues.Length - 1 ? "Next" : "Finish";
        cueNumber.Text = "TRANSMISSION     " + (cue + 1).ToString("00") + "  /  " + cues.Length.ToString("00");
        transcript.Text = Lines(Str(entry, "text"));
        transcript.Select(0, 0);
        transcript.ScrollToCaret();
        string sound = Str(entry, "sound");
        audio.Text = mute ? "Muted" : "Text";
        // Only the reference stager supplies numbered, locally verified WAVs.
        if (!mute && !Custom && sound == "voice-" + cue + ".wav") {
            var path = Path.Combine(Str(missionInfo,"folder"),sound);
            if (path.IndexOf('"') < 0 && AudioCommand("open \"" + path + "\" type waveaudio alias coopVoice")) {
                voice = true;
                audio.Text = AudioCommand("play coopVoice") ? "Voice on" : "Text only";
            } else audio.Text = "Text only";
        }
        int pause = entry.ContainsKey("pause") ? Num(entry, "pause") : 0;
        timing = new Timer { Interval = Math.Max(1500, Math.Min(150000, Num(entry, "ms") + pause)) };
        timing.Tick += delegate { ShowCue(cue + 1); };
        began = Environment.TickCount;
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
        playAgain.Text = playAgain.AccessibleName = "Restart";
        nextCue.Enabled = false;
        nextCue.Text = "Next";
    }

    void SetDifficulty(Message data, bool complete) {
        if (screen != "briefing") return;
        // Leave the current voice cue and its progress alone while the
        // two players independently check their new copy of the map.
        CancelReady();
        difficulty.Enabled = false;
        difficulty.SelectedIndex = Str(data, "difficulty") == "easy" ? 1 : 0;
        ready.Enabled = complete;
        ready.Text = ready.AccessibleName = "Ready to play";
        votes.Text = complete ? "Both players must confirm again" : "Checking both copies…";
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
        votes.Text = "You · " + (local ? "Ready" : "Waiting") + "    Friend · " + (peer ? "Ready" : "Waiting");
        readyMark.Text = local ? (peer ? "Both ready" : "Waiting for your friend…") :
            (peer ? "Your friend is ready." : "Ready when you are");
        readyMark.ForeColor = peer ? Accent : Dim;
        if (local) {
            ready.Enabled = false;
            ready.Text = ready.AccessibleName = "Ready";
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
        resultSummary = data;
        DrawSummary(false);
    }

    void DrawSummary(bool departed) {
        var data = resultSummary;
        string kind = Str(data,"kind"), id = Str(data,"id"), next = Str(data,"next");
        bool held = kind == "HOLD", end = kind == "END", retry = kind == "RETRY";
        Page("complete", departed ? "ROOM CLOSED" : held ? "PROGRESS HELD" :
            retry ? "RETRY AVAILABLE" : end ? "CAMPAIGN COMPLETE" : "CHECKPOINT SAVED");
        var panel = Box(body,0,0,916,481,Surface);
        Caption(panel,MissionName(id),28,16,855,40,20,Accent,true);
        Caption(panel,end ? (Custom ? "Campaign complete" : "Episode complete") :
            held ? "Result unconfirmed" : retry ? "Mission failed" : "Victory",
            26,61,860,54,33,Title,true);
        string save = role == 0 ? "Saved on this PC" : "Saved by the host";
        string description = end ? "Both commanders finished the campaign." :
            held ? id + " is still available. The results could not be confirmed." :
            retry ? id + " remains your current mission." + (Yes(context,"campaignValues") ?
                " The host can use a shared autosave if available." : " Retry from the start.") :
            save + "   ·   Next up   " + next + "   " + Str(data,"nextTitle");
        Caption(panel,description,28,116,852,60,18,held ? Gold : Title,true);
        Box(panel,30,189,856,1,Hairline);
        if (latestSample != null) {
            int elapsed = Num(latestSample,"elapsed");
            Caption(panel,"Game time    " + (elapsed / 60).ToString("00") + ":" + (elapsed % 60).ToString("00"),
                28,201,242,35,17,Title,true);
            Caption(panel,"Last army counts",28,242,238,37,15,Dim);
            for (int i=0;i<2;i++) {
                var counts = Counts(latestSample,i);
                int x = 292 + i * 304;
                Caption(panel,(i == role ? "You" : "Friend") + "    P" + commanderSlots[i],x,201,288,35,17,Accent,true);
                Caption(panel,counts[0] + " workers  ·  " + counts[2] + " mobile units",x,242,293,37,15,Title);
            }
        } else Caption(panel,Level(missionInfo) + " difficulty",28,211,500,45,18,Dim);
        var report = (Message)data["report"];
        tips.SetToolTip(saveReport, "Last matching frame   " + (lastSync < 0 ? "—" : lastSync.ToString("N0")) +
            "     ·     " + Str(report,"samples") + " matching samples     ·     " + Str(report,"events") + " trigger changes");
        string note = held ? Str(data,"reason") : "";
        if (retry && !Yes(missionInfo,"resumed") && Yes(missionInfo,"easyAvailable"))
            note = role == 0 ? "You can change the difficulty at the next briefing." :
                "The host can change the difficulty at the next briefing.";
        if (kind == "NEXT") {
            var upcoming = Items(context,"missions").FirstOrDefault(m => Str(m,"id") == next);
            if (upcoming != null && upcoming.ContainsKey("slots")) {
                var slots = (object[])upcoming["slots"];
                if (slots.Length == 2) note = "Next mission    ·    You  P" + slots[role] + "    /    Friend  P" + slots[1-role];
            }
        }
        Caption(panel,note,28,283,852,42,15,held ? Gold : Dim);
        Box(panel,30,337,856,1,Hairline);
        string hint = end ? "Choose another campaign from setup." :
            departed ? (role == 0 ? "Your guest left. Open a new room and send a fresh invitation." :
                "The host left. Ask for a new invitation.") :
            role == 1 ? "Stay here. Your host can " + (retry || held ? "retry" : "continue") + " without another invitation." :
                "Your friend stays in the room.";
        Caption(panel,hint,28,359,435,90,16,departed ? Gold : Dim);
        if (departed || end) {
            AcceptButton = ActionButton(panel,end ? "Back to setup" : role == 0 ? "Set up a new room" :
                "Enter new invitation",595,380,290,49,true,LeaveRoom);
        } else {
            ActionButton(panel,"Leave room",492,380,153,49,false,LeaveRoom);
            if (role == 0) {
                AcceptButton = ActionButton(panel,retry || held ? "Retry mission" : "Continue to " + next,
                    657,380,228,49,true,() => {
                        body.Enabled = false;
                        Send(new { action = "advance", round });
                    });
            }
        }
        WindowState = FormWindowState.Normal;
        BringToFront();
    }
}
