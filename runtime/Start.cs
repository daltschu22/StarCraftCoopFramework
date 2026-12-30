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

    void OpenFolder() {
        using (var picker = new FolderBrowserDialog {
            Description = "Choose a mod project or a folder of maps", ShowNewFolderButton = false
        }) {
            if (picker.ShowDialog(this) == DialogResult.OK) SelectSource(picker.SelectedPath);
        }
    }

    void StartPage() {
        var play = Box(body, 0, 0, 525, 290, Surface);
        play.Paint += PaintOrbit;
        Caption(play, "SOLO  /  CO-OP", 27, 23, 283, 29, 15, Accent, true, true);
        Caption(play, "Play a map or mod", 25, 57, 362, 51, 31, Title, true);
        Caption(play, "Choose a map, mod ZIP or folder.\r\nYou can also drop it here.", 28, 117, 381, 69, 17, Dim);
        var open = ActionButton(play, "Open file…", 30, 210, 227, 50, true, OpenCustom);
        ActionButton(play, "Open folder…", 268, 210, 227, 50, false, OpenFolder);
        tips.SetToolTip(open, "Choose a ZIP, SCM, SCX, campaign.json or mod.json. Leave ZIPs compressed.");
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

        var campaigns = Box(body, 0, 309, 525, 172, Surface);
        Caption(campaigns, "Campaign co-op", 27, 16, 470, 41, 23, Title, true);
        Caption(campaigns, "Play the six campaigns with the community map pack.", 28, 57, 469, 33, 16, Dim);
        ActionButton(campaigns, "StarCraft campaigns", 30, 103, 227, 44, false, () => {
            startPage = guest = false;
            Home();
        });
        var saves = Items(context, "campaigns").Count();
        Caption(campaigns, saves == 0 ? "78 missions" : CountLabel(saves, "saved campaign"),
            274, 104, 222, 42, 15, saves == 0 ? Dim : Accent, true);

        var join = Box(body, 545, 0, 371, 481, Surface);
        Caption(join, "PRIVATE ROOM", 25, 23, 317, 29, 15, Accent, true, true);
        Caption(join, "Join a friend", 23, 57, 320, 51, 29, Title, true);
        Caption(join, "Paste your invitation. Your friend can share a missing mod when you join.",
            26, 113, 318, 84, 17, Dim);
        roomForm = Box(join, 27, 209, 317, 247, Surface);
        Invitation(roomForm, true);
    }

    // A small, original orbital chart behind the file picker.
    void PaintOrbit(object sender, PaintEventArgs e) {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var state = g.Save();
        g.ScaleTransform(scale, scale);
        g.TranslateTransform(465, 75);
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
