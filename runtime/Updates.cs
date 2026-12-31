// The worker verifies GitHub's signed release metadata. The window is the
// only component allowed to start the exact file the user approved.
using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    const string Releases = "https://github.com/daltschu22/StarCraftModFramework/releases/latest";
    bool startupChecked, checkingUpdates, cancellingUpdate;
    Message availableUpdate;
    ProgressBar updateProgress;
    Label updateStatus;

    void RefreshUpdateButton() {
        string tag = Str(availableUpdate, "tag");
        updateButton.Text = checkingUpdates ? "Checking…" : tag == "" ? "Updates" : "↑ Update " + tag;
        updateButton.AccessibleName = updateButton.Text;
        updateButton.ForeColor = tag == "" ? Dim : Accent;
        updateButton.FlatAppearance.BorderColor = tag == "" ? Hairline : Accent;
        tips.SetToolTip(updateButton, tag == "" ? "Check GitHub for a newer launcher." : "Review the changes in " + tag + ".");
    }

    void CheckUpdates() {
        if (checkingUpdates) return;
        checkingUpdates = true;
        RefreshUpdateButton();
        Send(new { action = "checkUpdates" });
    }

    void ShowUpdates() {
        if (screen != "home" || !body.Enabled) return;
        if (availableUpdate == null) CheckUpdates();
        UpdatePage("");
    }

    void UpdatePage(string error) {
        Page("updates", "LAUNCHER UPDATES");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        string tag = Str(availableUpdate, "tag");
        bool ready = tag != "" && error == "";
        string heading = checkingUpdates ? "Checking for updates…" : error != "" ? "Update unavailable" :
            ready ? "Launcher " + tag + " is available" : "You’re up to date";
        Caption(panel, heading, 36, 22, 840, 50, 28, Title, true);
        string detail = "Current version   " + Str(context, "release");
        if (ready) detail += "      /      " + Math.Ceiling(Num(availableUpdate, "size") / 1048576.0) + " MB download";
        Caption(panel, detail, 38, 74, 840, 32, 16, Accent, true);
        Box(panel, 38, 123, 840, 1, Hairline);
        string notes = Str(availableUpdate, "notes");
        if (ready) {
            var text = CopyText(panel, notes == "" ? "See the release on GitHub for details." : notes,
                40, 145, 837, 159, Title, 16);
            text.TabStop = true;
            text.AccessibleName = "Release notes";
            Caption(panel, "The launcher will verify the download and restart. Your saves and settings stay on this PC.",
                38, 319, 840, 51, 16, Dim);
        } else {
            Caption(panel, error != "" ? error : checkingUpdates ? "Looking for a stable release on GitHub." :
                "You have the latest launcher. You can turn off startup checks in Game settings.",
                38, 144, 840, 94, 17, error == "" ? Dim : Gold);
        }
        var back = ActionButton(panel, ready ? "Later" : "Back", 38, 392, 139, 48, false, () => Home());
        ActionButton(panel, "GitHub releases  ↗", 192, 392, 190, 48, false, () => {
            try { Process.Start(new ProcessStartInfo(Releases) { UseShellExecute = true }); }
            catch { MessageBox.Show(this, Releases, "GitHub releases"); }
        });
        if (ready) ActionButton(panel, "Update and restart", 640, 392, 238, 48, true, DownloadUpdate);
        else if (!checkingUpdates) ActionButton(panel, "Check again", 675, 392, 203, 48, false, () => {
            CheckUpdates();
            UpdatePage("");
        });
        back.Select();
    }

    void DownloadUpdate() {
        if (screen != "updates" || availableUpdate == null) return;
        string tag = Str(availableUpdate, "tag");
        cancellingUpdate = false;
        Page("updating", "LAUNCHER UPDATE");
        var panel = Box(body, 0, 0, 916, 481, Surface);
        Caption(panel, "Updating to " + tag, 52, 121, 810, 58, 30, Title, true);
        updateStatus = Caption(panel, "Verifying the release signature…", 54, 185, 806, 48, 17, Dim);
        updateProgress = Place(panel, new ProgressBar { AccessibleName = "Launcher download" }, 55, 251, 805, 12);
        ActionButton(panel, "Cancel", 706, 389, 154, 44, false, () => {
            cancellingUpdate = true;
            updateStatus.Text = "Cancelling…";
            body.Enabled = false;
            Send(new { action = "cancelUpdate" });
        });
        Send(new { action = "installUpdate", tag });
    }

    void UpdateEvent(Message m) {
        string kind = Str(m, "type");
        if (kind == "installedUpdate") {
            if (context == null && screen == "busy") OpenUpdate(m);
            return;
        }
        if (kind == "updateChecked") {
            checkingUpdates = false;
            availableUpdate = Str(m, "tag") == "" ? null : m;
            RefreshUpdateButton();
            // Never navigate away from play when a background check completes.
            if (screen == "updates") UpdatePage(Yes(m, "failed") ?
                "Couldn’t check GitHub. You can keep playing offline or try again later." : "");
            return;
        }
        if (screen != "updating") return;
        if (kind == "updateProgress") {
            if (cancellingUpdate) return;
            int percent = Num(m, "percent");
            updateProgress.Value = percent;
            updateStatus.Text = percent == 100 ? "Verifying the launcher…" : "Downloading launcher   " + percent + "%";
            return;
        }
        if (cancellingUpdate || Yes(m, "cancelled")) { Home(); return; }
        if (kind == "updateReady" && Str(m, "tag") == Str(availableUpdate, "tag") && OpenUpdate(m)) return;
        availableUpdate = null;
        UpdatePage("Couldn’t download, verify or open the update. Your current launcher is unchanged. " +
            "If Windows flagged the file, leave it blocked.");
    }

    bool OpenUpdate(Message m) {
        string tag = Str(m, "tag");
        if (!Regex.IsMatch(tag, @"\Av[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}\z")) return false;
        try {
            var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "StarCraft Co-op", "Updates");
            var path = Path.Combine(folder, "StarCraftCoopLauncher-" + tag + ".exe");
            // Keep the file locked against writes and replacement through the
            // shell launch. Windows still applies its normal download checks.
            if (((File.GetAttributes(folder) | File.GetAttributes(path)) & FileAttributes.ReparsePoint) != 0) return false;
            using (var file = File.OpenRead(path))
            using (var hash = SHA256.Create()) {
                if (file.Length > 256 * 1024 * 1024 ||
                    BitConverter.ToString(hash.ComputeHash(file)).Replace("-", "").ToLowerInvariant() != Str(m, "sha256"))
                    return false;
                using (var child = Process.Start(new ProcessStartInfo(path) {
                    WorkingDirectory = folder, UseShellExecute = true
                })) {
                    if (child == null) return false;
                }
            }
        } catch (Exception) { return false; }
        Close();
        return true;
    }
}
