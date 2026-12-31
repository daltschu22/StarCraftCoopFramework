// Desktop view for the local campaign process. It never sends a command
// through a shell. Only the launcher talks to the game and the partner.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

static class CoOp {
    [STAThread]
    public static void Main() {
        using (var mutex = new Mutex(false, @"Local\SC1CampaignCoop")) {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // An updated launcher can reach Main while the old window closes.
            try {
                if (!mutex.WaitOne(3000)) {
                    MessageBox.Show("The launcher is already open.", "StarCraft Mod Framework");
                    return;
                }
            } catch (AbandonedMutexException) { /* We now own the mutex. */ }
            try {
                using (var window = new CampaignWindow()) {
                    window.Shown += delegate { window.StartLauncher(); };
                    Application.Run(window);
                }
            } finally { mutex.ReleaseMutex(); }
        }
    }
}

internal sealed partial class CampaignWindow : Form {
    static readonly Color Navy = Color.FromArgb(10, 17, 28);
    static readonly Color Surface = Color.FromArgb(19, 31, 47);
    static readonly Color Field = Color.FromArgb(12, 22, 36);
    static readonly Color Raised = Color.FromArgb(35, 54, 76);
    static readonly Color Hairline = Color.FromArgb(46, 68, 91);
    static readonly Color Title = Color.FromArgb(240, 246, 251);
    static readonly Color Dim = Color.FromArgb(169, 189, 210);
    static readonly Color Accent = Color.FromArgb(97, 229, 199);
    static readonly Color Gold = Color.FromArgb(255, 193, 114);
    static readonly Color Danger = Color.FromArgb(255, 155, 143);
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    readonly ToolTip tips = new ToolTip();
    readonly Dictionary<string,Font> type = new Dictionary<string,Font>();
    readonly Panel body;
    readonly Label status, edition, subtitle;
    readonly Button homeButton, settingsButton, logsButton, updateButton;
    readonly ContextMenuStrip logsMenu = new ContextMenuStrip();
    readonly Label installation;
    Process worker;
    StreamWriter commands;
    bool closing;
    string screen = "boot", round;
    int role;
    Message context;

    // Keep both primary actions visible on small Windows work areas.
    // All pages use the same logical canvas. Very small screens can scroll.
    readonly float scale;
    int Px(int n) { return (int)Math.Round(n * scale); }

    internal CampaignWindow() : this(Screen.PrimaryScreen.WorkingArea.Size) { }

    internal CampaignWindow(Size area) {
        scale = Math.Max(.78f, Math.Min(1f, Math.Min((area.Width - 24) / 988f, (area.Height - 52) / 644f)));
        Text = "StarCraft Mod Framework";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        BackColor = Navy;
        ForeColor = Title;
        Font = Face(15);
        StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true;
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(Math.Min(Px(988), area.Width - 24), Math.Min(Px(644), area.Height - 52));
        AutoScroll = true;
        var canvas = Box(this, 0, 0, 988, 644, Navy);
        var banner = Box(canvas, 0, 0, 988, 88, Navy);
        banner.TabIndex = 1;
        banner.Paint += PaintBanner;
        Caption(banner, "StarCraft Mod Framework", 92, 12, 339, 40, 23, Title, true);
        subtitle = Caption(banner, "STARCRAFT   /   BROOD WAR", 94, 49, 335, 20, 13, Dim, true, true);
        updateButton = ActionButton(banner, "Updates", 433, 25, 152, 38, false, ShowUpdates);
        updateButton.Font = Face(14, true);
        homeButton = ActionButton(banner, "Home", 595, 25, 88, 38, false, StartOver);
        settingsButton = ActionButton(banner, "Game settings", 693, 25, 147, 38, false, Settings);
        logsMenu.Items.Add("Game logs", null, delegate { OpenGameLogs(); });
        logsMenu.Items.Add("Open latest log", null, delegate { OpenConnectionLog(); });
        logsButton = ActionButton(banner, "Logs  ▾", 850, 25, 102, 38, false, () =>
            logsMenu.Show(logsButton, new Point(logsButton.Width, logsButton.Height), ToolStripDropDownDirection.BelowLeft));
        foreach (var item in new[] { updateButton, homeButton, settingsButton, logsButton }) {
            item.BackColor = Navy;
            item.ForeColor = Dim;
            item.FlatAppearance.BorderColor = Hairline;
            item.FlatAppearance.BorderSize = 1;
        }
        status = Caption(banner, "", 514, 27, 315, 32, 15, Accent, true, true);
        status.TextAlign = ContentAlignment.MiddleRight;
        Box(canvas, 36, 87, 916, 1, Hairline);
        body = Box(canvas, 36, 109, 916, 481, Navy);
        body.TabIndex = 0;
        body.EnabledChanged += delegate { updateButton.Enabled = settingsButton.Enabled = homeButton.Enabled = body.Enabled; };
        Box(canvas, 36, 611, 916, 1, Hairline);
        installation = Caption(canvas, "Private LAN or VPN games", 36, 614, 350, 25, 13, Dim);
        saveReport = ActionButton(canvas, "Save match report…", 396, 615, 196, 26, false, SaveReport);
        saveReport.Font = Face(14, true);
        saveReport.Visible = false;
        edition = Caption(canvas, "BUILD 13515", 600, 614, 352, 25, 13, Dim, false, true);
        edition.TextAlign = ContentAlignment.MiddleRight;
        FormClosing += ClosingWindow;
        FormClosed += delegate {
            closing = true;
            StopVoice();
            if (commands != null) {
                try { commands.Close(); } catch (IOException) {}
            }
            if (worker != null) worker.Dispose();
            logsMenu.Dispose();
            tips.Dispose();
            foreach (var item in type.Values) item.Dispose();
        };
        Busy("Opening the launcher", "Checking game files and saved campaigns.");
    }

    void PaintBanner(object sender, PaintEventArgs e) {
        var g = e.Graphics;
        g.ScaleTransform(scale, scale);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        using (var a = new SolidBrush(Accent))
        using (var b = new SolidBrush(Gold)) {
            g.FillPolygon(a, new [] { new Point(35, 51), new Point(56, 17), new Point(77, 51),
                new Point(57, 40), new Point(52, 42) });
            g.FillPolygon(b, new [] { new Point(35, 65), new Point(56, 49), new Point(77, 65),
                new Point(56, 61) });
        }
    }

    Font Face(int size, bool bold = false, bool mono = false) {
        string key = size + "/" + bold + "/" + mono;
        if (!type.ContainsKey(key)) type[key] = new Font(mono ? "Consolas" : "Segoe UI", size * scale,
            bold ? FontStyle.Bold : FontStyle.Regular, GraphicsUnit.Pixel);
        return type[key];
    }

    T Place<T>(Control parent, T view, int x, int y, int w, int h) where T : Control {
        view.SetBounds(Px(x), Px(y), Math.Max(1, Px(x + w) - Px(x)), Math.Max(1, Px(y + h) - Px(y)));
        parent.Controls.Add(view);
        return view;
    }

    Panel Box(Control parent, int x, int y, int w, int h, Color color) {
        return Place(parent, new Panel { BackColor = color }, x, y, w, h);
    }

    Label Caption(Control parent, string text, int x, int y, int w, int h,
        int size, Color color, bool bold = false, bool mono = false) {
        return Place(parent, new Label {
            Text = text, ForeColor = color, BackColor = Color.Transparent, AutoEllipsis = true,
            TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false, Font = Face(size, bold, mono)
        }, x, y, w, h);
    }

    sealed class CommandButton : Button {
        protected override void OnPaint(PaintEventArgs e) {
            if (Enabled) { base.OnPaint(e); return; }
            e.Graphics.Clear(Field);
            TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle, Dim,
                TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    Button ActionButton(Control parent, string text, int x, int y, int w, int h, bool primary, Action click) {
        var control = Place(parent, new CommandButton { Text = text, Font = Face(15, true), UseVisualStyleBackColor = false,
            FlatStyle = FlatStyle.Flat, ForeColor = primary ? Navy : Title, BackColor = primary ? Accent : Raised,
            Cursor = Cursors.Hand, UseMnemonic = false, AccessibleName = text }, x, y, w, h);
        control.FlatAppearance.BorderSize = 0;
        control.FlatAppearance.MouseOverBackColor = primary ? Color.FromArgb(143, 245, 218) : Hairline;
        control.FlatAppearance.MouseDownBackColor = primary ? Color.FromArgb(76, 201, 177) : Field;
        control.Click += delegate { click(); };
        return control;
    }

    TextBox CopyText(Control parent, string text, int x, int y, int w, int h, Color color,
        int size = 15, bool mono = false, bool readOnly = true) {
        var input = Place(parent, new TextBox { Multiline = true, ReadOnly = readOnly, WordWrap = true,
            ScrollBars = ScrollBars.None, BorderStyle = BorderStyle.None, BackColor = parent.BackColor,
            ForeColor = color, Font = Face(size, false, mono), Text = Lines(text), TabStop = !readOnly,
            HideSelection = true }, x, y, w, h);
        input.Select(0, 0);
        Action resize = () => {
            Size bounds = TextRenderer.MeasureText(input.Text, input.Font, new Size(input.Width - Px(10), Int32.MaxValue),
                TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix | TextFormatFlags.TextBoxControl);
            input.ScrollBars = bounds.Height > input.Height || (!readOnly && bounds.Width > input.Width) ?
                ScrollBars.Vertical : ScrollBars.None;
        };
        resize();
        input.TextChanged += delegate { resize(); };
        return input;
    }

    static string Lines(string text) { return (text ?? "").Replace("\r", "").Replace("\n", "\r\n"); }
    static string Str(Message m, string key) {
        object value;
        return m != null && m.TryGetValue(key, out value) ? Convert.ToString(value) : "";
    }
    static int Num(Message m, string key) { return Convert.ToInt32(m[key]); }
    static bool Yes(Message m, string key) { return m.ContainsKey(key) && Convert.ToBoolean(m[key]); }
    static IEnumerable<Message> Items(Message m, string key) { return ((object[])m[key]).Cast<Message>(); }

    void Page(string name, string badge) {
        StopVoice();
        screen = name;
        status.Text = badge;
        status.ForeColor = name == "failure" ? Danger : Accent;
        AcceptButton = null;
        tips.RemoveAll();
        homeButton.Visible = name == "home" && !startPage;
        settingsButton.Visible = name == "home";
        updateButton.Visible = name == "home" && context != null && Yes(context, "updates");
        RefreshUpdateButton();
        status.Visible = name != "home";
        logsButton.Visible = context != null && name != "failure";
        tips.SetToolTip(logsButton, "Open this PC’s connection history or its private game logs.");
        tips.SetToolTip(homeButton, "Choose a different game or join with an invitation.");
        tips.SetToolTip(settingsButton, "StarCraft location, game audio, camera and Lua script settings.");
        if (context != null && name == "home") {
            bool found = LocalFiles.GameFound(install);
            installation.Text = found ? "StarCraft found    ·    Private LAN or VPN" : "Locate StarCraft in Game settings";
            installation.ForeColor = found ? Dim : Gold;
            tips.SetToolTip(installation, found ? install : "Select the StarCraft folder in Game settings.");
        }
        body.SuspendLayout();
        while (body.Controls.Count > 0) body.Controls[0].Dispose();
        body.Enabled = true;
        body.ResumeLayout();
    }

    void Busy(string title, string description, string name = "busy") {
        Page(name, "WORKING");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        Caption(panel, title, 52, 141, 800, 53, 30, Title, true);
        Caption(panel, description, 54, 197, 800, 74, 17, Dim);
        var progress = Place(panel, new ProgressBar { Style = ProgressBarStyle.Marquee, MarqueeAnimationSpeed = 30 },
            56, 300, 804, 5);
        progress.AccessibleName = "Progress";
        if (context != null)
            ActionButton(panel, "Cancel", 706, 389, 154, 44, false, LeaveRoom);
    }

    string ConnectionLogPath() {
        return Path.Combine(Environment.GetEnvironmentVariable("LOCALAPPDATA") ??
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            Yes(context, "preview") ? "StarCraft Co-op Preview" : "StarCraft Co-op", "connection.log");
    }

    void OpenGameLogs() {
        string folder = Path.Combine(Path.GetDirectoryName(ConnectionLogPath()), "GameLogs");
        if (!Directory.Exists(folder)) {
            MessageBox.Show(this, "No game logs yet. Start a mission to create a log.\r\n" + folder, "Game logs");
            return;
        }
        try { Process.Start(new ProcessStartInfo(folder) { UseShellExecute = true }); }
        catch { MessageBox.Show(this, "Open this folder in File Explorer.\r\n" + folder, "Game logs"); }
    }

    void OpenConnectionLog() {
        string log = ConnectionLogPath();
        if (!File.Exists(log)) {
            MessageBox.Show("No connection log is available yet.\r\n" + log, "Connection log");
            return;
        }
        try {
            Process.Start(new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "notepad.exe"),
                "\"" + log + "\"") { UseShellExecute = false });
        } catch { MessageBox.Show("Open this file in a text editor.\r\n" + log, "Connection log"); }
    }

    void Failure(string detail) {
        Page("failure", "ATTENTION");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        bool canReturn = context != null && commands != null && worker != null && !worker.HasExited;
        Caption(panel, canReturn ? "Unable to continue" : "Launcher unavailable", 44, 56, 820, 58, 32, Title, true);
        CopyText(panel, detail, 48, 135, 820, 146, Dim, 18);
        Caption(panel, "Existing campaigns can resume from the host’s saved mission.", 46, 299, 820, 46, 16, Gold);
        AcceptButton = ActionButton(panel, canReturn ? "Back to setup" : "Close", 48, 375, 208, 50, true,
            () => { if (canReturn) LeaveRoom(); else Close(); });
        if (context != null && File.Exists(ConnectionLogPath()))
            ActionButton(panel, "Open connection log", 274, 375, 244, 50, false, OpenConnectionLog);
        if (context != null)
            ActionButton(panel, "Open game logs", 536, 375, 208, 50, false, OpenGameLogs);
    }

    internal void StartLauncher() {
        try {
            var root = AppDomain.CurrentDomain.BaseDirectory;
            var start = new ProcessStartInfo {
                FileName = Path.Combine(root, "bin", "node.exe"),
                Arguments = "--no-warnings runtime/launcher.mjs",
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            };
            if (System.Reflection.Assembly.GetEntryAssembly() == typeof(CoOp).Assembly) {
                start.Arguments += " --desktop";
                if ((ModifierKeys & Keys.Shift) != 0) start.Arguments += " --original";
            }
            start.EnvironmentVariables.Remove("NODE_OPTIONS");
            start.EnvironmentVariables.Remove("NODE_PATH");
            worker = new Process { StartInfo = start, EnableRaisingEvents = true };
            worker.OutputDataReceived += delegate(object sender, DataReceivedEventArgs args) {
                if (args.Data != null) Dispatch(() => Read(args.Data));
            };
            worker.ErrorDataReceived += delegate { };
            worker.Exited += delegate { Dispatch(() => {
                if (screen != "failure") Failure("The launcher stopped. Reopen the extracted folder and try again.");
            }); };
            if (!worker.Start()) throw new IOException();
            commands = new StreamWriter(worker.StandardInput.BaseStream, new UTF8Encoding(false)) { AutoFlush = true };
            worker.BeginOutputReadLine();
            worker.BeginErrorReadLine();
        } catch (Exception) { Failure("Could not open the launcher. Extract the entire ZIP and run it from the new folder."); }
    }

    void Dispatch(Action fn) {
        if (closing || !IsHandleCreated) return;
        try { BeginInvoke(new Action(() => { if (!closing) fn(); })); }
        catch (InvalidOperationException) { }
    }

    void Send(object message) {
        try { commands.WriteLine(json.Serialize(message)); }
        catch (Exception) { Failure("The launcher is no longer available. Reopen the application."); }
    }

    void ClosingWindow(object sender, FormClosingEventArgs args) {
        if (args.CloseReason == CloseReason.UserClosing && !ConfirmLeave()) args.Cancel = true;
    }

    bool ConfirmLeave() {
        if (screen == "verifying" || screen == "result") {
            var answer = MessageBox.Show(this,
                "Leave the room now? If you leave before both players agree on the result, the host keeps the previous checkpoint.",
                "Still comparing results", MessageBoxButtons.YesNo, MessageBoxIcon.Warning,
                MessageBoxDefaultButton.Button2);
            // The worker can finish or report a failure while the dialog is open.
            return answer == DialogResult.Yes && (screen == "verifying" || screen == "result");
        }
        if (screen != "match" && screen != "starting") return true;
        if (Solo) return MessageBox.Show(this, "Close this solo game and return to setup?",
            "End scenario?", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button2) == DialogResult.OK;
        return MessageBox.Show(this, "Leaving now closes your match. The host can retry this mission from the start.",
            "Leave the co-op room?", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button2) == DialogResult.OK;
    }

    void LeaveRoom() {
        if (!ConfirmLeave()) return;
        StopVoice();
        Send(new { action = "leave" });
        status.Text = Solo ? "CLOSING GAME" : "CLOSING ROOM";
    }

    internal void Read(string line) {
        Message m;
        try { m = (Message)json.DeserializeObject(line); }
        catch (Exception) { Failure("Invalid response from the local launcher."); return; }
        switch (Str(m, "type")) {
            case "installedUpdate":
            case "updateChecked":
            case "updateProgress":
            case "updateStopped":
            case "updateReady":
                UpdateEvent(m);
                break;
            case "downloaded":
            case "home":
                bool newSelection = context == null || Yes(m, "changed");
                if (newSelection) {
                    startPage = !Yes(m, "custom");
                    guest = Str(m, "type") == "downloaded";
                    offerPack = false;
                    typedInvite = "";
                    startDifficulty = "regular";
                    selectedCampaign = null;
                    mute = Yes(m, "muted");
                    selectedMission = Yes(m, "custom") ? "C01" : "T01";
                }
                if (Str(m, "selected") != "") {
                    selectedCampaign = Str(m, "selected");
                    var checkpoint = Items(m, "campaigns").FirstOrDefault(row => Str(row, "id") == selectedCampaign);
                    if (checkpoint != null) startDifficulty = Str(checkpoint, "difficulty");
                }
                context = m;
                var release = Str(m, "release");
                Text = string.IsNullOrEmpty(release) ? "StarCraft Mod Framework" : "StarCraft Mod Framework " + release;
                subtitle.Text = string.IsNullOrEmpty(release) ? "STARCRAFT   /   BROOD WAR" : "STARCRAFT   /   BROOD WAR   /   " + release;
                edition.Text = (Solo ? "SOLO " + Str(m, "packCode") : "CO-OP " + Str(m, "multiplayer")) + "   /   APP " + Str(m, "version");
                if (Str(m, "type") == "home") {
                    // A refresh after revocation or a failed check must not grant access again.
                    if (newSelection && AutoAllowLua) {
                        AllowScripts(false);
                        break;
                    }
                    Home();
                    if (!startupChecked && Yes(context, "updates")) {
                        startupChecked = true;
                        if (Yes(context, "autoUpdates")) CheckUpdates();
                    }
                }
                else Busy("Pack verified", "Joining the room with the downloaded maps.");
                break;
            case "packPreparing": Busy("Preparing a pack", "The host is checking the custom maps and assets."); break;
            case "packWaiting": Busy("Waiting for your guest", "Your guest can accept the " + TransferSize(Num(m, "size")) + " download or leave the room."); break;
            case "packOffer": PackOffer(m); break;
            case "packProgress": PackProgress(m); break;
            case "packClient":
                if (AutoAllowLua) AllowScripts(true);
                else DownloadedClient();
                break;
            case "checking": Busy("Checking local files", "Reading the selected game and map files."); break;
            case "checked": Home(Mod ? "StarCraft and the selected mod verified." :
                Custom ? "StarCraft and the selected campaign verified." : "StarCraft and all 78 maps verified."); break;
            case "hosting": Hosting(Str(m, "invite")); break;
            case "connecting":
                Busy(Yes(m, "guest") ? "Joining your friend" : "Opening your room",
                    "Connecting on your private network. StarCraft is still closed.");
                break;
            case "network":
                Busy(Yes(m, "start") ? "Rechecking the game connection" : "Checking the game connection",
                    Yes(m, "room") ? "Testing the game through your private room. No network settings need to change." :
                    "Both PCs are testing the game relay. If direct UDP is unavailable, we’ll try the private room.");
                break;
            case "recovery": Recovery(m); break;
            case "checkpointSaved":
            case "checkpointSkipped":
                if (screen == "match") {
                    bool saved = Str(m, "type") == "checkpointSaved";
                    status.Text = (saved ? "AUTOSAVED" : "AUTOSAVE SKIPPED") + "  /  " + Str(m, "frame");
                    status.ForeColor = saved ? Accent : Gold;
                }
                break;
            case "loading":
                role = Num(m, "role");
                Busy("Preparing " + Str(m, "id"), "Checking the mission and reading its local briefing.");
                break;
            case "briefing":
                round = Str(m, "round");
                role = Num(m, "role");
                if (role == 0) startDifficulty = Str(m, "difficulty");
                Briefing(m);
                break;
            case "changing": SetDifficulty(m, false); break;
            case "difficulty": SetDifficulty(m, true); break;
            case "ready": UpdateReady(Yes(m, "local"), Yes(m, "peer")); break;
            case "starting":
                if (Solo) Busy("Launching solo game", "Starting StarCraft with the selected mod. Keep this window open.", "starting");
                else {
                    StartReport(m);
                    Busy("Launching " + Str(m, "id"), "Starting a fresh game for both commanders. Keep this window open.", "starting");
                }
                break;
            case "playing":
                if (Solo) {
                    Page("match", "PLAYING SOLO");
                    var card = Box(body, 0, 0, 916, 481, Surface);
                    Caption(card, Str(context, "packName"), 42, 72, 830, 91, 28, Title, true);
                    Caption(card, "StarCraft is running. Finish the scenario in the game to return to setup.",
                        44, 181, 813, 63, 18, Dim);
                    ActionButton(card, "End solo game", 44, 378, 209, 48, false, LeaveRoom);
                } else Playing();
                break;
            case "soloResult":
                Page("soloResult", Yes(context, "soloCampaign") ? "SOLO CAMPAIGN" : "SOLO SCENARIO");
                int outcome = Num(m, "result");
                var summary = Box(body, 0, 0, 916, 481, Surface);
                Caption(summary, outcome == 3 ? "Victory" : outcome == 2 ? "Defeat" : "Scenario ended",
                    42, 87, 830, 65, 32, Title, true);
                string next = Str(m, "kind");
                Caption(summary, next == "NEXT" ? "Saved   ·   " + MissionName(Str(m, "next")) :
                    next == "END" ? "Campaign complete" : next == "RETRY" ? "Retry this mission from setup." :
                    next == "HOLD" ? "The result could not be verified. Your mission is still available to retry." :
                    Str(context, "packName"), 44, 173, 822, 98, 21, Dim);
                AcceptButton = ActionButton(summary, "Back to setup", 44, 378, 209, 48, true,
                    () => Send(new { action = "return" }));
                break;
            case "objectives": UpdateObjectives(m); break;
            case "trigger": ReportTrigger(m); break;
            case "state": ReportState(m); break;
            case "synced":
                Synced(Num(m, "frame"));
                ReportEvent(Num(m, "frame"), "synced");
                break;
            case "result":
                ReportResult(m);
                Result(m);
                break;
            case "verifying":
                Busy("Comparing results", "Waiting for both commanders to leave the game and confirm the result.", "verifying");
                break;
            case "complete":
                ReportDecision(m);
                Complete(m);
                break;
            case "departed":
                status.Text = "FRIEND LEFT";
                if (AcceptButton != null) ((Button)AcceptButton).Enabled = false;
                AcceptButton = null;
                break;
            case "failure": Failure(Str(m, "message")); break;
        }
    }
}
