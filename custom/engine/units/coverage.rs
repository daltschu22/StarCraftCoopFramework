// Shared by the matched-file probe and the opt-in, loaded-image probe.
// Only the pinned analyzer sees addresses. No application or mutation API.
use samase_scarf::{Analysis, DatPatch, DatType, scarf};

pub fn measure<'e>(a: &mut Analysis<'e, scarf::ExecutionStateX86_64<'e>>) -> Vec<String> {
    let mut lines = Vec::new();
    let mut dat = String::from("tables");
    for kind in [
        DatType::Units,
        DatType::Weapons,
        DatType::Orders,
        DatType::Flingy,
        DatType::Images,
        DatType::Sprites,
        DatType::Upgrades,
        DatType::TechData,
        DatType::PortData,
        DatType::MapData,
    ] {
        let hit = usize::from(a.dat(kind).is_some());
        dat.push_str(&format!(" {kind:?}={hit}"));
    }
    lines.push(dat);
    macro_rules! queries {
        ($label:literal, $($name:ident),+ $(,)?) => {{
            let mut line = String::from($label);
            $(line.push_str(&format!(" {}={}", stringify!($name), usize::from(a.$name().is_some())));)+
            lines.push(line);
        }};
    }
    queries!(
        "create",
        game,
        create_unit,
        finish_unit_pre,
        finish_unit_post,
        check_unit_requirements
    );
    queries!(
        "orders",
        can_attack_unit,
        attack_unit,
        prepare_issue_order,
        do_next_queued_order,
        process_commands
    );
    queries!(
        "counts",
        unit_count,
        unit_strength,
        player_ai,
        trigger_all_units_cache,
        trigger_completed_units_cache
    );
    queries!(
        "other",
        trigger_actions,
        trigger_conditions,
        sprite_include_in_vision_sync,
        image_grps
    );
    let ui = a.firegraft_addresses();
    lines.push(format!(
        "ui buttonsets={} status={} unit_requirements={}",
        ui.buttonsets.len(),
        ui.unit_status_funcs.len(),
        ui.requirement_table_refs.units.references.len()
    ));
    let Some(p) = a.dat_patches() else {
        lines.push("dat_patches=0 coverage=unavailable".into());
        return lines;
    };
    let mut fields = [0usize; 256];
    let mut side = [0usize; 15];
    let (mut counts, mut calls, mut functions, mut textures, mut indices) = (0, 0, 0, 0, 0);
    for patch in &p.patches {
        match patch {
            DatPatch::Array(item) if item.dat == DatType::Units => {
                fields[usize::from(item.field_id)] += 1
            }
            DatPatch::EntryCount(item) if item.dat == DatType::Units => counts += 1,
            DatPatch::ExtendedArray(item) => {
                if let Some(n) = side.get_mut(item.ext_array_id as usize) {
                    *n += 1;
                }
            }
            DatPatch::ExtendedArrayArg(..) => calls += 1,
            DatPatch::ReplaceFunc(..) => functions += 1,
            DatPatch::GrpIndexHook(..) => indices += 1,
            DatPatch::GrpTextureHook(..) => textures += 1,
            _ => {}
        }
    }
    // Ordinary release builds of samase_scarf compile their warning list out.
    let warnings = if cfg!(debug_assertions) {
        p.warnings.get_all().len().to_string()
    } else {
        "unavailable".into()
    };
    lines.push(format!("dat_patches=1 coverage=unverified warnings={warnings} total={} columns={} refs={} counts={} wireframe={} buttons={} status={}",
        p.patches.len(), fields[..54].iter().filter(|&&n| n != 0).count(),
        fields[..54].iter().sum::<usize>(), counts, fields[0x41], fields[0xfe], fields[0xff]));
    lines.push(format!("side availability={} units={} completed={} kills={} deaths={} strength={} ai_limits={} trigger_units={} trigger_completed={}",
        side[6],side[7],side[8],side[9],side[10],side[11],side[12],side[13],side[14]));
    lines.push(format!("all_tables extended_calls={calls} functions={functions} grp_indices={indices} grp_textures={textures}"));
    lines
}
