// The first screen needs neither a campaign archive nor a room.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    void StartOver() {
        startPage = true;
        guest = false;
        typedInvite = "";
        selectedCampaign = requestedSave = null;
        selectedMission = "T01";
        startDifficulty = "regular";
        offerPack = false;
        if (Custom) SelectSource(""); else Home();
    }

    void StoryCampaigns() {
        startPage = guest = false;
        Home();
    }

    void OpenFolder() {
        using (var picker = new FolderBrowserDialog {
            Description = "Choose the whole mod or campaign folder, including any maps and assets.",
            ShowNewFolderButton = false
        }) {
            if (picker.ShowDialog(this) == DialogResult.OK) SelectSource(picker.SelectedPath);
        }
    }

    void StartPage() {
        var latest = Played().FirstOrDefault();
        Message recent = null;
        foreach (var entry in Recents()) {
            var saved = ObjectField(entry,"saved");
            if (saved != null && (latest == null || Convert.ToInt64(saved["updated"]) > Convert.ToInt64(latest["updated"]))) {
                recent = entry;
                latest = saved;
            }
        }
        bool resume = latest != null;
        var campaigns = Box(body, 0, 0, 525, 223, Surface);
        campaigns.Paint += PaintOrbit;
        if (menuMotion) {
            var orbit = new Timer { Interval = 85 };
            orbit.Tick += delegate { if (Visible && WindowState != FormWindowState.Minimized) campaigns.Invalidate(new Rectangle(Px(390),0,Px(135),Px(152))); };
            campaigns.Disposed += delegate { orbit.Dispose(); };
            orbit.Start();
        }
        Caption(campaigns,resume ? (Yes(recent,"solo") ? "CONTINUE  /  SOLO" : "CONTINUE  /  HOST SAVE") : "STORY  /  2-PLAYER CO-OP",24,17,391,26,15,Accent,true,true);
        string title = resume ? (recent == null ? MissionName(Str(latest,"mission")) :
            Str(recent,"name") + "   ·   " + Str(latest,"mission") + "  " + Str(latest,"title")) : "StarCraft & Brood War";
        var heading = Caption(campaigns,title,22,47,375,63,25,Title,true);
        tips.SetToolTip(heading,title);
        string detail = resume ? Level(latest) + "   ·   " + PlayedOn(latest) + "   ·   This PC" : "6 campaigns   ·   78 missions   ·   Community maps";
        Caption(campaigns,detail,25,109,465,32,16,Dim);
        if (resume) ActionButton(campaigns,"Resume campaign",25,156,220,45,true,() => OpenEntry(recent,latest));
        ActionButton(campaigns,"Open story campaigns",resume ? 257 : 25,156,243,45,!resume,StoryCampaigns);
        if (!resume) Caption(campaigns,"Both players need the pack.",277,154,235,49,15,Dim);

        var play = Box(body, 0, 241, 525, 240, Surface);
        Caption(play, "PLAY SOLO OR HOST", 24, 17, 435, 25, 15, Accent, true, true);
        Caption(play, "Custom maps & mods", 22, 43, 468, 43, 25, Title, true);
        Caption(play, "Drop a map, ZIP or project folder here.", 25, 86, 470, 34, 17, Dim);
        Caption(play, "Map, ZIP or manifest", 25, 129, 229, 30, 15, Dim, true).TextAlign = ContentAlignment.MiddleCenter;
        Caption(play, "Unpacked project", 267, 129, 233, 30, 15, Dim, true).TextAlign = ContentAlignment.MiddleCenter;
        var open = ActionButton(play, "Open file…", 25, 169, 229, 47, false, OpenCustom);
        var folder = ActionButton(play, "Open folder…", 267, 169, 233, 47, false, OpenFolder);
        open.AccessibleDescription = "Choose a ZIP, SCM, SCX, campaign.json or mod.json. Leave ZIPs compressed.";
        folder.AccessibleDescription = "Choose the whole unpacked mod, campaign or folder of maps.";
        tips.SetToolTip(open, open.AccessibleDescription);
        tips.SetToolTip(folder, folder.AccessibleDescription);
        play.AllowDrop = true;
        Func<DragEventArgs, string> dropped = e => {
            var files = e.Data.GetData(DataFormats.FileDrop) as string[];
            if (files == null || files.Length != 1) return null;
            string path = files[0];
            if (String.IsNullOrWhiteSpace(path)) return null;
            string name = Path.GetFileName(path).ToLowerInvariant();
            return Directory.Exists(path) || name == "mod.json" || name == "campaign.json" ||
                new[] { ".scm", ".scx", ".zip" }.Contains(Path.GetExtension(name)) ? path : null;
        };
        play.DragEnter += (sender, e) => {
            e.Effect = e.Data.GetDataPresent(DataFormats.FileDrop) && (e.AllowedEffect & DragDropEffects.Copy) != 0
                ? DragDropEffects.Copy : DragDropEffects.None;
        };
        play.DragDrop += (sender, e) => {
            string path = dropped(e);
            if (path != null && startPage && screen == "home" && body.Enabled) SelectSource(path);
        };

        var join = Box(body, 545, 0, 371, 481, Surface);
        Caption(join, "PRIVATE ROOM", 25, 20, 317, 29, 15, Accent, true, true);
        Caption(join, "Join a friend", 23, 49, 320, 48, 29, Title, true);
        Caption(join, "Paste your invitation. Your friend can share a missing mod when you join.",
            26, 91, 318, 72, 17, Dim);
        if (!LocalFiles.GameFound(install))
            ActionButton(join,"Find StarCraft",27,163,317,36,false,Settings);
        else Caption(join, "Use the same LAN or private VPN.",26,163,318,33,15,Accent);
        roomForm = Box(join, 27, 209, 317, 247, Surface);
        Invitation(roomForm, true);
    }

    // A small, original orbital chart behind the file picker.
    void PaintOrbit(object sender, PaintEventArgs e) {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var state = g.Save();
        g.ScaleTransform(scale, scale);
        g.TranslateTransform(463, 54);
        g.ScaleTransform(.76f, .76f);
        g.RotateTransform(-32 + (menuMotion ? (float)Math.Sin(Environment.TickCount / 4000.0) * 7 : 0));
        using (var ring = new Pen(Color.FromArgb(55, Accent), 1))
        using (var glow = new Pen(Color.FromArgb(36, Accent), 5))
        using (var dot = new SolidBrush(Gold))
        using (var edge = new Pen(Color.FromArgb(154, Accent), 1.5f))
        using (var planet = new LinearGradientBrush(new Rectangle(-54,-54,108,108),
            Color.FromArgb(49,119,137), Color.FromArgb(16,32,54), 58f)) {
            g.DrawEllipse(ring, -88,-88,176,176);
            g.DrawEllipse(ring, -124,-124,248,248);
            g.DrawEllipse(ring, -104,-22,208,44);
            g.FillEllipse(planet, -50,-50,100,100);
            g.DrawArc(glow, -51,-51,102,102, 151,139);
            g.DrawArc(edge, -50,-50,100,100, 159,146);
            g.DrawArc(ring, -46,-19,92,38, 10,160);
            g.DrawArc(ring, -39,-4,78,36, 14,150);
            g.DrawArc(edge,-104,-22,208,44, 0,180);
            g.FillEllipse(dot,-92,-4,8,8);
            g.FillEllipse(dot,-4,85,6,6);
        }
        g.Restore(state);
    }
}
