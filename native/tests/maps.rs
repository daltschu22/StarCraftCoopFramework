use anyhow::{Context, Result};
use coop_desktop::{
    campaign::{Catalog, Level},
    maps,
};
use std::{
    fs,
    path::{Path, PathBuf},
};
use uuid::Uuid;

pub fn helpers() -> Result<tempfile::TempDir> {
    let root = tempfile::tempdir()?;
    fs::create_dir(root.path().join("bin"))?;
    fs::create_dir(root.path().join("route"))?;
    for name in ["coop-map.exe", "coop-inspect.exe", "StormLib.dll"] {
        fs::copy(
            Path::new("../local/runtime/bin").join(name),
            root.path().join("bin").join(name),
        )?;
    }
    for file in ["maps.tsv", "difficulty.tsv"] {
        fs::copy(
            Path::new("../route").join(file),
            root.path().join("route").join(file),
        )?;
    }
    Ok(root)
}

#[test]
fn every_variant_matches_reference() {
    let mut count = 0;
    for row in include_str!("../../evidence/package-easy-13515-x86_64.tsv")
        .lines()
        .skip(1)
    {
        let p = row.split('\t').collect::<Vec<_>>();
        let (views, hash) = maps::variants(p[0], p[1] == "1", Level::Easy).unwrap();
        assert_eq!(views, p[1] == "1");
        assert_eq!(hash, p[4]);
        count += 1;
    }
    assert_eq!(count, 83);
    for row in include_str!("../../evidence/package-maps-13515-x86_64.tsv")
        .lines()
        .skip(1)
    {
        let p = row.split('\t').collect::<Vec<_>>();
        assert_eq!(
            maps::variants(p[0], false, Level::Regular).unwrap(),
            (false, p[7])
        );
    }
}

#[test]
#[ignore = "requires the campaign pack and locally compiled map tools"]
fn stage_paired_maps() -> Result<()> {
    let root = helpers()?;
    let archive = std::env::var_os("COOP_TEST_MAPS")
        .map(PathBuf::from)
        .unwrap_or(
            std::env::current_dir()?
                .parent()
                .unwrap()
                .join("local/CoopCampaign_v1.2.3.35.zip"),
        );
    maps::verify_source(&archive)?;
    let catalog = Catalog::reference();
    let limit = std::env::var("COOP_TEST_MISSION").ok();
    let mut count = 0;
    for row in include_str!("../../evidence/package-easy-13515-x86_64.tsv")
        .lines()
        .skip(1)
    {
        let p = row.split('\t').collect::<Vec<_>>();
        if limit.as_ref().is_some_and(|id| id != p[0]) {
            continue;
        }
        let slot = catalog.get(p[0])?;
        let work = tempfile::tempdir()?;
        for level in [Level::Regular, Level::Easy] {
            let map = maps::stage(root.path(), &archive, work.path(), p[0], p[1] == "1", level)
                .with_context(|| format!("staging {} {level:?}", p[0]))?;
            assert_eq!(map.brief_hash, p[3], "{} {level:?} briefing", p[0]);
            let setup = map
                .setup(slot, Uuid::new_v4(), 4522)
                .with_context(|| format!("building {} {level:?}", p[0]))?;
            assert_eq!(setup["host"]["playerId"], slot.slots[0] - 1);
            assert_eq!(setup["map"]["mapData"]["umsSlots"], 2);
            count += 1;
        }
        println!("PASS {} views={} ({count} staged)", p[0], p[1]);
    }
    if limit.is_none() {
        assert_eq!(count, 166)
    } else {
        assert!(count > 0)
    }
    Ok(())
}
