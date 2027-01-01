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
    bool guest, mute, startPage, offerPack, storyViews = true;
    string startDifficulty = "regular";
    Panel roomForm;
    Label fileStatus, selectedEpisode;
    Button hostAction, chooseMaps, previewMap, checkFiles;
    TextBox inviteInput;
    Button inviteGo;
    Label inviteHint;
    string networkName;
    bool roomSharing;
    Button hostTab, joinTab;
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

    bool BundledLua { get { return ClientRequired && Yes(context, "bundledLua"); } }
    bool AskBeforeLua { get { return Yes(context, "askBeforeLua"); } }
    bool AutoAllowLua { get { return ClientPending && BundledLua && !AskBeforeLua; } }
    bool DifferentLuaBuild { get { return BundledLua && Str(context, "clientHash") != Str(context, "luaHash"); } }
    bool CanChooseNative { get { return ClientPending && (!BundledLua || DifferentLuaBuild); } }
    string ScriptHelp {
        get {
            return DifferentLuaBuild
                ? "This pack was made for a different Lua client. The included client supports its requested features, but gameplay may differ."
                : "The launcher includes the Lua client this mod needs. Its scripts can change gameplay, show custom controls and play sounds.";
        }
    }

    void AllowScripts(bool downloaded) {
        if (!BundledLua || !ClientPending) return;
        body.Enabled = false;
        Send(new { action = downloaded ? "downloadClient" : "client", pack = Str(context, "clientPack"), bundledLua = true });
    }

    void ForgetClient() {
        body.Enabled = false;
        Send(new { action = "client", pack = Str(context, "clientPack"), file = "" });
    }

    string ExtensionTitle {
        get { return Yes(context, "hasScript") ? "Different script client" : "Native extension required"; }
    }

    string ExtensionHelp {
        get {
            return Yes(context, "hasScript")
                ? "The launcher couldn’t confirm support for this script. Use the matching launcher or ask the author to rebuild the pack with your version of the Map Kit."
                : "This mod needs a separate Windows DLL. Ask the author if there’s a version that uses the built-in Lua client.";
        }
    }

    void DeveloperOptions(bool downloaded) {
        if (!CanChooseNative) return;
        Page("developer", "DEVELOPER OPTIONS");
        back = () => { if (downloaded) DownloadedClient(); else Home(); };
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Verify a native extension", 40, 21, 830, 50, 27, Title, true);
        Caption(card, Str(context, "packName") + "    /    " + Str(context, "packCode") + "    /    " + Str(context, "clientApi"),
            42, 78, 825, 35, 16, Accent, true);
        Caption(card, "A DLL runs with your Windows permissions and can access your files. Only use a build you reviewed or obtained from a publisher you trust.",
            42, 121, 823, 67, 17, Gold);
        Caption(card, "Paste the full SHA-256 from your build or a trusted source independent of the pack.",
            42, 204, 829, 41, 16, Title, true);
        var hash = Place(card, new TextBox { AccessibleName = "Trusted client SHA-256", Font = Face(17, false, true),
            BackColor = Field, ForeColor = Title, BorderStyle = BorderStyle.FixedSingle }, 44, 255, 823, 35);
        var hint = Caption(card, "", 42, 300, 828, 60, 16, Dim);
        ActionButton(card, "Back", 44, 389, 160, 48, false, () => {
            if (downloaded) DownloadedClient(); else Home();
        });
        if (downloaded) ActionButton(card, "Leave room", 218, 389, 185, 48, false, LeaveRoom);
        Func<string> pin = () => hash.Text.Trim().ToLowerInvariant();
        var choose = ActionButton(card, "Choose game client…", 595, 389, 274, 48, false,
            () => SelectClient(downloaded, pin()));
        Action validate = () => {
            string value = pin();
            choose.Enabled = value.Length == 64 && value == Str(context, "clientHash");
            hint.ForeColor = choose.Enabled ? Accent : value == "" ? Dim : Gold;
            hint.Text = choose.Enabled ? "Hash matches the pack. Choose the local DLL to verify the file." :
                value == "" ? "You’ll still need to approve the file for this mod. The launcher won’t save this permission." :
                value.Length != 64 ? "Enter all 64 characters of the SHA-256." :
                "This hash differs from the one required by the pack. Check the build with its publisher.";
        };
        hash.TextChanged += delegate { validate(); };
        validate();
        hash.Select();
    }

    void SelectClient(bool downloaded, string trustSha256) {
        var selected = context;
        if (!CanChooseNative || trustSha256 != Str(selected, "clientHash")) return;
        using (var dialog = new OpenFileDialog {
            Title = "Select a trusted framework client",
            Filter = "ShieldBattery x64 client|shieldbattery_64.dll",
            CheckFileExists = true, RestoreDirectory = true
        }) {
            if (dialog.ShowDialog(this) != DialogResult.OK || context != selected || screen != "developer") return;
            string warning = "This game client can run native code with your Windows account’s permissions. " +
                "A matching checksum does not prove the file is safe.\n\n" +
                dialog.FileName + "\n\nTrusted SHA-256\n" + trustSha256 +
                "\n\nDo you trust the publisher and allow this client for the selected mod until you close or reload it?";
            if (MessageBox.Show(this, warning, "Trust this game client?", MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) return;
            if (context != selected || screen != "developer") return;
            body.Enabled = false;
            Send(new { action = downloaded ? "downloadClient" : "client", pack = Str(selected, "clientPack"),
                file = dialog.FileName, trustSha256 });
        }
    }

    void ClientForm(Panel parent) {
        if (BundledLua) {
            Caption(parent, "Allow this mod’s scripts?", 25, 24, 470, 49, 25, Title, true);
            Caption(parent, ScriptHelp, 26, 83, 466, 105, 17, Dim);
            Caption(parent, "Pack code    " + Str(context, "packCode"), 26, 205, 466, 36, 17, Accent, true);
            Caption(parent, "Only allow scripts from a creator you trust. Permission ends when you close the launcher, reload the mod or switch packs.",
                26, 263, 466, 111, 17, Gold);
            if (DifferentLuaBuild) ActionButton(parent, "Developer options…", 24, 407, 219, 48, false, () => DeveloperOptions(false));
            ActionButton(parent, "Allow scripts", DifferentLuaBuild ? 255 : 24, 407, DifferentLuaBuild ? 244 : 475, 48, true, () => AllowScripts(false));
            return;
        }
        Caption(parent, ExtensionTitle, 25, 24, 470, 49, 25, Title, true);
        Caption(parent, ExtensionHelp, 26, 83, 466, 126, 17, Dim);
        Caption(parent, "Pack code    " + Str(context, "packCode"), 26, 215, 466, 36, 17, Accent, true);
        Caption(parent, "External DLLs are off by default. Developers can verify a specific build for this pack.",
            26, 263, 466, 111, 17, Gold);
        ActionButton(parent, "Developer options…", 24, 407, 475, 48, false, () => DeveloperOptions(false));
    }

    void SelectSource(string file) {
        // A player can also drop the community ZIP on Home. Its normal
        // campaign check still verifies the entire archive before play.
        if (startPage && !Custom &&
            String.Equals(Path.GetFileName(file), LocalFiles.Pack, StringComparison.OrdinalIgnoreCase) && LocalFiles.PackFound(file)) {
            archive = file;
            StoryCampaigns();
            return;
        }
        AcceptButton = null;
        body.Enabled = false;
        Send(new { action = "select", file });
    }

    void OpenCustom() {
        using (var dialog = new OpenFileDialog {
            Title = "Open a map, ZIP, mod.json or campaign.json",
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
            TextRenderer.DrawText(e.Graphics, Text, Font, new Rectangle(6, 0, Width - (Enabled && Items.Count > 1 ? 31 : 10), Height),
                Enabled ? Title : Dim, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis |
                TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            if (!Enabled || Items.Count < 2) return;
            int x = Width - 14, y = Height / 2;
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
            DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = Px(31), AccessibleName = name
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

    void PreviousSaves() {
        Page("saves", "CAMPAIGN UPDATE");
        back = () => Home();
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Copy a checkpoint", 36, 26, 840, 48, 27, Title, true);
        Caption(card, "The original stays available with its old pack. The copy starts at the beginning of the saved mission.",
            36, 83, 840, 53, 17, Dim);
        var list = Options(card, "Previous checkpoints", 37, 159, 835);
        var rows = Items(context, "migrations").ToArray();
        var detail = Caption(card, "", 37, 226, 835, 105, 17, Title);
        var copy = ActionButton(card, "Copy and select", 635, 389, 237, 46, true, () => {
            var row = rows[list.SelectedIndex];
            body.Enabled = false;
            guest = false;
            Send(new { action = "migrate", pack = Str(context, "savePack"), source = Str(row, "source"),
                id = Str(row, "id"), revision = Str(row, "revision") });
        });
        foreach (var row in rows) {
            string name = Str(row, "source").Substring(0, 10) + "    ·    ";
            if (Str(row, "error") != "") name += "Unavailable";
            else name += new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                .AddMilliseconds(Convert.ToDouble(row["updated"])).ToLocalTime().ToString("MMM d, HH:mm") +
                "    ·    " + MissionName(Str(row, "mission"));
            list.Items.Add(name);
        }
        list.SelectedIndexChanged += delegate {
            var row = rows[list.SelectedIndex];
            copy.Enabled = Str(row, "error") == "";
            detail.Text = copy.Enabled ? MissionName(Str(row, "mission")) + "    ·    " +
                (Str(row, "difficulty") == "easy" ? "Easy" : "Regular") +
                "\r\nCompleted missions and saved choices will carry over to " + Str(context, "packCode") + "." :
                Str(row, "error");
        };
        list.SelectedIndex = 0;
        ActionButton(card, "Back", 37, 389, 170, 46, false, () => Home());
    }

    void SoloForm(Panel parent) {
        var map = Items(context, "missions").Single();
        var slot = ((object[])map["slots"])[0];
        var race = Convert.ToString(((object[])map["races"])[0]);
        if (Yes(context, "melee")) {
            int max = Num(context, "opponents");
            Caption(parent, "SOLO MELEE", 26, 23, 465, 31, 15, Accent, true, true);
            var mapTitle = Caption(parent, Str(map, "title"), 25, 60, 469, 70, 27, Title, true);
            tips.SetToolTip(mapTitle, mapTitle.Text);
            Caption(parent, "Your race", 26, 137, 212, 30, 16, Title, true);
            Caption(parent, "Computer opponents", 263, 137, 230, 30, 16, Title, true);
            var player = Options(parent, "Your race", 26, 174, 217);
            var count = Options(parent, "Computer opponents", 263, 174, 230);
            var names = new string[] { "Terran", "Zerg", "Protoss" };
            player.Items.AddRange(names);
            player.SelectedIndex = "TZP".IndexOf(race, StringComparison.Ordinal);
            for (int i = 1; i <= max; ++i) count.Items.Add(i.ToString());
            count.SelectedIndex = max - 1;
            Caption(parent, "Opponent races", 26, 225, 465, 30, 16, Title, true);
            var bots = Options(parent, "Opponent races", 26, 261, 467);
            bots.Items.Add("Map defaults");
            bots.Items.AddRange(names);
            bots.SelectedIndex = 0;
            Caption(parent, "Destroy all enemy buildings. Starting positions change each match.",
                26, 315, 465, 68, 16, Dim);
            AcceptButton = ActionButton(parent, "Play solo", 24, 407, 475, 48, true, () =>
                Request("solo", "", new { race = "tzp"[player.SelectedIndex].ToString(),
                    count = count.SelectedIndex + 1, opponents = "*tzp"[bots.SelectedIndex].ToString() }));
            return;
        }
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
        back = () => Home();
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, Str(context, "packName"), 34, 20, 848, 51, 27, Title, true);
        Caption(card, Str(context, "modId") + "    /    v" + Str(context, "modVersion") + "    /    Build 13515",
            36, 80, 841, 33, 16, Accent, true, true);
        Box(card, 36, 132, 844, 1, Hairline);
        Caption(card, "Game content", 36, 150, 835, 32, 18, Title, true);
        Caption(card, CountLabel(Items(context, "missions").Count(), "mission") + "    ·    " +
            CountLabel(Num(context, "assetCount"), "asset") +
            (Yes(context, "hd") ? "    ·    HD requested" : "") +
            (Yes(context, "campaignValues") ? (Solo ? "    ·    Saves choices locally" : "    ·    Host saves shared choices") : ""),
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
            string hash = Str(context, BundledLua ? "luaHash" : "clientHash");
            Caption(card, (BundledLua ? "Lua scripts allowed" : "Approved    /    " + Str(context, "clientApi")) + "    /    " + hash.Substring(0, 12),
                36, 392, 407, 46, 15, Gold, true);
            var forget = ActionButton(card, BundledLua ? "Revoke access" : "Forget client", 453, 392, 192, 48, false, ForgetClient);
            if (BundledLua && !AskBeforeLua)
                tips.SetToolTip(forget, "Block scripts for this selection. Reopening the mod allows them again.");
        } else Caption(card, "Only open mods from authors you trust.", 36, 392, 575, 46, 16, Dim);
        AcceptButton = ActionButton(card, "Back to setup", 668, 392, 211, 48, true, () => Home());
    }

    void Home(string notice = "") {
        if (archive == null) {
            install = LocalFiles.Game(Str(context, "install"));
            archive = LocalFiles.Archive(Str(context, "archive"), install);
            mute = Yes(context, "muted");
            storyViews = !context.ContainsKey("views") || Yes(context, "views");
        }
        Page("home", "");
        fileStatus = selectedEpisode = null;
        hostAction = previewMap = chooseMaps = checkFiles = null;
        inviteInput = null;
        if (returnLibrary && startPage) { returnLibrary = false; Library(); return; }
        if (startPage) {
            StartPage();
            return;
        }
        var left = Box(body, 0, 0, 523, 481, Surface);
        var right = Box(body, 543, 0, 373, 481, Surface);
        if (ClientPending) {
            ClientForm(left);
            // Opening a mod must not give its permission button keyboard focus.
            homeButton.Select();
        }
        else if (Yes(context, "soloCampaign")) {
            Caption(left, "SOLO CAMPAIGN", 25, 23, 470, 37, 16, Accent, true, true);
            roomForm = Box(left, 24, 82, 475, 379, Surface);
            HostForm();
        }
        else if (Solo) SoloForm(left);
        else {
            hostTab = ActionButton(left, "Host campaign", 24, 23, 236, 44, false, () => SwitchTab(false));
            joinTab = ActionButton(left, "Join a friend", 263, 23, 236, 44, false, () => SwitchTab(true));
            roomForm = Box(left, 24, 82, 475, 379, Surface);
            SwitchTab(guest);
        }

        if (Custom) {
            Caption(right, Solo ? "SOLO" : "CO-OP", 24, 20, 137, 32, 15, Accent, true, true);
            if (Mod) {
                ActionButton(right, "Mod details", 224, 20, 124, 33, false, ModDetails).Font = Face(14, true);
            }
            var chosen = Caption(right, Str(context, "packName"), 22, 58, 325, 67, 23, Title, true);
            tips.SetToolTip(chosen, Str(context, "packFile"));
            string tag = CountLabel(Items(context, "missions").Count(), "mission");
            if (Mod) tag += "   ·   v" + Str(context, "modVersion");
            if (BundledLua) tag += "   ·   Lua";
            Caption(right, tag, 24, 129, 326, 26, 15, Dim);
            Caption(right, "Pack code   " + Str(context, "packCode"), 24, 160, 324, 29, 16, Gold, true, true);
            Box(right, 26, 207, 321, 1, Hairline);
            var reload = ActionButton(right, "Reload maps", 25, 233, 154, 40, false,
                () => SelectSource(Str(context, "packFile")));
            tips.SetToolTip(reload, "Check for edits, apply your Lua setting and clear any native client approval.");
            ActionButton(right, "Change map", 190, 233, 157, 40, false, StartOver);
            if (!ClientPending && context.ContainsKey("migrations") && Items(context, "migrations").Any()) {
                ActionButton(right, "Review previous saves", 25, 276, 322, 31, false, PreviousSaves).Font = Face(14, true);
            }
        } else {
            selectedEpisode = Caption(right, "", 24, 20, 324, 32, 15, Accent, true, true);
            EpisodeLabel();
            Caption(right, "Community map pack", 22, 52, 326, 41, 23, Title, true);
            Caption(right, "Keep the ModDB download zipped or use maps you already installed.", 24, 94, 325, 54, 16, Dim);
            var link = ActionButton(right, "Get maps on ModDB  ↗", 25, 149, 190, 30, false, () => {
                try { Process.Start(new ProcessStartInfo(PackPage) { UseShellExecute = true }); }
                catch { MessageBox.Show(this, "Open this page to download the maps.\r\n" + PackPage, "Map pack download"); }
            });
            link.Font = Face(14, true);
            link.ForeColor = Accent;
            link.BackColor = Surface;
            link.TextAlign = ContentAlignment.MiddleLeft;
            FileChoice(right, true, 191);
        }
        Box(right, 26, 311, 321, 1, Hairline);
        fileStatus = Caption(right, "", 25, 322, 323, 65, 15, Dim);
        FileHint(notice);
        previewMap = ActionButton(right, "Map preview", 25, 400, 155, 48, false, Preview);
        previewMap.Enabled = !ClientPending;
        tips.SetToolTip(previewMap, "Preview the selected mission, starting slots and objectives.");
        checkFiles = ActionButton(right, "Check files", 191, 400, 156, 48, false, () => Request("check", ""));
        checkFiles.Enabled = !ClientPending;
        FileActions();
    }

    void FileActions() {
        if (previewMap == null || previewMap.IsDisposed) return;
        bool showPreview = Solo || !guest;
        previewMap.Visible = showPreview;
        checkFiles.SetBounds(Px(showPreview ? 191 : 25), Px(400), Px(showPreview ? 156 : 322), Px(48));
    }

    void EpisodeLabel() {
        if (selectedEpisode == null || selectedEpisode.IsDisposed) return;
        int index = Array.FindIndex(prefixes,p => selectedMission.StartsWith(p,StringComparison.Ordinal));
        if (guest || index < 0) {
            selectedEpisode.Text = "STORY CAMPAIGNS";
            return;
        }
        // Variants like BZ04a and BZ04b are routes through the same mission.
        string prefix = prefixes[index];
        int number;
        string step = "BONUS";
        if (Int32.TryParse(selectedMission.Substring(prefix.Length,2),out number)) {
            var count = Items(context,"missions").Select(m => Str(m,"id"))
                .Where(id => id.StartsWith(prefix,StringComparison.Ordinal) && Char.IsDigit(id[prefix.Length]))
                .Select(id => id.Substring(prefix.Length,2)).Distinct().Count();
            step = number + " / " + count;
        }
        var episode = String.Join(" ",episodes[index].Split(new[]{' '},StringSplitOptions.RemoveEmptyEntries));
        selectedEpisode.Text = episode.ToUpperInvariant() + "  ·  " + step;
    }

    void HostAction() {
        if (!LocalFiles.GameFound(install)) Settings();
        else if (!Custom && String.IsNullOrWhiteSpace(archive)) chooseMaps.PerformClick();
        else if (String.IsNullOrEmpty(selectedNetwork)) LeaveRoom();
        else Request("host", "");
    }

    void RefreshHostAction() {
        if (hostAction == null || hostAction.IsDisposed) return;
        hostAction.Text = hostAction.AccessibleName = !LocalFiles.GameFound(install) ? "Locate StarCraft" :
            !Custom && String.IsNullOrWhiteSpace(archive) ? "Choose story maps" :
            String.IsNullOrEmpty(selectedNetwork) ? "Refresh networks" : "Open private room";
    }

    void FileHint(string notice = "") {
        RefreshHostAction();
        if (fileStatus == null || fileStatus.IsDisposed) return;
        string hint = notice;
        if (hint == "") {
            if (!LocalFiles.GameFound(install)) hint = "Choose your StarCraft folder in Game settings.";
            else if (BundledLua) hint = ClientPending ? "Review the script request to continue." :
                DifferentLuaBuild ? "Using the included Lua client. This mod targets another build, so gameplay may differ." :
                "Scripts allowed for this pack. Revoke access in Mod details.";
            else if (ClientPending) hint = "This pack can’t run with the included clients.";
            else if (ClientRequired) hint = "Custom client approved for this selection. Use Mod details to forget it.";
            else if (Mod && Yes(context, "hd")) hint = "This mod requests HD. If units are invisible, check Remastered graphics on this PC.";
            else if (Custom) hint = Str(context, "warning") != "" ? Str(context, "warning") :
                Solo ? "Check the files or start your solo game." :
                "If your friend already has this pack, compare the pack codes.";
            else if (LocalFiles.PackFound(archive)) hint = "Map ZIP found. Check files to verify StarCraft and all 78 missions.";
            else if (LocalFiles.MapFolder(archive) != "") hint = "Installed maps found. Check files to verify StarCraft and all 78 missions.";
            else if (String.IsNullOrWhiteSpace(archive)) hint = "Choose the downloaded ZIP or select your installed map folders.";
            else hint = "Check files to verify StarCraft and the selected maps.";
        }
        fileStatus.Text = hint;
        fileStatus.ForeColor = notice == "" ? Dim : Accent;
        tips.SetToolTip(fileStatus, hint);
    }

    void Settings() {
        string verified = fileStatus != null && !fileStatus.IsDisposed && fileStatus.ForeColor == Accent ? fileStatus.Text : "";
        string prior = install;
        Page("settings", "GAME SETTINGS");
        back = () => { install = prior; Home(verified); };
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Game settings", 33, 20, 835, 48, 27, Title, true);
        var folder = Box(card, 10, 83, 370, 77, Surface);
        FileChoice(folder, false, 0);
        var hint = Caption(card, LocalFiles.GameFound(install) ? "Choose the StarCraft installation containing the x86_64 folder." :
            "StarCraft wasn’t found. Use Find StarCraft or browse to its installation folder.", 395, 86, 477, 66, 16, Dim);
        var locate = ActionButton(folder, "Find StarCraft", 226, 0, 121, 26, false, () => {
            string found = LocalFiles.Game("");
            if (found != "") folder.Controls.OfType<TextBox>().Single().Text = found;
            hint.Text = found != "" ? "Found StarCraft on this PC." : "Couldn’t find StarCraft. Choose its folder with Browse.";
        });
        locate.Font = Face(14, true);
        locate.ForeColor = Accent;
        locate.BackColor = Surface;
        Box(card, 36, 174, 844, 1, Hairline);
        var silent = Place(card, new CheckBox { Text = "Mute briefing and game audio", ForeColor = Title,
            Font = Face(16,true), Checked = mute, Cursor = Cursors.Hand }, 36, 178, 409, 30);
        Caption(card, Mod ? "For this mod on this PC." : "For this PC.", 54, 208, 376, 23, 14, Dim);
        var zoom = Place(card, new CheckBox { Text = "Allow extended zoom out", ForeColor = Title,
            Font = Face(16,true), Checked = Yes(context,"extendedZoom"), Cursor = Cursors.Hand }, 458,178,420,30);
        Caption(card,"Scroll to zoom between 50% and 100%. Home resets.",476,208,412,23,14,Dim);
        var ask = Place(card, new CheckBox { Text = "Ask before running Lua scripts", ForeColor = Title,
            Font = Face(16,true), Checked = AskBeforeLua, Cursor = Cursors.Hand },36,235,409,30);
        Caption(card,"When off, compatible mods run scripts automatically.",54,265,390,32,14,Dim);
        CheckBox views = null;
        if (!Custom) views = Place(card,new CheckBox { Text = "Move the camera to story scenes", ForeColor = Title,
            Font = Face(16,true), Checked = storyViews, Cursor = Cursors.Hand },458,235,420,30);
        else Caption(card,"Camera movement",458,235,420,30,16,Title,true);
        Caption(card,Custom ? "This project uses the author’s camera moves." : "Both players must enable this for five story maps.",
            476,265,409,32,14,Dim);
        Caption(card,"Game window",34,302,209,29,15,Dim,true);
        var size = Options(card,"Game window",36,333,195);
        size.Items.AddRange(new string[] { "Fit to screen", "1024 × 640", "1280 × 800", "1600 × 1000" });
        size.SelectedIndex = Math.Max(0,Array.IndexOf(sizes,gameSize));
        tips.SetToolTip(size,"Maximum window size. Smaller screens use the available work area.");
        Caption(card,"Frame limit",255,302,173,29,15,Dim,true);
        var fps = Options(card,"Frame limit",256,333,160);
        foreach (var value in rates) fps.Items.Add(value + " FPS");
        fps.SelectedIndex = Array.IndexOf(rates,frameLimit);
        var sounds = Place(card,new CheckBox { Text="Menu sounds", ForeColor=Title,
            Font=Face(15,true),Checked=menuSounds },458,302,157,32);
        var motion = Place(card,new CheckBox { Text="Animate the Home screen", ForeColor=Title,
            Font=Face(15,true),Checked=menuMotion },619,302,265,32);
        var countdown = Place(card,new CheckBox { Text="3 seconds to cancel Ready in co-op", ForeColor=Title,
            Font=Face(15,true),Checked=readyCountdown },458,340,424,32);
        tips.SetToolTip(countdown,"Wait three seconds before sending your ready vote. Click again to cancel.");
        CheckBox automatic = null;
        if (Yes(context, "updates")) {
            automatic = Place(card, new CheckBox { Text = "Check GitHub for launcher updates on startup", ForeColor = Title,
                Font = Face(15, true), Checked = Yes(context, "autoUpdates"), Cursor = Cursors.Hand }, 196, 397, 458, 44);
        }
        ActionButton(card, "Cancel", 36, 395, 140, 48, false, back);
        AcceptButton = ActionButton(card, "Save settings", 671, 395, 209, 48, true, () => {
            install = LocalFiles.Normalize(install);
            if (install != prior && !LocalFiles.GameFound(install)) {
                hint.Text = "Choose the folder containing x86_64\\StarCraft.exe.";
                hint.ForeColor = Gold;
                return;
            }
            mute = silent.Checked;
            if (views != null) storyViews = views.Checked;
            gameSize = sizes[size.SelectedIndex];
            frameLimit = rates[fps.SelectedIndex];
            menuSounds = sounds.Checked;
            menuMotion = motion.Checked;
            readyCountdown = countdown.Checked;
            if (automatic != null) context["autoUpdates"] = automatic.Checked;
            bool askChanged = ask.Checked != AskBeforeLua;
            context["askBeforeLua"] = ask.Checked;
            context["extendedZoom"] = zoom.Checked;
            Send(new { action = "preferences", muted = mute, views = storyViews, extendedZoom = zoom.Checked, install,
                display = new { size=gameSize, fps=frameLimit, sounds=menuSounds, motion=menuMotion, countdown=readyCountdown },
                askBeforeLua = ask.Checked, autoUpdates = Yes(context, "autoUpdates") });
            if (askChanged && AutoAllowLua) AllowScripts(false);
            else if (askChanged && ask.Checked && BundledLua && !ClientPending) ForgetClient();
            else Home(prior == install ? verified : "");
        });
    }

    void FileChoice(Panel parent, bool pack, int y) {
        string label = pack ? "Campaign ZIP or folder" : "StarCraft folder";
        Caption(parent, label, 24, y, 210, 27, 15, Title, true);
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
        if (pack) {
            var find = ActionButton(parent, "Find maps", 246, y, 101, 27, false, () => {
                var found = LocalFiles.Archive(archive, install);
                if (found == "") {
                    fileStatus.Text = "No maps found. Choose a map ZIP or select your installed maps.";
                    fileStatus.ForeColor = Dim;
                    tips.SetToolTip(fileStatus, fileStatus.Text);
                    return;
                }
                path.Text = found;
                preview();
            });
            find.Font = Face(14, true);
            find.ForeColor = Accent;
            find.BackColor = Surface;
            find.TextAlign = ContentAlignment.MiddleRight;
            tips.SetToolTip(find, "Look beside the launcher and in your StarCraft Maps folders.");
        }
        var browse = ActionButton(parent, pack ? "Choose map ZIP…" : "Browse…", pack ? 26 : 256,
            pack ? y + 68 : y + 28, pack ? 156 : 91, pack ? 37 : 33, false, () => {
            if (pack) {
                using (var dialog = new OpenFileDialog {
                    Title = "Choose the original " + LocalFiles.Pack,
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
            chooseMaps = browse;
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
        EpisodeLabel();
        FileActions();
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
        var saves = Played();
        ComboBox saved = null;
        int selected = 0;
        if (saves.Length == 0) {
            Caption(roomForm, "New campaign", 0, 0, 472, 31, 20, Title, true);
            Caption(roomForm, "The launcher saves your progress on this PC.", 0, 31, 472, 29, 15, Dim);
        } else {
            Caption(roomForm, "Campaign", 0, 0, 455, 25, 15, Dim, true);
            saved = Options(roomForm, "Campaign", 0, 27, 475);
            saved.Items.Add("Start a new campaign");
            foreach (var row in saves) {
                saved.Items.Add(MissionName(Str(row,"mission")) + "  ·  " + Level(row) + "  ·  " + PlayedOn(row));
                if (Str(row, "id") == selectedCampaign) selected = saved.Items.Count - 1;
            }
        }
        Label chapter = null, players = null;
        ComboBox campaign = null;
        if (!Custom) {
            chapter = Caption(roomForm, "Episode", 0, 71, 310, 24, 15, Dim, true);
            campaign = Options(roomForm, "Episode", 0, 98, 310);
            campaign.Items.AddRange(episodes);
        }
        int missionY = Custom ? 71 : 143;
        var missionLabel = Caption(roomForm, "Starting mission", 0, missionY, 455, 24, 15, Dim, true);
        var mission = Options(roomForm, "Starting mission", 0, missionY + 27, 475);
        if (Custom) {
            Caption(roomForm, "Players", 0, 143, 313, 24, 15, Dim, true);
            players = Caption(roomForm, "", 0, 170, 313, 36, 16, Title, true);
        }
        int levelY = Custom ? 143 : 71;
        Caption(roomForm, "Difficulty", 325, levelY, 150, 24, 15, Dim, true);
        var level = Options(roomForm, "Starting difficulty", 325, levelY + 27, 150);
        level.SelectedIndexChanged += delegate {
            if (level.SelectedIndex >= 0) startDifficulty = level.SelectedIndex == 1 ? "easy" : "regular";
        };
        var objective = Solo ? Caption(roomForm, "", 0, 215, 475, 70, 15, Dim) : null;
        Message[] choices = null;
        mission.SelectedIndexChanged += delegate {
            if (mission.SelectedIndex < 0) return;
            var choice = choices[mission.SelectedIndex];
            selectedMission = Str(choice, "id");
            EpisodeLabel();
            tips.SetToolTip(mission, MissionName(selectedMission));
            if (players != null) {
                var slots = (object[])choice["slots"];
                players.Text = Solo ? "Player   P" + slots[0] : "Host   P" + slots[0] + "      ·      Guest   P" + slots[1];
                if (objective != null) {
                    objective.Text = Str(choice, "objectives");
                    tips.SetToolTip(objective, objective.Text);
                }
            }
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
        if (campaign != null) campaign.SelectedIndexChanged += delegate { fill(); };
        Action select = () => {
            bool resume = saved != null && saved.SelectedIndex > 0;
            var item = resume ? saves[saved.SelectedIndex - 1] : null;
            string nextCampaign = resume ? Str(item, "id") : null;
            if (nextCampaign != selectedCampaign) startDifficulty = resume ? Str(item, "difficulty") : "regular";
            selectedCampaign = nextCampaign;
            if (resume) selectedMission = Str(item, "mission");
            missionLabel.Text = resume ? "Resume saved mission" : "Starting mission";
            if (Custom) fill();
            else {
                chapter.Text = resume ? "Saved episode" : "Episode";
                campaign.Enabled = !resume;
                int slot = Array.FindIndex(prefixes, p => selectedMission.StartsWith(p, StringComparison.Ordinal));
                if (campaign.SelectedIndex == slot) fill(); else campaign.SelectedIndex = slot;
            }
            if (resume && objective != null) {
                objective.Text = Str(item, "objectives");
                tips.SetToolTip(objective, objective.Text);
            }
            if (!resume && Yes(context, "hubs")) mission.SelectedIndex = 0;
            mission.Enabled = !resume && !Yes(context, "hubs") && mission.Items.Count > 1;
        };
        if (saved == null) select();
        else {
            saved.SelectedIndexChanged += delegate { select(); };
            saved.SelectedIndex = selected;
        }
        if (Solo) {
            var restart = Place(roomForm, new CheckBox { Text = "Start mission over without its autosave", ForeColor = Title,
                Font = Face(14, true), Cursor = Cursors.Hand }, 1, 283, 474, 33);
            restart.Visible = Yes(context, "campaignValues") && selectedCampaign != null;
            if (saved != null) saved.SelectedIndexChanged += delegate {
                restart.Visible = Yes(context, "campaignValues") && selectedCampaign != null;
                restart.Checked = false;
            };
            AcceptButton = ActionButton(roomForm, "Play solo", 0, 325, 475, 48, true, () => Request("solo", "", null, restart.Checked));
            return;
        }
        Caption(roomForm, "Private network", 0, 215, 455, 24, 15, Dim, true);
        var network = Options(roomForm, "Private network", 0, 242, 475);
        var adapters = Items(context, "interfaces").ToArray();
        foreach (var row in adapters) network.Items.Add(Str(row, "name") + "     " + Str(row, "ip"));
        if (adapters.Length == 0) network.Items.Add("No private network found");
        network.SelectedIndexChanged += delegate {
            selectedNetwork = adapters.Length == 0 ? null : Str(adapters[network.SelectedIndex], "ip");
            networkName = adapters.Length == 0 ? "" : Str(adapters[network.SelectedIndex],"name");
        };
        network.SelectedIndex = Math.Max(0, Array.FindIndex(adapters, m => Str(m, "ip") == selectedNetwork));
        if (Custom && adapters.Length > 0) {
            var sharePack = Place(roomForm, new CheckBox { Text = "Offer this pack to my guest if missing", ForeColor = Title,
                Font = Face(15, true), Cursor = Cursors.Hand, Checked = offerPack }, 1, 282, 474, 34);
            sharePack.CheckedChanged += delegate { offerPack = sharePack.Checked; };
            tips.SetToolTip(sharePack, "Share maps, rules and declared assets. The ZIP excludes game clients and save files.");
        } else Caption(roomForm, adapters.Length == 0 ? "Connect to a LAN or private VPN, then refresh." :
            "Choose the LAN or VPN you share with your friend.", 1, 282, 474, 34, 14, Dim);
        hostAction = ActionButton(roomForm,"Open private room",0,325,475,48,true,HostAction);
        RefreshHostAction();
        AcceptButton = hostAction;
    }

    void GuestForm() {
        Caption(roomForm, "Join with an invitation", 0, 4, 475, 45, 23, Title, true);
        Caption(roomForm, Custom ? "Make sure your pack code matches your host’s." :
            "For a StarCraft campaign, choose the community map pack on this PC.", 1, 49, 469, 54, 16, Dim);
        var form = Box(roomForm, 0, 119, 475, 254, Surface);
        Invitation(form, false);
    }

    void Invitation(Panel form, bool firstPage) {
        int width = firstPage ? 317 : 475, h = firstPage ? 247 : 254;
        Caption(form, "Private invitation", 0, 0, width - 98, 34, 15, Title, true);
        var background = Box(form, 0, 48, width, h - 119, Field);
        var invitation = CopyText(background, "", 12, 10, width - 24, h - 139, Title, 14, true, false);
        background.Paint += (sender, e) => {
            using (var line = new Pen(invitation.Focused ? Accent : Hairline))
                e.Graphics.DrawRectangle(line, 0, 0, background.Width - 1, background.Height - 1);
        };
        background.Click += delegate { invitation.Focus(); };
        invitation.Enter += delegate { background.Invalidate(); };
        invitation.Leave += delegate { background.Invalidate(); };
        inviteInput = invitation;
        inviteHint = Caption(form,"",0,h - 71,width,23,13,Gold,true);
        inviteGo = null;
        invitation.AccessibleName = "Private invitation";
        invitation.MaxLength = 4096;
        var paste = ActionButton(form, "Paste", width - 86, 0, 86, 34, false, () => {
            try { invitation.Text = Clipboard.GetText().Trim(); }
            catch { invitation.Focus(); }
        });
        paste.Font = Face(14, true);
        var go = ActionButton(form, "Join private room", 0, h - 48, width, 48, true, () => {
            guest = true;
            Request("join", invitation.Text.Trim());
        });
        inviteGo = go;
        go.Enabled = false;
        Action update = () => {
            typedInvite = invitation.Text.Trim();
            inviteHint.Text = "";
            invitation.AccessibleDescription = "Paste the invitation from your host.";
            go.Enabled = typedInvite.Length > 0;
            AcceptButton = go.Enabled || !firstPage ? go : null;
        };
        invitation.TextChanged += delegate { update(); };
        invitation.Text = typedInvite;
        update();
    }

    void Request(string op, string invite, object melee = null, bool restart = false) {
        if (String.IsNullOrWhiteSpace(install)) {
            Settings();
            return;
        }
        var area = Screen.FromControl(this).WorkingArea;
        install = LocalFiles.Normalize(install);
        var existing = LocalFiles.MapFolder(archive);
        if (existing != "") archive = existing;
        if (op == "host") roomSharing = Custom && offerPack;
        if (op != "check") typedInvite = "";
        AcceptButton = null;
        body.Enabled = false;
        Send(new { action = op, archive, install, ip = selectedNetwork, networkName, invite, campaign = selectedCampaign,
            mission = selectedMission, difficulty = startDifficulty, muted = mute, views = storyViews,
            sharePack = op == "host" && Custom && offerPack, melee, restart,
            width = area.Width, height = area.Height });
        if (op != "check") offerPack = false;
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
        string warning = "";
        if (Yes(m, "script")) warning = AskBeforeLua
            ? "Includes Lua scripts. The launcher checks compatibility and asks before running them."
            : "Includes Lua scripts. Compatible scripts will run with the included client when you play.";
        else if (Str(m, "client") != "") warning = "This pack requires a separate client. The room never sends a DLL.";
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
            " of " + TransferSize(Num(m, "size")) : receiving ? "Checking the downloaded pack…" : "Waiting for your guest to verify the pack and review any permissions…";
    }

    void DownloadedClient() {
        Page("downloadClient", BundledLua ? "LUA SCRIPTS" : "CLIENT REQUIRED");
        var card = Box(body, 0, 0, 916, 481, Surface);
        if (BundledLua) {
            Caption(card, "Allow this mod’s scripts?", 42, 28, 830, 55, 29, Title, true);
            Caption(card, Str(context, "packName"), 44, 99, 807, 63, 21, Title, true);
            Caption(card, "Pack verified    /    " + Str(context, "packCode"), 44, 171, 805, 35, 17, Accent, true);
            Caption(card, ScriptHelp, 44, 223, 805, 85, 17, Dim);
            Caption(card, "Only allow scripts from an author you trust. Permission ends when you close, switch or reload this pack.",
                44, 308, 805, 63, 16, Gold);
            ActionButton(card, "Leave room", 44, 389, 185, 48, false, LeaveRoom);
            if (DifferentLuaBuild) ActionButton(card, "Developer options…", 243, 389, 240, 48, false, () => DeveloperOptions(true));
            ActionButton(card, "Allow scripts", 595, 389, 274, 48, true, () => AllowScripts(true));
            return;
        }
        Caption(card, ExtensionTitle, 42, 28, 830, 55, 29, Title, true);
        Caption(card, Str(context, "packName"), 44, 99, 807, 63, 21, Title, true);
        Caption(card, "Pack verified    /    " + Str(context, "packCode"), 44, 171, 805, 35, 17, Accent, true);
        Caption(card, ExtensionHelp, 44, 223, 805, 85, 17, Dim);
        Caption(card, "External DLLs are off by default. The host cannot send or approve one for you.",
            44, 315, 805, 43, 16, Gold);
        ActionButton(card, "Leave room", 44, 389, 185, 48, false, LeaveRoom);
        ActionButton(card, "Developer options…", 595, 389, 274, 48, false, () => DeveloperOptions(true));
    }

    void Hosting(string invite) {
        Page("hosting", "ROOM OPEN");
        var card = Box(body, 0, 0, 916, 481, Surface);
        Caption(card, "Waiting for your friend", 34, 21, 843, 50, 29, Title, true);
        Caption(card, MissionName(selectedMission) + "     /     " + (startDifficulty == "easy" ? "Easy" : "Regular"),
            36, 73, 840, 28, 16, Accent, true);
        Caption(card, "Send the invitation privately. Your friend can paste it under Join a friend and click Join private room.",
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
        string info = networkName + (Custom ? "    ·    Pack " + Str(context,"packCode") +
            (roomSharing ? "    ·    Sharing on" : "    ·    Sharing off") : "    ·    Keep this room open.");
        var connection = Caption(card,info,35,400,622,44,15,Dim);
        tips.SetToolTip(connection,info);
        ActionButton(card, "Close room", 693, 400, 185, 44, false, LeaveRoom);
    }
}
