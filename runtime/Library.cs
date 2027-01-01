// Home and the library are local pickers. Only setup can open a room.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    Action back;
    bool menuSounds, menuMotion = true, returnLibrary, readyCountdown;
    int previewRequest;
    int gameSize, frameLimit = 90;
    string requestedSave;
    static readonly int[] sizes = { 0, 1024, 1280, 1600 };
    static readonly int[] rates = { 60, 90, 120, 144 };

    protected override bool ProcessCmdKey(ref System.Windows.Forms.Message msg, Keys key) {
        var combo = ActiveControl as ComboBox;
        if (key == Keys.Escape && body.Enabled && (combo == null || !combo.DroppedDown)) {
            if (back != null) { back(); return true; }
            if (screen == "home" && !startPage) { StartOver(); return true; }
        }
        return base.ProcessCmdKey(ref msg, key);
    }

    static Message ObjectField(Message data, string key) {
        object value;
        return data != null && data.TryGetValue(key, out value) ? value as Message : null;
    }
    static string Level(Message row) { return Str(row, "difficulty") == "easy" ? "Easy" : "Regular"; }
    static string PlayedOn(Message row) {
        return new DateTime(1970,1,1,0,0,0,DateTimeKind.Utc)
            .AddMilliseconds(Convert.ToDouble(row["updated"])).ToLocalTime().ToString("MMM d, yyyy  HH:mm");
    }
    Message[] Played() {
        return Items(context, "campaigns").Where(c => !c.ContainsKey("attempt") || Num(c,"attempt") > 0 || Yes(c,"copied"))
            .OrderByDescending(c => Convert.ToInt64(c["updated"])).ToArray();
    }
    Message[] Recents() {
        return context.ContainsKey("recent") ? Items(context,"recent").ToArray() : new Message[0];
    }
    void OpenEntry(Message entry, Message save) {
        if (entry == null) {
            selectedCampaign = Str(save, "id");
            selectedMission = Str(save, "mission");
            startDifficulty = Str(save, "difficulty");
            StoryCampaigns();
            return;
        }
        requestedSave = Str(save,"id");
        body.Enabled = false;
        Send(new { action = "select", file = Str(entry,"file"), digest = Str(entry,"digest") });
    }

    // A single list with a stable preview pane. Native list selection supports
    // arrow keys, screen readers and double-click without a nested menu.
    void Library() {
        Page("library","LIBRARY");
        back = () => Home();
        var entries = Recents();
        var saves = Played();
        var left = Box(body, 0, 0, 385, 481, Surface);
        var right = Box(body, 401, 0, 515, 481, Surface);
        Caption(left, "Saves & recent games", 20, 13, 345, 48, 23, Title, true);
        var list = Place(left, new ListBox { AccessibleName = "Story saves and recent games", IntegralHeight = false,
            BorderStyle = BorderStyle.None, BackColor = Field, ForeColor = Title, Font = Face(16),
            DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = Px(60) }, 21, 75, 343, 316);
        foreach (var save in saves) list.Items.Add(MissionName(Str(save,"mission")));
        foreach (var entry in entries) list.Items.Add(Str(entry,"name"));
        list.DrawItem += (sender, e) => {
            if (e.Index < 0) return;
            var story = e.Index < saves.Length;
            var entry = story ? saves[e.Index] : entries[e.Index - saves.Length];
            bool selected = (e.State & DrawItemState.Selected) != 0;
            using (var fill = new SolidBrush(selected ? Raised : Field)) e.Graphics.FillRectangle(fill, e.Bounds);
            var rect = new Rectangle(Px(11), e.Bounds.Top + Px(6), e.Bounds.Width - Px(19), Px(23));
            var flags = TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix;
            TextRenderer.DrawText(e.Graphics, list.Items[e.Index].ToString(), Face(16,true), rect, selected ? Accent : Title, flags);
            rect.Y += Px(24);
            var version = Str(entry,"version");
            var info = story ? "Story save  ·  " + Level(entry) + "  ·  " + PlayedOn(entry) :
                (Yes(entry,"solo") ? "Solo" : "Co-op") + (version == "" ? "" : "  ·  v" + version) +
                "  ·  " + Str(entry,"digest").Substring(0,10);
            TextRenderer.DrawText(e.Graphics, info, Face(14), rect, Dim, flags);
            if (selected && list.Focused) e.DrawFocusRectangle();
        };
        ActionButton(left, "Back to Home", 21, 410, 195, 45, false, back);
        if (list.Items.Count == 0) {
            list.Visible = false;
            Caption(left, "Your story saves and the last ten custom games you opened appear here.", 21, 90, 330, 117, 17, Dim);
            Caption(right, "Start a game", 28, 24, 450, 60, 28, Title, true);
            Caption(right, "Choose a custom map, a project folder or the two-player story campaigns.", 29, 96, 439, 84, 18, Dim);
            ActionButton(right, "Open file…", 30, 208, 215, 46, true, OpenCustom);
            ActionButton(right, "Open folder…", 260, 208, 224, 46, false, OpenFolder);
            ActionButton(right, "Open story campaigns", 30, 275, 454, 46, false, StoryCampaigns);
            return;
        }
        Action render = () => {
            if (list.SelectedIndex < 0) return;
            AcceptButton = null;
            while (right.Controls.Count > 0) right.Controls[0].Dispose();
            int index = list.SelectedIndex;
            var entry = index < saves.Length ? null : entries[index - saves.Length];
            var save = entry == null ? saves[index] : ObjectField(entry,"saved");
            var title = entry == null ? MissionName(Str(save,"mission")) : Str(entry,"name");
            var header = entry == null ? "STORY CAMPAIGN  /  HOST SAVE" :
                (Yes(entry,"solo") ? "SOLO" : "CO-OP") + "  /  " + CountLabel(Num(entry,"count"),"mission").ToUpperInvariant();
            Caption(right, header, 24, 18, 463, 32, 15, Accent, true, true);
            Caption(right, title, 22, 54, 468, 70, 24, Title, true);
            int width = 460;
            var cover = ReadCover(Str(entry,"image"));
            if (cover != null) {
                var picture = Place(right, new PictureBox { Image = cover, SizeMode = PictureBoxSizeMode.Zoom,
                    AccessibleName = "Mod cover" }, 344, 134, 143, 106);
                picture.Disposed += delegate { cover.Dispose(); };
                width = 300;
            }
            var details = save == null ? (Yes(entry,"solo") ? "Play on this PC" : "No host save recorded") :
                Level(save) + "  ·  " + PlayedOn(save) + "\n" +
                (entry == null ? "Saved on this PC" : Str(save,"mission") + "  " + Str(save,"title"));
            Caption(right, details, 25, 128, width, 81, 16, Gold, true);
            string note = entry == null ? "Resume with the same guest. Your campaign is saved on this PC." :
                (Yes(entry,"client") ? "Requires a compatible game client. " : "") + Str(entry,"description");
            CopyText(right, note, 28, 245, 459, 76, Title, 16).AccessibleName = "Game description";
            if (entry != null) {
                CopyText(right, Str(entry,"file"), 28, 327, 459, 56, Dim, 14).AccessibleName = "Project location";
                var forget = ActionButton(right, "Remove from list", 26, 408, 201, 45, false, () => {
                    returnLibrary = true;
                    body.Enabled = false;
                    Send(new { action = "forget", digest = Str(entry,"digest") });
                });
                tips.SetToolTip(forget, "Keeps the files and all saved games on this PC.");
            }
            AcceptButton = ActionButton(right, save == null ? "Open game" : "Resume campaign",
                245, 408, 242, 45, true, () => OpenEntry(entry,save));
        };
        list.SelectedIndexChanged += delegate { render(); };
        list.DoubleClick += delegate { if (AcceptButton != null) AcceptButton.PerformClick(); };
        list.SelectedIndex = 0;
        list.Select();
    }

    static Bitmap ReadCover(string encoded) {
        if (encoded == "") return null;
        try {
            using (var bytes = new MemoryStream(Convert.FromBase64String(encoded)))
            using (var image = Image.FromStream(bytes, false, true)) return new Bitmap(image);
        } catch (ArgumentException) { return null; }
        catch (FormatException) { return null; }
        catch (OutOfMemoryException) { return null; } // GDI+ can report invalid image data this way.
    }

    void Preview() {
        if (!Custom && String.IsNullOrWhiteSpace(archive)) {
            FileHint("Choose the story maps first.");
            return;
        }
        Page("previewLoading","MISSION PREVIEW");
        Caption(body,"Reading a temporary copy of the map…",25,160,840,90,22,Title,true);
        back = () => Home();
        ActionButton(body,"Back to setup",25,370,195,46,false,back);
        Send(new { action="preview", serial=++previewRequest, mission=selectedMission, difficulty=startDifficulty, install, archive });
    }

    void ShowPreview(Message data) {
        if (screen != "previewLoading" || Num(data,"serial") != previewRequest) return;
        Page("preview","MISSION PREVIEW");
        back = () => Home();
        var card = Box(body,0,0,916,481,Surface);
        Caption(card,MissionName(selectedMission),25,14,857,48,26,Title,true);
        var map = ObjectField(data,"layout");
        if (map != null) {
            int w = Num(map,"width"), h = Num(map,"height");
            var bytes = Convert.FromBase64String(Str(map,"pixels"));
            var starts = Items(map,"starts").ToArray();
            int size = Px(306);
            var image = new Bitmap(w,h);
            for (int i = 0; i < bytes.Length; i++) {
                int k = bytes[i];
                image.SetPixel(i % w,i / w,Color.FromArgb(16 + k*4, 40 + k*7, 52 + k*7));
            }
            var field = Box(card,26,78,306,306,Field);
            field.Disposed += delegate { image.Dispose(); };
            field.Paint += (s,e) => {
                float factor = (float)size / Math.Max(w,h);
                float x = (size - w*factor)/2, y = (size - h*factor)/2;
                e.Graphics.InterpolationMode = InterpolationMode.NearestNeighbor;
                e.Graphics.PixelOffsetMode = PixelOffsetMode.Half;
                e.Graphics.DrawImage(image,x,y,w*factor,h*factor);
                foreach (var start in starts) {
                    int cx = (int)(x + Convert.ToSingle(start["x"]) * factor);
                    int cy = (int)(y + Convert.ToSingle(start["y"]) * factor);
                    var r = new Rectangle(Math.Max(0,Math.Min(size-Px(34),cx-Px(17))),
                        Math.Max(0,Math.Min(size-Px(28),cy-Px(14))),Px(34),Px(28));
                    e.Graphics.FillEllipse(Brushes.Black,r);
                    TextRenderer.DrawText(e.Graphics,"P"+Num(start,"slot"),Face(15,true),r,Gold,
                        TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
                }
            };
            Caption(card, w + " × " + h + " tiles   ·   Terrain and starts",26,395,340,41,15,Dim);
        } else Caption(card, "Terrain preview unavailable",25,134,300,60,18,Dim);
        var roles = data.ContainsKey("slots") ? String.Join("     ", ((object[])data["slots"]).Select((v,i) =>
            (Solo ? "You" : i == 0 ? "Host" : "Guest") + "  P" + v)) : "";
        Caption(card,roles,365,76,513,36,17,Accent,true);
        Caption(card,"Objectives   ·   " + (startDifficulty == "easy" ? "Easy" : "Regular"),365,125,481,35,20,Title,true);
        CopyText(card, Str(data,"message") != "" ? Str(data,"message") : Str(data,"objectives"),
            368,174,517,204,Title,17).AccessibleName = "Preview objectives";
        AcceptButton = ActionButton(card,"Back to setup",664,402,222,48,true,back);
    }
}
