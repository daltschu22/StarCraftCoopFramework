"""Independently inventory what the diagnostic runner puts into each scenario.

Only counts, action types, switch numbers and hashes are exported. No trigger
text, audio, maps or per-player game data is needed in the resulting table.
"""
from collections import Counter
import csv
import hashlib
import io
import json
import struct
import subprocess

from fixture import (align_ambush, align_disruptor, align_landing, align_retreat,
                     align_surrender, arrange, common_intro)
from inventory import record_id
from scenario import MAPS, ROOT, actions, conditions, scenario, sections, triggers


def check_placements(mission, name, source, result):
    if len(source) != len(result):
        raise ValueError("Changed section size")
    if name == b"MRGN" and mission in ("T01", "Z01", "P04", "P05", "P06"):
        allowed = {"T01": {8, 11}, "Z01": {3, 4, 5, 6}, "P04": {60}, "P05": {20, 21, 22}, "P06": {41}}[mission]
        seen = set()
        for pos in range(0, len(source), 20):
            before, after = source[pos:pos + 20], result[pos:pos + 20]
            if before == after:
                continue
            if before != bytes(20) or any(after[16:]):
                raise ValueError("Diagnostic overwrote an existing location")
            seen.add(pos // 20 + 1)
        if seen == allowed:
            return
    if name == b"UNIT" and mission == "BZ03":
        replacements = []
        for pos in range(0, len(source), 36):
            before, after = source[pos:pos + 36], result[pos:pos + 36]
            if before == after:
                continue
            expected = bytearray(before)
            if struct.unpack_from("<H", before, 8)[0] != 106 or after[16] not in (3, 7):
                raise ValueError("Unexpected Command Center replacement")
            expected[8], expected[16] = 130, after[16]
            if after != expected:
                expected[12] |= 16
                expected[26] |= 16
            if after != expected:
                raise ValueError("Unexpected changes to unit properties")
            replacements.append(before[16])
        if replacements and replacements == [1, 6, 4, 5][:len(replacements)]:
            return
    raise ValueError("Unexpected section change")


def inspect(mission, case, source):
    original = list(triggers(source))
    proofs, correction = [], ""
    if case in ("opening", "idle"):
        updated = source
    else:
        updated = arrange(source, mission, case, proofs)
    records = list(triggers(updated))
    # Check original records independently. P07 moves one intact record.
    # Verify every changed condition and the one adjusted Wait flag.
    baseline = original
    if mission == "BP02" and (case.startswith("story-wave-") or case in ("win", "loss")):
        correction = "shared-ambush"
        baseline = list(triggers(align_ambush(source)))
        if len(baseline) != 47 or baseline[:16] + baseline[19:] != original:
            raise ValueError("Unexpected change to an original BP02 record")
        for t, n, count in zip(baseline[16:19], (13, 11, 10), (2, 3, 4), strict=True):
            sample = original[n - 1]
            if (t[:20] != sample[:20] or t[40:] != bytes(20) + sample[60:]
                    or list(conditions(t))[1:] != [(23, 18, count, 65, 0 if count == 4 else 10, 3, 0, 16, 0)]):
                raise ValueError("Unexpected new BP02 condition or action")
    if mission == "P07" and case in ("story-retreat", "story-early", "story-fallen", "win", "loss"):
        correction = "shared-retreat"
        baseline = list(triggers(align_retreat(source)))
        if baseline != original[:4] + [original[6], *original[4:6]] + original[7:]:
            raise ValueError("Unexpected retreat correction")
    if mission == "BZ02" and case in ("story-together", "story-delayed", "story-overrun", "win", "loss"):
        correction = "shared-disruptor"
        baseline = list(triggers(align_disruptor(source)))
        expected = bytearray(original[48])
        expected[348] |= 2
        if baseline != original[:48] + [bytes(expected)] + original[49:]:
            raise ValueError("Unexpected target correction")
    if mission == "BT06" and case in ("story-ferry", "story-loss", "win", "loss"):
        correction = "shared-landing"
        baseline = list(triggers(align_landing(source)))
        expected = bytearray(original[22])
        expected[4] = 18
        if baseline != original[:22] + [bytes(expected)] + original[23:]:
            raise ValueError("Unexpected landing correction")
    if mission == "BT08" and case in ("story-medics", "story-flank", "win", "loss"):
        correction = "shared-surrender"
        baseline = list(triggers(align_surrender(source)))
        expected = original.copy()
        for index in (8, 70):
            t = original[index]
            expected[index] = t[:34] + bytes([3, 11, 7]) + t[37:]
        if baseline != expected:
            raise ValueError("Unexpected surrender correction")
    if records[:len(baseline)] == baseline:
        extra = records[len(baseline):]
    elif records[-len(baseline):] == baseline:
        extra = records[:-len(baseline)]
    else:
        raise ValueError(f"{mission} {case} lost an original record")

    if mission == "P10" and case in ("shared-start", "shared-late", "win", "loss"):
        correction = "shared-intro"
        if extra.pop() != common_intro(original[0]):
            raise ValueError("Missing shared introduction")
    pairs = list(zip(sections(source), sections(updated), strict=True))
    # The rescue destinations are centered on existing neutral heroes.
    # Read their coordinates independently of the driver's location table.
    if (mission, case) in (("P04", "story-evacuation"), ("P06", "story-cell")):
        index, actor = (60, 79) if mission == "P04" else (41, 75)
        units = dict(sections(source))[b"UNIT"]
        (x, y), = (struct.unpack_from("<HH", units, pos + 4) for pos in range(0, len(units), 36)
                   if units[pos + 16] == 2 and struct.unpack_from("<H", units, pos + 8)[0] == actor)
        region = struct.unpack_from("<4I", dict(sections(updated))[b"MRGN"], (index - 1) * 20)
        if region != (x - 48, y - 48, x + 48, y + 48):
            raise ValueError("Rescue destination does not match the original hero")
    if (mission, case) == ("BZ03", "story-demolition") and any(
            a != b for (name, a), (_, b) in pairs if name != b"TRIG"):
        raise ValueError("The destruction route must retain the original five centers")
    changed = []
    for (name, a), (other, b) in pairs:
        if name != other:
            raise ValueError("Changed section order")
        if name != b"TRIG" and a != b:
            check_placements(mission, name, a, b)
            changed.append(name.decode("ascii"))

    used = {a[5] for t in original for a in actions(t) if a[7] == 13}
    used.update(c[6] for t in original for c in conditions(t) if c[5] == 11)
    commands = [a for t in extra for a in actions(t)]
    kinds = Counter(a[7] for a in commands)
    writes = [a[5] for a in commands if a[7] == 13]
    if set(kinds) - {13, 14, 22, 23, 24, 26, 39, 43, 44, 46, 48}:
        raise ValueError("Unexpected diagnostic action")
    seeded = set(writes) & used
    if proofs:
        keys = [record_id(t) for t in extra]
        if (keys != [k for _, k in proofs] or set(keys) & {record_id(t) for t in original}
                or len(set(keys)) != len(keys) or len(set(writes)) != len(proofs)
                or len(writes) != len(proofs) or seeded):
            raise ValueError(f"{mission} {case} ambiguous checkpoint or changed mission flag")
        for index, t in enumerate(extra):
            if index and not any(c[5] == 11 and c[4] == 2 and c[6] == writes[index - 1] for c in conditions(t)):
                raise ValueError("Missing dependency on previous checkpoint")
    category = "original" if source == updated else "journey" if proofs else "condition"
    return dict(map=mission, case=case, category=category, compatibility=correction,
                checkpoints=len(proofs), original_records=len(original), added_drivers=len(extra),
                mission_switches=",".join(map(str, sorted(seeded))), timer_writes=kinds[14],
                protection=kinds[43], input_actions=",".join(map(str, sorted(kinds))),
                other_sections=",".join(changed), scenario_sha256=hashlib.sha256(updated).hexdigest())


def inventory():
    cases = json.loads(subprocess.check_output(["node", str(ROOT / "windows" / "cases.mjs")]))
    if not cases or len(cases) != len(set(cases)):
        raise ValueError("Missing or repeated exercise")
    remaining = set(cases)
    for mission in MAPS:
        source = scenario(mission)
        for item in cases:
            name, _, case = item.partition(":")
            if name == mission:
                yield inspect(mission, case or "opening", source)
                remaining.remove(item)
    if remaining:
        raise ValueError("Unrecognized missions")


if __name__ == "__main__":
    from ambush import verify_waves
    verify_waves()
    rows = list(inventory())
    data = io.StringIO()
    writer = csv.DictWriter(data, fieldnames=list(rows[0]), delimiter="\t", lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    (ROOT / "evidence" / "inputs.tsv").write_bytes(data.getvalue().encode("utf8"))
    print(len(rows), "cases", dict(Counter(r["category"] for r in rows)))
    print(sum(r["checkpoints"] for r in rows), "planned checkpoints")
    print(sum(bool(r["mission_switches"]) for r in rows), "short cases set original switches")
