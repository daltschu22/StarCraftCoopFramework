using System;
using System.Drawing;
using System.Windows.Forms;
using Message = System.Collections.Generic.Dictionary<string,object>;

internal sealed partial class CampaignWindow {
    Label roomTitle, roomHint;
    Label[,] checks;
    bool inRoom, checkedLocal, checkedBoth, connected, tested;

    void ResetRoom() {
        inRoom = connected = tested = checkedLocal = checkedBoth = false;
        previousSlots = null;
        resultSummary = null;
    }

    void ProgressRow(int row, string local, string peer) {
        for (int i=0; i<2; i++) {
            var text = i == 0 ? local : peer;
            var value = checks[row,i];
            value.Text = text;
            value.ForeColor = text == "Verified" || text == "Ready" ? Accent : Dim;
        }
    }

    // Only show the other PC as verified after the room confirms its check.
    void RoomProgress(string title, string hint, bool launching = false) {
        if (screen != "progress") {
            Page("progress",guest ? "GUEST  /  PRIVATE ROOM" : "HOST  /  PRIVATE ROOM");
            var panel = Box(body,0,0,916,481,Surface);
            roomTitle = Caption(panel,"",34,20,840,52,28,Title,true);
            roomHint = Caption(panel,"",36,76,841,58,17,Dim);
            Caption(panel,"CHECKS",36,149,311,32,15,Accent,true,true);
            Caption(panel,guest ? "You  ·  Guest" : "You  ·  Host",383,149,225,32,16,Title,true);
            Caption(panel,guest ? "Friend  ·  Host" : "Friend  ·  Guest",641,149,236,32,16,Title,true);
            checks = new Label[4,2];
            string[] names = { "Game connection", "Game and maps", "Mission briefing", "Ready to play" };
            for (int i=0; i<4; i++) {
                int y = 189 + i*44;
                Box(panel,37,y,840,1,Hairline);
                Caption(panel,names[i],36,y+2,330,40,16,Title,true);
                checks[i,0] = Caption(panel,"",383,y+2,230,40,16,Dim);
                checks[i,1] = Caption(panel,"",641,y+2,230,40,16,Dim);
            }
            Caption(panel,"StarCraft opens after both players are ready.",36,399,562,51,16,Dim);
            ActionButton(panel,"Leave room",679,399,198,49,false,LeaveRoom);
        }
        roomTitle.Text = title;
        roomHint.Text = hint;
        var state = tested ? "Verified" : connected ? "Testing…" : "Connecting…";
        ProgressRow(0,state,connected ? state : "Waiting");
        ProgressRow(1,checkedLocal || checkedBoth ? "Verified" : tested ? "Checking…" : "Waiting",
            checkedBoth ? "Verified" : tested ? "Awaiting confirmation" : "Waiting");
        ProgressRow(2,launching ? "Verified" : checkedBoth ? "Preparing…" : "Waiting",launching ? "Verified" : "Waiting");
        ProgressRow(3,launching ? "Ready" : "Waiting",launching ? "Ready" : "Waiting");
    }

    void ReadHome(Message m) {
        bool first = context == null, download = Str(m,"type") == "downloaded";
        if (first || Yes(m,"changed")) {
            startPage = !Yes(m,"custom");
            guest = download;
            offerPack = false;
            typedInvite = "";
            startDifficulty = "regular";
            selectedCampaign = null;
            mute = Yes(m,"muted");
            selectedMission = Yes(m,"custom") ? "C01" : "T01";
        }
        if (first) {
            selectedNetwork = Str(m,"adapter");
            var settings = ObjectField(m,"display");
            if (settings != null) {
                gameSize = Num(settings,"size");
                frameLimit = Num(settings,"fps");
                menuSounds = Yes(settings,"sounds");
                menuMotion = Yes(settings,"motion");
                readyCountdown = Yes(settings,"countdown");
            }
        }
        context = m;
        var release = Str(m, "release");
        Text = release == "" ? "StarCraft Mod Framework" : "StarCraft Mod Framework " + release;
        subtitle.Text = "STARCRAFT   /   BROOD WAR" + (release == "" ? "" : "   /   " + release);
        string pick = Str(m,"returnedSave");
        string selected = Str(m, "selected");
        if (selected != "" && Array.Exists(Played(), s => Str(s,"id") == selected)) pick = selected;
        if (pick == "" && Yes(m,"changed") && !download) pick = requestedSave;
        requestedSave = null;
        if (!String.IsNullOrEmpty(pick)) {
            var save = Array.Find(Played(), s => Str(s,"id") == pick);
            if (save == null) {
                selectedCampaign = null;
                ResetRoom();
                Failure("This save is no longer available for this version. Check the campaign and select a save in setup.");
                return;
            }
            selectedCampaign = pick;
            selectedMission = Str(save,"mission");
            startDifficulty = Str(save,"difficulty");
            guest = startPage = false;
        } else if (selectedCampaign != null && !Array.Exists(Played(),s => Str(s,"id") == selectedCampaign)) {
            selectedCampaign = null;
            selectedMission = Custom ? "C01" : "T01";
            startDifficulty = "regular";
        }
        edition.Text = (Solo ? "SOLO " + Str(m,"packCode") : "CO-OP " + Str(m,"multiplayer")) + "   /   APP " + Str(m,"version");
        if (download) Busy("Pack verified","Joining the room with the downloaded maps.");
        else {
            ResetRoom();
            // Reopening a pack follows this PC's script setting. Revoking
            // access or refreshing the view must never grant it again.
            if ((first || Yes(m,"changed")) && AutoAllowLua) {
                AllowScripts(false);
                return;
            }
            Home();
            if (!startupChecked && Yes(context,"updates")) {
                startupChecked = true;
                if (Yes(context,"autoUpdates")) CheckUpdates();
            }
        }
    }

    void ConnectionFailure(Message m) {
        string code = Str(m,"code");
        if ((code == "INVITE" || code == "OLD_INVITE") && screen == "home" &&
                inviteInput != null && !inviteInput.IsDisposed) {
            body.Enabled = true;
            inviteHint.Text = code == "OLD_INVITE" ? "Old code. Update both PCs and invite again." : "Paste the full invitation from your friend.";
            inviteInput.AccessibleDescription = inviteHint.Text;
            typedInvite = inviteInput.Text.Trim();
            AcceptButton = inviteGo;
            inviteInput.Select();
            inviteInput.SelectAll();
            return;
        }
        requestedSave = null;
        string detail = Str(m,"message");
        if (code == "LOCAL_FILES" && guest && startPage && !Custom) {
            startPage = false;
            detail += " Return to setup to check the game and story maps, then ask for a fresh invitation.";
        }
        if (code == "PLAYER_PAIR") detail += " Resume with the original guest or start a new campaign.";
        if (code == "VERSION") detail += " Compare CO-OP codes. Different APP codes can work together.";
        if (code == "ROOM_CLOSED" || code == "ROOM_REFUSED" || code == "ROOM_LOST" || code == "ROOM_REJECTED")
            detail = guest ? "The room closed. Ask the host for a new invitation and paste it here." :
                "The room closed. Set up a new room and send a fresh invitation.";
        Failure(detail);
    }
}
