// The first screen needs neither a campaign archive nor a room.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Windows.Forms;

internal sealed partial class CampaignWindow {
    void StartOver() {
        startPage = true;
        guest = false;
        typedInvite = "";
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
        var play = Box(body, 0, 0, 525, 255, Surface);
        play.Paint += PaintOrbit;
        Caption(play, "SOLO  /  CO-OP", 27, 20, 283, 29, 15, Accent, true, true);
        Caption(play, "Custom maps & mods", 25, 49, 365, 48, 29, Title, true);
        Caption(play, "Drop a map, mod or campaign here.", 28, 97, 375, 35, 17, Dim);
        Caption(play, "Single map or ZIP", 30, 146, 227, 30, 15, Dim, true).TextAlign = ContentAlignment.MiddleCenter;
        Caption(play, "Unpacked mod or campaign", 268, 146, 227, 30, 15, Dim, true).TextAlign = ContentAlignment.MiddleCenter;
        var open = ActionButton(play, "Open file…", 30, 181, 227, 48, true, OpenCustom);
        var folder = ActionButton(play, "Open folder…", 268, 181, 227, 48, false, OpenFolder);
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

        var campaigns = Box(body, 0, 275, 525, 206, Surface);
        Caption(campaigns, "2-PLAYER CO-OP  /  78 MISSIONS", 27, 18, 470, 29, 15, Accent, true, true);
        Caption(campaigns, "StarCraft & Brood War campaigns", 25, 47, 470, 44, 26, Title, true);
        Caption(campaigns, "Both players need the community map pack.", 28, 91, 469, 32, 17, Dim);
        ActionButton(campaigns, "Open story campaigns", 30, 136, 227, 44, false, StoryCampaigns);
        var saves = Items(context, "campaigns").Count();
        Caption(campaigns, saves == 0 ? "6 campaigns" : CountLabel(saves, "saved campaign"),
            274, 137, 222, 42, 15, saves == 0 ? Dim : Accent, true);

        var join = Box(body, 545, 0, 371, 481, Surface);
        Caption(join, "PRIVATE ROOM", 25, 20, 317, 29, 15, Accent, true, true);
        Caption(join, "Join a friend", 23, 49, 320, 48, 29, Title, true);
        Caption(join, "Paste your invitation. Your friend can share a missing mod when you join.",
            26, 91, 318, 72, 17, Dim);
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
        g.RotateTransform(-32);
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
