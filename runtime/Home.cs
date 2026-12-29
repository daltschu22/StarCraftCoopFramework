using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    const string PackPage = "https://www.moddb.com/mods/starcraft-coop-campaign/downloads/coopcampaign-v1-2-3-bug-fix-update";
    string install, archive, selectedNetwork, selectedMission = "T01", selectedCampaign, typedInvite = "";
    bool guest, mute, storyViews = true;
    Panel roomForm;
    Label fileStatus;
    Button hostTab, joinTab;
    readonly string[] episodes = {
        "I     Terran", "II    Zerg", "III   Protoss",
        "IV    Brood War   /   Protoss", "V     Brood War   /   Terran", "VI    Brood War   /   Zerg"
    };
    readonly string[] prefixes = { "T", "Z", "P", "BP", "BT", "BZ" };
    bool Custom { get { return context != null && Yes(context, "custom"); } }

    void SelectSource(string file) {
        AcceptButton = null;
        body.Enabled = false;
        Send(new { action = "select", file });
    }

    void OpenCustom() {
        using (var dialog = new OpenFileDialog {
            Title = "Open a two-player map, campaign.json or custom campaign ZIP",
            Filter = "Custom maps and packs|*.scm;*.scx;*.zip;*.json|StarCraft maps|*.scm;*.scx|Campaigns|*.zip;*.json",
            CheckFileExists = true, RestoreDirectory = true
        }) {
            if (dialog.ShowDialog(this) == DialogResult.OK) SelectSource(dialog.FileName);
        }
    }

    string MissionName(string id) {
        var map = Items(context, "missions").FirstOrDefault(m => Str(m, "id") == id);
        return id + "    " + Str(map, "title");
    }

    sealed class Selector : ComboBox {
        public Selector() {
            SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);
        }
        protected override void OnPaint(PaintEventArgs e) {
            e.Graphics.Clear(Field);
            using (var border = new Pen(Focused ? Accent : Hairline))
                e.Graphics.DrawRectangle(border, 0, 0, Width - 1, Height - 1);
            TextRenderer.DrawText(e.Graphics, Text, Font, new Rectangle(11, 0, Width - 52, Height),
                Enabled ? Title : Dim, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis |
                TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            int x = Width - 19, y = Height / 2;
            using (var line = new Pen(Dim, 2))
                e.Graphics.DrawLines(line, new[] { new Point(x - 5, y - 2), new Point(x, y + 3), new Point(x + 5, y - 2) });
        }
        protected override void OnSelectedIndexChanged(EventArgs args) {
            base.OnSelectedIndexChanged(args);
            Invalidate();
        }
    }

    ComboBox Options(Control parent, string name, int x, int y, int width) {
        var box = Place(parent, new Selector {
            Font = Face(16), BackColor = Field, ForeColor = Title, FlatStyle = FlatStyle.Flat,
            DropDownStyle = ComboBoxStyle.DropDownList, MaxDropDownItems = 12, IntegralHeight = true,
            DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = 31, AccessibleName = name
        }, x, y, width, 36);
        box.DrawItem += (source, e) => {
            if (e.Index < 0) return;
            bool hover = (e.State & DrawItemState.Selected) != 0 && box.DroppedDown;
            using (var b = new SolidBrush(hover ? Hairline : Field)) e.Graphics.FillRectangle(b, e.Bounds);
            var rect = new Rectangle(e.Bounds.X + 9, e.Bounds.Y, e.Bounds.Width - 14, e.Bounds.Height);
            TextRenderer.DrawText(e.Graphics, box.Items[e.Index].ToString(), Face(15), rect,
                box.Enabled ? Title : Dim, TextFormatFlags.Left | TextFormatFlags.VerticalCenter |
                TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine);
        };
        return box;
    }

    void Home(string notice = "") {
        Page("home", "PRIVATE GAME");
        if (archive == null) {
            install = LocalFiles.Game(Str(context, "install"));
            archive = LocalFiles.Archive(Str(context, "archive"), install);
            mute = Yes(context, "muted");
            storyViews = !context.ContainsKey("views") || Yes(context, "views");
        }
        var left = Box(body, 0, 0, 523, 481, Surface);
        var right = Box(body, 543, 0, 373, 481, Surface);
        hostTab = ActionButton(left, "Host campaign", 24, 23, 236, 44, false, () => SwitchTab(false));
        joinTab = ActionButton(left, "Join a friend", 263, 23, 236, 44, false, () => SwitchTab(true));
        roomForm = Box(left, 24, 82, 475, 379, Surface);
        SwitchTab(guest);

        Caption(right, Custom ? "Custom campaign" : "Campaign source", 24, 9, 320, 40, 23, Title, true);
        var customButton = ActionButton(right, Custom ? "Open map…" : "Custom map…", 26, 53, 131, 38,
            false, OpenCustom);
        customButton.Font = Face(15, true);
        tips.SetToolTip(customButton, "Open a .scm or .scx, a custom ZIP or campaign.json.");
        var folderButton = ActionButton(right, "Folder…", 162, 53, 87, 38, false, () => {
            using (var picker = new FolderBrowserDialog { Description = "Choose a folder with campaign.json or two-player maps",
                ShowNewFolderButton = false }) {
                if (picker.ShowDialog(this) == DialogResult.OK) SelectSource(picker.SelectedPath);
            }
        });
        folderButton.Font = Face(14, true);
        tips.SetToolTip(folderButton, "Open a custom campaign folder.");
        var refButton = ActionButton(right, "ModDB", 254, 53, 93, 38, false, () => SelectSource(""));
        refButton.Enabled = Custom;
        refButton.Font = Face(15, true);
        FileChoice(right, false, 101);
        if (Custom) {
            Caption(right, "Selected pack    /    " + Str(context, "packCode"), 26, 179, 320, 28, 15, Accent, true);
            var chosen = Caption(right, Str(context, "packName"), 26, 208, 320, 36, 18, Title, true);
            chosen.AutoEllipsis = true;
            tips.SetToolTip(chosen, Str(context, "packFile"));
            var reload = ActionButton(right, "Reload maps", 26, 248, 164, 33, false,
                () => SelectSource(Str(context, "packFile")));
            reload.Font = Face(14, true);
            int count = Items(context, "missions").Count();
            Caption(right, count + (count == 1 ? " mission" : " missions"), 208, 249, 140, 31, 15, Dim);
        } else {
            FileChoice(right, true, 179);
            var link = ActionButton(right, "Map pack on ModDB  ↗", 26, 250, 180, 32, false, () => {
                try { Process.Start(new ProcessStartInfo(PackPage) { UseShellExecute = true }); }
                catch { MessageBox.Show(this, PackPage, "Map pack download"); }
            });
            link.Font = Face(14, true);
            link.ForeColor = Accent;
            link.BackColor = Surface;
            link.TextAlign = ContentAlignment.MiddleLeft;
            var find = ActionButton(right, "Find files", 221, 250, 126, 31, false, () => {
                install = LocalFiles.Game(install);
                archive = LocalFiles.Archive(archive, install);
                Home();
            });
            find.Font = Face(14, true);
            tips.SetToolTip(find, "Find StarCraft, installed maps or the campaign ZIP beside the launcher.");
        }
        var silent = Place(right, new CheckBox { Text = "Mute briefing and game audio", ForeColor = Title,
            Font = Face(15), Checked = mute, Cursor = Cursors.Hand }, 28, 284, 320, 28);
        silent.CheckedChanged += delegate { mute = silent.Checked; };
        if (Custom) {
            Caption(right, "Uses the map author's camera settings.", 28, 312, 320, 28, 14, Dim);
        } else {
            var views = Place(right, new CheckBox { Text = "Restore story camera moves", ForeColor = Title,
                Font = Face(15), Checked = storyViews, Cursor = Cursors.Hand }, 28, 312, 320, 28);
            views.CheckedChanged += delegate { storyViews = views.Checked; };
            tips.SetToolTip(views, "Both players must opt in. Clear this to use the map pack's original camera settings.");
        }
        Box(right, 26, 345, 320, 1, Hairline);
        string hint = String.IsNullOrWhiteSpace(install) ? "Browse to your StarCraft folder. This launcher needs build 13515." :
            Custom ? "Both players should see the same pack code. Only open maps you trust." :
            String.IsNullOrWhiteSpace(archive) ? "Choose Custom map for your own maps, or select the ModDB campaign ZIP." :
            "Both paths are filled in. Check files to confirm your game and map versions.";
        if (Custom && Str(context, "warning").Length > 0) hint = Str(context, "warning");
        fileStatus = Caption(right, notice.Length == 0 ? hint : notice, 26, 350, 320, 50, 14,
            notice.Length == 0 ? Dim : Accent);
        fileStatus.AutoEllipsis = true;
        tips.SetToolTip(fileStatus, hint);
        ActionButton(right, "Check files", 26, 412, 321, 44, false, () => Request("check", ""));
    }

    void FileChoice(Panel parent, bool pack, int y) {
        string label = pack ? "Campaign ZIP or folder" : "StarCraft folder";
        Caption(parent, label, 26, y, 315, 27, 15, Title, true);
        string value = pack ? archive : install;
        bool displaying = false;
        var path = Place(parent, new TextBox {
            Text = value, Font = Face(14), ForeColor = Title, BackColor = Field,
            BorderStyle = BorderStyle.FixedSingle, AccessibleName = label
        }, 26, y + 32, pack ? 176 : 229, 29);
        Action preview = () => {
            displaying = true;
            tips.SetToolTip(path, value);
            int split = Math.Max(value.LastIndexOf('\\'), value.LastIndexOf('/'));
            path.Text = !path.Focused && split >= 0 && TextRenderer.MeasureText(value, path.Font).Width > path.Width - 8 ?
                value.Substring(split + 1) : value;
            displaying = false;
        };
        path.Enter += delegate {
            displaying = true;
            path.Text = value;
            displaying = false;
            path.SelectAll();
        };
        path.LostFocus += delegate { if (!path.IsDisposed && !path.Disposing) preview(); };
        path.TextChanged += delegate {
            if (displaying) return;
            value = path.Text.Trim().Trim('"');
            if (pack) archive = value; else install = value;
            if (fileStatus != null && !fileStatus.IsDisposed) {
                fileStatus.Text = "Files changed. Check them before starting.";
                fileStatus.ForeColor = Dim;
            }
        };
        preview();
        var browse = ActionButton(parent, pack ? "ZIP" : "Browse", pack ? 209 : 264, y + 28, pack ? 52 : 83, 33, false, () => {
            if (pack) {
                using (var dialog = new OpenFileDialog {
                    Title = "Choose the original CoopCampaign_v1.2.3.35.zip",
                    Filter = "ZIP archive (*.zip)|*.zip", CheckFileExists = true, RestoreDirectory = true
                }) {
                    if (File.Exists(archive)) dialog.InitialDirectory = Path.GetDirectoryName(archive);
                    if (dialog.ShowDialog(this) == DialogResult.OK) path.Text = dialog.FileName;
                }
            } else {
                using (var dialog = new FolderBrowserDialog {
                    Description = "Select the StarCraft folder containing x86_64", ShowNewFolderButton = false
                }) {
                    if (Directory.Exists(install)) dialog.SelectedPath = install;
                    if (dialog.ShowDialog(this) == DialogResult.OK) {
                        string selected = dialog.SelectedPath;
                        if (String.Equals(Path.GetFileName(selected), "x86_64", StringComparison.OrdinalIgnoreCase))
                            selected = Path.GetDirectoryName(selected);
                        path.Text = selected;
                    }
                }
            }
            preview();
        });
        if (pack) {
            browse.Font = Face(14, true);
            tips.SetToolTip(browse, "Choose the original co-op campaign ZIP.");
            var folders = ActionButton(parent, "Folder", 267, y + 28, 80, 33, false, () => {
                using (var dialog = new FolderBrowserDialog {
                    Description = "Choose the folder containing CoopCampaign and CoopCampaignbw.",
                    ShowNewFolderButton = false
                }) {
                    if (Directory.Exists(archive)) dialog.SelectedPath = archive;
                    if (dialog.ShowDialog(this) != DialogResult.OK) return;
                    var selected = LocalFiles.MapFolder(dialog.SelectedPath);
                    path.Text = selected == "" ? dialog.SelectedPath : selected;
                }
                preview();
            });
            folders.Font = Face(14, true);
            tips.SetToolTip(folders, "Use the two installed campaign map folders instead of a ZIP.");
        }
    }

    void SwitchTab(bool join) {
        guest = join;
        AcceptButton = null;
        hostTab.BackColor = join ? Field : Raised;
        joinTab.BackColor = join ? Raised : Field;
        hostTab.ForeColor = join ? Dim : Accent;
        joinTab.ForeColor = join ? Accent : Dim;
        roomForm.SuspendLayout();
        while (roomForm.Controls.Count > 0) roomForm.Controls[0].Dispose();
        if (join) GuestForm(); else HostForm();
        roomForm.ResumeLayout();
    }

    void HostForm() {
        var saves = Items(context, "campaigns").ToArray();
        Caption(roomForm, "Campaign", 0, 0, 455, 25, 15, Dim, true);
        var saved = Options(roomForm, "Campaign", 0, 27, 475);
        saved.Items.Add("Start a new campaign");
        int selected = 0;
        foreach (var row in saves) {
            var time = new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                .AddMilliseconds(Convert.ToDouble(row["updated"])).ToLocalTime().ToString("MMM d, HH:mm");
            var difficultyName = Str(row, "difficulty") == "easy" ? "Easy" : "Regular";
            saved.Items.Add("Resume  ·  " + time + "  ·  " + difficultyName + "  ·  " + MissionName(Str(row, "mission")));
            if (Str(row, "id") == selectedCampaign) selected = saved.Items.Count - 1;
        }
        var chapter = Caption(roomForm, "Episode", 0, 71, 455, 24, 15, Dim, true);
        var campaign = Options(roomForm, "Episode", 0, 98, 475);
        campaign.Items.AddRange(Custom ? new[] { Str(context, "packName") } : episodes);
        var missionLabel = Caption(roomForm, "Starting mission", 0, 143, 455, 24, 15, Dim, true);
        var mission = Options(roomForm, "Starting mission", 0, 170, 475);
        Message[] choices = null;
        mission.SelectedIndexChanged += delegate {
            if (mission.SelectedIndex >= 0) selectedMission = Str(choices[mission.SelectedIndex], "id");
        };
        Action fill = () => {
            string prefix = Custom ? "C" : prefixes[campaign.SelectedIndex];
            choices = Items(context, "missions").Where(m => Str(m, "id").StartsWith(prefix, StringComparison.Ordinal)).ToArray();
            mission.Items.Clear();
            foreach (var entry in choices) mission.Items.Add(MissionName(Str(entry, "id")));
            int index = Array.FindIndex(choices, m => Str(m, "id") == selectedMission);
            mission.SelectedIndex = Math.Max(0, index);
        };
        campaign.SelectedIndexChanged += delegate { fill(); };
        saved.SelectedIndexChanged += delegate {
            bool resume = saved.SelectedIndex > 0;
            var item = resume ? saves[saved.SelectedIndex - 1] : null;
            selectedCampaign = resume ? Str(item, "id") : null;
            if (resume) selectedMission = Str(item, "mission");
            chapter.Text = resume ? "Saved episode" : "Episode";
            missionLabel.Text = resume ? "Current mission" : "Starting mission";
            campaign.Enabled = !resume && !Custom;
            mission.Enabled = !resume;
            int slot = Custom ? 0 : Array.FindIndex(prefixes, p => selectedMission.StartsWith(p, StringComparison.Ordinal));
            if (campaign.SelectedIndex == slot) fill(); else campaign.SelectedIndex = slot;
        };
        saved.SelectedIndex = selected;
        Caption(roomForm, "Private network", 0, 215, 455, 24, 15, Dim, true);
        var network = Options(roomForm, "Private network", 0, 242, 475);
        var adapters = Items(context, "interfaces").ToArray();
        foreach (var row in adapters) network.Items.Add(Str(row, "ip") + "     " + Str(row, "name"));
        if (adapters.Length == 0) network.Items.Add("No private network found");
        network.SelectedIndexChanged += delegate {
            selectedNetwork = adapters.Length == 0 ? null : Str(adapters[network.SelectedIndex], "ip");
        };
        network.SelectedIndex = Math.Max(0, Array.FindIndex(adapters, m => Str(m, "ip") == selectedNetwork));
        Caption(roomForm, adapters.Length == 0 ? "Connect to a LAN or private VPN, then refresh." :
            "Both players need the same LAN or a shared private VPN.", 1, 282, 474, 34, 14, Dim);
        AcceptButton = adapters.Length > 0 ?
            ActionButton(roomForm, "Open private room", 0, 325, 475, 48, true, () => Request("host", "")) :
            ActionButton(roomForm, "Refresh networks", 0, 325, 475, 48, true, LeaveRoom);
    }

    void GuestForm() {
        Caption(roomForm, "Private invitation", 0, 2, 467, 33, 20, Title, true);
        Caption(roomForm, "Paste the entire code your friend sent you.", 1, 37, 470, 34, 15, Dim);
        var background = Box(roomForm, 0, 83, 475, 155, Field);
        var invitation = CopyText(background, "", 13, 12, 450, 131, Title, 14, true, false);
        invitation.AccessibleName = "Private invitation";
        invitation.MaxLength = 4096;
        ActionButton(roomForm, "Paste", 0, 250, 110, 38, false, () => {
            try { invitation.Text = Clipboard.GetText().Trim(); }
            catch { invitation.Focus(); }
        });
        Caption(roomForm, "Only join a host you trust.", 127, 250, 347, 38, 14, Dim);
        var go = ActionButton(roomForm, "Join private room", 0, 325, 475, 48, true,
            () => Request("join", invitation.Text.Trim()));
        go.Enabled = false;
        invitation.TextChanged += delegate {
            typedInvite = invitation.Text.Trim();
            go.Enabled = typedInvite.Length > 0;
        };
        invitation.Text = typedInvite;
        AcceptButton = go;
    }

    void Request(string op, string invite) {
        var area = Screen.FromControl(this).WorkingArea;
        install = LocalFiles.Normalize(install);
        var existing = LocalFiles.MapFolder(archive);
        if (existing != "") archive = existing;
        if (op != "check") typedInvite = "";
        AcceptButton = null;
        body.Enabled = false;
        Send(new { action = op, archive, install, ip = selectedNetwork, invite, campaign = selectedCampaign,
            mission = selectedMission, muted = mute, views = storyViews, width = area.Width, height = area.Height });
    }

    void Hosting(string invite) {
        Page("hosting", "WAITING FOR FRIEND");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Invite your co-op partner", 35, 24, 844, 50, 29, Title, true);
        Caption(card, "Send this invitation privately. It admits one player while this room is open.",
            37, 81, 840, 30, 16, Dim);
        var field = Box(card, 38, 132, 840, 150, Field);
        var code = CopyText(field, invite, 15, 14, 810, 123, Dim, 14, true);
        code.AccessibleName = "Private invitation to copy";
        var copyLabel = Caption(card, "", 278, 302, 570, 45, 16, Accent, true);
        AcceptButton = ActionButton(card, "Copy invitation", 38, 302, 218, 45, true, () => {
            try {
                Clipboard.SetText(invite);
                copyLabel.Text = "Copied. Share it in a private message.";
            } catch {
                code.Focus();
                code.SelectAll();
                copyLabel.Text = "Press Ctrl+C to copy the code.";
            }
        });
        Box(card, 38, 374, 840, 1, Hairline);
        Caption(card, "Your friend chooses Join a friend and pastes the code.", 36, 401, 610, 40, 15, Dim);
        ActionButton(card, "Close room", 692, 400, 186, 44, false, LeaveRoom);
    }
}
