//! Validate local data and stage disposable mission copies, using the same
//! C# map transforms and the Rust edition of the existing map reader.
use crate::campaign::{Level, Mission};
use anyhow::{Context, Result, ensure};
use ring::digest::{Context as Hasher, SHA256};
use serde_json::{Value, json};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};
use uuid::Uuid;

pub const ARCHIVE_HASH: &str = "977e0364b308d15e4b213a360f4a59dadd8552799a814d85f75e9d4a921e2953";
const INSTALL: &str = include_str!("../../evidence/identity.json");
pub const LEVELS: &str = include_str!("../../route/difficulty.tsv");
pub const MAX_MAP: u64 = 64 * 1024 * 1024;
pub fn sha(bytes: impl AsRef<[u8]>) -> String {
    hex(ring::digest::digest(&SHA256, bytes.as_ref()).as_ref())
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
pub fn hash_file(path: &Path) -> Result<String> {
    let mut f = File::open(path)?;
    let mut buf = vec![0; 1024 * 1024];
    let mut ctx = Hasher::new(&SHA256);
    loop {
        let n = f.read(&mut buf)?;
        if n == 0 {
            break;
        }
        ctx.update(&buf[..n]);
    }
    Ok(hex(ctx.finish().as_ref()))
}
pub fn bounded(file: &Path, max: u64) -> Result<Vec<u8>> {
    let meta = fs::symlink_metadata(file)?;
    ensure!(
        meta.is_file() && (1..=max).contains(&meta.len()),
        "Invalid file or file size"
    );
    let mut data = Vec::with_capacity(meta.len() as usize);
    File::open(file)?.take(max + 1).read_to_end(&mut data)?;
    ensure!(
        data.len() as u64 == meta.len(),
        "File changed while reading"
    );
    Ok(data)
}
pub fn install(path: &Path) -> Result<PathBuf> {
    let file = path.join("x86_64/StarCraft.exe");
    ensure!(
        path.is_absolute() && file.is_file(),
        "Select the StarCraft installation folder containing x86_64"
    );
    let expected: Value = serde_json::from_str(INSTALL)?;
    ensure!(
        expected["x86_64"]["pe_sha"] == hash_file(&file)?,
        "This build needs StarCraft 1.23.10.13515."
    );
    Ok(file)
}
pub fn verify_source(path: &Path) -> Result<()> {
    ensure!(
        path.is_absolute(),
        "Choose the co-op campaign ZIP or installed maps."
    );
    if path.is_dir() {
        for m in sc1_coop_route::maps() {
            let file = path.join(m.path);
            ensure!(
                file.is_file()
                    && fs::metadata(&file)?.len() <= MAX_MAP
                    && hash_file(&file)? == m.sha256,
                "Missing or different {}. Select the folder with CoopCampaign and CoopCampaignbw.",
                m.id
            )
        }
    } else {
        ensure!(
            path.is_file()
                && path.metadata()?.len() == 516918152
                && hash_file(path)? == ARCHIVE_HASH,
            "Select the original CoopCampaign_v1.2.3.35.zip or use Custom maps for other packs."
        )
    }
    Ok(())
}
pub fn tool(file: &Path) -> Command {
    #[cfg(windows)]
    use std::os::windows::process::CommandExt;
    let mut cmd = Command::new(file);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.stdin(Stdio::null());
    cmd
}
pub struct Staged {
    pub file: PathBuf,
    pub digest: String,
    pub level: Level,
    pub views: bool,
    pub brief: Value,
    pub brief_hash: String,
}
impl Staged {
    pub fn folder(&self) -> &Path {
        self.file.parent().expect("staged directory")
    }
    pub fn setup(&self, m: &Mission, game: Uuid, seed: u32) -> Result<Value> {
        setup(&self.file, &self.digest, &Roster::from(m), game, seed)
    }
}

#[derive(serde::Deserialize)]
pub struct Roster {
    pub id: String,
    pub title: String,
    pub slots: Vec<u8>,
    pub races: Vec<String>,
}
impl From<&Mission> for Roster {
    fn from(m: &Mission) -> Self {
        Self {
            id: m.id.clone(),
            title: m.title.clone(),
            slots: m.slots.to_vec(),
            races: m.races.to_vec(),
        }
    }
}

pub fn setup(file: &Path, expected: &str, m: &Roster, game: Uuid, seed: u32) -> Result<Value> {
    let count = m.slots.len();
    ensure!(
        (1..=2).contains(&count) && m.races.len() == count,
        "Invalid map roster"
    );
    let bytes = bounded(file, MAX_MAP)?;
    ensure!(sha(&bytes) == expected, "Mission changed before launch");
    let (chk, _) = broodmap::extract_chk_from_map(&bytes, None, None)?;
    let ctrl = chk
        .player_types()
        .map_err(|e| anyhow::anyhow!("Invalid players: {e}"))?;
    let races = chk
        .player_races()
        .map_err(|e| anyhow::anyhow!("Invalid races: {e}"))?;
    let teams = chk
        .force_settings()
        .map_err(|e| anyhow::anyhow!("Invalid teams: {e}"))?;
    let mut forces: [Vec<Value>; 4] = Default::default();
    let mut slots = vec![];
    let mut users = vec![];
    let mut human_team = None;
    for i in 0..8 {
        let c = u8::from(ctrl[i]);
        if !(1..=7).contains(&c) {
            continue;
        }
        let r = match u8::from(races[i]) {
            0 => "z",
            2 => "p",
            5 => "any",
            _ => "t",
        };
        let team = teams.assigned_forces[i] as usize;
        ensure!(team < 4, "Unknown force");
        let mut slot = json!({"id":format!("s{i}"),"playerId":i,"typeId":c,"teamId":team+1,"race":r,"type":if c==6{"human"}else{"umsComputer"}});
        if c == 6 {
            let player = users.len();
            ensure!(
                u8::from(races[i]) <= 2,
                "Choose a fixed race for human players"
            );
            ensure!(
                player < count
                    && usize::from(m.slots[player]) == i + 1
                    && m.races[player].eq_ignore_ascii_case(r)
                    && human_team.is_none_or(|t| t == team),
                "Human player slots, force or race differ from the campaign"
            );
            human_team = Some(team);
            slot["userId"] = json!(1001 + player);
            users.push(json!({"id":1001+player,"name":(["PilotOne","PilotTwo"][player])}));
        }
        slots.push(slot);
        forces[team].push(json!({"id":i,"race":r}));
    }
    ensure!(users.len() == count, "Incorrect number of human players");
    let host = slots
        .iter()
        .find(|s| s["userId"] == 1001)
        .context("Missing host")?;
    let mut digest = Hasher::new(&SHA256);
    digest.update(
        file.extension()
            .context("Missing map type")?
            .to_string_lossy()
            .to_ascii_lowercase()
            .as_bytes(),
    );
    digest.update(&bytes);
    let hash = hex(digest.finish().as_ref());
    let forces = forces
        .into_iter()
        .filter(|p| !p.is_empty())
        .map(|p| json!({"players":p}))
        .collect::<Vec<_>>();
    let data = json!({"height":chk.height(),"width":chk.width(),"tileset":chk.tileset() as u8,"slots":slots.len(),"umsSlots":count,"umsForces":forces,"isEud":chk.uses_eud()});
    Ok(
        json!({"map":{"id":m.id,"hash":hash,"name":m.title,"description":"","mapData":data,"imageVersion":0},
            "name":format!("{} {}", if count == 1 { "Solo" } else { "Coop" }, m.id),"mapPath":file,"gameType":"ums","slots":slots,"users":users,"seed":seed,"host":host,"turnRate":24,"gameId":game}),
    )
}
// The regular_sha256 column of difficulty.tsv identifies the CHK inside
// the MPQ. For ready votes we compare the entire playable archive.
fn correction(id: &str) -> Option<(&'static str, &'static str)> {
    match id {
        "P07" => Some((
            "--shared-retreat",
            "f6d680bc3d592bd3ab08d71ca5a0ef64591136eee74c34883f50a2851c73c66e",
        )),
        "P10" => Some((
            "--shared-intro",
            "7bcd734567ae702b649aef8657adda48dedfdefc56b915a4d83c51e8bb898748",
        )),
        "BP02" => Some((
            "--shared-ambush",
            "291b02865a7270b4f97560ce69b443ba3d2f0872c247c5100929dac43cafb3c6",
        )),
        "BT06" => Some((
            "--shared-landing",
            "f6fb6589f9d98058fcde57346a34518363a16bb0c297208bf0f35d5976758c6a",
        )),
        "BT08" => Some((
            "--shared-surrender",
            "973b1034ecd17d936a0eedef484d1cb936d959cf9b5f384d5a5bd2e66b3e8155",
        )),
        "BZ02" => Some((
            "--shared-disruptor",
            "ce040fb3d386ca91e7cd9d5adba0084d77aa2c917cbc887ed18cc8316943b6bd",
        )),
        _ => None,
    }
}
pub fn variants(id: &str, views: bool, level: Level) -> Result<(bool, &'static str)> {
    let map = sc1_coop_route::lookup(id).context("Unknown mission")?;
    let camera = include_str!("../../route/views.tsv")
        .lines()
        .skip(1)
        .filter(|line| views && line.split('\t').next() == Some(id))
        .find_map(|line| line.split('\t').nth(7));
    let digest = if level == Level::Easy {
        let flag = if camera.is_some() { "1" } else { "0" };
        LEVELS
            .lines()
            .skip(1)
            .find_map(|line| {
                let mut f = line.split('\t');
                if f.next() == Some(id) && f.next() == Some(flag) {
                    f.nth(7)
                } else {
                    None
                }
            })
            .context("No Easy map")?
    } else {
        camera
            .or_else(|| correction(id).map(|c| c.1))
            .unwrap_or(map.sha256)
    };
    Ok((camera.is_some(), digest))
}
pub fn stage(
    root: &Path,
    source: &Path,
    folder: &Path,
    id: &str,
    views: bool,
    level: Level,
) -> Result<Staged> {
    let map = sc1_coop_route::lookup(id).context("Unknown mission")?;
    let (views, digest) = variants(id, views, level)?;
    let dir = folder.join(level.name());
    ensure!(!dir.exists(), "Expected a fresh folder");
    let mut cmd = tool(&root.join("bin/coop-map.exe"));
    cmd.arg(root.join("route/maps.tsv"))
        .arg(source)
        .arg(id)
        .arg(&dir);
    let option = if views {
        Some("--story-views")
    } else {
        correction(id).map(|c| c.0)
    };
    if let Some(arg) = option {
        cmd.arg(arg);
    }
    if level == Level::Easy {
        cmd.arg("--easy");
    }
    let out = cmd.output()?;
    if !out.status.success() {
        anyhow::bail!(
            "Could not open {id}. {}",
            String::from_utf8_lossy(&out.stderr)
                .chars()
                .take(200)
                .collect::<String>()
        );
    }

    let mut info: Value = serde_json::from_slice(&out.stdout)?;
    let name = format!(
        "mission.{}",
        map.path[map.path.len() - 3..].to_ascii_lowercase()
    );
    let file = dir.join(&name);
    ensure!(
        info["id"] == id
            && info["source"] == map.sha256
            && info["filename"] == name
            && info["sha256"] == digest
            && hash_file(&file)? == digest,
        "Staged map differs from selected mission"
    );
    let mut brief = info["brief"].take();
    ensure!(
        brief["objectives"].as_str().is_some_and(|s| !s.is_empty()),
        "Missing objectives"
    );
    let cues = brief["cues"].as_array().context("Missing dialog")?;
    ensure!(!cues.is_empty(), "Empty briefing");
    for (i, c) in cues.iter().enumerate() {
        ensure!(
            c["text"].as_str().is_some_and(|s| !s.is_empty()),
            "Empty dialog"
        );
        if !c["sound"].is_null() {
            let wav = format!("voice-{i}.wav");
            ensure!(
                c["sound"] == wav && dir.join(wav).is_file(),
                "Missing audio"
            );
        }
    }
    // JS enumerates integer string keys numerically even when C# inserted
    // the objective text in trigger order.
    let updates = brief["updates"]
        .as_object_mut()
        .context("Missing objective updates")?;
    let mut ordered: Vec<_> = std::mem::take(updates).into_iter().collect();
    ordered.sort_by_key(|(k, _)| k.parse::<u32>().unwrap_or(u32::MAX));
    updates.extend(ordered);
    let brief_hash = sha(serde_json::to_vec(&brief)?);
    Ok(Staged {
        file,
        digest: digest.into(),
        level,
        views,
        brief,
        brief_hash,
    })
}
