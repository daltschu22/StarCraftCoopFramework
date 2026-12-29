// Offline read-only locator probe for StarCraft campaign and co-op integration.
use samase_scarf::{Analysis, scarf};
use scarf::exec_state::{ExecutionState, VirtualAddress};
use scarf::{BinaryFile, OperandCtx};

fn inspect<'e, E: ExecutionState<'e>>(file: &'e BinaryFile<E::VirtualAddress>, ctx: OperandCtx<'e>) {
    let mut a = Analysis::<E>::new(file, ctx);
    macro_rules! status {
        ($($name:ident),+ $(,)?) => {
            $(eprintln!("{}\t{}", stringify!($name), a.$name().is_some());)+
        };
    }
    status!(
        campaigns,
        run_menus,
        pre_mission_glue,
        show_mission_glue,
        single_player_start,
        single_player_map_end,
        unlock_mission,
        init_map_from_path,
        init_game,
        create_game_multiplayer,
        init_game_network,
        game_loop,
        step_game_logic,
        process_commands,
        create_team_game_starting_units,
        step_triggers,
        trigger_actions,
        trigger_conditions,
        open_victory_mission_dialog,
        open_defeat_mission_dialog,
        current_campaign_mission,
        is_custom_single_player,
        local_game_result,
        is_multiplayer,
        net_player_to_game,
        net_player_to_unique,
        local_player_id,
        team_game_teams,
        player_trigger_lists,
        player_trigger_victory_states,
        trigger_current_player,
        continue_game_loop,
    );
    // The table root is returned by the pinned generic analyzer.
    // Interpret the four u16 fields only for the two builds in the accompanying manifest.
    let table = a.campaigns().and_then(|v| v.if_constant()).expect("No campaign table");
    let root = E::VirtualAddress::from_u64(table);
    println!("episode\trow\tentry\tindex\tinterlude\tflag");
    for (i, label) in ["Z", "T", "P", "BZ", "BT", "BP"].iter().enumerate() {
        let list = file.read_address(root + i as u32 * E::VirtualAddress::SIZE)
            .expect("No campaign list");
        let mut ended = false;
        for row in 0..64u32 {
            let at = list + 8 * row;
            let field = |n: u32| file.read_u16(at + n * 2).expect("Truncated campaign record");
            let (entry, index, interlude, race_flags) = (field(0),field(1),field(2),field(3));
            assert_eq!(race_flags & 255, (i % 3) as u16, "Unrecognized table layout");
            if index == 0 && entry == 0 && interlude == 0 {
                ended = true;
                break;
            }
            // Optional rows can have entry == 0 with a valid mission index.
            let flag = race_flags >> 8;
            println!("{label}\t{row}\t{entry}\t{index}\t{interlude}\t{flag}");
        }
        assert!(ended, "No terminator in the expected range");
    }
}

fn main() {
    let mut args = std::env::args_os().skip(1);
    let arch = args.next().expect("Supply x86 or x86_64");
    let exe = args.next().expect("Supply the path to StarCraft.exe");
    let ctx = &scarf::OperandContext::new();
    if arch == "x86" {
        let mut file = scarf::parse(&exe).expect("Expected PE32");
        let relocs = scarf::analysis::find_relocs::<scarf::ExecutionStateX86<'_>>(&file)
            .expect("Missing relocations");
        file.set_relocs(relocs);
        inspect::<scarf::ExecutionStateX86<'_>>(&file, ctx)
    } else if arch == "x86_64" {
        let file = scarf::parse_x86_64(&exe).expect("Expected PE32+");
        inspect::<scarf::ExecutionStateX86_64<'_>>(&file, ctx)
    } else {
        panic!("Expected x86 or x86_64");
    }
}
