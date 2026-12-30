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
    bool guest, mute, choosingCustom, storyViews = true;
    string startDifficulty = "regular";
    Panel roomForm;
    Label fileStatus;
    Button hostTab, joinTab;
    CheckBox sharePack;
    Label transferStatus;
    ProgressBar transferProgress;
    readonly string[] episodes = {
        "I     Terran", "II    Zerg", "III   Protoss",
        "IV    Brood War   /   Protoss", "V     Brood War   /   Terran", "VI    Brood War   /   Zerg"
    };
    readonly string[] prefixes = { "T", "Z", "P", "BP", "BT", "BZ" };
    bool Custom { get { return context != null && Yes(context, "custom"); } }
    bool Solo { get { return Custom && Yes(context, "solo"); } }
    bool Mod { get { return Custom && Str(context, "modId") != ""; } }
    bool ClientRequired { get { return Mod && Str(context, "clientHash") != ""; } }
    bool ClientPending { get { return ClientRequired && !Yes(context, "clientApproved"); } }

    void ChooseClient() { SelectClient(false); }

    void SelectClient(bool downloaded) {
        using (var dialog = new OpenFileDialog {
            Title = "Select a trusted framework client",
            Filter = "ShieldBattery x64 client|shieldbattery_64.dll",
            CheckFileExists = true, RestoreDirectory = true
        }) {
            if (dialog.ShowDialog(this) != DialogResult.OK) return;
            string warning = "This game client can run native code with your Windows account’s permissions. " +
                "A matching checksum does not prove the file is safe.\n\n" +
                dialog.FileName + "\n\nRequired SHA-256\n" + Str(context, "clientHash") +
                "\n\nDo you trust the publisher and allow this client for the selected mod until you close or reload it?";
            if (MessageBox.Show(this, warning, "Trust this game client?", MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            body.Enabled = false;
            Send(new { action = downloaded ? "downloadClient" : "client", pack = Str(context, "clientPack"), file = dialog.FileName });
        }
    }

    void ClientForm(Panel parent) {
        Caption(parent, "Separate game client required", 25, 24, 470, 49, 25, Title, true);
        Caption(parent, "This mod needs a custom ShieldBattery build. Choose its DLL separately from a publisher you trust.",
            26, 83, 466, 84, 17, Dim);
        Caption(parent, "SHA-256    /    " + Str(context, "clientApi"), 26, 183, 466, 31, 16, Accent, true);
        CopyText(parent, Str(context, "clientHash"), 26, 219, 462, 67, Title, 15);
        Caption(parent, "Native code can access your files. Check the full hash with the author before approving it.",
            26, 303, 465, 77, 16, Gold);
        ActionButton(parent, "Choose game client…", 24, 407, 475, 48, true, ChooseClient);
    }

    void SelectSource(string file) {
        AcceptButton = null;
        body.Enabled = false;
        Send(new { action = "select", file });
    }

    void OpenCustom() {
        using (var dialog = new OpenFileDialog {
            Title = "Open a map, campaign.json, mod.json or pack ZIP",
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

    void SoloForm(Panel parent) {
        var map = Items(context, "missions").Single();
        var slot = ((object[])map["slots"])[0];
        var race = Convert.ToString(((object[])map["races"])[0]);
        Caption(parent, "SOLO SCENARIO", 26, 23, 465, 31, 15, Accent, true, true);
        var title = Caption(parent, Str(map, "title"), 25, 61, 469, 83, 27, Title, true);
        tips.SetToolTip(title, title.Text);
        Caption(parent, "P" + slot + "    /    " + (race == "T" ? "Terran" : race == "Z" ? "Zerg" : "Protoss"),
            26, 155, 458, 35, 18, Gold, true);
        Box(parent, 26, 208, 467, 1, Hairline);
        Caption(parent, "Play on this PC", 26, 233, 465, 36, 20, Title, true);
        Caption(parent, "This scenario starts without a room. Your co-op saves stay available when you switch back.",
            26, 275, 465, 84, 17, Dim);
        AcceptButton = ActionButton(parent, "Play solo", 24, 407, 475, 48, true, () => Request("solo", ""));
    }

    static string CountLabel(int n, string item) { return n + " " + item + (n == 1 ? "" : "s"); }

    void ModDetails() {
        Page("mod", Solo ? "SOLO MOD" : "CO-OP MOD");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, Str(context, "packName"), 34, 20, 848, 51, 27, Title, true);
        Caption(card, Str(context, "modId") + "    /    v" + Str(context, "modVersion") + "    /    Build 13515",
            36, 80, 841, 33, 16, Accent, true, true);
        Box(card, 36, 132, 844, 1, Hairline);
        Caption(card, "Game content", 36, 150, 835, 32, 18, Title, true);
        Caption(card, CountLabel(Items(context, "missions").Count(), "mission") + "    ·    " +
            CountLabel(Num(context, "assetCount"), "asset") +
            (Yes(context, "hd") ? "    ·    HD requested" : "") +
            (Yes(context, "campaignValues") ? "    ·    Host saves shared choices" : ""),
            36, 184, 839, 35, 17, Dim);
        int units = Num(context, "units"), weapons = Num(context, "weapons");
        int minerals = Num(context, "minerals"), gas = Num(context, "gas");
        string rules = units + weapons > 0 ? "Edited " + CountLabel(units, "unit") + " and " +
            CountLabel(weapons, "weapon") : "Map unit and weapon settings";
        if (minerals + gas > 0) rules += "    ·    Bonus per player    " + minerals + " minerals, " + gas + " gas";
        Caption(card, rules, 36, 220, 840, 36, 16, Dim);
        Caption(card, "Pack code    " + Str(context, "packCode"), 36, 261, 840, 30, 17, Gold, true, true);
        CopyText(card, Str(context, "packFile"), 36, 299, 842, 69, Dim, 15);
        if (ClientRequired && !ClientPending) {
            Caption(card, "Approved    /    " + Str(context, "clientApi") + "    /    " + Str(context, "clientHash").Substring(0, 12),
                36, 392, 407, 46, 15, Gold, true);
            ActionButton(card, "Forget client", 453, 392, 192, 48, false,
                () => Send(new { action = "client", pack = Str(context, "clientPack"), file = "" }));
        } else Caption(card, "Only open mods from authors you trust.", 36, 392, 575, 46, 16, Dim);
        AcceptButton = ActionButton(card, "Back to setup", 668, 392, 211, 48, true, () => Home());
    }

    void Home(string notice = "") {
        Page("home", Solo ? "SOLO SCENARIO" : Mod ? "CO-OP MOD" : "PRIVATE GAME");
        if (archive == null) {
            install = LocalFiles.Game(Str(context, "install"));
            archive = LocalFiles.Archive(Str(context, "archive"), install);
            mute = Yes(context, "muted");
            storyViews = !context.ContainsKey("views") || Yes(context, "views");
        }
        var left = Box(body, 0, 0, 523, 481, Surface);
        var right = Box(body, 543, 0, 373, 481, Surface);
        bool choosing = choosingCustom && !Custom;
        bool personal = choosing || Custom;
        if (choosing && guest) {
            ActionButton(left, "Back to maps", 24, 23, 195, 44, false, () => {
                guest = false;
                Home();
            });
            roomForm = Box(left, 24, 82, 475, 379, Surface);
            GuestForm();
        } else if (choosing) {
            // There is no custom catalog yet. Never let a click or Enter
            // launch the previously selected reference campaign here.
            Caption(left, "Play maps and mods", 25, 24, 470, 46, 26, Title, true);
            Caption(left, "Choose a trusted pack. For co-op, both players need the same maps, assets and rules.",
                26, 77, 463, 64, 17, Dim);
            Box(left, 26, 153, 467, 1, Hairline);
            Caption(left, "One file", 26, 174, 466, 30, 18, Accent, true);
            Caption(left, "Open a solo or co-op map, a ZIP, mod.json or campaign.json.",
                27, 207, 460, 56, 16, Title);
            Caption(left, "A project folder", 26, 283, 466, 30, 18, Accent, true);
            Caption(left, "Open a mod project, a folder containing campaign and assets, or numbered co-op maps.",
                27, 316, 460, 56, 16, Title);
            ActionButton(left, "Join a friend", 24, 405, 184, 48, false, () => {
                guest = true;
                Home();
            });
            Caption(left, "Your host can send the pack when you join.",
                224, 399, 274, 60, 15, Dim);
        } else if (ClientPending) {
            ClientForm(left);
        } else if (Solo) {
            SoloForm(left);
        } else {
            hostTab = ActionButton(left, "Host campaign", 24, 23, 236, 44, false, () => SwitchTab(false));
            joinTab = ActionButton(left, "Join a friend", 263, 23, 236, 44, false, () => SwitchTab(true));
            roomForm = Box(left, 24, 82, 475, 379, Surface);
            SwitchTab(guest);
        }

        var campaigns = ActionButton(right, "StarCraft campaigns", 24, 23, 193, 44, false, () => {
            if (!personal) return;
            choosingCustom = false;
            if (Custom) SelectSource(""); else Home();
        });
        var custom = ActionButton(right, "Custom maps", 220, 23, 129, 44, false, () => {
            if (personal) return;
            choosingCustom = true;
            Home();
        });
        campaigns.BackColor = personal ? Field : Raised;
        campaigns.ForeColor = personal ? Dim : Accent;
        custom.BackColor = personal ? Raised : Field;
        custom.ForeColor = personal ? Accent : Dim;
        FileChoice(right, false, 81);
        var find = ActionButton(right, "Find files", 253, 80, 94, 27, false, () => {
            install = LocalFiles.Game(install);
            if (!personal) archive = LocalFiles.Archive(archive, install);
            Home();
        });
        find.Font = Face(14, true);
        find.ForeColor = Accent;
        find.BackColor = Surface;
        find.TextAlign = ContentAlignment.MiddleRight;
        tips.SetToolTip(find, personal ? "Look for the StarCraft installation." :
            "Look for StarCraft, installed maps or the map ZIP beside the launcher.");

        if (personal) {
            Caption(right, Mod ? "Mod  v" + Str(context, "modVersion") : "Map, campaign or mod", 26, 157, Mod ? 180 : 318, 30, 15, Title, true);
            if (Mod) {
                var details = ActionButton(right, "Mod details", 220, 155, 127, 33, false, ModDetails);
                details.Font = Face(14, true);
            }
            var open = ActionButton(right, "Open file…", 26, 193, 156, 38, choosing && !guest, OpenCustom);
            tips.SetToolTip(open, "Choose a solo or co-op map, ZIP, campaign.json or mod.json.");
            ActionButton(right, "Open folder…", 190, 193, 157, 38, false, () => {
                using (var picker = new FolderBrowserDialog {
                    Description = "Choose a mod folder, the parent of campaign and assets, or a folder of co-op maps", ShowNewFolderButton = false }) {
                    if (picker.ShowDialog(this) == DialogResult.OK) SelectSource(picker.SelectedPath);
                }
            });
            if (choosing) {
                if (!guest) AcceptButton = open;
                Caption(right, "No map selected", 26, 244, 320, 37, 16, Dim);
            } else {
                var chosen = Caption(right, Str(context, "packName"), 26, 239, 318, 31, 17, Title, true);
                tips.SetToolTip(chosen, Str(context, "packFile"));
                int count = Items(context, "missions").Count();
                Caption(right, count + (count == 1 ? " mission" : " missions") + "   ·   " + Str(context, "packCode"),
                    26, 271, 205, 32, 14, Accent, true);
                var reload = ActionButton(right, "Reload maps", 233, 270, 114, 32, false,
                    () => SelectSource(Str(context, "packFile")));
                reload.Font = Face(14, true);
            }
        } else {
            FileChoice(right, true, 157);
            var link = ActionButton(right, "Get maps on ModDB  ↗", 162, 156, 185, 29, false, () => {
                try { Process.Start(new ProcessStartInfo(PackPage) { UseShellExecute = true }); }
                catch { MessageBox.Show(this, PackPage, "Map pack download"); }
            });
            link.Font = Face(14, true);
            link.ForeColor = Accent;
            link.BackColor = Surface;
            link.TextAlign = ContentAlignment.MiddleRight;
            Caption(right, "Use the intact map ZIP or installed maps.", 26, 271, 320, 30, 14, Dim);
        }
        Box(right, 26, 311, 321, 1, Hairline);
        fileStatus = Caption(right, "", 26, 322, 321, 64, 15, Dim);
        FileHint(notice);
        ActionButton(right, "Game settings", 26, 400, 150, 48, false, Settings);
        var check = ActionButton(right, "Check files", 184, 400, 163, 48, false, () => Request("check", ""));
        check.Enabled = !choosing && !ClientPending;
    }

    void FileHint(string notice = "") {
        if (fileStatus == null || fileStatus.IsDisposed) return;
        string hint = notice;
        if (hint == "") {
            if (String.IsNullOrWhiteSpace(install)) hint = "Choose your StarCraft installation with Browse.";
            else if (ClientPending) hint = "Choose a trusted game client to continue.";
            else if (ClientRequired) hint = "Custom client approved for this selection. Use Mod details to forget it.";
            else if (Mod && Yes(context, "hd")) hint = "This mod requests HD. If units are invisible, check Remastered graphics on this PC.";
            else if (Custom) hint = Str(context, "warning") != "" ? Str(context, "warning") :
                Solo ? "Check the files or start your solo game." :
                "Compare the pack code with your friend, then click Check files.";
            else if (guest) hint = "To join a shared custom game, paste the invitation. No ModDB pack is needed.";
            else if (choosingCustom) hint = "Open a file or folder, or join a friend to download their pack.";
            else if (LocalFiles.PackFound(archive)) hint = "Map ZIP found. Click Check files to verify StarCraft and all 78 maps.";
            else if (LocalFiles.MapFolder(archive) != "") hint = "Installed maps found. Click Check files to verify all 78 maps.";
            else if (String.IsNullOrWhiteSpace(archive)) hint = "Get the maps from ModDB, then select the download with Choose map ZIP.";
            else hint = "Check files to verify the selected game and campaign maps.";
        }
        fileStatus.Text = hint;
        fileStatus.ForeColor = notice == "" ? Dim : Accent;
        tips.SetToolTip(fileStatus, hint);
    }

    void Settings() {
        string verified = fileStatus.ForeColor == Accent ? fileStatus.Text : "";
        Page("settings", "GAME SETTINGS");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Game settings", 34, 22, 845, 49, 27, Title, true);
        var silent = Place(card, new CheckBox { Text = "Mute briefing and game audio", ForeColor = Title,
            Font = Face(18, true), Checked = mute, Cursor = Cursors.Hand }, 38, 88, 819, 38);
        Caption(card, "Only affects sound on this PC.", 57, 127, 790, 35, 16, Dim);
        Box(card, 36, 186, 844, 1, Hairline);
        CheckBox views = null;
        if (Custom || choosingCustom) {
            Caption(card, "Camera movement", 36, 212, 826, 39, 18, Title, true);
            Caption(card, "Custom campaigns use the camera moves in the author’s maps.", 36, 255, 827, 58, 16, Dim);
        } else {
            views = Place(card, new CheckBox { Text = "Move the camera to story scenes", ForeColor = Title,
                Font = Face(18, true), Checked = storyViews, Cursor = Cursors.Hand }, 38, 212, 819, 38);
            Caption(card, "On five missions, the camera pans to key events as it did in the original campaign. You can move it back at any time.",
                57, 252, 790, 53, 16, Dim);
            Caption(card, "If either player turns this off, the room uses the co-op maps’ camera moves.",
                57, 305, 790, 42, 16, Dim);
        }
        ActionButton(card, "Cancel", 36, 395, 140, 48, false, () => Home(verified));
        AcceptButton = ActionButton(card, "Save settings", 671, 395, 209, 48, true, () => {
            mute = silent.Checked;
            if (views != null) storyViews = views.Checked;
            Send(new { action = "preferences", muted = mute, views = storyViews });
            Home(verified);
        });
    }

    void FileChoice(Panel parent, bool pack, int y) {
        string label = pack ? "Campaign ZIP or folder" : "StarCraft folder";
        Caption(parent, pack ? "Campaign maps" : label, 26, y, pack ? 136 : 215, 27, 15, Title, true);
        string value = pack ? archive : install;
        bool displaying = false;
        var path = Place(parent, new TextBox {
            Text = value, Font = Face(14), ForeColor = Title, BackColor = Field,
            BorderStyle = BorderStyle.FixedSingle, AccessibleName = label
        }, 26, y + 32, pack ? 321 : 222, 29);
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
            FileHint();
        };
        preview();
        var browse = ActionButton(parent, pack ? "Choose map ZIP…" : "Browse…", pack ? 26 : 256,
            pack ? y + 68 : y + 28, pack ? 156 : 91, pack ? 37 : 33, false, () => {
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
            var folders = ActionButton(parent, "Installed maps…", 190, y + 68, 157, 37, false, () => {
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
        if (!Custom && fileStatus != null && !fileStatus.IsDisposed && fileStatus.ForeColor != Accent) FileHint();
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
        var chapter = Caption(roomForm, "Episode", 0, 71, 310, 24, 15, Dim, true);
        var campaign = Options(roomForm, "Episode", 0, 98, 310);
        campaign.Items.AddRange(Custom ? new[] { Str(context, "packName") } : episodes);
        Caption(roomForm, "Difficulty", 325, 71, 150, 24, 15, Dim, true);
        var level = Options(roomForm, "Starting difficulty", 325, 98, 150);
        level.SelectedIndexChanged += delegate {
            if (level.SelectedIndex >= 0) startDifficulty = level.SelectedIndex == 1 ? "easy" : "regular";
        };
        var missionLabel = Caption(roomForm, "Starting mission", 0, 143, 455, 24, 15, Dim, true);
        var mission = Options(roomForm, "Starting mission", 0, 170, 475);
        Message[] choices = null;
        mission.SelectedIndexChanged += delegate {
            if (mission.SelectedIndex < 0) return;
            var choice = choices[mission.SelectedIndex];
            selectedMission = Str(choice, "id");
            bool easy = Yes(choice, "easyAvailable");
            level.Items.Clear();
            level.Items.Add("Regular");
            if (easy) level.Items.Add("Easy");
            level.Enabled = easy;
            level.SelectedIndex = easy && startDifficulty == "easy" ? 1 : 0;
            tips.SetToolTip(level, easy ? "Change difficulty again at any briefing, including retries." :
                "This map has no Easy version.");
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
            string nextCampaign = resume ? Str(item, "id") : null;
            if (nextCampaign != selectedCampaign) startDifficulty = resume ? Str(item, "difficulty") : "regular";
            selectedCampaign = nextCampaign;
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
        sharePack = null;
        if (Custom && adapters.Length > 0) {
            sharePack = Place(roomForm, new CheckBox { Text = "Offer this pack to my guest if missing", ForeColor = Title,
                Font = Face(15, true), Cursor = Cursors.Hand }, 1, 282, 474, 34);
            tips.SetToolTip(sharePack, "Share maps, rules and declared assets. The ZIP excludes game clients and save files.");
        } else Caption(roomForm, adapters.Length == 0 ? "Connect to a LAN or private VPN, then refresh." :
            "Choose the LAN or VPN you share with your friend.", 1, 282, 474, 34, 14, Dim);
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
        Caption(roomForm, "A trusted host can offer a missing map pack.", 127, 250, 347, 38, 14, Dim);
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
            mission = selectedMission, difficulty = startDifficulty, muted = mute, views = storyViews,
            sharePack = op == "host" && Custom && sharePack != null && !sharePack.IsDisposed && sharePack.Checked,
            width = area.Width, height = area.Height });
    }

    static string TransferSize(int bytes) {
        return bytes < 1048576 ? Math.Ceiling(bytes / 1024.0).ToString("N0") + " KiB" :
            (bytes / 1048576.0).ToString("N1") + " MiB";
    }

    void PackOffer(Message m) {
        Page("download", "PRIVATE ROOM");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Your host shared a pack", 42, 33, 828, 49, 29, Title, true);
        Caption(card, Str(m, "title"), 44, 105, 816, 65, 21, Title, true);
        string digest = Str(m, "digest");
        Caption(card, TransferSize(Num(m, "size")) + "    ·    PACK " + digest.Substring(0, 10),
            44, 175, 815, 32, 16, Accent, true);
        Caption(card, "Only download content from someone you trust. The launcher verifies the ZIP and keeps a separate copy in your local profile.",
            44, 222, 808, 65, 17, Dim);
        string warning = Yes(m, "script") ? "Includes Lua scripts. " : "";
        if (Str(m, "client") != "") warning += "You must select and trust a matching game client separately.";
        Caption(card, warning, 44, 298, 808, 60, 16, Gold);
        ActionButton(card, "Decline and leave", 44, 391, 220, 48, false, LeaveRoom);
        ActionButton(card, "Download and join", 614, 391, 258, 48, true, () => {
            body.Enabled = false;
            Send(new { action = "download", pack = digest });
        });
    }

    void PackProgress(Message m) {
        bool receiving = Yes(m, "guest");
        if (screen != "transfer") {
            Page("transfer", "PRIVATE ROOM");
            var card = Box(body, 0, 0, 916, 481, Surface);
            Caption(card, receiving ? "Downloading the pack" : "Sending your pack", 52, 124, 810, 48, 29, Title, true);
            transferStatus = Caption(card, "", 54, 187, 802, 55, 17, Dim);
            transferProgress = Place(card, new ProgressBar { Maximum = 100, AccessibleName = "Pack transfer" }, 54, 262, 805, 12);
            ActionButton(card, "Cancel", 706, 389, 154, 44, false, LeaveRoom);
        }
        int percent = Num(m, "percent");
        transferProgress.Value = percent;
        transferStatus.Text = percent < 100 ? percent + "%    ·    " + TransferSize(Num(m, "position")) +
            " of " + TransferSize(Num(m, "size")) : receiving ? "Checking the downloaded pack…" : "Waiting for your guest to verify the pack…";
    }

    void DownloadedClient() {
        Page("downloadClient", "CLIENT REQUIRED");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Pack verified", 42, 28, 830, 55, 29, Title, true);
        Caption(card, "This mod needs a separate game client. Ask the author for the exact build and review it before continuing. The host cannot install it for you.",
            44, 102, 810, 90, 18, Dim);
        Caption(card, "Required client SHA-256", 44, 208, 800, 32, 16, Accent, true);
        CopyText(card, Str(context, "clientHash"), 44, 250, 806, 60, Title, 15);
        ActionButton(card, "Leave room", 44, 389, 185, 48, false, LeaveRoom);
        ActionButton(card, "Choose game client…", 595, 389, 274, 48, true, () => SelectClient(true));
    }

    void Hosting(string invite) {
        Page("hosting", "ROOM OPEN");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Waiting for your friend", 34, 21, 843, 50, 29, Title, true);
        Caption(card, MissionName(selectedMission) + "     /     " + (startDifficulty == "easy" ? "Easy" : "Regular"),
            36, 73, 840, 28, 16, Accent, true);
        Caption(card, "Send the invitation privately. Your friend selects Join a friend, pastes it and clicks Join private room.",
            36, 112, 841, 51, 16, Title);
        var copied = Caption(card, "", 469, 176, 409, 44, 15, Accent, true);
        var detail = Box(card, 37, 235, 841, 144, Field);
        var code = CopyText(detail, invite, 16, 13, 809, 118, Dim, 14, true);
        code.AccessibleName = "Private invitation to copy";
        detail.Visible = false;
        var steps = Box(card, 37, 235, 841, 144, Field);
        Caption(steps, "When does StarCraft start?", 18, 15, 793, 33, 18, Title, true);
        Caption(steps, "Both PCs check the game connection before the briefing. After you both click Ready to play, the launcher checks again and starts StarCraft.",
            18, 52, 792, 70, 17, Dim);
        Button reveal = null;
        Action<bool> show = visible => {
            detail.Visible = visible;
            steps.Visible = !visible;
            reveal.Text = reveal.AccessibleName = visible ? "Hide invitation" : "Show invitation";
        };
        AcceptButton = ActionButton(card, "Copy invitation", 37, 176, 216, 44, true, () => {
            try {
                Clipboard.SetText(invite);
                copied.Text = "Copied. Send it to your friend.";
            } catch {
                show(true);
                code.Focus();
                code.SelectAll();
                copied.Text = "Press Ctrl+C to copy the code.";
            }
        });
        reveal = ActionButton(card, "Show invitation", 267, 176, 180, 44, false, () => show(!detail.Visible));
        Caption(card, "Leave this room open while your friend connects.", 35, 400, 622, 44, 15, Dim);
        ActionButton(card, "Close room", 693, 400, 185, 44, false, LeaveRoom);
    }
}
