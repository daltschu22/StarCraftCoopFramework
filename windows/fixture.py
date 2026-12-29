"""Exercise real UMS rules on private, disposable copies of known scenarios.

The extra trigger creates a game state. It cannot supply an outcome or a route.
Nothing in this module runs for a regular campaign.
"""
import csv
import json
from pathlib import Path
import re
import struct
import sys

from scenario import (
    CHK, H, LOCAL, MAPS, PACK, ROOT, archive, c, check, hashlib, lib, prepare,
    read, sections, triggers,
)


def action(kind, player=0, amount=0, unit=0, op=0, time=0, location=0):
    # Explicitly limit the vocabulary. No win, loss, message or next-scenario actions.
    if kind not in (13, 14, 22, 23, 24, 26, 39, 43, 44, 46, 48):
        raise ValueError("Unsupported fixture action")
    return struct.pack("<IIIIIIHBBBBH", location, 0, 0, time, player, amount, unit, kind, op,
                       20 if kind in (22, 23, 24, 39, 43, 44, 46, 48) else 4, 0, 0)


def elapsed(owner, seconds, *commands):
    if not 0 <= owner < 8 or not 1 <= len(commands) <= 64:
        raise ValueError("Bad test driver")
    record = bytearray(2400)
    struct.pack_into("<IIIHBBBBH", record, 0, 0, 0, seconds, 0, 0, 12, 0, 0, 0)
    for index, cmd in enumerate(commands):
        record[320 + index * 32:352 + index * 32] = cmd
    record[2372 + owner] = 1
    return bytes(record)


def center_counts(variant):
    with (ROOT / "route" / "bridge.tsv").open(encoding="utf-8") as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            if row["map"] == variant and re.fullmatch("BZ04[a-u]", variant):
                return int(row["p4_centers"]), int(row["p8_centers"])
    raise ValueError("Expected one of the 21 BZ04 variants")


def assign_centers(units, counts, stable):
    # Leave one enemy center until the bank check. With none remaining,
    # record 16 sets 10,500 minerals per player on the first trigger pass.
    units = bytearray(units)
    centers = [i for i in range(0, len(units), 36) if struct.unpack_from("<H", units, i + 8)[0] == 106]
    if (len(centers) != 5 or sum(counts) > len(centers)
            or struct.unpack_from("<HH", units, centers[-1] + 4) != (3584, 3696)
            or units[centers[-1] + 16] != 0):
        raise ValueError("Unexpected Command Center layout")
    for offset, player in zip(centers[:-1], [3] * counts[0] + [7] * counts[1]):
        struct.pack_into("<H", units, offset + 8, 130)
        units[offset + 16] = player
        if stable:
            # Keep the fixture's ownership fixed during the original speech.
            # Enemy weapons otherwise destroy buildings placed in their bases.
            units[offset + 12] |= 16
            units[offset + 26] |= 16
    return bytes(units)


def drive(mission, case):
    commander = int(MAPS[mission]["first_slot"]) - 1
    # UMS scans players in order. Change a shared condition before either
    # commander evaluates it, except in explicit disagreement exercises.
    if mission == "BZ03" and case != "under-fire":
        commander = 0
    if mission == "BZ09" and case != "late-switch":
        commander = 2
    if mission == "T03":
        # P5 is the computer that runs the opening attack. Both humans
        # evaluate the new state together at the start of the next pass.
        commander = 4
    # Let the real opening run, with at least one network sample before the intervention.
    def at(*cmds, seconds=18):
        return elapsed(commander, seconds, *cmds)

    if mission == "T02" and case in ("win", "loss"):
        return at(action(22, player=17, unit=130 if case == "win" else 19))
    if case in ("win", "loss"):
        from mission_cases import conditions_for
        owner = int(MAPS[mission]["first_slot"]) - 1
        # BT06 must finish the actual ten-building landing before a loss.
        seconds = 65 if mission == "BT06" and case == "loss" else 18
        return elapsed(owner, seconds, *conditions_for(mission, case, action))
    if mission == "T03" and case in ("lose-first", "lose-second"):
        return at(action(24, player=1 if case == "lose-first" else 2, unit=231))
    if mission == "T03" and case == "survive":
        return at(action(14, op=7, time=4))
    if mission == "BT04" and case in ("labs", "silos"):
        return at(action(22, player=17, unit=118 if case == "labs" else 108))
    if mission == "BT04" and case in ("both", "labs-first", "silos-first"):
        a, b = (action(22, player=17, unit=u) for u in (118, 108))
        if case == "both":
            return at(a, b)
        if case == "silos-first":
            a, b = b, a
        # Damage the second target group while both players are listening
        # to the first group's transmission. No route switches are seeded.
        return at(a) + at(b, seconds=22)
    if mission == "BZ03":
        counts = center_counts("BZ04g" if case in ("under-fire", "contested") else case)
        # Set total minerals to 19,999, then cross the threshold eight seconds later.
        if sum(counts) == 5:
            # Replace P1's last Command Center at its original location. Only
            # the scenario can raise the bank above 19,999 in these six cases.
            owner = 7 if counts[1] else 3
            finish = at(action(24, player=0, unit=106),
                        action(44, player=owner, unit=130, location=4, op=1),
                        action(43, player=owner, unit=130, location=4, op=4), seconds=26)
        else:
            finish = at(action(26, player=7, amount=10000, op=7), seconds=26)
        return at(action(26, player=3, amount=10000, op=7),
                  action(26, player=7, amount=9999, op=7)) + finish
    if mission == "BZ09" and case in ("bonus", "finale", "late-switch"):
        # The original timer rule sets Switch 9 at <=299. Leave it untouched.
        return (at(action(14, op=7, time=299 if case == "finale" else 700))
                + at(action(13, amount=4, op=4), seconds=26)
                + at(action(13, amount=52, op=4), seconds=34))
    raise ValueError("Unknown diagnostic scenario")


def common_intro(source):
    # Mirror only the opening objective and shared introduction flag for
    # P2. P7's existing setup still creates all of the units. No original
    # record is removed, reordered or changed.
    commands = [source[i:i + 32] for i in range(320, 2368, 32) if source[i + 26] in (12, 13)]
    if len(commands) != 2 or commands[0][26] != 12 or commands[1] != action(13, op=4)[:28] + bytes(4):
        raise ValueError("Unexpected P10 introduction")
    record = bytearray(2400)
    record[:20] = source[:20]
    record[320:384] = b"".join(commands)
    record[2373] = 1
    return record


def align_surrender(data):
    # Once the four beacons are captured, the closing scene eliminates
    # the cerebrates itself. The pack already guards the corresponding
    # announcements at 29 and 30 against this phase.
    if hashlib.sha256(data).hexdigest() != MAPS["BT08"]["scenario_sha256"]:
        raise ValueError("Unexpected BT08 source")
    records = list(triggers(data))
    guard = struct.pack("<IIIHBBBBH", 0, 0, 0, 0, 3, 11, 7, 0, 0)
    for n, notice, player in [(9, 29, 5), (71, 30, 0)]:
        rule, message = records[n - 1], records[notice - 1]
        if (len(records) != 77 or data.count(rule) != 1 or not rule[2372 + player]
                or rule[:20] != message[:20] or message[20:40] != guard or rule[20:40] != bytes(20)
                or [rule[i] for i in (346, 378, 410)] != [48, 48, 48]):
            raise ValueError("Unexpected BT08 army transfer")
        pos = data.index(rule) + 20
        data = data[:pos] + guard + data[pos + 20:]
    return data


def align_landing(data):
    # Watch the commanders' first building, just like the last-building
    # rule. The original gate watches P3's air support instead.
    if hashlib.sha256(data).hexdigest() != MAPS["BT06"]["scenario_sha256"]:
        raise ValueError("Unexpected BT06 source")
    records = list(triggers(data))
    rule = records[22]
    gate = struct.pack("<IIIHBBBBH", 0, 21, 1, 231, 0, 2, 0, 16, 0)
    if (len(records) != 75 or data.count(rule) != 1 or rule[:20] != gate or rule[35]
            or not rule[2372 + 18] or rule[320:352] != action(13, amount=3, op=4)
            or records[8][4] != 18 or records[8][36] != 3 or records[8][378] != 2):
        raise ValueError("Unexpected BT06 landing or defeat rule")
    pos = data.index(rule) + 4
    return data[:pos] + bytes([18]) + data[pos + 1:]


def align_disruptor(data):
    # Suppress only the one second wait on the target's destruction.
    # Independent transmission queues can complete that wait at different times.
    if hashlib.sha256(data).hexdigest() != MAPS["BZ02"]["scenario_sha256"]:
        raise ValueError("Unexpected BZ02 source")
    source = list(triggers(data))[48]
    gate = struct.pack("<IIIHBBBBH", 0, 19, 0, 190, 10, 2, 0, 16, 0)
    if (data.count(source) != 1 or source[:20] != gate or source[35] or not source[2372 + 18]
            or source[346] != 4 or source[348] != 4 or source[378] != 1
            or struct.unpack_from("<I", source, 332)[0] != 1000):
        raise ValueError("Unexpected BZ02 target rule")
    pos = data.index(source) + 348
    return data[:pos] + bytes([data[pos] | 2]) + data[pos + 1:]


def align_retreat(data):
    # P7 must evaluate the last-Nexus check before starting the retreat,
    # just as P8 does. Keep every original record byte for byte.
    if hashlib.sha256(data).hexdigest() != MAPS["P07"]["scenario_sha256"]:
        raise ValueError("Unexpected P07 source")
    scene, ai, gate = list(triggers(data))[4:7]
    old = scene + ai + gate
    if (data.count(old) != 1 or gate[15] != 2 or gate[12] != 154 or gate[346] != 13
            or scene[15] != 11 or scene[16] != 0 or not scene[2392] or not gate[2392]):
        raise ValueError("Unexpected P07 retreat rules")
    return data.replace(old, gate + scene + ai, 1)


def align_ambush(data):
    # Keep all seven original cases first. Every successful case clears
    # switch 6. Only otherwise unmatched splits reach these three fallbacks.
    if hashlib.sha256(data).hexdigest() != MAPS["BP02"]["scenario_sha256"]:
        raise ValueError("Unexpected BP02 source")
    records = list(triggers(data))
    if len(records) != 44:
        raise ValueError("Unexpected BP02 trigger count")
    extra = bytearray()
    for n, count in ((13, 2), (11, 3), (10, 4)):
        t = bytearray(records[n - 1])
        if (t[15:17] != bytes([11, 6]) or t[35] != 3 or t[55] != 3 or not t[2375]
                or t[20] != 23 or t[32] != 65):
            raise ValueError("Unexpected BP02 ambush")
        # Bring force 1 exactly 2/3 or at least 4 zealots to region 23.
        struct.pack_into("<II", t, 24, 18, count)
        t[34] = 0 if count == 4 else 10
        t[40:60] = bytes(20)
        extra += t
    out = bytearray()
    for name, body in sections(data):
        if name == b"TRIG":
            body = body[:16 * 2400] + extra + body[16 * 2400:]
        out += struct.pack("<4sI", name, len(body)) + body
    return bytes(out)


def arrange(data, mission, case, steps=None):
    if mission == "BT08" and case in ("story-medics", "story-flank", "win", "loss"):
        data = align_surrender(data)
    if mission == "BT06" and case in ("story-ferry", "story-loss", "win", "loss"):
        data = align_landing(data)
    if mission == "BP02" and (case.startswith("story-wave-") or case in ("win", "loss")):
        data = align_ambush(data)
    if mission == "BZ02" and case in ("story-together", "story-overrun", "story-delayed", "win", "loss"):
        data = align_disruptor(data)
    if mission == "P07" and case in ("story-retreat", "story-early", "story-fallen", "win", "loss"):
        data = align_retreat(data)
    original = list(triggers(data))
    multi = case.startswith(("rally-", "rescue-", "security-", "story-")) or case in (
        "warnings", "full-clock", "no-shortcut", "supply", "delivery", "exposed", "covered", "relief",
        "overlap", "shared-start", "shared-late")
    if multi:
        from journey import journey
        additions, proofs = journey(mission, case, data, action)
        if steps is not None:
            steps.extend(proofs)
    else:
        additions = drive(mission, case)
    if mission == "P10" and case in ("shared-start", "shared-late", "win", "loss"):
        additions += common_intro(original[0])
    early = multi or (case in ("win", "loss") and mission != "T02")
    rescue = (mission, case) in (("P04", "story-evacuation"), ("P06", "story-cell"))
    place = mission in ("T01", "Z01", "P05") and (multi or case == "win")
    out = bytearray()
    for name, body in sections(data):
        if name == b"MRGN" and (rescue or place):
            # Empty diagnostic destinations only. T01 uses buildable tiles
            # between the bases. P05 uses the floor south of the cliff.
            if rescue:
                # Empty locations at the placed hero, not a spawned copy.
                areas = [(60, 473, 960)] if mission == "P04" else [(41, 3073, 3820)]
                width, height = 48, 48
            elif mission == "T01":
                areas = [(8, 1152, 1552), (11, 1088, 1872)]
                width, height = 64, 48
            elif mission == "Z01":
                # The center of the map is inaccessible. Use empty floor
                # by both hatcheries for the tutorial's new units.
                areas = [(3, 272, 1696), (4, 592, 1680), (5, 320, 1600), (6, 528, 1632)]
                width, height = 16, 16
            else:
                areas = [(20, 3472, 3504), (21, 3424, 3504), (22, 3512, 3504)]
                width, height = 16, 16
            body = bytearray(body)
            for index, x, y in areas:
                offset = (index - 1) * 20
                if body[offset:offset + 20] != bytes(20):
                    raise ValueError("Diagnostic region already occupied")
                struct.pack_into("<4I", body, offset, x - width, y - height, x + width, y + height)
        if name == b"UNIT" and mission == "BZ03" and case not in ("loss", "story-demolition"):
            stable = case not in ("under-fire", "contested")
            body = assign_centers(body, center_counts(case if stable else "BZ04g"), stable)
        if name == b"TRIG":
            body = additions + body if early else body + additions
        out += struct.pack("<4sI", name, len(body)) + body
    actual = list(triggers(out))
    source = b"".join(original)
    if b"".join(actual) != (additions + source if early else source + additions):
        raise ValueError("Diagnostic changed an original trigger")
    return bytes(out)


def with_easy_drivers(mission, case, original, easy_data, catalog, steps):
    # Reuse precisely the inputs from the Regular exercise. Strip them
    # back off and verify the entire Regular scenario, including any fixes
    # or camera changes, before attaching them to the staged Easy data.
    if catalog["views"] == "1":
        from cameras import adjust
        original = adjust(mission, original)
    regular = arrange(original, mission, case, steps)
    if (not steps or hashlib.sha256(easy_data).hexdigest() != catalog["scenario_sha256"]):
        raise ValueError("Expected a staged Easy mission and a multi-step exercise")
    baseline = bytearray()
    drivers = None
    for name, body in sections(regular):
        if name == b"TRIG":
            count = 2400 * len(steps)
            drivers, body = body[:count], body[count:]
        baseline += struct.pack("<4sI", name, len(body)) + body
    if not drivers or hashlib.sha256(baseline).hexdigest() != catalog["regular_sha256"]:
        raise ValueError("Removing test inputs must restore the matching Regular mission")
    return b"".join(struct.pack("<4sI", name, len(body)) + body
                    for name, chunk in sections(easy_data)
                    for body in [drivers + chunk if name == b"TRIG" else chunk])


def stage(target, mission, case, views=False, easy_source=None):
    # Only open a newly staged copy from this runner in write mode.
    target = target.resolve()
    if (target.parent.parent != LOCAL or not target.parent.name.startswith("pair-")
            or target.name not in ("client0", "client1") or target.exists()):
        raise ValueError("A fresh private pair directory is required")
    target.mkdir()
    source = MAPS[mission]
    path, digest = prepare(target, PACK, mission, source["map_sha256"])
    data = read(path)
    if hashlib.sha256(data).hexdigest() != source["scenario_sha256"]:
        raise ValueError("Scenario digest differs")
    steps = []
    if easy_source is not None:
        # Match the launcher's exact camera and difficulty selection.
        easy_source = Path(easy_source).resolve(strict=True)
        if views or not easy_source.is_relative_to(LOCAL) or easy_source.name != "mission" + path.suffix.lower():
            raise ValueError("Expected a locally staged Easy mission")
        easy_hash = hashlib.sha256(easy_source.read_bytes()).hexdigest()
        with (ROOT / "route" / "difficulty.tsv").open(encoding="ascii") as f:
            row, = (r for r in csv.DictReader(f, delimiter="\t")
                    if r["map"] == mission and r["map_sha256"] == easy_hash)
        updated = with_easy_drivers(mission, case, data, read(easy_source), row, steps)
    else:
        if views:
            from cameras import adjust
            data = adjust(mission, data)
        updated = arrange(data, mission, case, steps)
    with archive(path, write=True) as handle:
        f = H()
        check(lib.SFileCreateFile(handle, CHK, 0, len(updated), 0, 0x80000200, c.byref(f)))
        try:
            check(lib.SFileWriteFile(f, updated, len(updated), 2))
        finally:
            check(lib.SFileFinishFile(f))
    if read(path) != updated:
        raise ValueError("Could not verify test map after saving")
    return dict(path=str(path), source=digest, scenario=hashlib.sha256(updated).hexdigest(),
                sha256=hashlib.sha256(path.read_bytes()).hexdigest(),
                steps=steps)


if __name__ == "__main__":
    if sys.argv[1] == "--digest":
        from scenario import scenario
        mission, case = sys.argv[2:4]
        data = scenario(mission)
        if sys.argv[4:] == ["--story-views"]:
            from cameras import adjust
            data = adjust(mission, data)
        elif sys.argv[4:]:
            raise ValueError("Unexpected digest option")
        print(hashlib.sha256(arrange(data, mission, case)).hexdigest())
    else:
        flags = sys.argv[4:]
        easy_source = flags[1] if len(flags) == 2 and flags[0] == "--easy-source" else None
        if flags not in ([], ["--story-views"]) and not easy_source:
            raise ValueError("Unexpected fixture option")
        print(json.dumps(stage(Path(sys.argv[3]), sys.argv[1], sys.argv[2], "--story-views" in flags, easy_source)))
