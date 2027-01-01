//! Custom campaign format 1. Keep pack identity independent of installation
//! paths, JSON formatting and whether a folder or a ZIP was selected.
use crate::{
    campaign::{Catalog, Level, Mission},
    maps::{MAX_MAP, Staged, bounded, sha, tool},
    scenario::{self, Scenario},
};
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    cmp::Ordering,
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
};
use tempfile::TempDir;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Spec {
    format: u8,
    title: Option<String>,
    missions: Vec<Entry>,
}
#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
struct Entry {
    file: String,
    easy: Option<String>,
    title: Option<String>,
    briefing: Option<String>,
    objectives: Option<String>,
    next: Option<String>,
}
pub struct Variant {
    pub scenario: Scenario,
    path: PathBuf,
    hash: String,
    ext: String,
}
pub struct Map {
    pub regular: Variant,
    pub easy: Option<Variant>,
    pub brief: Value,
}
impl Map {
    pub fn get(&self, level: Level) -> Result<&Variant> {
        match level {
            Level::Regular => Ok(&self.regular),
            Level::Easy => self.easy.as_ref().context("No Easy map available"),
        }
    }
}
pub struct Pack {
    pub catalog: Catalog,
    pub digest: String,
    pub title: String,
    pub input: PathBuf,
    pub warnings: Vec<String>,
    pub maps: HashMap<String, Map>,
    _extracted: Option<TempDir>,
}
fn id(i: usize) -> String {
    format!("C{:02}", i + 1)
}
fn label(s: &str, limit: usize) -> Result<String> {
    ensure!(
        !s.trim().is_empty()
            && s.encode_utf16().count() <= limit
            && !s
                .chars()
                .any(|c| c.is_ascii_control() && !(limit > 80 && matches!(c, '\n' | '\t' | '\r'))),
        "Invalid title, objectives or briefing"
    );
    Ok(s.trim().into())
}
fn part(s: &str) -> Result<()> {
    let stem = s
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    ensure!(
        !s.is_empty()
            && !s.ends_with(['.', ' '])
            && !s.contains(['\\', '/', ':', '<', '>', '|', '?', '*', '"'])
            && !s.chars().any(|c| c.is_ascii_control())
            && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            && !(stem.len() == 4
                && (stem.starts_with("COM") || stem.starts_with("LPT"))
                && stem.as_bytes()[3].is_ascii_digit()),
        "Use ordinary relative paths inside the campaign folder."
    );
    Ok(())
}
fn plain(path: &Path) -> Result<()> {
    let attr = fs::symlink_metadata(path)?;
    ensure!(!attr.is_symlink(), "Map paths must not use links.");
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        ensure!(
            attr.file_attributes() & 0x400 == 0,
            "Map paths must not use junctions or links."
        );
    }
    Ok(())
}
fn is_map(s: &str) -> bool {
    let s = s.to_ascii_lowercase();
    s.ends_with(".scx") || s.ends_with(".scm")
}
fn natural(a: &str, b: &str) -> Ordering {
    let (a, b) = (a.to_lowercase(), b.to_lowercase());
    let (mut l, mut r) = (a.as_str(), b.as_str());
    while !l.is_empty() && !r.is_empty() {
        let digit = |c: char| !c.is_ascii_digit();
        let n = l.find(digit).unwrap_or(l.len());
        let m = r.find(digit).unwrap_or(r.len());
        if n > 0 && m > 0 {
            let (x, y) = (
                l[..n].trim_start_matches('0'),
                r[..m].trim_start_matches('0'),
            );
            let order = x.len().cmp(&y.len()).then(x.cmp(y));
            if order != Ordering::Equal {
                return order;
            }
            l = &l[n..];
            r = &r[m..];
        } else {
            let lc = l.chars().next().unwrap();
            let rc = r.chars().next().unwrap();
            if lc != rc {
                return lc.cmp(&rc);
            }
            l = &l[lc.len_utf8()..];
            r = &r[rc.len_utf8()..]
        }
    }
    l.len().cmp(&r.len()).then(a.cmp(&b))
}
fn folder(path: &Path) -> Result<Spec> {
    let mut names = Vec::new();
    for e in fs::read_dir(path)? {
        let s = e?
            .file_name()
            .into_string()
            .map_err(|_| anyhow::anyhow!("Invalid map name"))?;
        if is_map(&s) {
            names.push(s);
        }
    }
    names.sort_by(|a, b| natural(a, b));
    let mut missions = vec![];
    for file in &names {
        let stem = &file[..file.len() - 4];
        if stem.to_ascii_lowercase().ends_with(".easy") {
            continue;
        }
        let name = format!("{stem}.easy{}", &file[file.len() - 4..]).to_lowercase();
        let easy = names.iter().find(|s| s.to_lowercase() == name).cloned();
        missions.push(Entry {
            file: file.clone(),
            easy,
            ..Default::default()
        })
    }
    ensure!(
        missions.len() + missions.iter().filter(|m| m.easy.is_some()).count() == names.len(),
        "Pair each Easy map with a regular map."
    );
    Ok(Spec {
        format: 1,
        title: Some(
            path.file_name()
                .context("Select a campaign folder")?
                .to_string_lossy()
                .into(),
        ),
        missions,
    })
}
impl Variant {
    fn load(dir: &Path, file: &str, helper: &Path, seen: &mut HashSet<String>) -> Result<Self> {
        ensure!(
            is_map(file) && file.encode_utf16().count() <= 220 && seen.insert(file.to_lowercase()),
            "Select unique .scm or .scx files"
        );
        let mut path = dir.to_owned();
        for name in file.split('/') {
            part(name)?;
            path.push(name);
            plain(&path)?
        }
        let data = bounded(&path, MAX_MAP)?;
        let temp = tempfile::tempdir()?;
        let ext = file[file.len() - 4..].to_ascii_lowercase();
        let copy = temp.path().join(format!("map{ext}"));
        fs::write(&copy, &data)?;
        let scenario = scenario::inspect(&data, &copy, helper)?;
        Ok(Self {
            scenario,
            path,
            hash: sha(&data),
            ext,
        })
    }
    fn targets(&mut self, entries: &[Entry], index: usize) -> Result<Vec<(u32, String)>> {
        let mut targets = vec![];
        for (key, file, pos) in &self.scenario.choices {
            let target = file.replace('\\', "/").to_lowercase();
            let i = entries
                .iter()
                .position(|e| e.file.to_lowercase() == target)
                .context("Unknown branch destination")?;
            let row = self
                .scenario
                .records
                .get_mut(key)
                .context("Repeated branch trigger")?;
            ensure!(
                i > index && row.roles == "12" && row.target.is_none(),
                "A branch needs a unique shared trigger naming a later map."
            );
            row.target = Some((id(i), *pos));
            targets.push((row.record, id(i)));
        }
        Ok(targets)
    }
    fn identity(&self) -> Value {
        json!([self.hash, self.ext])
    }
}
impl Pack {
    pub fn open(input: &Path, helper: &Path) -> Result<Self> {
        ensure!(input.is_absolute(), "Choose a local path");
        #[cfg(windows)]
        {
            use std::path::{Component, Prefix};
            ensure!(
                matches!(input.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)))
                    && !input.to_string_lossy()[2..].contains(':'),
                "Choose a local file or folder"
            );
        }
        plain(input)?;
        let mut extracted = None;
        let mut expected = None;
        let mut path = input.to_owned();
        if input.is_file()
            && input
                .extension()
                .is_some_and(|s| s.eq_ignore_ascii_case("zip"))
        {
            ensure!(
                input.metadata()?.len() <= 1_100_000_000,
                "Oversized campaign ZIP"
            );
            let temp = tempfile::tempdir()?;
            path = temp.path().join("source");
            let out = tool(helper).arg("--read").arg(input).arg(&path).output()?;
            ensure!(
                out.status.success(),
                "Invalid campaign ZIP. Use the map kit to package your maps."
            );
            expected = Some(std::str::from_utf8(&out.stdout)?.trim().parse::<usize>()?);
            extracted = Some(temp);
        }
        if path.is_dir() && path.join("campaign.json").exists() {
            path.push("campaign.json");
            plain(&path)?
        }
        let standalone = path.is_file() && is_map(&path.to_string_lossy());
        let (dir, spec) = if path.is_dir() {
            (path.as_path(), folder(&path)?)
        } else {
            let dir = path.parent().context("Missing campaign folder")?;
            let spec = if standalone {
                Spec {
                    format: 1,
                    title: None,
                    missions: vec![Entry {
                        file: path.file_name().unwrap().to_string_lossy().into(),
                        ..Default::default()
                    }],
                }
            } else {
                ensure!(
                    path.extension()
                        .is_some_and(|s| s.eq_ignore_ascii_case("json")),
                    "Choose a campaign or map"
                );
                let data = bounded(&path, 262144)?;
                let raw = data.strip_prefix(b"\xef\xbb\xbf").unwrap_or(&data);
                serde_json::from_slice(raw).context("Invalid campaign.json")?
            };
            (dir, spec)
        };
        ensure!(
            spec.format == 1 && (1..=99).contains(&spec.missions.len()),
            "Choose a format 1 campaign with 1 to 99 maps"
        );
        let mut catalog = vec![];
        let mut maps = HashMap::new();
        let mut seen = HashSet::new();
        let mut identity = vec![];
        let mut warnings = vec![];
        for (i, m) in spec.missions.iter().enumerate() {
            let mut regular = Variant::load(dir, &m.file, helper, &mut seen)
                .with_context(|| format!("{} could not be opened", id(i)))?;
            let mut easy = m
                .easy
                .as_deref()
                .map(|file| Variant::load(dir, file, helper, &mut seen))
                .transpose()?;
            let s = &regular.scenario;
            if let Some(e) = &easy {
                ensure!(
                    e.hash != regular.hash
                        && s.races == e.scenario.races
                        && s.slots == e.scenario.slots
                        && s.team == e.scenario.team,
                    "Easy must be a different map with the same slots, races and team."
                );
            }
            let title = match &m.title {
                Some(t) => label(t, 80)?,
                None if !s.title.is_empty() => s.title.clone(),
                None => regular
                    .path
                    .file_stem()
                    .unwrap()
                    .to_string_lossy()
                    .chars()
                    .take(80)
                    .collect(),
            };
            let objectives = match &m.objectives {
                Some(t) => label(t, 4000)?,
                None => s.objectives.clone(),
            };
            let cues = match &m.briefing {
                Some(t) => vec![json!({"text":label(t,8000)?,"ms":30000})],
                None if s.cues.is_empty() => vec![json!({"text":title,"ms":10000})],
                None => s.cues.clone(),
            };
            let brief = json!({"objectives":objectives,"cues":cues});
            let next = match m.next.as_deref() {
                Some("branch") => "branch".to_owned(),
                Some("end") => "end".to_owned(),
                Some(file) => id(spec
                    .missions
                    .iter()
                    .position(|e| e.file == file)
                    .context("Unknown next mission")?),
                None if i + 1 == spec.missions.len() => "end".into(),
                None => id(i + 1),
            };
            let mut targets = vec![];
            if next == "branch" {
                targets = regular.targets(&spec.missions, i)?;
                if let Some(e) = &mut easy {
                    ensure!(
                        e.targets(&spec.missions, i)? == targets,
                        "Different Easy branch destinations"
                    )
                }
            }
            for variant in std::iter::once(&regular).chain(easy.iter()) {
                warnings.extend(
                    variant
                        .scenario
                        .warnings
                        .iter()
                        .map(|w| format!("{}  {w}", id(i))),
                );
                if next != "branch" && !variant.scenario.choices.is_empty() {
                    warnings.push("Set Next Scenario is ignored without a branch.".into())
                }
            }
            identity.push(json!([
                id(i),
                title,
                brief,
                next,
                targets,
                regular.identity(),
                easy.as_ref().map(Variant::identity)
            ]));
            catalog.push(Mission {
                id: id(i),
                title,
                slots: regular.scenario.slots.to_vec(),
                races: regular.scenario.races.to_vec(),
                hub: None,
                digest: regular.hash.clone(),
                easy: easy.is_some(),
                next,
                targets,
            });
            maps.insert(
                id(i),
                Map {
                    regular,
                    easy,
                    brief,
                },
            );
        }
        ensure!(
            expected.is_none_or(|n| n == seen.len() + 1),
            "Unexpected files in campaign ZIP"
        );
        let title = label(
            if standalone {
                &catalog[0].title
            } else {
                spec.title.as_deref().context("Add a campaign title")?
            },
            80,
        )?;
        let digest = sha(serde_json::to_vec(&json!([1, title, identity]))?);
        Ok(Self {
            catalog: Catalog::custom(catalog)?,
            digest,
            title,
            input: input.to_owned(),
            maps,
            warnings,
            _extracted: extracted,
        })
    }
    pub fn stage(&self, folder: &Path, id: &str, level: Level) -> Result<Staged> {
        let map = self.maps.get(id).context("Unknown custom mission")?;
        let v = map.get(level)?;
        let bytes = bounded(&v.path, MAX_MAP)?;
        ensure!(
            sha(&bytes) == v.hash,
            "Map changed. Reopen the same campaign on both PCs."
        );
        let dir = folder.join(level.name());
        fs::create_dir(&dir)?;
        let file = dir.join(format!("mission{}", v.ext));
        fs::write(&file, &bytes)?;
        let mut brief = map.brief.clone();
        brief["updates"] = json!(v.scenario.updates);
        Ok(Staged {
            file,
            digest: v.hash.clone(),
            level,
            views: false,
            brief,
            brief_hash: sha(serde_json::to_vec(&map.brief)?),
        })
    }
}
#[test]
fn paths_and_order() {
    for v in [
        "", ".", "..", "CON.scx", "name:ads", "x. ", "a\\b", "Lpt1.scm",
    ] {
        assert!(part(v).is_err())
    }
    assert!(natural("2 signal.scm", "10 signal.scm").is_lt());
}
