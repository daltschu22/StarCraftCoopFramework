// Keep the most recent mission in memory. Export only game values and
// known event names. Never copy the room transcript or raw worker messages.
using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    readonly Button saveReport;
    readonly StringBuilder matchReport = new StringBuilder();
    readonly Label[,] statistics = new Label[2, 6];
    readonly int[] commanderSlots = new int[2];
    Label gameTime;
    string reportMission, reportDifficulty, reportKey;
    Message latestSample;
    int lastSync;

    void StartReport(Message data) {
        saveReport.Visible = false;
        lastSync = -1;
        latestSample = null;
        reportMission = Str(data, "id");
        reportDifficulty = Str(data, "difficulty") == "easy" ? "easy" : "regular";
        reportKey = Str(data, "reportKey");
        if (!Regex.IsMatch(reportKey, @"\A[0-9a-f]{16}\z")) reportKey = "";
        if (!Regex.IsMatch(reportMission, @"\A[A-Z][A-Za-z0-9]{1,11}\z")) reportMission = "Mission";
        var slots = (object[])data["slots"];
        for (int i = 0; i < 2; ++i) commanderSlots[i] = Convert.ToInt32(slots[i]);
        matchReport.Clear();
        matchReport.Append("mission\tframe\tevent\tslot\trecord\tcursor\tseconds\ttimer\tobjective\tworkers\tbases\tmobile\tdefenses\tminerals\tgas\tdifficulty");
        if (reportKey.Length != 0) matchReport.Append("\tattempt\tfirst_slot\tsecond_slot");
        matchReport.AppendLine();
    }

    void ReportEvent(int frame, string kind, int? slot = null, int? record = null, int? cursor = null,
        int? seconds = null, int? timer = null, int? objective = null, int[] counts = null) {
        if (reportMission == null) return;
        matchReport.Append(String.Join("\t", reportMission, frame, kind, slot, record, cursor, seconds, timer, objective));
        for (int i = 0; i < 6; ++i) {
            matchReport.Append('\t');
            if (counts != null) matchReport.Append(counts[i]);
        }
        matchReport.Append('\t').Append(reportDifficulty);
        if (reportKey.Length != 0) matchReport.Append('\t').Append(reportKey)
            .Append('\t').Append(commanderSlots[0]).Append('\t').Append(commanderSlots[1]);
        matchReport.AppendLine();
        saveReport.Visible = true;
    }

    void ReportTrigger(Message data) {
        ReportEvent(Num(data, "frame"), "trigger", commanderSlots[Num(data, "role")],
            Num(data, "record"), Num(data, "cursor"));
    }

    void ReportResult(Message data) {
        string result = Str(data, "trace");
        ReportEvent(data.ContainsKey("frame") ? Num(data, "frame") : lastSync,
            result.StartsWith("win", StringComparison.Ordinal) ?
            "victory" : result == "loss" ? "defeat" : "unconfirmed");
    }

    void ReportDecision(Message data) {
        string kind = Str(data, "kind");
        if (kind == "NEXT" || kind == "RETRY" || kind == "END" || kind == "HOLD") {
            var report = (Message)data["report"];
            ReportEvent(report.ContainsKey("frame") ? Num(report, "frame") : lastSync, kind);
        }
    }

    static int PerRole(Message sample, string key, int i) {
        return Convert.ToInt32(((object[])sample[key])[i]);
    }

    static int[] Counts(Message sample, int i) {
        var player = (Message)((object[])sample["players"])[i];
        return new[] { Num(player, "workers"), Num(player, "bases"), Num(player, "mobile"),
            Num(player, "defenses"), PerRole(sample, "minerals", i), PerRole(sample, "gas", i) };
    }

    void ReportState(Message data) {
        latestSample = data;
        if (!String.IsNullOrEmpty(openingOrder) && Num((Message)((object[])data["players"])[0], "workers") > 0) {
            openingOrder = "";
            if (screen == "match") DisplayObjectives();
        }
        for (int i = 0; i < 2; ++i) {
            ReportEvent(Num(data, "frame"), "sample", commanderSlots[i], null, null,
                Num(data, "elapsed"), Num(data, "timer"), PerRole((Message)data["state"], "objectives", i),
                Counts(data, i));
        }
        if (screen == "match") ShowCounts();
    }

    void CommanderPanel(Panel detail) {
        sync = Caption(detail, "Comparing games…", 22, 14, 312, 30, 16, Accent, true);
        if (lastSync >= 0) Synced(lastSync);
        gameTime = Caption(detail, "Game time", 22, 52, 124, 28, 15, Dim, true);
        var rows = new[] { "Workers", "Bases", "Mobile units", "Defenses", "Minerals", "Gas" };
        for (int i = 0; i < 2; ++i) {
            int x = 144 + 96 * i;
            var header = Caption(detail, (i == role ? "You" : "Friend") + "  P" + commanderSlots[i],
                x - 6, 52, 96, 28, 15, i == role ? Accent : Title, true);
            header.TextAlign = ContentAlignment.MiddleRight;
            for (int j = 0; j < rows.Length; ++j) {
                int y = 89 + j * 32;
                if (i == 0) Caption(detail, rows[j], 22, y, 124, 27, 15, Dim);
                var value = Caption(detail, "–", x, y, 90, 27, 16, Title, false, true);
                value.TextAlign = ContentAlignment.MiddleRight;
                value.AccessibleName = "P" + commanderSlots[i] + " " + rows[j];
                statistics[i, j] = value;
            }
        }
        Box(detail, 24, 82, 307, 1, Hairline);
        if (latestSample != null) ShowCounts();
    }

    void ShowCounts() {
        int elapsed = Num(latestSample, "elapsed");
        gameTime.Text = (elapsed / 60).ToString("00") + ":" + (elapsed % 60).ToString("00");
        for (int i = 0; i < 2; ++i) {
            var values = Counts(latestSample, i);
            for (int j = 0; j < values.Length; ++j) statistics[i, j].Text = values[j].ToString("N0");
        }
    }

    void SaveReport() {
        // Windows keeps delivering game messages while the file dialog is open.
        string snapshot = matchReport.ToString();
        using (var file = new SaveFileDialog {
            Title = "Save local match report",
            FileName = "Coop-" + reportMission + (String.IsNullOrEmpty(reportKey) ? "" : "-" + reportKey) + ".tsv", DefaultExt = "tsv",
            Filter = "Tab-separated values (*.tsv)|*.tsv", RestoreDirectory = true
        }) {
            if (file.ShowDialog(this) != DialogResult.OK) return;
            try { File.WriteAllText(file.FileName, snapshot, new UTF8Encoding(false)); }
            catch (Exception) {
                MessageBox.Show(this, "Could not write the report. Try another location.", "Campaign Co-op");
            }
        }
    }
}
